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
} from "../shared/contracts";
import {
  confine,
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
 * that is not a .md or .html file. With `allowMissing`, the file may not exist yet.
 */
export async function resolveArtifact(
  folder: string,
  path: string,
  options: { allowMissing?: boolean } = {},
): Promise<ResolvedArtifact> {
  const root = await realFolder(folder);
  const candidate = isAbsolute(path) ? resolve(path) : resolve(folder, path);
  if (!formatOf(candidate)) throw new Error(`${path} is not a .md or .html file.`);
  const real = await confine(root, candidate, options);
  const format = formatOf(real);
  if (!format) throw new Error(`${path} is not a .md or .html file.`);
  return { root, real, path: toRelative(root, real), format };
}

export function toRelative(folder: string, absolute: string): string {
  return relative(folder, absolute).split(sep).join("/");
}

export async function readTitle(absolute: string, format: ArtifactFormat): Promise<string> {
  const fallback = basename(absolute, extname(absolute));
  let head: string;
  try {
    head = await readHeadNoFollow(absolute, TITLE_SCAN_BYTES);
  } catch {
    return fallback;
  }
  return extractTitle(head, format) ?? fallback;
}

export function extractTitle(text: string, format: ArtifactFormat): string | null {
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

/** Reads an artifact. `real` must come from `resolveArtifact`. */
export async function readArtifact(real: string) {
  const { bytes, mtimeMs } = await readFileNoFollow(real);
  return { text: bytes.toString("utf8"), modifiedMs: mtimeMs };
}

/** Writes an artifact unless it changed since `baseModifiedMs`. `real` must come from `resolveArtifact`. */
export async function writeArtifact(real: string, text: string, baseModifiedMs: number | null) {
  if (baseModifiedMs !== null) {
    const info = await stat(real).catch(() => null);
    if (!info) return { status: "deleted" as const };
    if (Math.abs(info.mtimeMs - baseModifiedMs) > 1) return { status: "conflict" as const };
  }
  const modifiedMs = await writeFileNoFollow(real, text);
  return { status: "saved" as const, modifiedMs };
}
