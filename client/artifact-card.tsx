import type { PluginTimelineItemProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useMemo } from "react";
import { Pressable, Text, View } from "react-native";
import type { TimelineData } from "../shared/contracts";
import { formatIcon } from "./format-icon";
import { showArtifact } from "./store";

/** The row an agent's `show_artifact` call leaves in the timeline. Pressing it opens the artifact. */
export function ArtifactCard({ item, theme }: PluginTimelineItemProps<TimelineData>) {
  const { workspaceId, path, title, format } = item.data;
  const styles = useMemo(
    () => ({
      card: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 12,
        alignSelf: "flex-start" as const,
        maxWidth: 520,
        marginVertical: 4,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      },
      texts: { flexShrink: 1 },
      title: { color: theme.colors.foreground, fontWeight: "600" as const },
      path: { color: theme.colors.foregroundMuted, fontSize: 12 },
      open: { color: theme.colors.accent, fontSize: 12 },
    }),
    [theme],
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open artifact ${title}`}
      onPress={() => showArtifact(workspaceId, path)}
      style={styles.card}
    >
      <Icon name={formatIcon(format)} size={20} color={theme.colors.accent} />
      <View style={styles.texts}>
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        <Text style={styles.path} numberOfLines={1}>
          {path}
        </Text>
      </View>
      <Text style={styles.open}>Open</Text>
    </Pressable>
  );
}
