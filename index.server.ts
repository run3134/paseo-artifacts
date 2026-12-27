import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  eventsSubscription,
  exportRpc,
  listRpc,
  readBytesRpc,
  readRpc,
  setFolderRpc,
  settingsDefinition,
  shareRpc,
  writeRpc,
} from "./shared/contracts";
import { registerAgentIntegration } from "./server/agent";
import { ArtifactEvents } from "./server/events";
import { exportArtifact, shareArtifact } from "./server/export";
import {
  folderState,
  getWorkspace,
  listArtifacts,
  readArtifact,
  readArtifactBytes,
  requireFolder,
  resolveArtifact,
  setFolder,
  writeArtifact,
  type PaseoApi,
} from "./server/folders";

export default function contribute(server: PluginServerContext) {
  const events = new ArtifactEvents();
  const settings = server.registerSettings(settingsDefinition);

  /**
   * Resolves an artifact path to a real path inside the workspace's folder (symbolic links
   * resolved) and keeps the folder watched while clients use it.
   */
  async function locate(paseo: PaseoApi, workspaceId: string, path: string, allowMissing = false) {
    const { absolute: folder } = await requireFolder(paseo, workspaceId);
    events.watchFolder(workspaceId, folder);
    return resolveArtifact(folder, path, { allowMissing });
  }

  server.handle(eventsSubscription, (_input, { push, signal }) => {
    events.subscribe(push, signal);
  });

  server.handle(listRpc, async ({ workspaceId }, { paseo }) => {
    const folder = folderState(await getWorkspace(paseo, workspaceId));
    if (folder.status !== "on") {
      events.unwatch(workspaceId);
      return { folder, artifacts: [] };
    }
    events.watchFolder(workspaceId, folder.absolute);
    return { folder, artifacts: await listArtifacts(folder.absolute) };
  });

  server.handle(setFolderRpc, async ({ workspaceId, folder }, { paseo }) => {
    const state = await setFolder(paseo, workspaceId, folder);
    if (state.status === "on") events.watchFolder(workspaceId, state.absolute);
    else events.unwatch(workspaceId);
    events.emit({ type: "folder", workspaceId });
    return state;
  });

  server.handle(readRpc, async ({ workspaceId, path }, { paseo }) =>
    readArtifact(await locate(paseo, workspaceId, path)),
  );

  server.handle(readBytesRpc, async ({ workspaceId, path }, { paseo }) =>
    readArtifactBytes(await locate(paseo, workspaceId, path)),
  );

  server.handle(writeRpc, async ({ workspaceId, path, text, baseModifiedMs }, { paseo }) =>
    writeArtifact(await locate(paseo, workspaceId, path, true), text, baseModifiedMs),
  );

  server.handle(exportRpc, async ({ workspaceId, path, as }, { paseo }) => {
    const artifact = await locate(paseo, workspaceId, path);
    const state = await settings.read();
    const exportDir = state.status === "ready" ? state.values.exportDir : "~/Downloads";
    return { exportPath: await exportArtifact(artifact, as, exportDir) };
  });

  server.handle(shareRpc, async ({ workspaceId, path, action, as }, { paseo }) => ({
    message: await shareArtifact(await locate(paseo, workspaceId, path), action, as),
  }));

  registerAgentIntegration(server, events);

  return () => events.dispose();
}
