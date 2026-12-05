import { type PluginSurfaceProps, useSettings } from "@getpaseo/plugin/client";
import { Loading, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { settingsDefinition } from "../shared/contracts";

export function SettingsScreen({ theme, layout }: PluginSurfaceProps) {
  const settings = useSettings(settingsDefinition);
  const [exportDir, setExportDir] = useState("");
  const ready = settings.status === "ready";
  const saved = ready ? settings.values.exportDir : "";
  useEffect(() => {
    if (ready) setExportDir(saved);
  }, [ready, saved]);

  const styles = useMemo(
    () => ({
      screen: { flex: 1, gap: 12, padding: layout.compact ? 16 : 24, backgroundColor: theme.colors.surface0 },
      label: { color: theme.colors.foreground, fontWeight: "600" as const },
      hint: { color: theme.colors.foregroundMuted, fontSize: 12 },
      row: { flexDirection: "row" as const, gap: 8, alignItems: "center" as const, flexWrap: "wrap" as const },
      input: {
        color: theme.colors.foreground,
        backgroundColor: theme.colors.surface1,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 6,
        paddingHorizontal: 10,
        paddingVertical: 6,
        minWidth: 280,
      },
      button: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 6, backgroundColor: theme.colors.accent },
      buttonText: { color: theme.colors.accentForeground },
      error: { color: theme.colors.statusDanger },
    }),
    [theme, layout.compact],
  );

  if (settings.status === "loading") return <Loading />;
  if (settings.status !== "ready") return <Text style={styles.error}>{settings.error}</Text>;

  return (
    <View style={styles.screen}>
      <Text style={styles.label}>Export folder</Text>
      <Text style={styles.hint}>
        Where Export writes .md and .html files on the daemon machine. ~ is your home folder.
        Existing files are never overwritten.
      </Text>
      <View style={styles.row}>
        <TextInput
          value={exportDir}
          onChangeText={setExportDir}
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
          accessibilityLabel="Export folder"
        />
        <Pressable
          accessibilityRole="button"
          disabled={settings.saving || exportDir.trim() === "" || exportDir.trim() === saved}
          onPress={() => void settings.save({ exportDir: exportDir.trim() }, settings.revision)}
          style={styles.button}
        >
          <Text style={styles.buttonText}>{settings.saving ? "Saving…" : "Save"}</Text>
        </Pressable>
      </View>
      {settings.saveError ? <Text style={styles.error}>{settings.saveError}</Text> : null}
    </View>
  );
}
