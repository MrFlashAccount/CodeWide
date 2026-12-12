import Ionicons from "@expo/vector-icons/Ionicons";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";

import { useEvent } from "../react/useEvent";
import { colors, iconSize, spacing, touchTarget, typeScale } from "../theme";
import { APP_MAX_FONT_SIZE_MULTIPLIER } from "../ui/typography-policy";
import { AppList } from "../ui/AppList";
import { AppText } from "../ui/Typography";
import { csvColumnLabel, csvDialect, readCsvPage } from "./csvDocument";

type CsvCursor = {
  readonly firstRow: number;
  readonly offset: number;
  readonly previous: CsvCursor | null;
};
const FIRST_PAGE: CsvCursor = { firstRow: 1, offset: 0, previous: null };
const COLUMNS_PER_GROUP = 24;
const ROW_NUMBER_WIDTH = 44;
const MIN_COLUMN_WIDTH = 76;
const CELL_INSETS = spacing.sm + spacing.sm + StyleSheet.hairlineWidth;
const AVERAGE_GLYPH_EM = 0.7;
const MAX_COLUMN_WIDTH = 264;

/** Read-only CSV grid shared by the document route and fullscreen attachment viewer. */
export function CsvDocumentPreview({
  source,
  truncated,
}: {
  readonly source: string;
  readonly truncated: boolean;
}): React.JSX.Element {
  const [cursor, setCursor] = useState(FIRST_PAGE);
  const dialect = csvDialect(source);
  const page = readCsvPage(source, dialect, { offset: cursor.offset, truncated });
  const previous = useEvent(() => {
    if (cursor.previous !== null) {
      setCursor(cursor.previous);
    }
  });
  const next = useEvent(() => {
    if (page.nextOffset !== null) {
      setCursor({
        firstRow: cursor.firstRow + page.rows.length,
        offset: page.nextOffset,
        previous: cursor,
      });
    }
  });
  return (
    <View style={styles.frame}>
      {page.rows.length > 0 ? (
        <CsvGrid firstRow={cursor.firstRow} page={page} />
      ) : (
        <View style={styles.empty}>
          <AppText style={styles.message}>
            {truncated ? "No complete rows in this preview." : "This CSV is empty."}
          </AppText>
        </View>
      )}
      {page.malformed && (
        <AppText style={styles.message}>Some fields have unmatched or misplaced quotes.</AppText>
      )}
      {truncated && (
        <AppText style={styles.message}>
          File preview limited to the first 2 MiB. Only complete rows are shown.
        </AppText>
      )}
      <CsvPager
        axis="rows"
        label={`Rows ${String(cursor.firstRow)}–${String(cursor.firstRow + page.rows.length - 1)}`}
        onNext={page.nextOffset === null ? null : next}
        onPrevious={cursor.previous === null ? null : previous}
      />
    </View>
  );
}

function CsvGrid({
  firstRow,
  page,
}: {
  readonly firstRow: number;
  readonly page: ReturnType<typeof readCsvPage>;
}): React.JSX.Element {
  const { fontScale } = useWindowDimensions();
  const charWidth =
    typeScale.body.fontSize * AVERAGE_GLYPH_EM * Math.min(fontScale, APP_MAX_FONT_SIZE_MULTIPLIER);
  const [selectedColumn, setSelectedColumn] = useState(0);
  const lastGroup = Math.floor((page.columnCount - 1) / COLUMNS_PER_GROUP) * COLUMNS_PER_GROUP;
  const startColumn = Math.min(selectedColumn, lastGroup);
  const endColumn = Math.min(page.columnCount, startColumn + COLUMNS_PER_GROUP);
  const columns = Array.from({ length: endColumn - startColumn }, (_, offset) => {
    const index = startColumn + offset;
    let width = MIN_COLUMN_WIDTH;
    for (const row of page.rows) {
      width = Math.max(
        width,
        Math.min(MAX_COLUMN_WIDTH, (row[index]?.length ?? 0) * charWidth + CELL_INSETS),
      );
    }
    return { index, label: csvColumnLabel(index), width };
  });
  const width = columns.reduce((sum, column) => sum + column.width, ROW_NUMBER_WIDTH);
  const previous = useEvent(() => {
    setSelectedColumn(startColumn - COLUMNS_PER_GROUP);
  });
  const next = useEvent(() => {
    setSelectedColumn(endColumn);
  });
  return (
    <View style={styles.frame}>
      <ScrollView horizontal nestedScrollEnabled style={styles.frame}>
        <CsvTable columns={columns} firstRow={firstRow} rows={page.rows} width={width} />
      </ScrollView>
      {page.columnCount > COLUMNS_PER_GROUP && (
        <CsvPager
          axis="columns"
          label={`Columns ${csvColumnLabel(startColumn)}–${csvColumnLabel(endColumn - 1)} of ${csvColumnLabel(page.columnCount - 1)}`}
          onNext={endColumn < page.columnCount ? next : null}
          onPrevious={startColumn > 0 ? previous : null}
        />
      )}
    </View>
  );
}

