import * as Clipboard from "expo-clipboard";
import { isEmbeddedLaunch, isEnabled, updateId, useUpdates } from "expo-updates";
import { Linking, Platform, Pressable, StyleSheet, View } from "react-native";

import type { AndroidReleaseUpdate } from "../../data/androidReleaseContract";
import { useEvent } from "../../react/useEvent";
import { colors, controlHitSlop, controlSize, radii, spacing, typeScale } from "../../theme";
import { AppText } from "../../ui/Typography";
import { useAppDialog } from "../../ui/AppDialog";

import { otaAvailability, otaBuildLabel } from "./settingsOta";

interface SettingsVersionProps {
  readonly buildCode?: string | undefined;
  readonly update: AndroidReleaseUpdate | null;
  readonly version: string;
}

function versionLabels(props: SettingsVersionProps): {
  readonly copyLabel: string;
  readonly label: string;
} {
  const version =
    props.buildCode === undefined
      ? `Version ${props.version}`
      : `Version ${props.version} (${props.buildCode})`;
  if (Platform.OS !== "android" || !isEnabled) {
    return { copyLabel: version, label: version };
  }
  const label = `${version} · ${otaBuildLabel(updateId, isEmbeddedLaunch)}`;
  return { copyLabel: updateId === null ? label : `${label}\nUpdate ID: ${updateId}`, label };
}

export function SettingsVersion(props: SettingsVersionProps) {
  const dialog = useAppDialog();
  const { copyLabel, label } = versionLabels(props);
  const copy = useEvent(() => {
    Clipboard.setStringAsync(copyLabel).catch((error: unknown) => {
      dialog.alert(
        "Copy failed",
        error instanceof Error ? error.message : "Could not copy version",
      );
    });
  });
  const openRelease = useEvent(() => {
    if (props.update === null) {
      return;
    }
    Linking.openURL(props.update.releaseUrl).catch((error: unknown) => {
      dialog.error("Could not open GitHub release", error);
    });
  });
  return (
    <View style={styles.container}>
      <AppText
        accessibilityActions={[{ label: "Copy version", name: "copy" }]}
        accessibilityHint="Long press to copy version"
        onAccessibilityAction={copy}
        onLongPress={copy}
        // Selectable Android text becomes focusable-in-touch-mode. ScrollView then
        // tracks this footer during sheet resizing and diagnostic layout updates.
        // Explicit copy preserves the action without creating a text-focus anchor.
        selectable={false}
        style={styles.version}
        testID="settings-version"
      >
        {label}
      </AppText>
      {Platform.OS === "android" &&
        (isEnabled ? (
          <SettingsOtaAvailability />
        ) : (
          <AppText style={styles.version}>OTA updates disabled</AppText>
        ))}
      {props.update !== null && (
        <Pressable
          accessibilityHint="Open the latest CodeWide release on GitHub"
          accessibilityLabel={`Update CodeWide to version ${props.update.latestVersion}`}
          accessibilityRole="link"
          hitSlop={controlHitSlop.compact}
          onPress={openRelease}
          style={({ pressed }) => [styles.update, pressed && styles.updatePressed]}
          testID="settings-version-update"
        >
          <AppText style={styles.updateText}>Update to {props.update.latestVersion}</AppText>
        </Pressable>
      )}
    </View>
  );
}

function SettingsOtaAvailability() {
  const state = useUpdates();
  return (
    <AppText shimmering={state.isChecking || state.isDownloading} style={styles.version}>
      {otaAvailability(state)}
    </AppText>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: "center",
    gap: spacing.xs,
    paddingBottom: spacing.sm,
    paddingTop: spacing.lg,
  },
  update: {
    alignItems: "center",
    backgroundColor: colors.accentMuted,
    borderRadius: radii.pill,
    justifyContent: "center",
    minHeight: controlSize.compact,
    paddingHorizontal: spacing.sm,
  },
  updatePressed: {
    backgroundColor: colors.surfaceHover,
  },
  updateText: {
    color: colors.text,
    ...typeScale.label,
  },
  version: {
    color: colors.textDim,
    ...typeScale.label,
    textAlign: "center",
  },
});
