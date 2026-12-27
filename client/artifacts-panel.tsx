import { type PluginWorkspacePanelProps, useRpc, useTabState } from "@getpaseo/plugin/client";
import {
  copyText,
  DocumentFrame,
  Icon,
  Loading,
  Markdown,
  ScrollView,
  TextInput,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { z } from "zod";
import {
  type Artifact,
  type ArtifactFormat,
  exportRpc,
  FOLDER_OFF,
  type FolderState,
  listRpc,
  setFolderRpc,
  shareRpc,
  type TextFormat,
} from "../shared/contracts";
import { formatIcon } from "./format-icon";
import { ArtifactPdfView } from "./pdf";
import { consumeRequest, useChangeTick, useRequestSeq } from "./store";
import { type Segment, splitTasks, toggleTask } from "./tasks";
import { type ArtifactDoc, useArtifactDoc } from "./use-artifact-doc";
import {
  createHtmlUrl,
  mountEditor,
  mountRichEditor,
  revokeUrl,
  type RichEditorHandle,
  type SourceEditorHandle,
} from "./web";

type Theme = PluginWorkspacePanelProps["theme"];
type View_ = "preview" | "source" | "split";

const tabStateSchema = z.object({
  /** Artifacts opened in this panel, in tab order. Paths are relative to the artifact folder. */
  open: z.array(z.string()),
  active: z.string().nullable(),
  view: z.enum(["preview", "source", "split"]),
});
type TabState = z.infer<typeof tabStateSchema>;
const defaultTabState: TabState = { open: [], active: null, view: "preview" };

function withOpened(state: TabState, path: string): TabState {
  return {
    ...state,
    open: state.open.includes(path) ? state.open : [...state.open, path],
    active: path,
  };
}

function withClosed(state: TabState, path: string): TabState {
  const index = state.open.indexOf(path);
  if (index < 0) return state;
  const open = state.open.filter((p) => p !== path);
  const active =
    state.active === path ? (open[Math.min(index, open.length - 1)] ?? null) : state.active;
  return { ...state, open, active };
}

function timeAgo(ms: number): string {
  const minutes = Math.floor((Date.now() - ms) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const date = new Date(ms);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

function makeStyles(theme: Theme, compact: boolean) {
  const c = theme.colors;
  return {
    panel: { flex: 1, minHeight: 0, backgroundColor: c.surface0 },
    bar: {
      flexDirection: "row" as const,
      flexWrap: "wrap" as const,
      alignItems: "center" as const,
      gap: 8,
      paddingHorizontal: compact ? 12 : 16,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
    },
    spacer: { flex: 1 },
    /** One row: folder, open artifacts, Open, and the view switch. */
    header: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 8,
      paddingHorizontal: compact ? 12 : 16,
      paddingVertical: 6,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
    },
    folderButton: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 4,
      flexShrink: 0,
    },
    folderText: { maxWidth: compact ? 90 : 160 },
    headerDivider: { width: 1, height: 16, backgroundColor: c.border },
    /** Takes the free space; tabs that do not fit scroll sideways instead of adding a row. */
    tabScroll: { flex: 1, minWidth: 0 },
    tabScrollContent: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6 },
    muted: { color: c.foregroundMuted, fontSize: 12 },
    text: { color: c.foreground },
    button: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
      backgroundColor: c.surface1,
    },
    buttonText: { color: c.foreground, fontSize: 12 },
    primary: { backgroundColor: c.accent },
    primaryText: { color: c.accentForeground },
    chip: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      maxWidth: 240,
      borderRadius: 12,
      backgroundColor: c.surface1,
    },
    chipLabel: { flexShrink: 1, paddingLeft: 10, paddingRight: 4, paddingVertical: 4 },
    chipClose: { paddingLeft: 2, paddingRight: 8, paddingVertical: 4 },
    chipSelected: { backgroundColor: c.accent },
    pickerRow: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 10,
      paddingHorizontal: compact ? 12 : 16,
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
    },
    pickerTexts: { flex: 1, minWidth: 0 },
    pickerHeader: { paddingHorizontal: compact ? 12 : 16, paddingTop: 16, paddingBottom: 8 },
    chipText: { color: c.foreground, fontSize: 12 },
    chipTextSelected: { color: c.accentForeground, fontSize: 12 },
    segment: { flexDirection: "row" as const, borderRadius: 6, backgroundColor: c.surface1, padding: 2 },
    segmentItem: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 4 },
    segmentSelected: { backgroundColor: c.surface2 },
    banner: {
      flexDirection: "row" as const,
      alignItems: "center" as const,
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 8,
      backgroundColor: c.surface1,
      borderBottomWidth: 1,
      borderBottomColor: c.border,
    },
    bannerText: { flex: 1, color: c.foreground },
    link: { color: c.accent },
    error: { color: c.statusDanger, paddingHorizontal: 16, paddingVertical: 8 },
    body: { flex: 1, minHeight: 0, flexDirection: "row" as const },
    pane: { flex: 1, minHeight: 0, minWidth: 0 },
    divider: { width: 1, backgroundColor: c.border },
    preview: { padding: compact ? 16 : 24 },
    taskRow: { flexDirection: "row" as const, alignItems: "center" as const, gap: 8, marginVertical: 2 },
    checkbox: {
      width: 16,
      height: 16,
      borderRadius: 4,
      borderWidth: 1.5,
      borderColor: c.foregroundMuted,
      alignItems: "center" as const,
      justifyContent: "center" as const,
    },
    checkboxChecked: { backgroundColor: c.accent, borderColor: c.accent },
    taskLabel: { flex: 1, minWidth: 0 },
    taskDone: { opacity: 0.6 },
    empty: { flex: 1, padding: compact ? 16 : 24, gap: 12, justifyContent: "center" as const },
    title: { color: c.foreground, fontSize: 16, fontWeight: "600" as const },
    input: {
      color: c.foreground,
      backgroundColor: c.surface1,
      borderColor: c.border,
      borderWidth: 1,
      borderRadius: 6,
      paddingHorizontal: 10,
      paddingVertical: 6,
      minWidth: 220,
    },
    row: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 8, alignItems: "center" as const },
    sourceText: { color: c.foreground, padding: 16, fontFamily: "monospace" },
  };
}
type Styles = ReturnType<typeof makeStyles>;

