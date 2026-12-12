import type { PhrasingContent } from "mdast";

import { productFonts } from "../ui/product-fonts";
import { nativeInlineRuns, type RichMarkdownInlineRun } from "./richMarkdownGeometry";
import { markdownLinkKind } from "./markdownLinkKind";

type Action = { readonly kind: "copy" | "link"; readonly value: string } | null;
type Span = Readonly<{
  action: Action;
  end: number;
  font: string;
  italic: boolean;
  size: number;
  start: number;
  strike: boolean;
  tone: string;
}>;

export type InlineContent = Readonly<{ spans: readonly Span[]; text: string }>;

function actionFor(run: RichMarkdownInlineRun, localFiles: boolean): Action {
  const { interaction } = run.presentation;
  if (interaction?.kind === "link") {
    return markdownLinkKind(interaction.url, localFiles) === null
      ? null
      : { kind: "link", value: interaction.url };
  }
  return interaction;
}

type CellBuilder = { spans: Span[]; text: string };

function appendRun(cell: CellBuilder, run: RichMarkdownInlineRun, localFiles: boolean): void {
  const { flow, presentation } = run;
  const action = actionFor(run, localFiles);
  const inactive = presentation.interaction?.kind === "link" && action === null;
  const start = cell.text.length;
  cell.text += flow.text;
  cell.spans.push({
    action,
    end: cell.text.length,
    font: typeof flow.style.fontFamily === "string" ? flow.style.fontFamily : productFonts.medium,
    italic: flow.style.fontStyle === "italic",
    size: flow.style.fontSize,
    start,
    strike: presentation.decoration === "line-through",
    tone: inactive ? "secondary" : presentation.tone,
  });
}

/** Projects selectable Markdown text and UTF-16 style ranges for Android. */
export function markdownInlineContent(
  nodes: readonly PhrasingContent[],
  role: "list" | "cell" | "header",
  localFiles: boolean,
): InlineContent {
  const single = nodes[0];
  if (nodes.length === 1 && single?.type === "text") {
    return { spans: [], text: single.value };
  }
  const result: CellBuilder = { spans: [], text: "" };
  for (const [line, runs] of nativeInlineRuns(nodes, role, localFiles).entries()) {
    if (line > 0) {
      result.text += "\n";
    }
    for (const run of runs) {
      appendRun(result, run, localFiles);
    }
  }
  return result;
}
