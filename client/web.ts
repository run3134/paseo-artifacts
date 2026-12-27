import type { PluginHostProps } from "@getpaseo/plugin/client";
import type { EditorView, EditorViewConfig } from "@codemirror/view";
import { Platform } from "react-native";
import type { TextFormat } from "../shared/contracts";
import { createMergeBase, type MergeBase, mergeEdited, type Span } from "./markdown-merge";

// The only module that touches browser APIs. Every export is a no-op off the web.

export interface SourceEditorHandle {
  /** Replaces the editor's text without reporting it as an edit or adding an undo step. */
  setText(text: string): void;
  destroy(): void;
}

export function mountEditor(
  parent: unknown,
  text: string,
  theme: PluginHostProps["theme"],
  format: TextFormat,
  onChange: (text: string) => void,
): SourceEditorHandle | null {
  if (Platform.OS !== "web" || !parent) return null;
  const { EditorState, Transaction } = require("@codemirror/state") as typeof import("@codemirror/state");
  const { EditorView, keymap, lineNumbers } =
    require("@codemirror/view") as typeof import("@codemirror/view");
  const { defaultKeymap, history, historyKeymap } =
    require("@codemirror/commands") as typeof import("@codemirror/commands");
  const { syntaxHighlighting, defaultHighlightStyle } =
    require("@codemirror/language") as typeof import("@codemirror/language");
  const language =
    format === "md"
      ? (require("@codemirror/lang-markdown") as typeof import("@codemirror/lang-markdown")).markdown()
      : (require("@codemirror/lang-html") as typeof import("@codemirror/lang-html")).html();
  let applyingHostText = false;
  const view: EditorView = new EditorView({
    parent: parent as EditorViewConfig["parent"],
    state: EditorState.create({
      doc: text,
      extensions: [
        language,
        syntaxHighlighting(defaultHighlightStyle),
        lineNumbers(),
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        EditorView.lineWrapping,
        EditorView.contentAttributes.of({ "aria-label": "Artifact source editor" }),
        EditorView.theme({
          "&": {
            height: "100%",
            color: theme.colors.foreground,
            backgroundColor: theme.colors.surface0,
          },
          "&.cm-focused": { outline: "none" },
          ".cm-scroller": { overflow: "auto" },
          ".cm-content": { padding: "16px", caretColor: theme.colors.foreground },
          ".cm-gutters": {
            backgroundColor: theme.colors.surface0,
            color: theme.colors.foregroundMuted,
            border: "none",
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !applyingHostText) onChange(update.state.doc.toString());
        }),
      ],
    }),
  });
  return {
    setText(next) {
      if (view.state.doc.toString() === next) return;
      applyingHostText = true;
      try {
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: next },
          annotations: Transaction.addToHistory.of(false),
        });
      } finally {
        applyingHostText = false;
      }
    },
    destroy() {
      view.destroy();
    },
  };
}

// Browser globals, typed here because the plugin compiles without the DOM library.
const browser = globalThis as unknown as {
  URL: { createObjectURL(blob: unknown): string; revokeObjectURL(url: string): void };
  Blob: new (parts: Array<string | Uint8Array>, options: { type: string }) => unknown;
};

/** A blob URL holding `data` with media type `type`, for `DocumentFrame`. Null off the web. */
export function createBlobUrl(data: string | Uint8Array, type: string): string | null {
  if (Platform.OS !== "web") return null;
  return browser.URL.createObjectURL(new browser.Blob([data], { type }));
}

/** A blob URL holding `html`, for `DocumentFrame`. Null off the web. */
export function createHtmlUrl(html: string): string | null {
  return createBlobUrl(html, "text/html");
}

export function revokeUrl(url: string) {
  if (Platform.OS === "web") browser.URL.revokeObjectURL(url);
}

// ---------------------------------------------------------------------------------------------
// Rich Markdown editor (Milkdown) for Preview on the web.

type Theme = PluginHostProps["theme"];

