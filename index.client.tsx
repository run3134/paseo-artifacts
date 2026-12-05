import type { PluginClientContext } from "@getpaseo/plugin/client";
import {
  eventsSubscription,
  PANEL_ID,
  TIMELINE_KIND,
  TIMELINE_VERSION,
  timelineDataSchema,
} from "./shared/contracts";
import { ArtifactCard } from "./client/artifact-card";
import { ArtifactsPanel } from "./client/artifacts-panel";
import { SettingsScreen } from "./client/settings-screen";
import { markChanged, resetStore, setPanelOpener, showArtifact } from "./client/store";

export default function contribute(client: PluginClientContext) {
  client.addWorkspacePanel({
    id: PANEL_ID,
    title: "Artifacts",
    icon: "FileText",
    Component: ArtifactsPanel,
  });

  client.addTimelineRenderer({
    kind: TIMELINE_KIND,
    version: TIMELINE_VERSION,
    schema: timelineDataSchema,
    Component: ArtifactCard,
  });

  client.addCommandCenterItem({
    id: "open-artifacts",
    title: "Open artifacts",
    icon: "FileText",
    keywords: ["artifact", "document", "export"],
    context: "workspace",
    onSelect({ openPanel }) {
      openPanel(PANEL_ID);
    },
  });

  client.addSettingsScreen({
    id: "artifacts",
    title: "Artifact editor",
    icon: "FileText",
    Component: SettingsScreen,
  });

  setPanelOpener((workspaceId) => client.openPanel(PANEL_ID, { workspaceId }));

  // Agents' show_artifact calls open the panel; folder changes refresh it.
  const subscription = client.subscribe(eventsSubscription, {}, (event) => {
    if (event.type === "show") showArtifact(event.workspaceId, event.path);
    else markChanged(event.workspaceId);
  });

  return () => {
    subscription();
    resetStore();
  };
}