function Button(props: {
  styles: Styles;
  theme: Theme;
  label: string;
  icon?: string;
  primary?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { styles, theme, primary } = props;
  const color = primary ? theme.colors.accentForeground : theme.colors.foreground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      disabled={props.disabled}
      onPress={props.onPress}
      style={[styles.button, primary ? styles.primary : null, props.disabled ? { opacity: 0.5 } : null]}
    >
      {props.icon ? <Icon name={props.icon} size={14} color={color} /> : null}
      <Text style={[styles.buttonText, primary ? styles.primaryText : null]}>{props.label}</Text>
    </Pressable>
  );
}

/** Asks for the workspace's folder, or offers to turn artifacts back on. */
function FolderSetup(props: {
  styles: Styles;
  theme: Theme;
  state: FolderState;
  onSave: (folder: string | null) => void;
  onCancel?: () => void;
  saving: boolean;
}) {
  const { styles, theme, state } = props;
  const [value, setValue] = useState(state.status === "on" ? state.folder : "artifacts");
  return (
    <View style={styles.empty}>
      <Text style={styles.title}>
        {state.status === "off"
          ? "Artifacts are off for this workspace"
          : state.status === "on"
            ? "Change the artifact folder"
            : "Where should this workspace keep artifacts?"}
      </Text>
      <Text style={styles.muted}>
        A path relative to the workspace, or an absolute path. Agents write Markdown and HTML
        artifacts there, and they open in this panel. PDFs placed there open read-only.
      </Text>
      <View style={styles.row}>
        <TextInput
          value={value}
          onChangeText={setValue}
          placeholder="artifacts"
          placeholderTextColor={theme.colors.foregroundMuted}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
          accessibilityLabel="Artifact folder"
        />
        <Button
          styles={styles}
          theme={theme}
          primary
          label="Use this folder"
          disabled={props.saving || value.trim() === "" || value.trim().toLowerCase() === FOLDER_OFF}
          onPress={() => props.onSave(value.trim())}
        />
        {state.status !== "off" ? (
          <Button
            styles={styles}
            theme={theme}
            label="Turn off for this workspace"
            disabled={props.saving}
            onPress={() => props.onSave(FOLDER_OFF)}
          />
        ) : null}
        {props.onCancel ? (
          <Button styles={styles} theme={theme} label="Cancel" onPress={props.onCancel} />
        ) : null}
      </View>
    </View>
  );
}