export interface RichEditorHandle {
  /** Replaces the document with text from outside (disk, Source editor) without reporting it. */
  setText(text: string): void;
  destroy(): void;
}

// Serializer options measured on real Markdown to stay close to how agents write it.
const STRINGIFY_OPTIONS = {
  bullet: "-",
  bulletOther: "*",
  rule: "-",
  emphasis: "*",
  strong: "*",
  fences: true,
  listItemIndent: "one",
} as const;
const GFM_OPTIONS = { tablePipeAlign: false, singleTilde: false };
const EMIT_DELAY_MS = 150;
const STYLE_ID = "paseo-artifacts-rich-style";

const RICH_CSS = `
.pa-rich { height: 100%; overflow-y: auto; }
.pa-rich .milkdown { min-height: 100%; }
.pa-doc { outline: none; min-height: 100%; box-sizing: border-box; padding: 24px 28px 64px;
  max-width: 880px; margin: 0 auto;
  color: var(--pa-fg); caret-color: var(--pa-fg); font-size: 15px; line-height: 1.65;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", Helvetica, Arial, sans-serif;
  word-wrap: break-word; white-space: pre-wrap; white-space: break-spaces;
  font-variant-ligatures: none; font-feature-settings: "liga" 0; }
.pa-doc > :first-child { margin-top: 0; }
.pa-doc h1, .pa-doc h2, .pa-doc h3, .pa-doc h4, .pa-doc h5, .pa-doc h6 { line-height: 1.3; margin: 1.4em 0 0.5em; font-weight: 650; }
.pa-doc h1 { font-size: 1.75em; } .pa-doc h2 { font-size: 1.4em; } .pa-doc h3 { font-size: 1.2em; } .pa-doc h4 { font-size: 1.05em; }
.pa-doc p { margin: 0.55em 0; }
.pa-doc a { color: var(--pa-accent); text-decoration: underline; cursor: text; }
.pa-doc strong { font-weight: 650; }
.pa-doc code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.88em;
  background: var(--pa-surface2); padding: 0.12em 0.35em; border-radius: 4px; }
.pa-doc pre { background: var(--pa-surface1); border: 1px solid var(--pa-border); border-radius: 8px;
  padding: 12px 14px; overflow-x: auto; white-space: pre; }
.pa-doc pre code { background: none; padding: 0; font-size: 0.85em; }
.pa-doc blockquote { margin: 0.8em 0; padding: 0 1em; border-left: 3px solid var(--pa-border); color: var(--pa-muted); }
.pa-doc ul, .pa-doc ol { padding-left: 1.6em; margin: 0.5em 0; }
.pa-doc li { position: relative; }
.pa-doc li > p { margin: 0.15em 0; }
.pa-doc li[data-item-type="task"] { list-style: none; }
.pa-doc ul:has(> li[data-item-type="task"]) { padding-left: 1.9em; }
.pa-doc li[data-item-type="task"]::before { content: ""; position: absolute; left: -24px; top: 5px;
  width: 14px; height: 14px; box-sizing: border-box; border: 1.5px solid var(--pa-muted); border-radius: 4px;
  cursor: pointer; font-size: 11px; line-height: 11px; text-align: center; color: var(--pa-accent-fg); }
.pa-doc li[data-item-type="task"][data-checked="true"]::before { content: "\\2713"; background: var(--pa-accent); border-color: var(--pa-accent); }
.pa-doc li[data-item-type="task"][data-checked="true"] > p { opacity: 0.6; }
.pa-doc table { border-collapse: collapse; margin: 0.8em 0; display: block; overflow-x: auto; }
.pa-doc th, .pa-doc td { border: 1px solid var(--pa-border); padding: 5px 10px; vertical-align: top; min-width: 3em; position: relative; }
.pa-doc th { background: var(--pa-surface1); font-weight: 600; }
.pa-doc th p, .pa-doc td p { margin: 0; }
.pa-doc .selectedCell::after { content: ""; position: absolute; inset: 0; background: var(--pa-accent); opacity: 0.15; pointer-events: none; }
.pa-doc .column-resize-handle { position: absolute; right: -2px; top: 0; bottom: 0; width: 4px; background: var(--pa-accent); pointer-events: none; }
.pa-doc hr { border: none; border-top: 1px solid var(--pa-border); margin: 1.5em 0; }
.pa-doc img { max-width: 100%; }
.pa-doc .ProseMirror-selectednode { outline: 2px solid var(--pa-accent); }
.pa-doc .ProseMirror-gapcursor { display: none; pointer-events: none; position: absolute; }
.pa-doc .ProseMirror-gapcursor:after { content: ""; display: block; position: absolute; top: -2px; width: 20px; border-top: 1px solid var(--pa-fg); }
.pa-doc.ProseMirror-focused .ProseMirror-gapcursor { display: block; }
.pa-doc .ProseMirror-hideselection *::selection { background: transparent; }
`;

