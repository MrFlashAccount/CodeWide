import Ionicons from "@expo/vector-icons/Ionicons";
import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { type ComponentProps, useRef, useState, useSyncExternalStore } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";

import { serializeNavigationSpeedscopeProfile } from "../data/navigation-speedscope-profile";
import {
  armNextThreadNavigationProfile,
  getThreadNavigationProfileSnapshot,
  subscribeThreadNavigationProfiles,
  type ThreadNavigationProfile,
} from "../data/thread-navigation-metrics";
import {
  armNextNavigationHermesProfile,
  captureHermesHeapSnapshot,
  saveNavigationProfile,
  usePerformanceMetrics,
  usePerformanceMonitoringEnabled,
  type HermesHeapSnapshot,
  type SavedNavigationProfile,
} from "../native/performance-metrics";
import { LivePerformancePanel } from "../features/diagnostics/LivePerformancePanel";
import { useEvent } from "../react/useEvent";
import { colors, spacing, typeScale, typeWeight, iconSize, controlSize } from "../theme";
import { PerformanceHudWindow, type PerformanceHudMode } from "./PerformanceHudWindow";
import { useAppFullscreenOverlay } from "./AppFullscreenOverlay";
import { useAppDialog } from "./AppDialog";
import { SpeedscopeProfileViewer } from "./SpeedscopeProfileViewer";
import { AppText as Text } from "./Typography";

/** Release diagnostics mounted only while Data for geeks is enabled. */
export function NavigationPerformanceHud() {
  return usePerformanceMonitoringEnabled() ? <EnabledNavigationPerformanceHud /> : null;
}

function EnabledNavigationPerformanceHud() {
  const metrics = usePerformanceMetrics();
  const profiles = useSyncExternalStore(
    subscribeThreadNavigationProfiles,
    getThreadNavigationProfileSnapshot,
    getThreadNavigationProfileSnapshot,
  );
  const fullscreenOverlay = useAppFullscreenOverlay({
    lifecycle: null,
    scope: "navigation-performance",
  });
  const dialog = useAppDialog();
  const profileExportRunning = useRef(false);
  const [profileExport, setProfileExport] = useState<ProfileExportState>({ status: "idle" });
  const [panel, setPanel] = useState<PerformanceHudMode>("monitor");
  const toggleMonitor = useEvent(() => {
    setPanel((open) => (open === "closed" ? "monitor" : "closed"));
  });
  const toggleTools = useEvent(() => {
    setPanel((open) => (open === "tools" ? "monitor" : "tools"));
  });
  const [heapCaptureRunning, setHeapCaptureRunning] = useState(false);
  const [heapSnapshot, setHeapSnapshot] = useState<HermesHeapSnapshot | null>(null);
  const [heapError, setHeapError] = useState<string | null>(null);
  const current = metrics.current;
  const profile = profiles.active ?? profiles.last;
  const saveReport = useEvent(async () => {
    if (profile === null) {
      return;
    }
    if (profileExportRunning.current) {
      return;
    }
    profileExportRunning.current = true;
    setProfileExport({ status: "saving" });
    try {
      const saved = await saveNavigationProfile(serializeNavigationProfile(profile, current));
      setProfileExport({ artifact: saved, status: "saved" });
      setTimeout(() => {
        setProfileExport({ status: "idle" });
      }, 2000);
      profileExportRunning.current = false;
    } catch (error) {
      setProfileExport({ status: "idle" });
      profileExportRunning.current = false;
      throw error;
    }
  });
  const requestSaveReport = useEvent(() => {
    setPanel("closed");
    void saveReport().catch((error: unknown) => {
      dialog.alert(
        "Save failed",
        error instanceof Error ? error.message : "Could not save navigation profile",
      );
    });
  });
  const requestHermesProfile = useEvent(() => {
    setPanel("closed");
    void armNextNavigationHermesProfile()
      .then(() => {
        armNextThreadNavigationProfile();
      })
      .catch((error: unknown) => {
        dialog.alert(
          "Profiler unavailable",
          error instanceof Error ? error.message : "Could not arm the navigation profiler",
        );
      });
  });
  const openViewer = (title: string, fileName: string, content: string) => {
    setPanel("closed");
    fullscreenOverlay.present(
      ({ close }) => (
        <SpeedscopeProfileViewer
          content={content}
          fileName={fileName}
          onClose={close}
          title={title}
        />
      ),
      { dismissOnScopeUnmount: false },
    );
  };
  const hermesProfile = profile?.frames?.hermesProfile?.content ?? null;
  const captureHeap = async () => {
    if (heapCaptureRunning) {
      return;
    }
    setHeapCaptureRunning(true);
    setHeapSnapshot(null);
    setHeapError(null);
    try {
      setHeapSnapshot(await captureHermesHeapSnapshot());
    } catch (error) {
      setHeapError(error instanceof Error ? error.message : "Could not capture the Hermes heap");
    }
    setHeapCaptureRunning(false);
  };
  const heapSubtitle = heapCaptureRunning
    ? "Running full GC and writing retained object graph…"
    : heapSnapshot !== null
      ? `Saved ${bytes(heapSnapshot.sizeBytes)} · attach from the chat composer`
      : (heapError ?? "Full retained object graph · saves to Downloads/CodeWide");

  return (
    <PerformanceHudWindow
      fps={current === null ? "—" : integer(current.renderedFps)}
      mode={panel}
      onSave={requestSaveReport}
      onToggleMonitor={toggleMonitor}
      onToggleTools={toggleTools}
      profiling={profile?.status === "active"}
      savedLocation={profileExport.status === "saved" ? profileExport.artifact.location : null}
    >
      {panel === "monitor" && <LivePerformancePanel metrics={metrics} />}
      {panel === "tools" && (
        <View style={styles.menu} testID="navigation-performance-menu">
          {profile === null ? (
            <Text style={styles.menuEmpty}>
              A completed navigation profile has not been captured yet.
            </Text>
          ) : (
            <>
              <MenuAction
                icon="git-compare-outline"
                onPress={() => {
                  openViewer(
                    "Navigation timeline",
                    `${profile.id}.speedscope.json`,
                    serializeNavigationSpeedscopeProfile(profile),
                  );
                }}
                subtitle={`${String(profile.stages.length)} stages · ${String(profile.measures.length)} measures · ${String(profile.visualEvents.length)} UI events`}
                title="Navigation timeline"
              />
              {hermesProfile !== null && (
                <MenuAction
                  icon="flame-outline"
                  onPress={() => {
                    openViewer("Hermes CPU profile", `${profile.id}.cpuprofile`, hermesProfile);
                  }}
                  subtitle={`${bytes(profile.frames?.hermesProfile?.sizeBytes ?? 0)} · sampled stacks`}
                  title="Hermes CPU profile"
                />
              )}
            </>
          )}
          <MenuAction
            icon="flame-outline"
            onPress={requestHermesProfile}
            subtitle="Samples JavaScript only during the next chat switch"
            title="Profile next navigation"
          />
          <MenuAction
            busy={heapCaptureRunning}
            disabled={heapCaptureRunning}
            icon="layers-outline"
            onPress={() => void captureHeap()}
            subtitle={heapSubtitle}
            title="Hermes heap snapshot"
          />
          {profile !== null && (
            <MenuAction
              busy={profileExport.status === "saving"}
              disabled={profileExport.status === "saving"}
              icon="download-outline"
              onPress={requestSaveReport}
              subtitle="Full JSON · Downloads/CodeWide"
              title="Save full JSON"
            />
          )}
        </View>
      )}
    </PerformanceHudWindow>
  );
}

