import { StyleSheet, View } from "react-native";
import Svg, { Line, Path } from "react-native-svg";

import { colors, radii, spacing, typeScale } from "../../theme";
import { AppText } from "../../ui/Typography";
import { decimal } from "./performanceFormat";

const PLOT_WIDTH = 240;
const PLOT_HEIGHT = 48;
const BASE_SCALE_MS = 16;
const PLOT_EDGE = 1;
const PLOT_PADDING = PLOT_EDGE + PLOT_EDGE;
const SCALE_FACTOR = 2;

type FrameTimePlotProps = { readonly times: readonly number[] };

/** Frame durations in draw order, on a millisecond axis with the newest frame at the right. */
export function FrameTimePlot(props: FrameTimePlotProps): React.JSX.Element {
  const { times } = props;
  const peak = Math.max(0, ...times);
  const ceiling = Math.max(BASE_SCALE_MS, SCALE_FACTOR ** Math.ceil(Math.log2(peak)));
  const range =
    times.length === 0 ? "Awaiting frames" : `${decimal(Math.min(...times))}–${decimal(peak)} ms`;
  const step = (PLOT_WIDTH - PLOT_PADDING) / Math.max(1, times.length - 1);
  let path = "";
  for (const [index, time] of times.entries()) {
    const x = times.length === 1 ? PLOT_WIDTH - PLOT_EDGE : PLOT_EDGE + index * step;
    const y = PLOT_EDGE + (1 - time / ceiling) * (PLOT_HEIGHT - PLOT_PADDING);
    path += `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
  }
  if (times.length === 1) {
    path += "h0.1";
  }
  return (
    <View
      accessibilityLabel={`Frame time. Last ${String(times.length)} drawn frames. ${range}.`}
      accessible
      style={styles.section}
    >
      <View style={styles.row}>
        <AppText style={styles.label}>Frame time</AppText>
        <AppText style={styles.label}>{range}</AppText>
      </View>
      <View style={styles.graph}>
        <FrameTrace path={path} />
        <TimeAxis ceiling={ceiling} />
      </View>
    </View>
  );
}

type TimeAxisProps = { readonly ceiling: number };

function TimeAxis(props: TimeAxisProps): React.JSX.Element {
  return (
    <View style={styles.axis}>
      <AppText style={styles.tick}>{props.ceiling}</AppText>
      <AppText style={styles.tick}>{props.ceiling / SCALE_FACTOR}</AppText>
      <AppText style={styles.tick}>0</AppText>
    </View>
  );
}

type TraceProps = { readonly path: string };

function FrameTrace(props: TraceProps): React.JSX.Element {
  return (
    <View style={styles.trace}>
      <Svg
        height={PLOT_HEIGHT}
        preserveAspectRatio="none"
        viewBox={`0 0 ${String(PLOT_WIDTH)} ${String(PLOT_HEIGHT)}`}
        width="100%"
      >
        <Line stroke={colors.border} x1={0} x2={PLOT_WIDTH} y1={PLOT_EDGE} y2={PLOT_EDGE} />
        <Line
          stroke={colors.border}
          strokeDasharray="2 3"
          x1={0}
          x2={PLOT_WIDTH}
          y1="50%"
          y2="50%"
        />
        <Line
          stroke={colors.border}
          x1={0}
          x2={PLOT_WIDTH}
          y1={PLOT_HEIGHT - PLOT_EDGE}
          y2={PLOT_HEIGHT - PLOT_EDGE}
        />
        <Path
          d={props.path}
          fill="none"
          stroke={colors.green}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={1.5}
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  axis: {
    alignItems: "flex-end",
    justifyContent: "space-between",
  },
  graph: {
    flexDirection: "row",
    gap: spacing.xxs,
  },
  label: {
    ...typeScale.caption,
    color: colors.textMuted,
    fontFamily: "monospace",
  },
  row: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
  },
  section: {
    backgroundColor: colors.code,
    borderRadius: radii.compact,
    gap: spacing.xxs,
    padding: spacing.compact,
  },
  tick: {
    ...typeScale.caption,
    color: colors.textDim,
    fontFamily: "monospace",
    includeFontPadding: false,
  },
  trace: {
    flex: 1,
    justifyContent: "center",
  },
});
