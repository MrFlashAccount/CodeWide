import type { Table } from "mdast";
import { useContext, type ReactElement } from "react";
import { useWindowDimensions } from "react-native";

import { useEvent } from "../react/useEvent";
import { colors, radii, typeScale } from "../theme";
import { productFonts } from "../ui/product-fonts";
import { APP_MAX_FONT_SIZE_MULTIPLIER } from "../ui/typography-policy";
import { markdownTableContent } from "./markdownTableContent";
import { MarkdownTableHost, type TableLinkEvent } from "./nativeMarkdownTableHost";
import { useReducedMotionPreference } from "./reduced-motion-store";
import { richMarkdownGeometry } from "./richMarkdownGeometry";
import { useRichMarkdownPremeasurement } from "./richMarkdownLayoutPolicy";
import { SearchHighlightQuery } from "./SearchMessageFocus";
import { useStreamingRevealKey } from "./streaming-reveal-context";
import { useMarkdownLinkAction } from "./useMarkdownLinkAction";

type GridProps = Readonly<{
  animate: boolean;
  columns: number;
  path: string;
  table: Table;
  textScale: number;
  width: number;
}>;

type NativeProps = GridProps & { readonly children: ReactElement };
type MeasuredProps = GridProps & { readonly host: NonNullable<typeof MarkdownTableHost> };

/** Uses the shared Android table host wherever Markdown is rendered. */
export function NativeMarkdownTable(props: NativeProps): ReactElement {
  return MarkdownTableHost === null ? (
    props.children
  ) : (
    <MeasuredGrid {...props} host={MarkdownTableHost} />
  );
}

function MeasuredGrid(props: MeasuredProps): ReactElement {
  const { animate, columns, host: Host, path, table, textScale, width } = props;
  const { fontScale, scale } = useWindowDimensions();
  const { localFiles, open } = useMarkdownLinkAction();
  const query = useContext(SearchHighlightQuery);
  const reduceMotion = useReducedMotionPreference();
  const stream = useStreamingRevealKey();
  const policy = useRichMarkdownPremeasurement();
  const multiplier = Math.min(fontScale, APP_MAX_FONT_SIZE_MULTIPLIER) * textScale;
  const grid = markdownTableContent(table, columns, localFiles);
  const appearance = {
    border: colors.border,
    borderWidth: richMarkdownGeometry.tableBorderWidth,
    code: colors.code,
    copied: colors.green,
    font: productFonts.medium,
    fontSize: typeScale.label.fontSize * multiplier,
    headerColor: colors.surfaceHover,
    headerFont: productFonts.semibold,
    highlight: colors.warningContainer,
    lineHeight: typeScale.label.lineHeight * multiplier,
    link: colors.accent,
    multiplier,
    muted: colors.textMuted,
    paddingX: richMarkdownGeometry.tableCellPaddingHorizontal,
    paddingY: richMarkdownGeometry.tableCellPaddingVertical,
    radius: radii.small,
    ruleColor: colors.borderSoft,
    simpleBreaks: policy !== null,
    stroke: richMarkdownGeometry.tableRowBorderWidth,
    textColor: colors.text,
  };
  const link = useEvent(({ nativeEvent }: TableLinkEvent) => {
    open(nativeEvent.url);
  });
  return (
    <Host
      model={{ appearance, density: scale, grid, width }}
      onTableLink={link}
      query={query}
      reveal={animate && !reduceMotion ? `${stream ?? "static"}:${path}` : ""}
    />
  );
}
