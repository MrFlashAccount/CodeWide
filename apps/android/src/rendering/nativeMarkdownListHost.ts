import {
  Platform,
  requireNativeComponent,
  UIManager,
  type NativeSyntheticEvent,
  type ViewProps,
} from "react-native";
import { usePerformanceExperiment } from "../data/performance-experiments";
import type { InlineContent } from "./markdownInlineContent";
import type { ContentReviewHighlight } from "./ContentReviewHost";

export type ListSelection = NativeSyntheticEvent<{ end: number; index: number; start: number }>;
export type ListLink = NativeSyntheticEvent<{ url: string }>;
type Row = {
  content: InlineContent;
  depth: number;
  gap: number;
  highlights: readonly ContentReviewHighlight[];
  marker: string;
};
type Appearance = {
  checkedGlyph: string;
  code: string;
  copied: string;
  font: string;
  fontSize: number;
  gap: number;
  highlight: string;
  icon: number;
  inset: number;
  lineHeight: number;
  link: string;
  multiplier: number;
  muted: string;
  simpleBreaks: boolean;
  textColor: string;
  uncheckedGlyph: string;
};
type Props = ViewProps & {
  model: { appearance: Appearance; query: string; review: boolean; rows: readonly Row[] };
  onListLink: (event: ListLink) => void;
  onListSelection: (event: ListSelection) => void;
};
const name = "CodeWideRichMarkdownList";
/** Android's measured, selectable list host. Older shells use the RN list. */
export const MarkdownListHost =
  Platform.OS === "android" && UIManager.hasViewManagerConfig(name)
    ? requireNativeComponent<Props>(name)
    : null;

/** Allows long lists to occupy several independently virtualized timeline slices. */
export function useNativeListGroups(exactRowMeasurement: boolean): boolean {
  const plainText = usePerformanceExperiment("plainTextMarkdown");
  return MarkdownListHost !== null && !exactRowMeasurement && !plainText;
}
