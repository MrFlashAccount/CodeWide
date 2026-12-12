import type { MarkdownDocumentBlock } from "./markdown-document-blocks";

const ITEMS_PER_SLICE = 3;
const MIN_SLICED_ITEMS = 8;

/** A timeline slice keeps the first item index for paragraph review anchors. */
export type ChatMarkdownBlock = MarkdownDocumentBlock & {
  readonly listGroup?: { readonly firstItem: number };
};

/** Bounds timeline rows independently of the shape or formatting of their items. */
export function groupChatMarkdownList(block: MarkdownDocumentBlock): ChatMarkdownBlock[] | null {
  const list = block.node;
  if (list.type !== "list" || list.children.length < MIN_SLICED_ITEMS) {
    return null;
  }
  const groups: ChatMarkdownBlock[] = [];
  for (let first = 0; first < list.children.length; first += ITEMS_PER_SLICE) {
    groups.push({
      ...block,
      key: `${block.key}/part-${String(first)}`,
      listGroup: { firstItem: first },
      node: {
        ...list,
        children: list.children.slice(first, first + ITEMS_PER_SLICE),
        start: list.ordered === true ? (list.start ?? 1) + first : list.start,
      },
    });
  }
  return groups;
}
