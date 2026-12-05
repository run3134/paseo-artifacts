import { useSyncExternalStore } from "react";

/**
 * Client-wide state shared between the event subscription, timeline cards, and panels.
 * Workspace panels take no params, so a request to show an artifact waits here until the
 * workspace's panel consumes it.
 */
const requests = new Map<string, { path: string; seq: number }>();
const changeTicks = new Map<string, number>();
const listeners = new Set<() => void>();
let seq = 0;
let openPanel: ((workspaceId: string) => void) | null = null;

function notify() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setPanelOpener(opener: ((workspaceId: string) => void) | null) {
  openPanel = opener;
}

/** Selects `path` in the workspace's Artifacts panel and opens the panel. */
export function showArtifact(workspaceId: string, path: string) {
  requests.set(workspaceId, { path, seq: ++seq });
  notify();
  openPanel?.(workspaceId);
}

/** Takes the pending show request of a workspace, if any. */
export function consumeRequest(workspaceId: string): string | null {
  const request = requests.get(workspaceId);
  if (!request) return null;
  requests.delete(workspaceId);
  return request.path;
}

export function useRequestSeq(workspaceId: string): number {
  return useSyncExternalStore(subscribe, () => requests.get(workspaceId)?.seq ?? 0);
}

export function markChanged(workspaceId: string) {
  changeTicks.set(workspaceId, (changeTicks.get(workspaceId) ?? 0) + 1);
  notify();
}

export function useChangeTick(workspaceId: string): number {
  return useSyncExternalStore(subscribe, () => changeTicks.get(workspaceId) ?? 0);
}

export function resetStore() {
  requests.clear();
  changeTicks.clear();
  listeners.clear();
  openPanel = null;
}
