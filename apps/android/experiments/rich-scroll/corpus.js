import { parseRichMarkdown } from "@codewide/rendering-core";

const turnCount = 48;
const longPromptPeriod = 3;
const proseVariationPeriod = 2;
const firstPassMs = 20;
const timingVariants = 7;

function row(kind, cells) {
  return { cells, kind };
}

function listMarker(list, index, part) {
  if (part > 0) {
    return "";
  }
  return list.ordered ? list.start + index + "." : "•";
}

function runs(nodes, style = "") {
  return nodes.flatMap((node) => {
    switch (node.type) {
      case "text":
        return [{ style, text: node.value }];
      case "inlineCode":
        return [{ style: "mono", text: node.value }];
      case "strong":
        return runs(node.children, "bold");
      case "emphasis":
        return runs(node.children, "italic");
      case "link":
        return runs(node.children, "link");
      default:
        throw new Error("Unhandled inline Markdown: " + node.type);
    }
  });
}

function flatten(node) {
  switch (node.type) {
    case "heading":
      return [row("heading", [runs(node.children)])];
    case "paragraph":
      return [row("prose", [runs(node.children)])];
    case "blockquote":
      return node.children.map((p) => row("quote", [runs(p.children)]));
    case "code":
      return node.value.split("\n").map((line) => row("code", [[{ style: "mono", text: line }]]));
    case "table":
      return node.children.map((r, i) =>
        row(
          i ? "table" : "tableHead",
          r.children.map((c) => runs(c.children)),
        ),
      );
    case "list":
      return node.children.flatMap((item, index) =>
        item.children.map((p, part) =>
          row("list", [[{ style: "", text: listMarker(node, index, part) }], runs(p.children)]),
        ),
      );
    default:
      throw new Error("Unhandled block Markdown: " + node.type);
  }
}

export function makeRows() {
  const rows = [];
  function message(role, source) {
    const parts = parseRichMarkdown(source, false).root.children.flatMap(flatten);
    parts.forEach((part, i) =>
      rows.push({
        first: i === 0,
        id: String(rows.length),
        last: i === parts.length - 1,
        role,
        ...part,
      }),
    );
  }
  for (let turn = 1; turn <= turnCount; turn++) {
    message(
      "user",
      "Проверь **участок " +
        turn +
        "** и сверку " +
        (turn % longPromptPeriod
          ? "с [отчётом](https://example.invalid/report)."
          : "с журналом последней поездки по северной линии."),
    );
    message(
      "assistant",
      [
        "### Результаты замера " + turn,
        "В точке **Северная** нашли расхождение. Повторный проход с `delta` подтверждает *тот же порядок*. " +
          (turn % proseVariationPeriod
            ? "Сводка и [исходные данные](https://example.invalid/source) ниже."
            : "Проверили обе ветки и время последнего обновления."),
        "- **Утро** — короткий проход\n- Вечером значение `offset` выросло на " + turn + " единиц",
        "> Для сравнения сохранили положение до начала следующего прохода.",
        "```ts\nconst offset = " +
          turn +
          ";\nconst next = offset + step;\nreturn clamp(next, 0, limit);\n```",
        "| Режим | Время | Статус |\n| --- | --- | --- |\n| Первый | " +
          (firstPassMs + (turn % timingVariants)) +
          " мс | Готов |\n| Повтор | 16 мс | Готов |",
        "1. Открыть журнал\n2. Сравнить **обе серии**",
      ].join("\n\n"),
    );
  }
  return rows;
}