function SourceEditor({ doc, format, theme }: { doc: ArtifactDoc; format: TextFormat; theme: Theme }) {
  const parent = useRef<View>(null);
  const editor = useRef<SourceEditorHandle | null>(null);
  const editRef = useRef(doc.edit);
  editRef.current = doc.edit;
  const textRef = useRef(doc.text);
  textRef.current = doc.text;

  useLayoutEffect(() => {
    editor.current = mountEditor(parent.current, textRef.current, theme, format, (next) =>
      editRef.current(next),
    );
    return () => {
      editor.current?.destroy();
      editor.current = null;
    };
  }, [theme, format]);

  useEffect(() => {
    editor.current?.setText(textRef.current);
  }, [doc.revision]);

  return <View ref={parent} style={{ flex: 1, minHeight: 0 }} />;
}

/** Native has no editor: selectable, read-only source. */
function SourceText({ doc, styles }: { doc: ArtifactDoc; styles: Styles }) {
  return (
    <ScrollView>
      <Text selectable style={styles.sourceText}>
        {doc.text}
      </Text>
    </ScrollView>
  );
}

function HtmlPreview({ html, styles }: { html: string; styles: Styles }) {
  const debounced = useDebounced(html, 300);
  const url = useMemo(() => createHtmlUrl(debounced), [debounced]);
  useEffect(() => () => (url ? revokeUrl(url) : undefined), [url]);
  if (!url) {
    return (
      <View style={styles.empty}>
        <Text style={styles.muted}>HTML preview is available in Paseo Desktop and the web app.</Text>
      </View>
    );
  }
  return <DocumentFrame url={url} />;
}

function TaskItem(props: {
  task: Extract<Segment, { type: "task" }>;
  theme: Theme;
  styles: Styles;
  onToggle: (line: number) => void;
}) {
  const { task, theme, styles } = props;
  return (
    <View style={[styles.taskRow, { paddingLeft: 4 + task.indent * 6 }]}>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: task.checked }}
        accessibilityLabel={task.label}
        hitSlop={6}
        onPress={() => props.onToggle(task.line)}
        style={[styles.checkbox, task.checked ? styles.checkboxChecked : null]}
      >
        {task.checked ? <Icon name="Check" size={12} color={theme.colors.accentForeground} /> : null}
      </Pressable>
      <View style={[styles.taskLabel, task.checked ? styles.taskDone : null]}>
        <Markdown>{task.label || " "}</Markdown>
      </View>
    </View>
  );
}

/** The read-only Markdown preview, with clickable task checkboxes. Used off the web. */
function MarkdownPreview(props: { doc: ArtifactDoc; styles: Styles; theme: Theme }) {
  const { doc, styles, theme } = props;
  const text = useDebounced(doc.text, 150);
  const segments = useMemo(() => splitTasks(text), [text]);
  // Toggle against the latest text, not the debounced one the segments came from.
  const onToggle = (line: number) => {
    const next = toggleTask(doc.text, line);
    if (next !== null) doc.replace(next);
  };
  return (
    <ScrollView contentContainerStyle={styles.preview}>
      {segments.map((segment, index) =>
        segment.type === "markdown" ? (
          <Markdown key={`m${index}`}>{segment.text}</Markdown>
        ) : (
          <TaskItem
            key={`t${segment.line}`}
            task={segment}
            theme={theme}
            styles={styles}
            onToggle={onToggle}
          />
        ),
      )}
    </ScrollView>
  );
}

