import Svg, { Line, Path } from "react-native-svg";
import type { PerformanceMetricPoint } from "../../native/performance-metrics";
import { colors } from "../../theme";

const WIDTH = 100;
const HEIGHT = 12;
const WINDOW_MS = 60_000;
const BAR_COUNT = 25;
const HALF = 0.5;
const BAR_WIDTH = WIDTH / BAR_COUNT;

type Props = {
  readonly metric: "renderedFps" | "pssBytes";
  readonly points: readonly PerformanceMetricPoint[];
};

/** A minute of native samples. Each bar shows the highest value in its time bucket. */
export function HudHistoryBars(props: Props): React.JSX.Element {
  const { metric, points } = props;
  const buckets = new Float64Array(BAR_COUNT);
  const end = points.at(-1)?.sampledAtMs ?? 0;
  let peak = 0;
  for (const point of points) {
    const age = end - point.sampledAtMs;
    if (age < 0 || age >= WINDOW_MS) {
      continue;
    }
    const index = BAR_COUNT - 1 - Math.floor((age / WINDOW_MS) * BAR_COUNT);
    const value = point[metric];
    buckets[index] = Math.max(buckets[index] ?? 0, value);
    peak = Math.max(peak, value);
  }
  const path = barsPath(buckets, peak);
  return (
    <Svg accessible={false} height={HEIGHT} width={WIDTH}>
      <Line
        stroke={colors.menuHighlight}
        strokeDasharray="2 2"
        x1={0}
        x2={WIDTH}
        y1={HEIGHT - 1}
        y2={HEIGHT - 1}
      />
      <Path d={path} fill="none" stroke={colors.green} strokeWidth={BAR_WIDTH - 1} />
    </Svg>
  );
}

function barsPath(buckets: Float64Array, peak: number): string {
  let path = "";
  for (const [index, value] of buckets.entries()) {
    if (value > 0) {
      const x = (index + HALF) * BAR_WIDTH;
      const y = HEIGHT - (value / peak) * (HEIGHT - 1);
      path += `M${String(x)} ${String(HEIGHT)}V${y.toFixed(1)}`;
    }
  }
  return path;
}
