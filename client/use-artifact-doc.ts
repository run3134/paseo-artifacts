import { type PluginTab, useRpc } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { readRpc, writeRpc } from "../shared/contracts";
import { useChangeTick } from "./store";

const SAVE_DELAY_MS = 500;

export type DocStatus = "idle" | "loading" | "ready" | "conflict" | "deleted" | "error";

export interface ArtifactDoc {
  status: DocStatus;
  /** The latest text: the user's edits, or the disk when nothing is unsaved. */
  text: string;
  error: string | null;
  /** Increments when `text` was replaced from disk; the editor then takes the new text. */
  revision: number;
  /** An edit made in the editor. */
  edit(next: string): void;
  /** An edit made outside the editor, such as a checkbox in Preview; the editor takes the text. */
  replace(next: string): void;
  reload(): void;
  overwrite(): void;
}

interface State {
  status: DocStatus;
  text: string;
  error: string | null;
  revision: number;
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * Reads an artifact through the daemon, writes 500 ms after the last edit, and follows the disk
 * while nothing is unsaved. With unsaved edits, a change on disk is a conflict: Reload or Overwrite.
 */
export function useArtifactDoc(workspaceId: string, path: string | null, tab: PluginTab): ArtifactDoc {
  const read = useRpc(readRpc);
  const write = useRpc(writeRpc);
  const changeTick = useChangeTick(workspaceId);
  const [state, setState] = useState<State>({ status: "idle", text: "", error: null, revision: 0 });

  const pathRef = useRef(path);
  const base = useRef<number | null>(null);
  const text = useRef("");
  const unsaved = useRef<string | null>(null);
  const saving = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const tabRef = useRef(tab);
  tabRef.current = tab;

  const setUnsaved = useCallback((next: string | null) => {
    unsaved.current = next;
    tabRef.current.setModified(next !== null);
  }, []);

  const replaceFromDisk = useCallback((target: string, nextText: string, modifiedMs: number) => {
    if (pathRef.current !== target) return;
    base.current = modifiedMs;
    text.current = nextText;
    unsaved.current = null;
    tabRef.current.setModified(false);
    setState((s) => ({ status: "ready", text: nextText, error: null, revision: s.revision + 1 }));
  }, []);

  const load = useCallback(
    async (target: string) => {
      try {
        const result = await read({ workspaceId, path: target });
        replaceFromDisk(target, result.text, result.modifiedMs);
      } catch (cause) {
        if (pathRef.current !== target) return;
        setState((s) => ({ ...s, status: "error", error: messageOf(cause) }));
      }
    },
    [read, workspaceId, replaceFromDisk],
  );

  /** Compares the disk with what the panel holds after something in the folder changed. */
  const checkDisk = useCallback(
    async (target: string) => {
      let result;
      try {
        result = await read({ workspaceId, path: target });
      } catch {
        if (pathRef.current === target) setState((s) => ({ ...s, status: "deleted" }));
        return;
      }
      if (pathRef.current !== target || saving.current) return;
      if (result.modifiedMs === base.current) return;
      if (result.text === text.current) {
        base.current = result.modifiedMs;
        return;
      }
      if (unsaved.current !== null) setState((s) => ({ ...s, status: "conflict" }));
      else replaceFromDisk(target, result.text, result.modifiedMs);
    },
    [read, workspaceId, replaceFromDisk],
  );

  const save = useCallback(
    async (target: string, force: boolean) => {
      const next = unsaved.current;
      if (next === null) return;
      saving.current = true;
      try {
        const result = await write({
          workspaceId,
          path: target,
          text: next,
          baseModifiedMs: force ? null : base.current,
        });
        if (pathRef.current !== target) return;
        if (result.status !== "saved") {
          setState((s) => ({ ...s, status: result.status }));
          return;
        }
        base.current = result.modifiedMs;
        if (unsaved.current === next) setUnsaved(null);
        setState((s) => ({ ...s, status: "ready", error: null }));
      } catch (cause) {
        if (pathRef.current === target) setState((s) => ({ ...s, error: messageOf(cause) }));
      } finally {
        saving.current = false;
      }
    },
    [write, workspaceId, setUnsaved],
  );

  // Load on open and on switching artifacts; flush unsaved edits of the previous one.
  useEffect(() => {
    pathRef.current = path;
    base.current = null;
    text.current = "";
    if (!path) {
      setState((s) => ({ status: "idle", text: "", error: null, revision: s.revision + 1 }));
      return;
    }
    setState((s) => ({ ...s, status: "loading", error: null }));
    void load(path);
    return () => {
      clearTimeout(timer.current);
      const pending = unsaved.current;
      const pendingBase = base.current;
      if (pending !== null) {
        setUnsaved(null);
        void write({ workspaceId, path, text: pending, baseModifiedMs: pendingBase }).catch((cause) =>
          console.warn(`[artifacts] Unsaved edits to ${path} were not written: ${messageOf(cause)}`),
        );
      }
    };
  }, [path, workspaceId, load, write, setUnsaved]);

  useEffect(() => {
    if (changeTick === 0 || !pathRef.current) return;
    void checkDisk(pathRef.current);
  }, [changeTick, checkDisk]);

  const change = useCallback(
    (next: string, fromEditor: boolean) => {
      const target = pathRef.current;
      if (!target) return;
      text.current = next;
      setUnsaved(next);
      setState((s) => ({ ...s, text: next, revision: fromEditor ? s.revision : s.revision + 1 }));
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void save(target, false), SAVE_DELAY_MS);
    },
    [save, setUnsaved],
  );
  const edit = useCallback((next: string) => change(next, true), [change]);
  const replace = useCallback((next: string) => change(next, false), [change]);

  const reload = useCallback(() => {
    if (pathRef.current) void load(pathRef.current);
  }, [load]);

  const overwrite = useCallback(() => {
    if (pathRef.current) void save(pathRef.current, true);
  }, [save]);

  return { ...state, edit, replace, reload, overwrite };
}