// Browser globals used below, typed here because the plugin compiles without the DOM library.
interface DomElement {
  style: { setProperty(name: string, value: string): void };
  classList: { add(name: string): void; remove(name: string): void };
  closest(selector: string): DomElement | null;
  getAttribute(name: string): string | null;
  getBoundingClientRect(): { left: number };
  addEventListener(type: string, listener: (event: DomMouseEvent) => void, capture?: boolean): void;
  removeEventListener(type: string, listener: (event: DomMouseEvent) => void, capture?: boolean): void;
}
interface DomMouseEvent {
  target: DomElement | null;
  clientX: number;
  metaKey: boolean;
  ctrlKey: boolean;
  preventDefault(): void;
}
const dom = globalThis as unknown as {
  document: {
    getElementById(id: string): unknown;
    createElement(tag: string): { id: string; textContent: string };
    head: { appendChild(node: unknown): void };
  };
  open(url: string, target: string, features: string): unknown;
};

function ensureStyles() {
  if (dom.document.getElementById(STYLE_ID)) return;
  const style = dom.document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = RICH_CSS;
  dom.document.head.appendChild(style);
}

function applyTheme(element: DomElement, theme: Theme) {
  const c = theme.colors;
  const vars: Record<string, string> = {
    "--pa-fg": c.foreground,
    "--pa-muted": c.foregroundMuted,
    "--pa-accent": c.accent,
    "--pa-accent-fg": c.accentForeground,
    "--pa-border": c.border,
    "--pa-surface1": c.surface1,
    "--pa-surface2": c.surface2,
  };
  for (const [name, value] of Object.entries(vars)) element.style.setProperty(name, value);
}

/**
 * Mounts a Milkdown editor showing `text` as a formatted document. Every edit is reported, after
 * `EMIT_DELAY_MS`, as Markdown that keeps the original text of untouched blocks and lines.
 */
