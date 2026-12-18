import { useContext, type ReactElement, type ReactNode } from "react";
import type { List, RootContent } from "mdast";
import Ionicons from "@expo/vector-icons/Ionicons";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import { useEvent } from "../react/useEvent";
import { colors, iconSize, typeScale } from "../theme";
import { productFonts } from "../ui/product-fonts";
import { APP_MAX_FONT_SIZE_MULTIPLIER } from "../ui/typography-policy";
import { contentReviewTextHighlights, type ContentReviewTarget } from "./content-review";
import { useContentReview, useTextReviewAnchors } from "./ContentReviewHost";
import { markdownInlineContent } from "./markdownInlineContent";
import { markdownListEntries, type ListTextRow } from "./markdownListEntries";
import {
  MarkdownListHost as Host,
  type ListLink,
  type ListSelection,
} from "./nativeMarkdownListHost";
import { richMarkdownGeometry as geometry } from "./richMarkdownGeometry";
import { useRichMarkdownTextBreakStrategy } from "./richMarkdownLayoutPolicy";
import { InsetRichContentWidth } from "./RichContentLayout";
import { SearchHighlightQuery } from "./SearchMessageFocus";
import { useMarkdownLinkAction } from "./useMarkdownLinkAction";

type Display = {
  review: { pathPrefix: string; target: ContentReviewTarget } | null;
  textScale: number;
};
function taskGlyph(name: "checkbox" | "square-outline"): string {
  const glyph = Ionicons.glyphMap[name];
  return typeof glyph === "number" ? String.fromCodePoint(glyph) : glyph;
}

function ListGroup(props: Display & { rows: readonly ListTextRow[] }) {
  const { review, rows, textScale } = props;
  const { fontScale } = useWindowDimensions();
  const { localFiles, open } = useMarkdownLinkAction();
  const query = useContext(SearchHighlightQuery);
  const begin = useContentReview();
  const anchors = useTextReviewAnchors();
  const multiplier = Math.min(fontScale, APP_MAX_FONT_SIZE_MULTIPLIER) * textScale;
  const simpleBreaks = useRichMarkdownTextBreakStrategy() === "simple";
  const values = rows.map((row) => ({
    content: markdownInlineContent(row.paragraph.children, "list", localFiles),
    depth: row.depth,
    gap: row.gap,
    highlights:
      review === null
        ? []
        : contentReviewTextHighlights(
            anchors,
            review.target.id,
            `${review.pathPrefix}/${row.path}`,
          ),
    marker: row.marker,
  }));
  const select = useEvent(({ nativeEvent: { end, index, start } }: ListSelection) => {
    const row = rows[index],
      value = values[index];
    if (
      review === null ||
      row === undefined ||
      value === undefined ||
      start < 0 ||
      end <= start ||
      end > value.content.text.length
    ) {
      return;
    }
    begin({
      blockPath: `${review.pathPrefix}/${row.path}`,
      end,
      kind: "text",
      quote: value.content.text.slice(start, end),
      start,
      target: review.target,
    });
  });
  const link = useEvent(({ nativeEvent }: ListLink) => {
    open(nativeEvent.url);
  });
  const appearance = {
    checkedGlyph: taskGlyph("checkbox"),
    code: colors.code,
    copied: colors.green,
    font: productFonts.regular,
    fontSize: typeScale.body.fontSize * multiplier,
    gap: geometry.listRowGap,
    highlight: colors.warningContainer,
    icon: iconSize.inline,
    inset: geometry.listInset,
    lineHeight: typeScale.body.lineHeight * multiplier,
    link: colors.accent,
    multiplier,
    muted: colors.textMuted,
    simpleBreaks,
    textColor: colors.text,
    uncheckedGlyph: taskGlyph("square-outline"),
  };
  return Host === null ? null : (
    <Host
      model={{ appearance, query, review: review !== null, rows: values }}
      onListLink={link}
      onListSelection={select}
    />
  );
}

/** Text stays in bounded native groups while embedded blocks keep their own viewers. */
export function NativeMarkdownList({
  first,
  list,
  path,
  renderBlock,
  review,
  textScale,
}: Display & {
  first: number;
  list: List;
  path: string;
  renderBlock: (node: RootContent, path: string) => ReactNode;
}): ReactElement {
  return (
    <View style={styles.list}>
      {markdownListEntries(list, path, first).map((entry) => {
        if (entry.kind === "text") {
          return (
            <ListGroup
              key={entry.rows[0]?.path}
              review={review}
              rows={entry.rows}
              textScale={textScale}
            />
          );
        }
        return (
          <EmbeddedListBlock
            entry={entry}
            key={entry.path}
            renderBlock={renderBlock}
            textScale={textScale}
          />
        );
      })}
    </View>
  );
}
type EmbeddedProps = {
  entry: Extract<ReturnType<typeof markdownListEntries>[number], { kind: "block" }>;
  renderBlock: (node: RootContent, path: string) => ReactNode;
  textScale: number;
};
function EmbeddedListBlock(props: EmbeddedProps) {
  const { entry, renderBlock, textScale } = props;
  const inset = (entry.depth + 1) * geometry.listInset;
  return (
    <View style={{ marginTop: entry.gap, paddingStart: inset }}>
      {entry.marker !== "" && (
        <View style={styles.marker}>
          <ListGroup review={null} rows={entry.markerRows} textScale={textScale} />
        </View>
      )}
      <InsetRichContentWidth inset={inset}>
        {renderBlock(entry.node, entry.path)}
      </InsetRichContentWidth>
    </View>
  );
}
const styles = StyleSheet.create({
  list: {
    alignSelf: "stretch",
    minWidth: 0,
  },
  marker: {
    position: "absolute",
    start: 0,
    top: 0,
  },
});
