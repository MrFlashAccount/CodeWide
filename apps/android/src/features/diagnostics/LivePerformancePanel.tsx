import { StyleSheet, View } from "react-native";

import {
  useHudFrameTimes,
  type PerformanceMetricsSnapshot,
} from "../../native/performance-metrics";
import { colors, radii, spacing, typeScale, typeTracking, typeWeight } from "../../theme";
import { AppText } from "../../ui/Typography";
import { FrameTimePlot } from "./FrameTimePlot";
import { HudHistoryBars } from "./HudHistoryBars";
import { decimal, duration, integer, percent } from "./performanceFormat";
import { useLastLongJsTask } from "./useLastLongJsTask";

type ReadingProps = { readonly label: string; readonly value: string };

function Reading(props: ReadingProps): React.JSX.Element {
  return (
    <View style={styles.reading}>
      <AppText style={styles.label}>{props.label}</AppText>
      <AppText adjustsFontSizeToFit numberOfLines={1} style={styles.number}>
        {props.value}
      </AppText>
    </View>
  );
}

type PanelProps = { readonly metrics: PerformanceMetricsSnapshot };

type CardHeadingProps = {
  readonly metric: "renderedFps" | "pssBytes";
  readonly metrics: PerformanceMetricsSnapshot;
  readonly tone: keyof typeof headingStyles;
};

function CardHeading(props: CardHeadingProps): React.JSX.Element {
  const frame = props.metric === "renderedFps";
  return (
    <View style={styles.cardHeader}>
      <AppText style={headingStyles[props.tone]}>{frame ? "FRAME" : "MEMORY"}</AppText>
      <View style={styles.history}>
        <AppText style={styles.legend}>{frame ? "FPS" : "PSS"} · 60 s</AppText>
        <HudHistoryBars metric={props.metric} points={props.metrics.recent} />
      </View>
    </View>
  );
}

function FrameCard(props: PanelProps): React.JSX.Element {
  const frameTimes = useHudFrameTimes();
  const current = props.metrics.current;
  const frame = current !== null && current.renderedFrames > 0 ? current : null;
  const late = frame !== null && frame.jankFrames > 0;
  return (
    <View style={styles.card}>
      <CardHeading metric="renderedFps" metrics={props.metrics} tone={late ? "late" : "healthy"} />
      <FrameReadings current={current} frame={frame} />
      {frameTimes !== undefined && <FrameTimePlot times={frameTimes} />}
      <FrameFooter frame={frame} />
    </View>
  );
}

type FrameFooterProps = { readonly frame: PerformanceMetricsSnapshot["current"] };

type FrameReadingsProps = FrameFooterProps & {
  readonly current: PerformanceMetricsSnapshot["current"];
};

function FrameReadings(props: FrameReadingsProps): React.JSX.Element {
  const { current, frame } = props;
  const fps = current === null ? "—" : integer(current.renderedFps);
  return (
    <View style={styles.numbers}>
      <AppText adjustsFontSizeToFit numberOfLines={1} style={fpsReadingStyle}>
        {fps}
        <AppText style={styles.unit}> fps</AppText>
      </AppText>
      <Reading label="p95 · ms" value={frame === null ? "—" : decimal(frame.p95FrameMs)} />
      <Reading label="Max · ms" value={frame === null ? "—" : decimal(frame.maxFrameMs)} />
    </View>
  );
}

function FrameFooter(props: FrameFooterProps): React.JSX.Element {
  const { frame } = props;
  const late = frame !== null && frame.jankFrames > 0;
  return (
    <View style={styles.footer}>
      <AppText style={styles.label}>
        Jank{" "}
        <AppText style={late ? styles.warn : styles.inline}>
          {frame === null ? "—" : percent(frame.jankPercent)}
        </AppText>
      </AppText>
      <AppText style={styles.label}>
        Missed ≈{" "}
        <AppText style={styles.inline}>
          {frame === null ? "—" : integer(frame.droppedFrameEstimate)}
        </AppText>
      </AppText>
    </View>
  );
}

const BYTES_PER_MIB = 1_048_576;

function memoryMiB(bytes: number | undefined): string {
  return bytes === undefined || bytes < 0 ? "—" : integer(bytes / BYTES_PER_MIB);
}

function MemoryCard(props: PanelProps): React.JSX.Element {
  const current = props.metrics.current;
  return (
    <View style={styles.card}>
      <CardHeading metric="pssBytes" metrics={props.metrics} tone="neutral" />
      <View style={styles.numbers}>
        <Reading label="PSS · MiB" value={memoryMiB(current?.pssBytes)} />
        <Reading label="RSS · MiB" value={memoryMiB(current?.rssBytes)} />
        <Reading label="CPU" value={current === null ? "—" : percent(current.cpuPercent)} />
      </View>
      {current !== null && (
        <AppText style={styles.label}>
          Memory sampled {duration(current.memorySampleAgeMs)} ago
        </AppText>
      )}
    </View>
  );
}

function JsTaskCard(): React.JSX.Element | null {
  const lastTask = useLastLongJsTask();
  if (lastTask === null) {
    return null;
  }
  return (
    <View style={taskCardStyle}>
      <AppText style={styles.heading}>JS</AppText>
      <AppText style={styles.label}>Last long task</AppText>
      <AppText style={styles.inline}>
        {lastTask === 0 ? "None observed" : `${decimal(lastTask)} ms`}
      </AppText>
    </View>
  );
}

/** Read-only frame and process gauges mounted for the lifetime of the expanded window. */
export function LivePerformancePanel(props: PanelProps): React.JSX.Element {
  return (
    <View style={styles.panel}>
      <FrameCard metrics={props.metrics} />
      <MemoryCard metrics={props.metrics} />
      <JsTaskCard />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surfaceContainerHigh,
    borderRadius: radii.small,
    gap: spacing.xs,
    paddingHorizontal: spacing.inputInset,
    paddingVertical: spacing.xs,
  },
  cardHeader: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  footer: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  fps: {
    color: colors.text,
    fontFamily: "monospace",
    ...typeScale.heading,
    fontWeight: typeWeight.semibold,
    includeFontPadding: false,
  },
  heading: {
    ...typeScale.body,
    color: colors.textMuted,
    fontFamily: "monospace",
    fontWeight: typeWeight.semibold,
    letterSpacing: typeTracking.caps,
  },
  history: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.xxs,
  },
  inline: {
    ...typeScale.caption,
    color: colors.text,
    fontFamily: "monospace",
  },
  label: {
    ...typeScale.caption,
    color: colors.textMuted,
    fontFamily: "monospace",
  },
  legend: {
    ...typeScale.caption,
    color: colors.textDim,
    fontFamily: "monospace",
  },
  number: {
    ...typeScale.body,
    color: colors.text,
    fontFamily: "monospace",
    fontWeight: typeWeight.semibold,
  },
  numbers: {
    alignItems: "center",
    flexDirection: "row",
    gap: spacing.xs,
  },
  panel: {
    gap: spacing.xxs,
    padding: spacing.xxs,
    paddingTop: 0,
  },
  reading: {
    flex: 1,
    minWidth: 0,
  },
  task: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  unit: {
    ...typeScale.label,
    color: colors.textMuted,
    fontFamily: "monospace",
  },
  warn: {
    ...typeScale.caption,
    color: colors.amber,
    fontFamily: "monospace",
  },
});

const fpsReadingStyle = { ...styles.reading, ...styles.fps };
const taskCardStyle = { ...styles.card, ...styles.task };
const headingStyles = {
  healthy: { ...styles.heading, color: colors.green },
  late: { ...styles.heading, color: colors.amber },
  neutral: styles.heading,
};
