import { describe, expect, it } from "vitest";
import {
  parseRichMarkdown,
  plainRichMarkdownRootText,
  resetRichMarkdownCache,
  richMarkdownCacheStats,
} from "@codewide/rendering-core";
import { privateImageResourceKey } from "../src/rendering/private-image-resource-key";
import {
  attachmentRenderKey,
  projectUserMessageAttachments,
} from "../src/rendering/user-message-attachments";
import { parseDiagramPreviewResult } from "../src/rendering/diagram-preview-result";

describe("rendering memory ownership", () => {
  it("does not retain historical streaming ASTs but still reuses completed blocks", () => {
    resetRichMarkdownCache();
    const completed = parseRichMarkdown("# Completed\n\nStable content");
    const baseline = richMarkdownCacheStats();
    for (let index = 1; index <= 100; index += 1) {
      const text = `# Reply\n\n${"stream ".repeat(index)}`;
      const parsed = parseRichMarkdown(text, false);
      expect(plainRichMarkdownRootText(parsed.root)).toBe(
        `Reply\nstream${" stream".repeat(index - 1)}`,
      );
    }
    expect(richMarkdownCacheStats()).toEqual(baseline);
    expect(parseRichMarkdown("# Completed\n\nStable content")).toBe(completed);
    expect(parseRichMarkdown("**Done**", false)).toEqual(parseRichMarkdown("**Done**"));
  });

  it("uses bounded content identities without embedding image bytes", () => {
    const uri = `data:image/png;base64,${"abcd".repeat(250_000)}`;
    const key = privateImageResourceKey({ kind: "direct", uri });
    expect(key.length).toBeLessThan(100);
    expect(key).not.toContain("data:");
    expect(privateImageResourceKey({ kind: "direct", uri })).toBe(key);
    expect(privateImageResourceKey({ kind: "direct", uri: `${uri}AAAA` })).not.toBe(key);
    expect(privateImageResourceKey({ kind: "path", path: "same" })).not.toBe(
      privateImageResourceKey({ id: "same", kind: "content" }),
    );
  });

  it("keeps raw attachment identity through projection and changes it for a same-size replacement", () => {
    const part = { type: "image", url: "https://private.test/image?token=aaaa" };
    const key = () => {
      const [attachment] = projectUserMessageAttachments([part]);
      if (attachment === undefined) {
        throw new Error("Missing image attachment");
      }
      return attachmentRenderKey(attachment.source);
    };
    const first = key();
    expect(key()).toBe(first);
    expect(first).not.toContain("token");
    part.url = "https://private.test/image?token=bbbb";
    expect(key()).not.toBe(first);
  });

  it("separates scoped paths, revisions and credentials while sharing equivalent sources", () => {
    const scoped = { kind: "scoped", path: "c", rootId: "a:b" } as const;
    const first = privateImageResourceKey(scoped);
    expect(privateImageResourceKey({ ...scoped })).toBe(first);
    expect(privateImageResourceKey({ ...scoped, path: "b:c", rootId: "a" })).not.toBe(first);
    expect(privateImageResourceKey({ ...scoped, cacheRevision: "2" })).not.toBe(first);

    const direct = {
      headers: { a: "one", b: "two" },
      kind: "direct",
      uri: "https://example.test/secret",
    } as const;
    const key = privateImageResourceKey(direct);
    expect(key).not.toMatch(/secret|one|two/);
    expect(privateImageResourceKey({ ...direct, headers: { b: "two", a: "one" } })).toBe(key);
    expect(privateImageResourceKey({ ...direct, headers: { a: "new", b: "two" } })).not.toBe(key);
  });

  it("validates native diagram preview results", () => {
    const uri = "file:///data/user/0/dev.codewide.app/cache/diagram.png";
    expect(
      parseDiagramPreviewResult(JSON.stringify({ type: "preview", uri, width: 20, height: 10 })),
    ).toEqual({ preview: { height: 10, uri, width: 20 }, status: "ready" });
    expect(
      parseDiagramPreviewResult(JSON.stringify({ type: "error", message: "Invalid diagram" })),
    ).toEqual({ message: "Invalid diagram", status: "error" });
    for (const invalid of [
      null,
      {},
      { height: 1, type: "preview", uri, width: 0 },
      { height: -1, type: "preview", uri, width: 1 },
      { height: 1, type: "preview", uri: "https://example.test/diagram.png", width: 1 },
      { message: "", type: "error" },
    ]) {
      expect(() => parseDiagramPreviewResult(JSON.stringify(invalid))).toThrow(
        "Invalid diagram renderer",
      );
    }
  });
});
