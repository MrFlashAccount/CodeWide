import {
  groupChatMarkdownList as sliceTimelineList,
  type ChatMarkdownBlock,
} from "../../src/rendering/markdownListGroups";
import { markdownListEntries, type ListTextRow } from "../../src/rendering/markdownListEntries";

const maxRows = 24;
const maxDepth = 4;
const maxCharacters = 2400;

type Line = Readonly<{
  body: string;
  depth: number;
  followedByChildren: boolean;
  marker: string;
  path: string;
}>;

type StudyBlock = ChatMarkdownBlock & {
  readonly listGroup: { readonly firstItem: number; readonly lines: readonly Line[] };
};

function legacyParagraph(row: ListTextRow): string | null {
  const only = row.paragraph.children.at(0);
  return row.paragraph.children.length === 1 && only?.type === "text" && !only.value.includes("\n")
    ? only.value
    : null;
}

function studyLine(row: ListTextRow, following: ListTextRow | undefined): Line | null {
  const body = legacyParagraph(row);
  if (row.marker === "" || row.depth > maxDepth || body === null) {
    return null;
  }
  return {
    body,
    depth: row.depth,
    followedByChildren: (following?.depth ?? 0) > row.depth,
    marker: row.marker,
    path: row.path,
  };
}

function studyLines(rows: readonly ListTextRow[]): Line[] | null {
  if (rows.length > maxRows) {
    return null;
  }
  const lines: Line[] = [];
  let characters = 0;
  for (const [index, row] of rows.entries()) {
    const line = studyLine(row, rows.at(index + 1));
    if (line === null) {
      return null;
    }
    characters += line.body.length;
    if (characters > maxCharacters) {
      return null;
    }
    lines.push(line);
  }
  return lines;
}

/** The historical RecyclerView benchmark accepts bounded, plain single-paragraph list items. */
export function legacySlice(block: ChatMarkdownBlock): StudyBlock[] {
  if (block.node.type !== "list") {
    return [];
  }
  const firstItem = block.listGroup?.firstItem ?? 0;
  const entries = markdownListEntries(
    block.node,
    `${block.reviewPathPrefix}/${block.path}`,
    firstItem,
  );
  const rows: ListTextRow[] = [];
  for (const entry of entries) {
    if (entry.kind === "block") {
      return [];
    }
    rows.push(...entry.rows);
  }
  const lines = studyLines(rows);
  return lines === null ? [] : [{ ...block, listGroup: { firstItem, lines } }];
}

export function groupChatMarkdownList(block: ChatMarkdownBlock): StudyBlock[] | null {
  const groups = sliceTimelineList(block)?.map(legacySlice);
  return groups !== undefined && groups.every((group) => group.length > 0) ? groups.flat() : null;
}
