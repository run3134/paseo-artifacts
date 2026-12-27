import { execCommand } from "@getpaseo/plugin/server";
import { marked } from "marked";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import type { ArtifactFormat } from "../shared/contracts";
import {
  assertPrivateDir,
  confine,
  createExclusive,
  readFileNoFollow,
  replaceExclusive,
} from "./confined";
import { expandHome, extractTitle, type ResolvedArtifact } from "./folders";

const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

/** Images larger than this stay as references instead of being embedded. */
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

const STYLE = `
:root { color-scheme: light dark; }
body { margin: 0; background: #fff; color: #1f2328;
  font: 16px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", Helvetica, Arial, sans-serif; }
main { max-width: 860px; margin: 0 auto; padding: 40px 24px 80px; }
h1, h2, h3, h4 { line-height: 1.25; margin: 1.6em 0 0.6em; }
h1 { font-size: 2em; border-bottom: 1px solid #d1d9e0; padding-bottom: 0.3em; }
h2 { font-size: 1.5em; border-bottom: 1px solid #d1d9e0; padding-bottom: 0.3em; }
a { color: #0969da; }
code { font: 0.875em/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  background: rgba(129,139,152,0.15); padding: 0.15em 0.35em; border-radius: 6px; }
pre { background: #f6f8fa; padding: 16px; overflow: auto; border-radius: 8px; }
pre code { background: none; padding: 0; }
blockquote { margin: 0; padding: 0 1em; color: #59636e; border-left: 4px solid #d1d9e0; }
table { border-collapse: collapse; display: block; overflow: auto; margin: 1em 0; }
th, td { border: 1px solid #d1d9e0; padding: 6px 13px; }
tr:nth-child(2n) { background: #f6f8fa; }
img { max-width: 100%; }
hr { border: 0; border-top: 1px solid #d1d9e0; margin: 24px 0; }
@media (prefers-color-scheme: dark) {
  body { background: #0d1117; color: #e6edf3; }
  h1, h2, th, td, hr, blockquote { border-color: #3d444d; }
  a { color: #4493f8; }
  pre, tr:nth-child(2n) { background: #151b23; }
  blockquote { color: #9198a1; }
}
@media print { main { max-width: none; padding: 0; } }
`;

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/**
 * Replaces local `<img src>` references with data URIs so one file carries everything. Only
 * images inside the artifact folder `root` (a real path) are embedded, after resolving symbolic
 * links; any other reference is left as it is and its file is never read.
 */
