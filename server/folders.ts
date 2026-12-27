import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import { mkdir, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  type Artifact,
  type ArtifactFormat,
  FOLDER_KEY,
  FOLDER_OFF,
  type FolderState,
  MAX_PDF_BYTES,
} from "../shared/contracts";
import {
  confine,
  FileTooLargeError,
  readFileNoFollow,
  readHeadNoFollow,
  realFolder,
  writeFileNoFollow,
} from "./confined";

export type PaseoApi = PluginHandlerContext["paseo"];

const EXTENSIONS: Record<string, ArtifactFormat> = {
  ".md": "md",
  ".markdown": "md",
  ".html": "html",
  ".htm": "html",
  ".pdf": "pdf",
};
const SKIP_DIRS = new Set(["node_modules", ".git"]);
const MAX_DEPTH = 3;
const TITLE_SCAN_BYTES = 64 * 1024;

export function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return path;
}

export function formatOf(path: string): ArtifactFormat | null {
  return EXTENSIONS[extname(path).toLowerCase()] ?? null;
}

const NOT_ARTIFACT = "is not a .md, .html, or .pdf file.";

export interface WorkspaceInfo {
  id: string;
  directory: string;
  folderValue: string | null;
}

export async function getWorkspace(paseo: PaseoApi, workspaceId: string): Promise<WorkspaceInfo> {
  const workspace = await paseo.workspaces.ref(workspaceId).refresh();
  if (!workspace) throw new Error(`Workspace ${workspaceId} was not found.`);
  const directory = workspace.workspaceDirectory ?? workspace.projectRootPath;
  const raw = workspace.metadata?.[FOLDER_KEY];
  return { id: workspaceId, directory, folderValue: typeof raw === "string" && raw ? raw : null };
}

export function folderState(workspace: WorkspaceInfo): FolderState {
  const value = workspace.folderValue;
  if (value === null) return { status: "unset" };
  if (value === FOLDER_OFF) return { status: "off" };
  return { status: "on", folder: value, absolute: resolve(workspace.directory, expandHome(value)) };
}

export async function setFolder(
  paseo: PaseoApi,
  workspaceId: string,
  folder: string | null,
): Promise<FolderState> {
  const value = folder === null ? null : folder.trim();
  if (value === "") throw new Error("The folder cannot be empty.");
  await paseo.workspaces.ref(workspaceId).setMetadata({ [FOLDER_KEY]: value });
  const workspace = await getWorkspace(paseo, workspaceId);
  const state = folderState({ ...workspace, folderValue: value });
  if (state.status === "on") await mkdir(state.absolute, { recursive: true });
  return state;
}

/** The enabled folder of a workspace, or an error that tells the caller what to do. */
export async function requireFolder(
  paseo: PaseoApi,
  workspaceId: string,
): Promise<{ workspace: WorkspaceInfo; absolute: string }> {
  const workspace = await getWorkspace(paseo, workspaceId);
  const state = folderState(workspace);
  if (state.status === "unset") {
    throw new Error("This workspace has no artifact folder yet.");
  }
  if (state.status === "off") throw new Error("Artifacts are turned off for this workspace.");
  return { workspace, absolute: state.absolute };
}

export interface ResolvedArtifact {
  /** Real path of the artifact folder. */
  root: string;
  /** Real path of the artifact, inside `root`. */
  real: string;
  /** `real` relative to `root`, with "/" separators. */
  path: string;
  format: ArtifactFormat;
}

/**
 * Resolves an artifact path (relative to the folder, or absolute) to a real path inside the
 * folder, after following every symbolic link. Rejects anything outside the folder and anything
 * that is not a .md, .html, or .pdf file. With `allowMissing`, the file may not exist yet.
 */
