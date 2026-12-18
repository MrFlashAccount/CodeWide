import type { List, ListItem, Paragraph, PhrasingContent, RootContent } from "mdast";
import { richMarkdownGeometry as geometry } from "./richMarkdownGeometry";

type Position = Readonly<{ depth: number; gap: number; marker: string; path: string }>;
export type ListTextRow = Position & { readonly paragraph: Paragraph };
type Entry =
  | { kind: "text"; rows: ListTextRow[] }
  | (Position & { kind: "block"; markerRows: readonly ListTextRow[]; node: RootContent });
const emptyParagraph: Paragraph = { children: [], type: "paragraph" };
const rowsPerHost = 12;

function addText(entries: Entry[], row: ListTextRow) {
  const previous = entries.at(-1);
  if (previous?.kind === "text" && previous.rows.length < rowsPerHost) {
    previous.rows.push(row);
  } else {
    entries.push({ kind: "text", rows: [row] });
  }
}

function singleImage(children: readonly PhrasingContent[]): boolean {
  return children.length === 1 && children[0]?.type === "image";
}

function isText(node: RootContent): node is Paragraph {
  if (node.type !== "paragraph" || singleImage(node.children)) {
    return false;
  }
  const first = node.children[0];
  return node.children.length !== 1 || first?.type !== "link" || !singleImage(first.children);
}

function markerFor(item: ListItem, list: List, index: number): string {
  if (typeof item.checked === "boolean") {
    return item.checked ? "checked" : "unchecked";
  }
  return list.ordered === true ? `${String((list.start ?? 1) + index)}.` : "•";
}

type ListLevel = Readonly<{ depth: number; first: number; gap: number; path: string }>;

function appendChild(entries: Entry[], child: RootContent, row: Position) {
  if (child.type === "list") {
    visit(entries, child, {
      depth: row.depth + 1,
      first: 0,
      gap: geometry.listBodyGap,
      path: row.path,
    });
  } else if (isText(child)) {
    addText(entries, { ...row, paragraph: child });
  } else {
    const markerRows = row.marker === "" ? [] : [{ ...row, gap: 0, paragraph: emptyParagraph }];
    entries.push({ ...row, kind: "block", markerRows, node: child });
  }
}

function appendItem(entries: Entry[], item: ListItem, position: Position) {
  if (item.children.length === 0 || item.children[0]?.type === "list") {
    addText(entries, { ...position, paragraph: emptyParagraph });
  }
  for (const [index, child] of item.children.entries()) {
    appendChild(entries, child, {
      depth: position.depth,
      gap: index === 0 ? position.gap : geometry.listBodyGap,
      marker: index === 0 ? position.marker : "",
      path: `${position.path}-${String(index)}`,
    });
  }
}

function visit(entries: Entry[], list: List, level: ListLevel) {
  for (const [index, item] of list.children.entries()) {
    appendItem(entries, item, {
      depth: level.depth,
      gap: index === 0 ? level.gap : geometry.listGap,
      marker: markerFor(item, list, index),
      path: `${level.path}/item-${String(level.first + index)}`,
    });
  }
}

/** Preserves review addresses and list numbering across viewport slices and embedded blocks. */
export function markdownListEntries(list: List, path: string, first: number): Entry[] {
  const entries: Entry[] = [];
  visit(entries, list, { depth: 0, first, gap: 0, path });
  return entries;
}
