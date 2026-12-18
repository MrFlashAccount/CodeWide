import { describe, expect, it } from "vitest";

import {
  contentReviewTextHighlights,
  normalizedReviewPoint,
  serializeContentReviewAttachment,
  type ContentReviewComment,
} from "../src/rendering/content-review";
import { contentReviewNativeModule } from "../src/rendering/content-review-native-module";

const target = { id: "answer-1", label: "Completed agent response", reference: "item-1" };

describe("content review", () => {
  it("attaches a video point with its timestamp and stable source reference", () => {
    const attachment = serializeContentReviewAttachment([
      {
        anchor: {
          kind: "video",
          target: {
            id: "video-1",
            label: "comparison.mp4",
            reference: "scoped:attachments:comparison.mp4",
          },
          timeSeconds: 67.2346,
          x: 0.25,
          y: 0.75,
        },
        body: "The result becomes blurry here",
        createdAt: 1,
        id: "video-pin",
      },
    ]);

    expect(attachment).toContain("Comment 1 · video point");
    expect(attachment).toContain("Time: **01:07.235**");
    expect(attachment).toContain("Point: **(25.0%, 75.0%)** from the video top-left.");
    expect(attachment).toContain("Reference: `scoped:attachments:comparison.mp4`");
    expect(attachment).toContain("The result becomes blurry here");
  });

  it("attaches image pin coordinates and comments without treating the image as a Mermaid diagram", () => {
    const image = { id: "image-1", label: "Screenshot", reference: "scoped:attachments:shot.png" };
    const attachment = serializeContentReviewAttachment([
      {
        anchor: { kind: "image", target: image, x: 0.25, y: 0.75 },
        body: "Move this button",
        createdAt: 1,
        id: "pin-1",
      },
      {
        anchor: { kind: "image", target: image, x: 0.5, y: 0.1 },
        body: "Keep the heading",
        createdAt: 2,
        id: "pin-2",
      },
    ]);
    expect(attachment).toContain("scoped:attachments:shot.png");
    expect(attachment).toContain("(25.0%, 75.0%)");
    expect(attachment).toContain("(50.0%, 10.0%)");
    expect(attachment).toContain("Move this button");
    expect(attachment).toContain("Keep the heading");
    expect(attachment).not.toContain("Mermaid");
    expect(attachment).not.toContain("undefined");
  });
  it("treats a missing native review module as an optional capability", () => {
    expect(contentReviewNativeModule(null)).toBeNull();
    expect(contentReviewNativeModule(undefined)).toBeNull();
    expect(contentReviewNativeModule({ install() {} })).toBeNull();
  });

  it("accepts a complete native review module", () => {
    const nativeModule = { install() {}, setHighlights() {}, uninstall() {} };
    expect(contentReviewNativeModule(nativeModule)).toBe(nativeModule);
  });

  it("keeps reviewed text ranges highlighted through the native TextView", () => {
    const anchors: ContentReviewComment["anchor"][] = [
      {
        blockPath: "segment-0/paragraph-2",
        end: 9,
        kind: "text",
        quote: "first",
        start: 4,
        target,
      },
      {
        blockPath: "segment-0/paragraph-2",
        end: 5,
        kind: "text",
        quote: "other",
        start: 0,
        target: { ...target, id: "other" },
      },
    ];
    expect(contentReviewTextHighlights(anchors, target.id, "segment-0/paragraph-2", 2)).toEqual([
      { end: 7, start: 2 },
    ]);
  });

  it("serializes selected text as an inline Markdown quote", () => {
    const comments: ContentReviewComment[] = [
      {
        anchor: {
          blockPath: "segment-0/paragraph-2",
          end: 26,
          kind: "text",
          quote: "First line\nSecond line",
          start: 4,
          target,
        },
        body: "Make this claim concrete.",
        createdAt: 1,
        id: "one",
      },
    ];

    const attachment = serializeContentReviewAttachment(comments);
    expect(attachment).toContain("kind: codewide-content-review");
    expect(attachment).toContain("Block: `segment-0/paragraph-2` · rendered offsets 4–26");
    expect(attachment).toContain("> First line\n> Second line");
    expect(attachment).toContain("Make this claim concrete.");
  });

  it("serializes Mermaid coordinates and emits a diagram source once", () => {
    const source = "flowchart LR\n  A --> B";
    const comments: ContentReviewComment[] = [0.25, 0.75].map((x, index) => ({
      id: String(index),
      createdAt: index,
      body: `Comment ${index + 1}`,
      anchor: {
        diagramId: "segment-0/code-1",
        kind: "mermaid" as const,
        source,
        target: {
          ...target,
          id: "document-1",
          label: "architecture.md",
          reference: "/repo/architecture.md",
        },
        x,
        y: index === 0 ? -1 : 2,
      },
    }));

    const attachment = serializeContentReviewAttachment(comments);
    expect(attachment).toContain("Diagram: `segment-0/code-1`");
    expect(attachment).toContain("Point: **(25.0%, 0.0%)**");
    expect(attachment).toContain("Point: **(75.0%, 100.0%)**");
    expect(attachment.match(/```mermaid/gu)).toHaveLength(1);
  });

  it("serializes whole-response reviews without duplicating response text", () => {
    const comments: ContentReviewComment[] = [
      {
        anchor: { kind: "response", target },
        body: "Tighten the conclusion.",
        createdAt: 1,
        id: "response",
      },
    ];

    const attachment = serializeContentReviewAttachment(comments);
    expect(attachment).toContain("Comment 1 · whole response");
    expect(attachment).toContain("Scope: **entire response**");
    expect(attachment).toContain("Tighten the conclusion.");
  });

  it("clamps normalized points", () => {
    expect(normalizedReviewPoint(-0.5)).toBe(0);
    expect(normalizedReviewPoint(0.4)).toBe(0.4);
    expect(normalizedReviewPoint(3)).toBe(1);
  });
});
