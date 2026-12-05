import { execCommand } from "@getpaseo/plugin/server";
import { marked } from "marked";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, resolve } from "node:path";
import type { ArtifactFormat } from "../shared/contracts";
import { expandHome, extractTitle, formatOf } from "./folders";

const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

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

/** Replaces local `<img src>` references with data URIs so one file carries everything. */
async function inlineImages(html: string, baseDir: string): Promise<string> {
  const pattern = /(<img\b[^>]*?\bsrc=)(["'])([^"']+)\2/gi;
  const replacements = new Map<string, string>();
  for (const match of html.matchAll(pattern)) {
    const src = match[3];
    if (replacements.has(src) || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src)) continue;
    const type = IMAGE_TYPES[extname(src.split(/[?#]/)[0]).toLowerCase()];
    if (!type) continue;
    try {
      const file = decodeURIComponent(src.split(/[?#]/)[0]);
      const bytes = await readFile(isAbsolute(file) ? file : resolve(baseDir, file));
      replacements.set(src, `data:${type};base64,${bytes.toString("base64")}`);
    } catch {
      // Leave references that cannot be read as they are.
    }
  }
  if (replacements.size === 0) return html;
  return html.replace(pattern, (whole, prefix: string, quote: string, src: string) => {
    const data = replacements.get(src);
    return data ? `${prefix}${quote}${data}${quote}` : whole;
  });
}

export async function markdownToHtml(text: string, title: string, baseDir: string): Promise<string> {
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
  return inlineImages(html, baseDir);
}

/** The artifact's content converted to `as`. Only md→md, md→html, and html→html are supported. */
export async function render(absolute: string, as: ArtifactFormat): Promise<string> {
  const format = formatOf(absolute);
  const text = await readFile(absolute, "utf8");
  if (format === as) return as === "html" ? inlineImages(text, dirname(absolute)) : text;
  if (format === "md" && as === "html") {
    const title = extractTitle(text, "md") ?? basename(absolute, extname(absolute));
    return markdownToHtml(text, title, dirname(absolute));
  }
  throw new Error("HTML artifacts can only be exported as HTML.");
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

/** `dir/name.ext`, or `dir/name (n).ext` when that is taken. Never overwrites. */
async function freePath(dir: string, name: string, ext: string): Promise<string> {
  let candidate = join(dir, `${name}.${ext}`);
  for (let n = 1; await exists(candidate); n++) candidate = join(dir, `${name} (${n}).${ext}`);
  return candidate;
}

export async function exportArtifact(absolute: string, as: ArtifactFormat, exportDir: string) {
  const dir = resolve(expandHome(exportDir));
  await mkdir(dir, { recursive: true });
  const target = await freePath(dir, basename(absolute, extname(absolute)), as);
  await writeFile(target, await render(absolute, as), "utf8");
  if (process.platform === "darwin") await execCommand("open", ["-R", target]).catch(() => {});
  return target;
}

/** Writes the converted file to a temp folder, replacing an earlier copy of the same name. */
async function tempCopy(absolute: string, as: ArtifactFormat): Promise<string> {
  const dir = join(tmpdir(), "paseo-artifacts");
  await mkdir(dir, { recursive: true });
  const target = join(dir, `${basename(absolute, extname(absolute))}.${as}`);
  await writeFile(target, await render(absolute, as), "utf8");
  return target;
}

function appleScriptString(text: string): string {
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export async function shareArtifact(
  absolute: string,
  action: "copyFile" | "openBrowser",
  as: ArtifactFormat,
): Promise<string> {
  if (process.platform !== "darwin") {
    throw new Error("Copy file and Open in browser need a macOS daemon. Use Export instead.");
  }
  if (action === "copyFile") {
    const file = await tempCopy(absolute, as);
    await execCommand("osascript", [
      "-e",
      `set the clipboard to (POSIX file ${appleScriptString(file)})`,
    ]);
    return `Copied ${basename(file)}. Paste it into a chat or an email.`;
  }
  const file = formatOf(absolute) === "html" ? absolute : await tempCopy(absolute, "html");
  await execCommand("open", [file]);
  return `Opened ${basename(file)} in your browser.`;
}
