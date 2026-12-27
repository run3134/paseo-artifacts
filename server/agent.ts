import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import { z } from "zod";
import {
  FOLDER_OFF,
  type FolderState,
  TIMELINE_KIND,
  TIMELINE_VERSION,
  type TimelineData,
} from "../shared/contracts";
import type { ArtifactEvents } from "./events";
import { MissingFileError, OutsideFolderError } from "./confined";
import {
  folderState,
  getWorkspace,
  type ResolvedArtifact,
  readTitle,
  requireFolder,
  resolveArtifact,
  setFolder,
} from "./folders";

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
To revise an artifact, read the file again first (the user may have edited it in the panel), edit that same file, then call \`show_artifact\` again.
PDF files (\`.pdf\`) in the folder open read-only in the same panel. To show the user a PDF (one you generated, or one they asked to see), it must be inside the folder: copy a PDF from elsewhere into the folder with your normal tools, keeping its file name, then call \`show_artifact\` with the copy's path.`;
}

const UNSET_PROMPT = `## Artifacts
Paseo can show standalone deliverables (reports, documents, plans, HTML pages) in an Artifacts panel beside the chat, but this workspace has no artifact folder yet.
Before you create your first artifact, ask the user which folder to use (suggest \`artifacts/\`), or whether they want artifacts off for this workspace. Only after the user answers, call \`set_artifact_folder\` with their answer: a path relative to the workspace, an absolute path, or \`off\`. Never call it without the user's explicit answer.
Once a folder is set, write the artifact there with your normal file tools (\`.md\` by default, self-contained \`.html\` for visual pages) and call \`show_artifact\` with its path. PDFs can be shown the same way, read-only, after you copy them into the folder.`;

export function registerAgentIntegration(server: PluginServerContext, events: ArtifactEvents) {
  const showArtifact = defineAgentTool({
    name: "show_artifact",
    title: "Show artifact",
    description:
      "Open a Markdown, HTML, or PDF artifact in the Artifacts panel beside the chat. Write or edit the file first with your file tools (copy a PDF in); it must be inside this workspace's artifact folder. PDFs are shown read-only.",
    input: z.object({
      path: z
        .string()
        .describe("Path of the .md, .html, or .pdf file: absolute, relative to the workspace, or relative to the artifact folder."),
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
      // A relative path may be relative to the workspace or to the artifact folder.
      const candidates = isAbsolute(path) ? [resolve(path)] : [resolve(agent.cwd, path), path];
      let artifact: ResolvedArtifact | null = null;
      let failure: unknown = null;
      for (const candidate of candidates) {
        try {
          artifact = await resolveArtifact(folder, candidate);
          break;
        } catch (error) {
          if (failure === null || !(error instanceof MissingFileError)) failure = error;
        }
      }
      if (!artifact) {
        if (failure instanceof MissingFileError) {
          return {
            isError: true,
            text: `${path} does not exist in ${folder}. Write the file there first (copy a PDF into the folder).`,
          };
        }
        if (failure instanceof OutsideFolderError) {
          return {
            isError: true,
            text: `${failure.message} Copy the file into ${folder} first, then call show_artifact with the copy's path.`,
          };
        }
        return { isError: true, text: failure instanceof Error ? failure.message : String(failure) };
      }
      const { real, format, path: relativePath } = artifact;
      const title = await readTitle(real, format);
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
