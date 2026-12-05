import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { access } from "node:fs/promises";
import { isAbsolute, resolve, sep } from "node:path";
import { z } from "zod";
import {
  FOLDER_OFF,
  type FolderState,
  TIMELINE_KIND,
  TIMELINE_VERSION,
  type TimelineData,
} from "../shared/contracts";
import type { ArtifactEvents } from "./events";
import {
  folderState,
  formatOf,
  getWorkspace,
  readTitle,
  requireFolder,
  resolveInFolder,
  setFolder,
  toRelative,
} from "./folders";

function inside(folder: string, path: string): boolean {
  return path === folder || path.startsWith(folder + sep);
}

function describeFolder(state: FolderState): string {
  if (state.status === "on") return `The artifact folder is now \`${state.absolute}\`.`;
  if (state.status === "off") return "Artifacts are now off for this workspace.";
  return "The artifact folder is not set.";
}

function onPrompt(absolute: string): string {
  return `## Artifacts
This workspace has an artifact folder: \`${absolute}\`. Files there open in an Artifacts panel beside the chat, where the user can preview, edit, and export them.
When you produce a standalone deliverable that the user will read, edit, or share (a report, document, plan, spec, summary, or a visual HTML page) and it is longer than about 40 lines, write it as a file in that folder with your normal file tools:
- Markdown (\`.md\`) by default. Self-contained HTML (\`.html\`, inline CSS and JS, no other local files) for visual pages.
- A short kebab-case file name, for example \`q4-revenue-report.md\`.
Then call \`show_artifact\` with its path to open it beside the chat. In chat, give a short summary instead of repeating the content.
To revise an artifact, read the file again first (the user may have edited it in the panel), edit that same file, then call \`show_artifact\` again.`;
}

const UNSET_PROMPT = `## Artifacts
Paseo can show standalone deliverables (reports, documents, plans, HTML pages) in an Artifacts panel beside the chat, but this workspace has no artifact folder yet.
Before you create your first artifact, ask the user which folder to use (suggest \`artifacts/\`), or whether they want artifacts off for this workspace. Only after the user answers, call \`set_artifact_folder\` with their answer: a path relative to the workspace, an absolute path, or \`off\`. Never call it without the user's explicit answer.
Once a folder is set, write the artifact there with your normal file tools (\`.md\` by default, self-contained \`.html\` for visual pages) and call \`show_artifact\` with its path.`;

export function registerAgentIntegration(server: PluginServerContext, events: ArtifactEvents) {
  const showArtifact = defineAgentTool({
    name: "show_artifact",
    title: "Show artifact",
    description:
      "Open a Markdown or HTML artifact in the Artifacts panel beside the chat. Write or edit the file first with your file tools; it must be inside this workspace's artifact folder.",
    input: z.object({
      path: z
        .string()
        .describe("Path of the .md or .html file: absolute, relative to the workspace, or relative to the artifact folder."),
    }),
    async execute({ path }, { agent, paseo }) {
      if (!agent.workspaceId) throw new Error("This agent is not in a workspace.");
      let folder: string;
      try {
        folder = (await requireFolder(paseo, agent.workspaceId)).absolute;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          isError: true,
          text: `${message} Ask the user which folder to use (suggest \`artifacts/\`), then call set_artifact_folder with their answer.`,
        };
      }
      const fromCwd = isAbsolute(path) ? resolve(path) : resolve(agent.cwd, path);
      const absolute = resolveInFolder(folder, inside(folder, fromCwd) ? fromCwd : path);
      try {
        await access(absolute);
      } catch {
        return { isError: true, text: `${absolute} does not exist. Write the file first.` };
      }
      const format = formatOf(absolute)!;
      const relativePath = toRelative(folder, absolute);
      const title = await readTitle(absolute, format);
      events.emit({
        type: "show",
        workspaceId: agent.workspaceId,
        path: relativePath,
        agentId: agent.id,
      });
      const data: TimelineData = { workspaceId: agent.workspaceId, path: relativePath, title, format };
      paseo.agents
        .ref(agent.id)
        .timeline.append({ type: "plugin", id: randomUUID(), kind: TIMELINE_KIND, version: TIMELINE_VERSION, data })
        .catch((error) => console.error("[artifacts] timeline append failed:", error));
      return { text: `Opened "${title}" (${relativePath}) in the Artifacts panel.` };
    },
  });

  const setArtifactFolder = defineAgentTool({
    name: "set_artifact_folder",
    title: "Set artifact folder",
    description:
      "Set where this workspace keeps artifacts. Call it only with the user's explicit answer: a folder path (relative to the workspace or absolute), or 'off' to turn artifacts off for this workspace.",
    input: z.object({
      folder: z.string().min(1).describe("Folder path, or 'off'."),
    }),
    async execute({ folder }, { agent, paseo }) {
      if (!agent.workspaceId) throw new Error("This agent is not in a workspace.");
      const value = folder.trim().toLowerCase() === FOLDER_OFF ? FOLDER_OFF : folder.trim();
      const state = await setFolder(paseo, agent.workspaceId, value);
      events.emit({ type: "folder", workspaceId: agent.workspaceId });
      if (state.status === "on") events.watchFolder(agent.workspaceId, state.absolute);
      return { text: describeFolder(state) };
    },
  });

  server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    if (request.purpose !== "interactive" || request.background || !request.workspaceId) return;
    let state: FolderState;
    try {
      state = folderState(await getWorkspace(paseo, request.workspaceId));
    } catch (error) {
      console.error("[artifacts] cannot read workspace:", error);
      return;
    }
    if (state.status === "off") return;
    return {
      ...request,
      appendSystemPrompt: [
        ...(request.appendSystemPrompt ?? []),
        state.status === "on" ? onPrompt(state.absolute) : UNSET_PROMPT,
      ],
      tools: [...request.tools, showArtifact, setArtifactFolder],
    };
  });
}