type ProfileExportState =
  | { status: "idle" }
  | { status: "saving" }
  | { artifact: SavedNavigationProfile; status: "saved" };

function MenuAction({
  busy = false,
  disabled = false,
  icon,
  onPress,
  subtitle,
  title,
}: {
  busy?: boolean;
  disabled?: boolean;
  icon: ComponentProps<typeof Ionicons>["name"];
  onPress: () => void;
  subtitle: string;
  title: string;
}) {
  return (
    <Pressable
      accessibilityLabel={title}
      accessibilityRole="button"
      accessibilityState={{ busy, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.menuAction,
        disabled && styles.menuActionDisabled,
        pressed && styles.menuActionPressed,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={colors.textMuted} size="small" />
      ) : (
        <Ionicons color={colors.textMuted} name={icon} size={iconSize.action} />
      )}
      <View style={styles.menuActionText}>
        <Text style={styles.menuActionTitle}>{title}</Text>
        <Text numberOfLines={1} style={styles.menuActionSubtitle}>
          {subtitle}
        </Text>
      </View>
    </Pressable>
  );
}

function serializeNavigationProfile(
  profile: ThreadNavigationProfile,
  current: ReturnType<typeof usePerformanceMetrics>["current"],
): string {
  const hermes = profile.frames?.hermesProfile ?? null;
  let samplingProfile: unknown = null;
  if (hermes?.content !== null && hermes?.content !== undefined) {
    try {
      samplingProfile = JSON.parse(hermes.content);
    } catch {
      samplingProfile = hermes.content;
    }
  }
  return JSON.stringify(
    {
      app: {
        runtimeVersion: Updates.runtimeVersion ?? null,
        updateId: Updates.updateId ?? null,
        version: Constants.expoConfig?.version ?? null,
      },
      collectedAt: new Date().toISOString(),
      hermesSamplingProfile: samplingProfile,
      kind: "codewide-navigation-profile",
      nativeSample: current,
      navigation: {
        ...profile,
        frames:
          profile.frames === null
            ? null
            : {
                ...profile.frames,
                hermesProfile:
                  hermes === null
                    ? null
                    : {
                        error: hermes.error,
                        format: hermes.format,
                        included: samplingProfile !== null,
                        sizeBytes: hermes.sizeBytes,
                      },
              },
      },
      version: 2,
    },
    null,
    2,
  );
}

function integer(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

function decimal(value: number): string {
  return value.toFixed(value >= 100 ? 0 : 1);
}

function bytes(value: number): string {
  if (!Number.isFinite(value) || value < 0) {
    return "n/a";
  }
  return `${decimal(value / (1024 * 1024))} MB`;
}

const styles = StyleSheet.create({
  menu: { paddingBottom: spacing.xxs },
  menuAction: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.inputInset,
    minHeight: controlSize.touch,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs,
  },
  menuActionDisabled: { opacity: 0.68 },
  menuActionPressed: { backgroundColor: colors.surfaceHover },
  menuActionSubtitle: {
    color: colors.textMuted,
    ...typeScale.caption,
  },
  menuActionText: {
    flex: 1,
    minWidth: 0,
  },
  menuActionTitle: {
    color: colors.text,
    ...typeScale.body,
    fontWeight: typeWeight.medium,
  },
  menuEmpty: {
    color: colors.textMuted,
    ...typeScale.label,
    padding: spacing.md,
  },
});