const EXTERNAL_SYNC_MS = 250;

/**
 * The Markdown document as an editable page (Milkdown). Edits keep the original text of untouched
 * blocks. Falls back to the read-only preview if the editor fails.
 */
function RichPreview(props: { doc: ArtifactDoc; styles: Styles; theme: Theme }) {
  const { doc, styles, theme } = props;
  const parent = useRef<View>(null);
  const editor = useRef<RichEditorHandle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const replaceRef = useRef(doc.replace);
  replaceRef.current = doc.replace;
  const textRef = useRef(doc.text);
  textRef.current = doc.text;
  /** The last text this editor produced or was given; anything else in `doc.text` is external. */
  const known = useRef(doc.text);

  useLayoutEffect(() => {
    known.current = textRef.current;
    editor.current = mountRichEditor(
      parent.current,
      textRef.current,
      theme,
      (next) => {
        known.current = next;
        replaceRef.current(next);
      },
      (cause) => {
        console.error("[artifacts] rich editor failed:", cause);
        setError(messageOf(cause));
      },
    );
    return () => {
      editor.current?.destroy();
      editor.current = null;
    };
  }, [theme]);

  // Changes from disk or from the Source editor in Split reach the document after a short pause.
  useEffect(() => {
    if (doc.text === known.current) return;
    const timer = setTimeout(() => {
      if (textRef.current === known.current) return;
      known.current = textRef.current;
      editor.current?.setText(textRef.current);
    }, EXTERNAL_SYNC_MS);
    return () => clearTimeout(timer);
  }, [doc.text]);

  if (error) {
    return (
      <View style={styles.pane}>
        <Text style={styles.error}>The document editor failed to load ({error}). Showing a read-only preview.</Text>
        <MarkdownPreview doc={doc} styles={styles} theme={theme} />
      </View>
    );
  }
  return <View ref={parent} style={styles.pane} />;
}

function Preview(props: {
  doc: ArtifactDoc;
  format: TextFormat;
  styles: Styles;
  theme: Theme;
  editable: boolean;
}) {
  const { doc, format, styles, theme } = props;
  if (format === "html") return <HtmlPreview html={doc.text} styles={styles} />;
  if (props.editable) return <RichPreview doc={doc} styles={styles} theme={theme} />;
  return <MarkdownPreview doc={doc} styles={styles} theme={theme} />;
}

