/**
 * Keeps a rich editor from rewriting the parts of a Markdown file the user did not touch.
 *
 * A rich editor serializes its whole document, in its own style. `mergeBlocks` compares the
 * editor's output with the original text block by block (top-level paragraphs, lists, tables,
 * headings...) and keeps the original text of every block whose content did not change. Only
 * edited, added, or removed blocks differ from the original file.
 */

export interface Span {
  start: number;
  end: number;
}

/** Top-level block spans of a Markdown text, in order. */
export type SplitBlocks = (text: string) => Span[];
/** The editor's serialization of one block of Markdown, for comparing block contents. */
export type NormalizeBlock = (block: string) => string;

export interface MergeBase {
  original: string;
  spans: Span[];
  keys: string[];
}

function canonical(text: string): string {
  return text.replace(/[ \t]+$/gm, "").trim();
}

export function createMergeBase(original: string, split: SplitBlocks, normalize: NormalizeBlock): MergeBase {
  const spans = split(original);
  const keys = spans.map((span) => {
    const block = original.slice(span.start, span.end);
    try {
      return canonical(normalize(block));
    } catch {
      return canonical(block);
    }
  });
  return { original, spans, keys };
}

/** Where a piece of the merged text comes from. `slot` is the original block it stands in for. */
type Piece =
  | { from: "original"; slot: number }
  | { from: "replaced"; slot: number; index: number }
  | { from: "inserted"; index: number };

/** Longest common subsequence of two string arrays, as matched index pairs. */
function align(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

/**
 * An edited block, keeping the original text of its lines that did not change. Works when the
 * original block and its normalized form have the same lines, as in tables and most lists.
 */
function mergeLines(originalBlock: string, key: string, edited: string): string {
  const originalLines = originalBlock.split("\n");
  const keyLines = key.split("\n");
  if (originalLines.length !== keyLines.length) return edited;
  const editedLines = edited.split("\n");
  const pairs = align(
    keyLines,
    editedLines.map((line) => line.replace(/[ \t]+$/, "")),
  );
  const originalOf = new Map(pairs.map(([i, j]) => [j, i]));
  return editedLines
    .map((line, j) => (originalOf.has(j) ? originalLines[originalOf.get(j)!] : line))
    .join("\n");
}

/**
 * The editor's `next` serialization, with the original text and spacing kept for every block,
 * and every line of an edited block, whose content did not change.
 */
export function mergeBlocks(base: MergeBase, next: string, split: SplitBlocks): string {
  const { original, spans, keys } = base;
  if (spans.length === 0) return next;
  const nextSpans = split(next);
  if (nextSpans.length === 0) return next;
  const nextText = (j: number) => next.slice(nextSpans[j].start, nextSpans[j].end);
  const originalText = (i: number) => original.slice(spans[i].start, spans[i].end);
  const pairs = align(
    keys,
    nextSpans.map((_, j) => canonical(nextText(j))),
  );

  // Between two matched blocks, unmatched blocks on both sides pair up as edits of each other.
  const pieces: Piece[] = [];
  const bounds: Array<[number, number]> = [...pairs, [spans.length, nextSpans.length]];
  let i = 0;
  let j = 0;
  for (const [mi, mj] of bounds) {
    const replaced = Math.min(mi - i, mj - j);
    for (let k = 0; k < mj - j; k++) {
      pieces.push(
        k < replaced ? { from: "replaced", slot: i + k, index: j + k } : { from: "inserted", index: j + k },
      );
    }
    if (mi < spans.length) pieces.push({ from: "original", slot: mi });
    i = mi + 1;
    j = mj + 1;
  }

  const text = (piece: Piece) => {
    if (piece.from === "original") return originalText(piece.slot);
    if (piece.from === "inserted") return nextText(piece.index);
    return mergeLines(originalText(piece.slot), keys[piece.slot], nextText(piece.index));
  };
  const slotOf = (piece: Piece) => (piece.from === "inserted" ? undefined : piece.slot);
  const nextIndexOf = (piece: Piece, position: number) =>
    piece.from === "original" ? undefined : piece.from === "replaced" ? piece.index : position;

  const first = pieces[0];
  const last = pieces[pieces.length - 1];
  let out = slotOf(first) === 0 ? original.slice(0, spans[0].start) : next.slice(0, nextSpans[0].start);
  pieces.forEach((piece, position) => {
    if (position > 0) {
      const left = pieces[position - 1];
      const leftSlot = slotOf(left);
      const rightSlot = slotOf(piece);
      const leftNext = nextIndexOf(left, position - 1);
      const rightNext = nextIndexOf(piece, position);
      if (leftSlot !== undefined && rightSlot === leftSlot + 1) {
        out += original.slice(spans[leftSlot].end, spans[rightSlot].start);
      } else if (leftNext !== undefined && rightNext === leftNext + 1) {
        out += next.slice(nextSpans[leftNext].end, nextSpans[rightNext].start);
      } else {
        out += "\n\n";
      }
    }
    out += text(piece);
  });
  if (slotOf(last) === spans.length - 1) out += original.slice(spans[spans.length - 1].end);
  else out += original.endsWith("\n") || next.endsWith("\n") ? "\n" : "";
  return out;
}

/**
 * `mergeBlocks`, checked: the merged text must mean the same as the editor's output. Otherwise
 * the editor's own serialization is returned, so a merge can never change content.
 */
export function mergeEdited(
  base: MergeBase,
  next: string,
  split: SplitBlocks,
  normalize: NormalizeBlock,
): { text: string; merged: boolean } {
  let merged: string;
  try {
    merged = mergeBlocks(base, next, split);
    if (canonical(normalize(merged)) === canonical(normalize(next))) return { text: merged, merged: true };
  } catch {
    // Fall through to the editor's own text.
  }
  return { text: next, merged: false };
}
