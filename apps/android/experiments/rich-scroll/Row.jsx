import React from "react";
import { Text, View } from "react-native";

const inline = {
  bold: { fontWeight: "bold" },
  italic: { fontStyle: "italic" },
  link: { color: "#82c6fc", textDecorationLine: "underline" },
  mono: { color: "#eac08a", fontFamily: "monospace" },
};
const bubbleInset = 12;
const edgeInset = 8;
const paragraphInset = 4;
const quoteStripe = 4;
const assistantMargin = 36;
const userMargin = 64;
const bulletWidth = 20;
const compactFont = 14;
const headingFont = 20;
const proseFont = 16;
const fontSizes = {
  code: compactFont,
  heading: headingFont,
  table: compactFont,
  tableHead: compactFont,
};
const fills = { code: "#18212c", table: "#303e4d", tableHead: "#303e4d" };
const boldKinds = new Set(["heading", "tableHead"]);
const insetKinds = new Set(["quote", "code", "table", "tableHead"]);

function cellStyle(kind, isBullet) {
  return {
    color: "#ebeff4",
    flex: isBullet ? undefined : 1,
    fontFamily: "sans-serif",
    fontSize: fontSizes[kind] ?? proseFont,
    fontWeight: boldKinds.has(kind) ? "bold" : "normal",
    includeFontPadding: false,
    width: isBullet ? bulletWidth : undefined,
  };
}

function bubbleStyle(user, first, last) {
  const top = first ? bubbleInset : 0;
  const bottom = last ? bubbleInset : 0;
  return {
    backgroundColor: user ? "#28465d" : "#232d38",
    borderBottomLeftRadius: bottom,
    borderBottomRightRadius: bottom,
    borderTopLeftRadius: top,
    borderTopRightRadius: top,
    paddingBottom: last ? edgeInset : 0,
    paddingHorizontal: bubbleInset,
    paddingTop: first ? edgeInset : 0,
  };
}

function renderCell(cell, kind, isBullet) {
  const style = cellStyle(kind, isBullet);
  return (
    <Text
      allowFontScaling={false}
      android_hyphenationFrequency="none"
      key={cell[0].text}
      style={style}
      textBreakStrategy="simple"
    >
      {cell.map((run) => (
        <Text key={run.style + ":" + run.text} style={inline[run.style]}>
          {run.text}
        </Text>
      ))}
    </Text>
  );
}

function outerStyle(user, last) {
  return {
    marginLeft: user ? userMargin : bubbleInset,
    marginRight: user ? bubbleInset : assistantMargin,
    paddingBottom: last ? edgeInset : 0,
  };
}

function blockStyle(kind) {
  return {
    backgroundColor: fills[kind],
    borderLeftColor: "#82c6fc",
    borderLeftWidth: kind === "quote" ? quoteStripe : 0,
    flexDirection: "row",
    paddingHorizontal: insetKinds.has(kind) ? edgeInset : 0,
    paddingVertical: kind === "code" ? 0 : paragraphInset,
  };
}

export function Row(props) {
  const { item } = props;
  const { first, kind, last } = item;
  const user = item.role === "user";
  return (
    <View collapsable={false} style={outerStyle(user, last)} testID={"rich-row-" + item.id}>
      <View style={bubbleStyle(user, first, last)}>
        <View style={blockStyle(kind)}>
          {item.cells.map((cell, index) => renderCell(cell, kind, kind === "list" && index === 0))}
        </View>
      </View>
    </View>
  );
}