export async function resolveArtifact(
  folder: string,
  path: string,
  options: { allowMissing?: boolean } = {},
): Promise<ResolvedArtifact> {
  const root = await realFolder(folder);
  const candidate = isAbsolute(path) ? resolve(path) : resolve(folder, path);
  if (!formatOf(candidate)) throw new Error(`${path} ${NOT_ARTIFACT}`);
  const real = await confine(root, candidate, options);
  const format = formatOf(real);
  if (!format) throw new Error(`${path} ${NOT_ARTIFACT}`);
  return { root, real, path: toRelative(root, real), format };
}

export function toRelative(folder: string, absolute: string): string {
  return relative(folder, absolute).split(sep).join("/");
}

export async function readTitle(absolute: string, format: ArtifactFormat): Promise<string> {
  const fallback = basename(absolute, extname(absolute));
  // A PDF's own title is often missing or compressed; its file name is what the user knows.
  if (format === "pdf") return fallback;
  let head: string;
  try {
    head = await readHeadNoFollow(absolute, TITLE_SCAN_BYTES);
  } catch {
    return fallback;
  }
  return extractTitle(head, format) ?? fallback;
}

export function extractTitle(text: string, format: ArtifactFormat): string | null {
  if (format === "pdf") return null;
  if (format === "md") {
    const match = /^#\s+(.+?)\s*#*\s*$/m.exec(text);
    return match ? match[1].trim() : null;
  }
  const match =
    /<title[^>]*>([\s\S]*?)<\/title>/i.exec(text) ?? /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(text);
  if (!match) return null;
  const title = match[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  return title || null;
}

/**
 * Regular .md and .html files in the folder, newest first. Symbolic links, to files or folders,
 * are skipped, so the list never reaches outside the folder.
 */
export async function listArtifacts(folder: string): Promise<Artifact[]> {
  const root = await realFolder(folder);
  const found: Artifact[] = [];
  async function walk(dir: string, depth: number) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const absolute = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH && !SKIP_DIRS.has(entry.name)) await walk(absolute, depth + 1);
        continue;
      }
      const format = formatOf(entry.name);
      if (!entry.isFile() || !format) continue;
      const info = await stat(absolute);
      found.push({
        path: toRelative(root, absolute),
        title: await readTitle(absolute, format),
        format,
        modifiedMs: info.mtimeMs,
        size: info.size,
      });
    }
  }
  await walk(root, 0);
  return found.sort((a, b) => b.modifiedMs - a.modifiedMs);
}

/** Reads a Markdown or HTML artifact as text. */
export async function readArtifact(artifact: ResolvedArtifact) {
  if (artifact.format === "pdf") throw new Error(`${artifact.path} is a PDF; read it as bytes.`);
  const { bytes, mtimeMs } = await readFileNoFollow(artifact.real);
  return { text: bytes.toString("utf8"), modifiedMs: mtimeMs };
}

/** Reads a PDF artifact's bytes, up to `MAX_PDF_BYTES`. */
export async function readArtifactBytes(artifact: ResolvedArtifact): Promise<Uint8Array> {
  if (artifact.format !== "pdf") throw new Error(`${artifact.path} is not a PDF.`);
  try {
    return (await readFileNoFollow(artifact.real, MAX_PDF_BYTES)).bytes;
  } catch (error) {
    if (error instanceof FileTooLargeError) {
      throw new Error(
        `${artifact.path} is larger than ${MAX_PDF_BYTES / 1024 / 1024} MB. Open it in the default app instead.`,
      );
    }
    throw error;
  }
}

/** Writes a Markdown or HTML artifact unless it changed since `baseModifiedMs`. PDFs are read-only. */
export async function writeArtifact(artifact: ResolvedArtifact, text: string, baseModifiedMs: number | null) {
  if (artifact.format === "pdf") throw new Error(`${artifact.path} is a PDF; PDF artifacts are read-only.`);
  const { real } = artifact;
  if (baseModifiedMs !== null) {
    const info = await stat(real).catch(() => null);
    if (!info) return { status: "deleted" as const };
    if (Math.abs(info.mtimeMs - baseModifiedMs) > 1) return { status: "conflict" as const };
  }
  const modifiedMs = await writeFileNoFollow(real, text);
  return { status: "saved" as const, modifiedMs };
}
