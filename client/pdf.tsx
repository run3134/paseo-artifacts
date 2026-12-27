import {
  type PluginFilePanelProps,
  type PluginHostProps,
  useFileUrl,
  useRpc,
} from "@getpaseo/plugin/client";
import { DocumentFrame, Loading } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { Text, View } from "react-native";
import { type Artifact, readBytesRpc } from "../shared/contracts";
import { createBlobUrl, revokeUrl } from "./web";

type Theme = PluginHostProps["theme"];

/** Keeps a closed PDF's bytes briefly, so switching back to its tab does not read it again. */
const BYTES_CACHE_MS = 30_000;

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function Message({ theme, text, danger }: { theme: Theme; text: string; danger?: boolean }) {
  const styles = useMemo(
    () => ({
      box: {
        flex: 1,
        alignItems: "center" as const,
        justifyContent: "center" as const,
        padding: 24,
        backgroundColor: theme.colors.surface0,
      },
      text: {
        color: danger ? theme.colors.statusDanger : theme.colors.foregroundMuted,
        textAlign: "center" as const,
      },
    }),
    [theme, danger],
  );
  return (
    <View style={styles.box}>
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}

/**
 * A PDF artifact, read through the daemon and shown in the browser's PDF viewer. Reads again when
 * the file's modification time in the artifact list changes. Off the web there is no blob URL, so
 * it says where the PDF can be viewed.
 */
export function ArtifactPdfView(props: {
  hostId: string;
  workspaceId: string;
  artifact: Artifact;
  theme: Theme;
}) {
  const { hostId, workspaceId, artifact, theme } = props;
  const readBytes = useRpc(readBytesRpc);
  const query = useQuery({
    queryKey: ["artifact-bytes", hostId, workspaceId, artifact.path, artifact.modifiedMs],
    queryFn: () => readBytes({ workspaceId, path: artifact.path }),
    gcTime: BYTES_CACHE_MS,
  });
  const url = useMemo(
    () => (query.data ? createBlobUrl(query.data, "application/pdf") : null),
    [query.data],
  );
  useEffect(() => () => (url ? revokeUrl(url) : undefined), [url]);

  if (query.error) return <Message theme={theme} text={messageOf(query.error)} danger />;
  if (!query.data) return <Loading />;
  if (!url) {
    return (
      <Message
        theme={theme}
        text="PDF preview is available in Paseo Desktop and the web app. You can also open the PDF from Files."
      />
    );
  }
  return <DocumentFrame url={url} testID="artifact-pdf" />;
}

/** Shows any .pdf opened from Files. Paseo supplies the URL on every platform. */
export function PdfFilePanel({ file, theme }: PluginFilePanelProps) {
  const url = useFileUrl(file);
  if (url.status === "loading") return <Loading />;
  if (url.status === "error") return <Message theme={theme} text={url.error.message} danger />;
  return <DocumentFrame url={url.url} testID="artifacts-pdf-file" />;
}