type CsvColumn = { readonly index: number; readonly label: string; readonly width: number };

function CsvTable({
  columns,
  firstRow,
  rows,
  width,
}: {
  readonly columns: readonly CsvColumn[];
  readonly firstRow: number;
  readonly rows: readonly (readonly string[])[];
  readonly width: number;
}): React.JSX.Element {
  return (
    <View style={{ width }}>
      <View style={styles.heading}>
        <View style={styles.gutter} />
        {columns.map((column) => (
          <AppText key={column.label} style={[styles.column, { width: column.width }]}>
            {column.label}
          </AppText>
        ))}
      </View>
      <AppList
        data={rows}
        extraData={columns}
        key={firstRow}
        keyExtractor={(_row, index) => String(firstRow + index)}
        nestedScrollEnabled
        renderItem={({ index, item }) => (
          <CsvRow cells={item} columns={columns} number={firstRow + index} />
        )}
        virtualized
      />
    </View>
  );
}

function CsvRow({
  cells,
  columns,
  number,
}: {
  readonly cells: readonly string[];
  readonly columns: readonly CsvColumn[];
  readonly number: number;
}): React.JSX.Element {
  return (
    <View style={styles.row}>
      <AppText style={[styles.column, styles.gutter]}>{String(number)}</AppText>
      {columns.map((column) => (
        <AppText key={column.label} selectable style={[styles.cell, { width: column.width }]}>
          {cells[column.index] ?? ""}
        </AppText>
      ))}
    </View>
  );
}

function CsvPager({
  axis,
  label,
  onNext,
  onPrevious,
}: {
  readonly axis: "rows" | "columns";
  readonly label: string;
  readonly onNext: (() => void) | null;
  readonly onPrevious: (() => void) | null;
}): React.JSX.Element | null {
  if (onNext === null && onPrevious === null) {
    return null;
  }
  return (
    <View style={styles.pager}>
      <Pressable
        accessibilityLabel={`Previous ${axis}`}
        accessibilityRole="button"
        disabled={onPrevious === null}
        onPress={onPrevious}
        style={styles.button}
      >
        <Ionicons
          color={onPrevious === null ? colors.textDim : colors.text}
          name="chevron-back"
          size={iconSize.action}
        />
      </Pressable>
      <AppText style={styles.range}>{label}</AppText>
      <Pressable
        accessibilityLabel={`Next ${axis}`}
        accessibilityRole="button"
        disabled={onNext === null}
        onPress={onNext}
        style={styles.button}
      >
        <Ionicons
          color={onNext === null ? colors.textDim : colors.text}
          name="chevron-forward"
          size={iconSize.action}
        />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    alignItems: "center",
    height: touchTarget,
    justifyContent: "center",
    width: touchTarget,
  },
  cell: {
    ...typeScale.body,
    borderRightColor: colors.borderSoft,
    borderRightWidth: StyleSheet.hairlineWidth,
    color: colors.text,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
  },
  column: {
    ...typeScale.label,
    color: colors.textMuted,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    textAlign: "center",
  },
  empty: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
  },
  frame: {
    flex: 1,
    minHeight: 0,
  },
  gutter: {
    backgroundColor: colors.surface,
    width: ROW_NUMBER_WIDTH,
  },
  heading: {
    backgroundColor: colors.surfaceRaised,
    flexDirection: "row",
  },
  message: {
    ...typeScale.label,
    color: colors.textMuted,
    padding: spacing.sm,
  },
  pager: {
    alignItems: "center",
    borderTopColor: colors.borderSoft,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    justifyContent: "center",
  },
  range: {
    ...typeScale.label,
    color: colors.textMuted,
    textAlign: "center",
  },
  row: {
    borderBottomColor: colors.borderSoft,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
  },
});