function Toolbar(props: {
  styles: Styles;
  theme: Theme;
  workspaceId: string;
  artifact: Artifact;
  /** Unused for a PDF, which has no text. */
  doc: ArtifactDoc;
  canShare: boolean;
}) {
  const { styles, theme, workspaceId, artifact, doc } = props;
  const toast = useToast();
  const exportFile = useRpc(exportRpc);
  const share = useRpc(shareRpc);
  const run = useMutation({
    mutationFn: async (action: () => Promise<string>) => action(),
    onSuccess: (message) => toast.show(message, { variant: "success" }),
    onError: (error) => toast.error(messageOf(error)),
  });
  const input = { workspaceId, path: artifact.path };
  const doExport = (as: ArtifactFormat) =>
    run.mutate(async () => `Exported ${(await exportFile({ ...input, as })).exportPath}`);
  const doShare = (action: "copyFile" | "openBrowser", as: ArtifactFormat) =>
    run.mutate(async () => (await share({ ...input, action, as })).message);
  const disabled = run.isPending;
  if (artifact.format === "pdf") {
    // Read-only: no conversions and no text to copy.
    return (
      <View style={styles.bar}>
        <Button styles={styles} theme={theme} icon="Download" label="Export .pdf"
          disabled={disabled} onPress={() => doExport("pdf")} />
        {props.canShare ? (
          <>
            <Button styles={styles} theme={theme} icon="Paperclip" label="Copy file"
              disabled={disabled} onPress={() => doShare("copyFile", "pdf")} />
            <Button styles={styles} theme={theme} icon="ExternalLink" label="Open in default app"
              disabled={disabled} onPress={() => doShare("openBrowser", "pdf")} />
          </>
        ) : null}
      </View>
    );
  }
  const isMd = artifact.format === "md";
  return (
    <View style={styles.bar}>
      <Button styles={styles} theme={theme} icon="Download" label={isMd ? "Export .md" : "Export .html"}
        disabled={disabled} onPress={() => doExport(artifact.format)} />
      {isMd ? (
        <Button styles={styles} theme={theme} icon="FileCode" label="Export .html"
          disabled={disabled} onPress={() => doExport("html")} />
      ) : null}
      {props.canShare ? (
        <>
          <Button styles={styles} theme={theme} icon="Paperclip" label={isMd ? "Copy .md file" : "Copy file"}
            disabled={disabled} onPress={() => doShare("copyFile", artifact.format)} />
          {isMd ? (
            <Button styles={styles} theme={theme} icon="Paperclip" label="Copy .html file"
              disabled={disabled} onPress={() => doShare("copyFile", "html")} />
          ) : null}
          <Button styles={styles} theme={theme} icon="Globe" label="Open in browser"
            disabled={disabled} onPress={() => doShare("openBrowser", "html")} />
        </>
      ) : null}
      <Button styles={styles} theme={theme} icon="Copy" label="Copy text"
        onPress={() =>
          void copyText(doc.text).then(
            () => toast.show("Copied the text.", { variant: "success" }),
            (error) => toast.error(messageOf(error)),
          )
        } />
    </View>
  );
}

