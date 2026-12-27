import { defineRpc, defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/** Workspace metadata key holding the artifact folder: a path, "off", or absent (not set yet). */
export const FOLDER_KEY = "artifacts.folder";
export const FOLDER_OFF = "off";
export const PANEL_ID = "artifacts";
export const TIMELINE_KIND = "artifact";
export const TIMELINE_VERSION = 1;

/** Markdown and HTML are editable text; PDF is shown read-only. */
export const formatSchema = z.enum(["md", "html", "pdf"]);
export type ArtifactFormat = z.infer<typeof formatSchema>;
export type TextFormat = Exclude<ArtifactFormat, "pdf">;

/** PDFs larger than this are not sent to the panel; open them in the default app instead. */
export const MAX_PDF_BYTES = 90 * 1024 * 1024;

export const artifactSchema = z.object({
  /** Path relative to the artifact folder, with "/" separators. */
  path: z.string(),
  title: z.string(),
  format: formatSchema,
  modifiedMs: z.number(),
  size: z.number(),
});
export type Artifact = z.infer<typeof artifactSchema>;

export const folderStateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("unset") }),
  z.object({ status: z.literal("off") }),
  z.object({ status: z.literal("on"), folder: z.string(), absolute: z.string() }),
]);
export type FolderState = z.infer<typeof folderStateSchema>;

const workspaceInput = z.object({ workspaceId: z.string() });
const artifactInput = workspaceInput.extend({ path: z.string() });

export const listRpc = defineRpc({
  name: "artifacts.list",
  input: workspaceInput,
  output: z.object({ folder: folderStateSchema, artifacts: z.array(artifactSchema) }),
});

export const setFolderRpc = defineRpc({
  name: "artifacts.set-folder",
  /** A path (relative to the workspace or absolute), "off", or null to forget the choice. */
  input: workspaceInput.extend({ folder: z.string().nullable() }),
  output: folderStateSchema,
});

/** Reads a Markdown or HTML artifact as text. */
export const readRpc = defineRpc({
  name: "artifacts.read",
  input: artifactInput,
  output: z.object({ text: z.string(), modifiedMs: z.number() }),
});

/** Reads a PDF artifact's bytes, sent as binary. */
export const readBytesRpc = defineRpc({
  name: "artifacts.read-bytes",
  input: artifactInput,
  output: z.instanceof(Uint8Array),
});

/** Writes a Markdown or HTML artifact. PDFs are read-only. */
export const writeRpc = defineRpc({
  name: "artifacts.write",
  /** `baseModifiedMs` is the version the edit started from; null writes regardless. */
  input: artifactInput.extend({ text: z.string(), baseModifiedMs: z.number().nullable() }),
  output: z.discriminatedUnion("status", [
    z.object({ status: z.literal("saved"), modifiedMs: z.number() }),
    z.object({ status: z.literal("conflict") }),
    z.object({ status: z.literal("deleted") }),
  ]),
});

export const exportRpc = defineRpc({
  name: "artifacts.export",
  input: artifactInput.extend({ as: formatSchema }),
  output: z.object({ exportPath: z.string() }),
});

export const shareActionSchema = z.enum(["copyFile", "openBrowser"]);
export const shareRpc = defineRpc({
  name: "artifacts.share",
  input: artifactInput.extend({ action: shareActionSchema, as: formatSchema }),
  output: z.object({ message: z.string() }),
});

export const artifactEventSchema = z.discriminatedUnion("type", [
  /** An agent asked to show this artifact. */
  z.object({
    type: z.literal("show"),
    workspaceId: z.string(),
    path: z.string(),
    agentId: z.string().nullable(),
  }),
  /** Something in the workspace's artifact folder changed on disk. */
  z.object({ type: z.literal("changed"), workspaceId: z.string() }),
  /** The workspace's folder setting changed. */
  z.object({ type: z.literal("folder"), workspaceId: z.string() }),
]);
export type ArtifactEvent = z.infer<typeof artifactEventSchema>;

export const eventsSubscription = defineSubscription({
  name: "artifacts.events",
  input: z.object({}),
  event: artifactEventSchema,
});

export const timelineDataSchema = z.object({
  workspaceId: z.string(),
  path: z.string(),
  title: z.string(),
  format: formatSchema,
});
export type TimelineData = z.infer<typeof timelineDataSchema>;

export const settingsDefinition = defineSettings({
  id: "artifacts",
  scope: "host",
  version: 1,
  schema: z.object({
    /** Where Export writes files. "~" is the daemon user's home. */
    exportDir: z.string().default("~/Downloads"),
  }),
});