async function inlineImages(html: string, baseDir: string, root: string): Promise<string> {
  const pattern = /(<img\b[^>]*?\bsrc=)(["'])([^"']+)\2/gi;
  const replacements = new Map<string, string>();
  for (const match of html.matchAll(pattern)) {
    const src = match[3];
    if (replacements.has(src) || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src)) continue;
    try {
      const file = decodeURIComponent(src.split(/[?#]/)[0]);
      const type = IMAGE_TYPES[extname(file).toLowerCase()];
      if (!type) continue;
      const real = await confine(root, isAbsolute(file) ? resolve(file) : resolve(baseDir, file));
      if (IMAGE_TYPES[extname(real).toLowerCase()] !== type) continue;
      const { bytes } = await readFileNoFollow(real, MAX_IMAGE_BYTES);
      replacements.set(src, `data:${type};base64,${bytes.toString("base64")}`);
    } catch {
      // Outside the folder, missing, unreadable, or too large: leave the reference as it is.
    }
  }
  if (replacements.size === 0) return html;
  return html.replace(pattern, (whole, prefix: string, quote: string, src: string) => {
    const data = replacements.get(src);
    return data ? `${prefix}${quote}${data}${quote}` : whole;
  });
}

export async function markdownToHtml(
  text: string,
  title: string,
  baseDir: string,
  root: string,
): Promise<string> {
  const body = marked.parse(text, { async: false, gfm: true });
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
  return inlineImages(html, baseDir, root);
}

/**
 * The artifact's content converted to `as`. Only md→md, md→html, html→html, and pdf→pdf are
 * supported; a PDF is copied as it is.
 */
export async function render(artifact: ResolvedArtifact, as: ArtifactFormat): Promise<string | Uint8Array> {
  const { real, root, format } = artifact;
  if (format === "pdf" || as === "pdf") {
    if (format !== as) throw new Error("Only PDF artifacts can be exported as PDF, and only as PDF.");
    return (await readFileNoFollow(real)).bytes;
  }
  const text = (await readFileNoFollow(real)).bytes.toString("utf8");
  if (format === as) return as === "html" ? inlineImages(text, dirname(real), root) : text;
  if (format === "md" && as === "html") {
    const title = extractTitle(text, "md") ?? basename(real, extname(real));
    return markdownToHtml(text, title, dirname(real), root);
  }
  throw new Error("HTML artifacts can only be exported as HTML.");
}

function isExists(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | undefined)?.code === "EEXIST";
}

/**
 * Writes `dir/name.ext`, or `dir/name (n).ext` when that is taken. Creates the file exclusively,
 * so it never overwrites a file and never follows a symbolic link already at that path.
 */
async function writeNewFile(dir: string, name: string, ext: string, data: string | Uint8Array): Promise<string> {
  for (let n = 0; n < 1000; n++) {
    const target = join(dir, n === 0 ? `${name}.${ext}` : `${name} (${n}).${ext}`);
    try {
      await createExclusive(target, data);
      return target;
    } catch (error) {
      if (!isExists(error)) throw error;
    }
  }
  throw new Error(`Too many files named ${name} in ${dir}.`);
}

export async function exportArtifact(artifact: ResolvedArtifact, as: ArtifactFormat, exportDir: string) {
  const dir = resolve(expandHome(exportDir));
  await mkdir(dir, { recursive: true });
  const name = basename(artifact.real, extname(artifact.real));
  const target = await writeNewFile(dir, name, as, await render(artifact, as));
  if (process.platform === "darwin") await execCommand("open", ["-R", target]).catch(() => {});
  return target;
}

/**
 * Writes the converted file to this user's private temp folder, replacing an earlier copy of the
 * same name. A symbolic link at that path is removed, never followed.
 */
async function tempCopy(artifact: ResolvedArtifact, as: ArtifactFormat): Promise<string> {
  const dir = join(tmpdir(), "paseo-artifacts");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await assertPrivateDir(dir);
  const target = join(dir, `${basename(artifact.real, extname(artifact.real))}.${as}`);
  await replaceExclusive(target, await render(artifact, as));
  return target;
}

function appleScriptString(text: string): string {
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export async function shareArtifact(
  artifact: ResolvedArtifact,
  action: "copyFile" | "openBrowser",
  as: ArtifactFormat,
): Promise<string> {
  if (process.platform !== "darwin") {
    throw new Error("Copy file and Open in browser need a macOS daemon. Use Export instead.");
  }
  if (artifact.format === "pdf") {
    // A PDF needs no conversion: copy or open the file itself.
    if (action === "copyFile") {
      await execCommand("osascript", [
        "-e",
        `set the clipboard to (POSIX file ${appleScriptString(artifact.real)})`,
      ]);
      return `Copied ${basename(artifact.real)}. Paste it into a chat or an email.`;
    }
    await execCommand("open", [artifact.real]);
    return `Opened ${basename(artifact.real)} in your default PDF app.`;
  }
  if (action === "copyFile") {
    const file = await tempCopy(artifact, as);
    await execCommand("osascript", [
      "-e",
      `set the clipboard to (POSIX file ${appleScriptString(file)})`,
    ]);
    return `Copied ${basename(file)}. Paste it into a chat or an email.`;
  }
  const file = artifact.format === "html" ? artifact.real : await tempCopy(artifact, "html");
  await execCommand("open", [file]);
  return `Opened ${basename(file)} in your browser.`;
}
