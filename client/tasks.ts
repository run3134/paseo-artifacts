/** A Markdown task item: `- [ ] text`, `* [x] text`, `1. [ ] text`. */
const TASK = /^(\s*)(?:[-*+]|\d+[.)])\s+\[( |x|X)\]\s?(.*)$/;
const TOGGLE = /^(\s*(?:[-*+]|\d+[.)])\s+\[)( |x|X)(\])/;
const FENCE = /^\s*(`{3,}|~{3,})/;

export type Segment =
  | { type: "markdown"; text: string }
  | { type: "task"; line: number; indent: number; checked: boolean; label: string };

/**
 * Splits Markdown into plain blocks and task items, so Preview can draw task items as checkboxes.
 * Lines inside fenced code blocks are never task items.
 */
export function splitTasks(text: string): Segment[] {
  const segments: Segment[] = [];
  let buffer: string[] = [];
  let fence: string | null = null;
  const flush = () => {
    if (buffer.some((line) => line.trim() !== "")) {
      segments.push({ type: "markdown", text: buffer.join("\n") });
    }
    buffer = [];
  };
  text.split("\n").forEach((line, index) => {
    const fenceMatch = FENCE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (fence === null) fence = marker;
      else if (fence === marker) fence = null;
      buffer.push(line);
      return;
    }
    const task = fence === null ? TASK.exec(line) : null;
    if (!task) {
      buffer.push(line);
      return;
    }
    flush();
    segments.push({
      type: "task",
      line: index,
      indent: task[1].replace(/\t/g, "    ").length,
      checked: task[2] !== " ",
      label: task[3],
    });
  });
  flush();
  return segments;
}

/** The text with the task item on `line` checked or unchecked, or null when that line is no task. */
export function toggleTask(text: string, line: number): string | null {
  if (!splitTasks(text).some((s) => s.type === "task" && s.line === line)) return null;
  const lines = text.split("\n");
  const current = lines[line];
  if (current === undefined || !TOGGLE.test(current)) return null;
  lines[line] = current.replace(
    TOGGLE,
    (_, before: string, mark: string, after: string) => `${before}${mark === " " ? "x" : " "}${after}`,
  );
  return lines.join("\n");
}
