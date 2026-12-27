import { constants } from "node:fs";
import { lstat, open, realpath, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";

/**
 * File access confined to one folder.
 *
 * Every path is resolved with `realpath`, so symbolic links anywhere in it are followed before the
 * containment check, and the check compares real paths. Files are then opened with `O_NOFOLLOW`
 * and must be regular files, so a link swapped in after the check is refused instead of followed.
 */

// O_NOFOLLOW is undefined on Windows, where the realpath check alone applies.
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;

export class OutsideFolderError extends Error {}
export class MissingFileError extends Error {}
export class FileTooLargeError extends Error {}

/** True when `path` is `root` or inside it. Both must be real, absolute paths. */
export function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/** The real path of a folder. */
export async function realFolder(folder: string): Promise<string> {
  return realpath(folder);
}

/**
 * The real path of `candidate`, which must lie inside `root` (a real path) after resolving every
 * symbolic link. With `allowMissing`, a file that does not exist yet resolves through its parent
 * folder, which must exist and be inside `root`.
 */
export async function confine(
  root: string,
  candidate: string,
  options: { allowMissing?: boolean } = {},
): Promise<string> {
  let real: string;
  try {
    real = await realpath(candidate);
  } catch (error) {
    if (!isMissing(error)) throw error;
    if (!options.allowMissing) throw new MissingFileError(`${candidate} does not exist.`);
    let parent: string;
    try {
      parent = await realpath(dirname(candidate));
    } catch (parentError) {
      if (isMissing(parentError)) throw new MissingFileError(`${dirname(candidate)} does not exist.`);
      throw parentError;
    }
    real = join(parent, basename(candidate));
  }
  if (!isInside(root, real) || real === root) {
    throw new OutsideFolderError(`${candidate} is outside the artifact folder ${root}.`);
  }
  return real;
}

/** Reads a regular file without following a symbolic link at its final component. */
export async function readFileNoFollow(path: string, maxBytes?: number): Promise<{ bytes: Buffer; mtimeMs: number }> {
  const handle = await open(path, constants.O_RDONLY | NOFOLLOW);
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error(`${path} is not a regular file.`);
    if (maxBytes !== undefined && info.size > maxBytes) throw new FileTooLargeError(`${path} is too large.`);
    return { bytes: await handle.readFile(), mtimeMs: info.mtimeMs };
  } finally {
    await handle.close();
  }
}

/** Reads up to `length` bytes from the start of a regular file, without following a final link. */
export async function readHeadNoFollow(path: string, length: number): Promise<string> {
  const handle = await open(path, constants.O_RDONLY | NOFOLLOW);
  try {
    if (!(await handle.stat()).isFile()) throw new Error(`${path} is not a regular file.`);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}

/** Creates or replaces a regular file without following a symbolic link at its final component. */
export async function writeFileNoFollow(path: string, text: string): Promise<number> {
  const handle = await open(
    path,
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | NOFOLLOW,
    0o644,
  );
  try {
    if (!(await handle.stat()).isFile()) throw new Error(`${path} is not a regular file.`);
    await handle.writeFile(text, "utf8");
    return (await handle.stat()).mtimeMs;
  } finally {
    await handle.close();
  }
}

/** Creates a new file; fails with EEXIST when anything, including a symbolic link, is there. */
export async function createExclusive(path: string, data: string | Uint8Array): Promise<void> {
  const handle = await open(path, "wx", 0o644);
  try {
    await handle.writeFile(data);
  } finally {
    await handle.close();
  }
}

/** Replaces `path` with a new file, removing whatever was there (a link is removed, not followed). */
export async function replaceExclusive(path: string, data: string | Uint8Array): Promise<void> {
  await rm(path, { force: true });
  await createExclusive(path, data);
}

/** Checks that `dir` is a real directory owned by this process's user, not a symbolic link. */
export async function assertPrivateDir(dir: string): Promise<void> {
  const info = await lstat(dir);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`${dir} is not a directory.`);
  if (typeof process.getuid === "function" && info.uid !== process.getuid()) {
    throw new Error(`${dir} belongs to another user.`);
  }
}
