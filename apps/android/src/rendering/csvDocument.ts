import Papa, { type ParseError } from "papaparse";

const ROWS_PER_PAGE = 100;
const DIALECT_SAMPLE_ROWS = 10;
const COLUMN_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const BOM = "\uFEFF";
const DIALECT_SAMPLE_LENGTH = 32_768;

type CsvDialect = {
  readonly delimiter: string;
  readonly newline: "\r" | "\n" | "\r\n";
};

type CsvPage = {
  readonly columnCount: number;
  readonly malformed: boolean;
  readonly nextOffset: number | null;
  readonly rows: readonly (readonly string[])[];
};

/** Detects the dialect once so later pages keep the file's separators. */
export function csvDialect(source: string): CsvDialect {
  const { meta } = Papa.parse(source.slice(0, DIALECT_SAMPLE_LENGTH), {
    delimitersToGuess: [",", ";", "\t"],
    preview: DIALECT_SAMPLE_ROWS,
    skipEmptyLines: true,
  });
  const newline = meta.linebreak === "\r\n" || meta.linebreak === "\r" ? meta.linebreak : "\n";
  return { delimiter: meta.delimiter, newline };
}

/** A page boundary always falls between logical records, including quoted multiline fields. */
export function readCsvPage(
  source: string,
  dialect: CsvDialect,
  { offset, truncated }: { readonly offset: number; readonly truncated: boolean },
): CsvPage {
  const remaining = source.slice(offset);
  const start = offset === 0 && remaining.startsWith(BOM) ? 1 : offset;
  // Papa strips a leading BOM from each input. Preserve a literal BOM in later records.
  const input = offset > 0 && remaining.startsWith(BOM) ? BOM + remaining : remaining;
  const rows: (readonly string[])[] = [];
  let columnCount = 0;
  let nextOffset: number | null = null;
  let malformed = false;
  let cursor = start;
  Papa.parse(input, {
    ...dialect,
    // The fast path splits every line in the remaining file before yielding the first row.
    fastMode: false,
    step(result, parser) {
      const end = start + result.meta.cursor;
      // An EOF directly after a newline produces a zero-length synthetic record.
      if (
        end === cursor ||
        (truncated && end === source.length && !terminatedRecord(source, dialect, result.errors))
      ) {
        return;
      }
      if (rows.length === ROWS_PER_PAGE) {
        nextOffset = cursor;
        parser.abort();
        return;
      }
      rows.push(result.data);
      columnCount = Math.max(columnCount, result.data.length);
      malformed ||= result.errors.length > 0;
      cursor = end;
    },
  });
  return { columnCount, malformed, nextOffset, rows };
}

function terminatedRecord(
  source: string,
  dialect: CsvDialect,
  errors: readonly ParseError[],
): boolean {
  return (
    source.endsWith(dialect.newline) && !errors.some((error) => error.code === "MissingQuotes")
  );
}

/** Spreadsheet column label for a zero-based position. */
export function csvColumnLabel(index: number): string {
  let label = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / COLUMN_LETTERS.length)) {
    label = COLUMN_LETTERS.charAt((n - 1) % COLUMN_LETTERS.length) + label;
  }
  return label;
}
