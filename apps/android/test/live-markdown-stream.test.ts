import { describe, expect, it } from "vitest";

import { parseRichMarkdown, projectLiveMarkdownTail } from "@codewide/rendering-core";

describe("live Markdown semantic projection", () => {
  it("publishes plain text immediately so native glyph animation owns its pacing", () => {
    expect(projectLiveMarkdownTail("Hello streaming wor")).toEqual({
      pending: "",
      visible: "Hello streaming wor",
    });
    expect(projectLiveMarkdownTail("Hello streaming word ")).toEqual({
      pending: "",
      visible: "Hello streaming word ",
    });
  });

  it("reveals a completed sentence without waiting for the stream stop event", () => {
    expect(projectLiveMarkdownTail("This fix will ship.")).toEqual({
      pending: "",
      visible: "This fix will ship.",
    });
    expect(projectLiveMarkdownTail("Is it ready?”")).toEqual({
      pending: "",
      visible: "Is it ready?”",
    });
    expect(projectLiveMarkdownTail("Still stream")).toEqual({
      pending: "",
      visible: "Still stream",
    });
  });

  it("holds unresolved inline Markdown instead of flashing its source", () => {
    expect(projectLiveMarkdownTail("Hello [long link tex")).toEqual({
      pending: "[long link tex",
      visible: "Hello ",
    });
    expect(projectLiveMarkdownTail("Hello [long link text](https://example.com)")).toEqual({
      pending: "",
      visible: "Hello [long link text](https://example.com)",
    });
    expect(projectLiveMarkdownTail("Hello [unfinished link.")).toEqual({
      pending: "[unfinished link.",
      visible: "Hello ",
    });
  });

  it("does not let unresolved references hide subsequent blocks", () => {
    expect(projectLiveMarkdownTail("[documentation][docs]\n\n")).toEqual({
      pending: "",
      visible: "[documentation][docs]\n\n",
    });
    expect(projectLiveMarkdownTail("[documentation][docs]\n\nAnother paragraph ")).toEqual({
      pending: "",
      visible: "[documentation][docs]\n\nAnother paragraph ",
    });

    const resolved = "[documentation][docs]\n\n[docs]: https://example.com";
    expect(projectLiveMarkdownTail(resolved)).toEqual({ pending: "", visible: resolved });
    const paragraph = parseRichMarkdown(resolved).root.children[0];
    expect(paragraph?.type).toBe("paragraph");
    if (paragraph?.type === "paragraph") {
      expect(paragraph.children[0]?.type).toBe("link");
    }
  });

  it.each([
    "Literal [brackets with no link",
    "```ts\nconst x = 1;\n```",
    "```mermaid\ngraph TD\nA --> B\n```",
    "| Name | Value |\n| --- | --- |\n| one | 1 |",
  ])("keeps streaming after a completed block: %s", (block) => {
    const source = `Before\n\n${block}\n\nAfter, still arriv`;
    expect(projectLiveMarkdownTail(source)).toEqual({ pending: "", visible: source });
  });

  it("does not flash a potential GFM table header", () => {
    expect(projectLiveMarkdownTail("| Name | Value |\n")).toEqual({
      pending: "| Name | Value |\n",
      visible: "",
    });
    const projected = projectLiveMarkdownTail("| Name | Value |\n| --- | --- |\n");
    expect(projected.pending).toBe("");
    expect(parseRichMarkdown(projected.visible).root.children[0]?.type).toBe("table");
  });

  it("commits complete table rows and holds the row still being written", () => {
    const source = "| Name | Value |\n| --- | --- |\n| one | 1 |\n| tw";
    const projected = projectLiveMarkdownTail(source);

    expect(projected.visible).toBe("| Name | Value |\n| --- | --- |\n| one | 1 |\n");
    expect(projected.pending).toBe("| tw");
    const table = parseRichMarkdown(projected.visible).root.children[0];
    expect(table?.type).toBe("table");
    if (table?.type === "table") {
      expect(table.children).toHaveLength(2);
    }
  });

  it("keeps Mermaid atomic until its closing fence arrives", () => {
    const partial = "Before\n\n```mermaid\ngraph TD\n  A --> B";
    expect(projectLiveMarkdownTail(partial)).toEqual({
      pending: "```mermaid\ngraph TD\n  A --> B",
      visible: "Before\n\n",
    });

    const complete = `${partial}\n\`\`\`\n`;
    expect(projectLiveMarkdownTail(complete)).toEqual({ pending: "", visible: complete });
  });

  it("streams ordinary fenced code only by complete lines", () => {
    const source = "```ts\nconst first = 1;\nconst sec";
    expect(projectLiveMarkdownTail(source)).toEqual({
      pending: "const sec",
      visible: "```ts\nconst first = 1;\n",
    });
  });

  it("flushes malformed or unfinished syntax when the response completes", () => {
    const source = "Hello [unfinished";
    expect(projectLiveMarkdownTail(source, true)).toEqual({ pending: "", visible: source });
  });
});