export function mountRichEditor(
  parent: unknown,
  text: string,
  theme: Theme,
  onChange: (text: string) => void,
  onError: (error: unknown) => void,
): RichEditorHandle | null {
  if (Platform.OS !== "web" || !parent) return null;
  const milkdown = require("./milkdown") as typeof import("./milkdown");
  const { core, commonmark, gfm, remarkGFMPlugin, history, listener, listenerCtx, clipboard, replaceAll } = milkdown;
  const { Editor, rootCtx, defaultValueCtx, editorViewCtx, editorViewOptionsCtx, parserCtx, serializerCtx, remarkCtx, remarkStringifyOptionsCtx } = core;

  const root = parent as DomElement;
  ensureStyles();
  root.classList.add("pa-rich");
  applyTheme(root, theme);

  let editor: import("@milkdown/kit/core").Editor | null = null;
  let destroyed = false;
  let pending: string | null = null;
  let base: MergeBase | null = null;
  let lastText = text;
  let applyingHostText = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const tools = () =>
    editor!.action((ctx) => {
      const remark = ctx.get(remarkCtx);
      const parse = ctx.get(parserCtx);
      const serialize = ctx.get(serializerCtx);
      const split = (markdown: string): Span[] =>
        (remark.parse(markdown).children as Array<{ position?: { start: { offset?: number }; end: { offset?: number } } }>)
          .filter((node) => node.position?.start.offset !== undefined && node.position.end.offset !== undefined)
          .map((node) => ({ start: node.position!.start.offset!, end: node.position!.end.offset! }));
      const normalize = (markdown: string) => serialize(parse(markdown));
      return { split, normalize, view: ctx.get(editorViewCtx), serialize };
    });

  const rebase = (markdown: string) => {
    const { split, normalize } = tools();
    base = createMergeBase(markdown, split, normalize);
    lastText = markdown;
  };

  const emit = () => {
    if (!editor || destroyed || !base) return;
    try {
      const { split, normalize, view, serialize } = tools();
      const result = mergeEdited(base, serialize(view.state.doc), split, normalize);
      if (result.text === lastText) return;
      lastText = result.text;
      onChange(result.text);
    } catch (error) {
      onError(error);
    }
  };

  // Tick task checkboxes (drawn left of the item) and open links with Cmd/Ctrl+click.
  const onMouseDown = (event: DomMouseEvent) => {
    if (!editor || !event.target) return;
    const link = event.target.closest("a");
    if (link && (event.metaKey || event.ctrlKey)) {
      const href = link.getAttribute("href");
      if (href && /^https?:/i.test(href)) {
        event.preventDefault();
        dom.open(href, "_blank", "noopener,noreferrer");
      }
      return;
    }
    const item = event.target.closest('li[data-item-type="task"]');
    if (!item || event.clientX >= item.getBoundingClientRect().left) return;
    event.preventDefault();
    const view = editor.action((ctx) => ctx.get(editorViewCtx));
    const $pos = view.state.doc.resolve(view.posAtDOM(item as never, 0));
    for (let depth = $pos.depth; depth > 0; depth--) {
      const node = $pos.node(depth);
      if (node.type.name === "list_item" && node.attrs.checked != null) {
        view.dispatch(view.state.tr.setNodeMarkup($pos.before(depth), undefined, { ...node.attrs, checked: !node.attrs.checked }));
        return;
      }
    }
  };
  root.addEventListener("mousedown", onMouseDown, true);

  Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, parent as never);
      ctx.set(defaultValueCtx, text);
      ctx.update(remarkStringifyOptionsCtx, (prev) => ({ ...prev, ...STRINGIFY_OPTIONS }));
      ctx.set(remarkGFMPlugin.options.key, GFM_OPTIONS);
      ctx.update(editorViewOptionsCtx, (prev) => ({
        ...prev,
        attributes: { class: "pa-doc", spellcheck: "false", "aria-label": "Artifact document editor" },
      }));
      ctx.get(listenerCtx).updated(() => {
        if (applyingHostText) return;
        clearTimeout(timer);
        timer = setTimeout(emit, EMIT_DELAY_MS);
      });
    })
    .use(commonmark)
    .use(gfm)
    .use(history)
    .use(listener)
    .use(clipboard)
    .create()
    .then((created) => {
      if (destroyed) {
        void created.destroy();
        return;
      }
      editor = created;
      rebase(text);
      if (pending !== null && pending !== text) handle.setText(pending);
      pending = null;
    })
    .catch(onError);

  const handle: RichEditorHandle = {
    setText(next) {
      if (!editor) {
        pending = next;
        return;
      }
      if (next === lastText) return;
      clearTimeout(timer);
      applyingHostText = true;
      try {
        editor.action(replaceAll(next, true));
        rebase(next);
      } catch (error) {
        onError(error);
      } finally {
        applyingHostText = false;
      }
    },
    destroy() {
      destroyed = true;
      clearTimeout(timer);
      root.removeEventListener("mousedown", onMouseDown, true);
      root.classList.remove("pa-rich");
      if (editor) void editor.destroy();
      editor = null;
    },
  };
  return handle;
}
