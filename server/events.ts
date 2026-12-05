import { type FSWatcher, watch } from "node:fs";
import type { ArtifactEvent } from "../shared/contracts";

type Push = (event: ArtifactEvent) => Promise<void>;

const CHANGE_DEBOUNCE_MS = 150;

/** Fans artifact events out to every subscribed client and watches artifact folders. */
export class ArtifactEvents {
  private readonly subscribers = new Set<Push>();
  private readonly watchers = new Map<string, { folder: string; watcher: FSWatcher }>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();

  subscribe(push: Push, signal: AbortSignal) {
    this.subscribers.add(push);
    signal.addEventListener("abort", () => this.subscribers.delete(push), { once: true });
  }

  emit(event: ArtifactEvent) {
    for (const push of this.subscribers) {
      push(event).catch((error) => console.error("[artifacts] push failed:", error));
    }
  }

  /** Starts watching a workspace's folder, or moves the watch when the folder changed. */
  watchFolder(workspaceId: string, folder: string) {
    const current = this.watchers.get(workspaceId);
    if (current?.folder === folder) return;
    this.unwatch(workspaceId);
    try {
      const watcher = watch(folder, { recursive: true }, () => this.changed(workspaceId));
      watcher.on("error", (error) => {
        console.error(`[artifacts] watch ${folder} failed:`, error);
        this.unwatch(workspaceId);
      });
      this.watchers.set(workspaceId, { folder, watcher });
    } catch (error) {
      console.error(`[artifacts] cannot watch ${folder}:`, error);
    }
  }

  unwatch(workspaceId: string) {
    this.watchers.get(workspaceId)?.watcher.close();
    this.watchers.delete(workspaceId);
  }

  private changed(workspaceId: string) {
    clearTimeout(this.timers.get(workspaceId));
    this.timers.set(
      workspaceId,
      setTimeout(() => {
        this.timers.delete(workspaceId);
        this.emit({ type: "changed", workspaceId });
      }, CHANGE_DEBOUNCE_MS),
    );
  }

  dispose() {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    for (const { watcher } of this.watchers.values()) watcher.close();
    this.watchers.clear();
    this.subscribers.clear();
  }
}