/** Every artifact in the folder, newest first. Choosing one opens it as a tab in the panel. */
function Picker(props: {
  styles: Styles;
  theme: Theme;
  artifacts: Artifact[];
  open: readonly string[];
  folder: string;
  onPick: (path: string) => void;
  onCancel?: () => void;
}) {
  const { styles, theme, artifacts } = props;
  if (artifacts.length === 0) {
    return (
      <View style={styles.empty}>
        <Text style={styles.title}>No artifacts yet</Text>
        <Text style={styles.muted}>
          Ask an agent in this workspace for a report, document, or HTML page. It writes the file to{" "}
          {props.folder} and opens it here.
        </Text>
      </View>
    );
  }
  return (
    <ScrollView>
      <View style={[styles.pickerHeader, styles.row]}>
        <Text style={[styles.title, styles.spacer]}>Open an artifact</Text>
        {props.onCancel ? (
          <Button styles={styles} theme={theme} label="Cancel" onPress={props.onCancel} />
        ) : null}
      </View>
      {artifacts.map((a) => {
        const isOpen = props.open.includes(a.path);
        return (
          <Pressable
            key={a.path}
            accessibilityRole="button"
            accessibilityLabel={`Open ${a.title}`}
            onPress={() => props.onPick(a.path)}
            style={styles.pickerRow}
          >
            <Icon
              name={formatIcon(a.format)}
              size={18}
              color={theme.colors.foregroundMuted}
            />
            <View style={styles.pickerTexts}>
              <Text style={styles.text} numberOfLines={1}>
                {a.title}
              </Text>
              <Text style={styles.muted} numberOfLines={1}>
                {a.path} · {timeAgo(a.modifiedMs)}
              </Text>
            </View>
            {isOpen ? <Icon name="Check" size={16} color={theme.colors.accent} /> : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** The artifacts opened in this panel, each with a close button, and a button to open more. */
function OpenTabs(props: {
  styles: Styles;
  theme: Theme;
  tabs: Artifact[];
  active: string | null;
  picking: boolean;
  onSelect: (path: string) => void;
  onClose: (path: string) => void;
}) {
  const { styles, theme } = props;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.tabScroll}
      contentContainerStyle={styles.tabScrollContent}
    >
      {props.tabs.map((a) => {
        const isActive = a.path === props.active && !props.picking;
        const textStyle = isActive ? styles.chipTextSelected : styles.chipText;
        const iconColor = isActive ? theme.colors.accentForeground : theme.colors.foregroundMuted;
        return (
          <View key={a.path} style={[styles.chip, isActive ? styles.chipSelected : null]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Show ${a.title}`}
              accessibilityState={{ selected: isActive }}
              onPress={() => props.onSelect(a.path)}
              style={styles.chipLabel}
            >
              <Text style={textStyle} numberOfLines={1}>
                {a.title}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Close ${a.title}`}
              onPress={() => props.onClose(a.path)}
              style={styles.chipClose}
            >
              <Icon name="X" size={12} color={iconColor} />
            </Pressable>
          </View>
        );
      })}
    </ScrollView>
  );
}

export function ArtifactsPanel(props: PluginWorkspacePanelProps) {
  const { theme, layout, workspaceId, tab, host } = props;
  const styles = useMemo(() => makeStyles(theme, layout.compact), [theme, layout.compact]);
  const isWeb = layout.platform === "web";
  const [tabState, setTabState] = useTabState(tab, tabStateSchema, defaultTabState);
  const [editingFolder, setEditingFolder] = useState(false);
  const [picking, setPicking] = useState(false);

  const list = useRpc(listRpc);
  const setFolder = useRpc(setFolderRpc);
  const query = useQuery({
    queryKey: ["artifacts", host.id, workspaceId],
    queryFn: () => list({ workspaceId }),
  });
  const folderMutation = useMutation({
    mutationFn: (folder: string | null) => setFolder({ workspaceId, folder }),
    onSuccess: () => {
      setEditingFolder(false);
      void query.refetch();
    },
  });

  const changeTick = useChangeTick(workspaceId);
  useEffect(() => {
    if (changeTick > 0) void query.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changeTick]);

  // Take "show this artifact" requests from agents and timeline cards.
  const requestSeq = useRequestSeq(workspaceId);
  useEffect(() => {
    const path = consumeRequest(workspaceId);
    if (!path) return;
    setTabState(withOpened(tabState, path));
    setPicking(false);
    void query.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestSeq, workspaceId]);

  const artifacts = query.data?.artifacts ?? [];
  const byPath = new Map(artifacts.map((a) => [a.path, a]));
  // Files deleted on disk drop out of the tabs; they come back if the file reappears.
  const tabs = tabState.open.map((p) => byPath.get(p)).filter((a): a is Artifact => a !== undefined);
  const selected = (tabState.active && byPath.get(tabState.active)) || null;
  // A just-shown artifact can be missing until the list refreshes.
  const waitingForActive = !selected && tabState.active !== null && query.isFetching;
  const isPdf = selected?.format === "pdf";
  // PDFs are read through their own RPC as bytes; the text document stays empty for them.
  const doc = useArtifactDoc(workspaceId, selected && !isPdf ? selected.path : null, tab);

  const view: View_ = isPdf || (!isWeb && tabState.view === "split") ? "preview" : tabState.view;
  const setView = (next: View_) => setTabState({ ...tabState, view: next });
  const select = (path: string) => {
    setTabState({ ...tabState, active: path });
    setPicking(false);
  };
  const pick = (path: string) => {
    setTabState(withOpened(tabState, path));
    setPicking(false);
  };
  const close = (path: string) => setTabState(withClosed(tabState, path));
  const showPicker = picking || (!selected && !waitingForActive);

  if (query.isLoading) return <Loading />;
  if (query.error) return <Text style={styles.error}>{messageOf(query.error)}</Text>;
  const folder = query.data!.folder;

  if (folder.status !== "on" || editingFolder) {
    return (
      <View style={styles.panel}>
        <FolderSetup
          styles={styles}
          theme={theme}
          state={folder}
          saving={folderMutation.isPending}
          onSave={(value) => folderMutation.mutate(value)}
          onCancel={editingFolder ? () => setEditingFolder(false) : undefined}
        />
        {folderMutation.error ? <Text style={styles.error}>{messageOf(folderMutation.error)}</Text> : null}
      </View>
    );
  }

  const views: View_[] = isWeb && !layout.compact ? ["preview", "source", "split"] : ["preview", "source"];

  return (
    <View style={styles.panel}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Artifact folder ${folder.folder}. Change folder`}
          onPress={() => setEditingFolder(true)}
          style={styles.folderButton}
        >
          <Icon name="Folder" size={14} color={theme.colors.foregroundMuted} />
          <Text style={[styles.muted, styles.folderText]} numberOfLines={1}>
            {folder.folder}
          </Text>
          <Icon name="Pencil" size={12} color={theme.colors.foregroundMuted} />
        </Pressable>
        <View style={styles.headerDivider} />
        <OpenTabs
          styles={styles}
          theme={theme}
          tabs={tabs}
          active={selected?.path ?? null}
          picking={showPicker}
          onSelect={select}
          onClose={close}
        />
        {tabs.length > 0 ? (
          <Button
            styles={styles}
            theme={theme}
            icon="Plus"
            label="Open"
            disabled={showPicker}
            onPress={() => setPicking(true)}
          />
        ) : null}
        {selected && !showPicker && !isPdf ? (
          <View style={styles.segment}>
            {views.map((v) => (
              <Pressable
                key={v}
                accessibilityRole="button"
                accessibilityState={{ selected: view === v }}
                onPress={() => setView(v)}
                style={[styles.segmentItem, view === v ? styles.segmentSelected : null]}
              >
                <Text style={styles.buttonText}>{v[0].toUpperCase() + v.slice(1)}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>

      {selected && !showPicker ? (
        <Toolbar
          styles={styles}
          theme={theme}
          workspaceId={workspaceId}
          artifact={selected}
          doc={doc}
          canShare={isWeb}
        />
      ) : null}

      {doc.status === "conflict" ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>The file changed on disk while you were editing.</Text>
          <Pressable accessibilityRole="button" onPress={doc.reload}>
            <Text style={styles.link}>Reload</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={doc.overwrite}>
            <Text style={styles.link}>Overwrite</Text>
          </Pressable>
        </View>
      ) : null}
      {doc.status === "deleted" ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText}>The file was deleted. Your edits are kept here.</Text>
        </View>
      ) : null}
      {doc.error ? <Text style={styles.error}>{doc.error}</Text> : null}

      {showPicker ? (
        <Picker
          styles={styles}
          theme={theme}
          artifacts={artifacts}
          open={tabState.open}
          folder={folder.folder}
          onPick={pick}
          onCancel={picking && selected ? () => setPicking(false) : undefined}
        />
      ) : selected?.format === "pdf" ? (
        <View style={styles.body}>
          <View style={styles.pane}>
            <ArtifactPdfView
              key={selected.path}
              hostId={host.id}
              workspaceId={workspaceId}
              artifact={selected}
              theme={theme}
            />
          </View>
        </View>
      ) : !selected || doc.status === "loading" || doc.status === "idle" ? (
        <Loading />
      ) : (
        <View style={styles.body}>
          {view !== "preview" ? (
            <View style={styles.pane}>
              {isWeb ? (
                <SourceEditor key={selected.path} doc={doc} format={selected.format} theme={theme} />
              ) : (
                <SourceText doc={doc} styles={styles} />
              )}
            </View>
          ) : null}
          {view === "split" ? <View style={styles.divider} /> : null}
          {view !== "source" ? (
            <View style={styles.pane}>
              <Preview
                key={selected.path}
                doc={doc}
                format={selected.format}
                styles={styles}
                theme={theme}
                editable={isWeb}
              />
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
}
