import type { Table } from "mdast";
import { markdownInlineContent, type InlineContent } from "./markdownInlineContent";

const empty: InlineContent = { spans: [], text: "" };

/** Pads ragged Markdown rows to the same column geometry, including the header. */
export function markdownTableContent(
  table: Table,
  columns: number,
  localFiles: boolean,
): Readonly<{ alignments: readonly string[]; rows: readonly (readonly InlineContent[])[] }> {
  return {
    alignments: Array.from({ length: columns }, (_, i) => table.align?.[i] ?? "left"),
    rows: table.children.map((row, i) =>
      Array.from({ length: columns }, (_, col) => {
        const cell = row.children[col];
        return cell === undefined
          ? empty
          : markdownInlineContent(cell.children, i === 0 ? "header" : "cell", localFiles);
      }),
    ),
  };
}
