import { describe, expect, it } from "vitest";

import { insertTranscriptAtSelection } from "../src/data/voice-draft";

describe("voice transcript insertion", () => {
  it("inserts at the cursor without replacing the suffix", () => {
    expect(insertTranscriptAtSelection("hello world", { end: 5, start: 5 }, "brave")).toEqual({
      cursor: 11,
      text: "hello brave world",
    });
  });

  it("replaces the selected range and preserves punctuation", () => {
    expect(
      insertTranscriptAtSelection("Say old, please", { end: 7, start: 4 }, "new words"),
    ).toEqual({
      cursor: 13,
      text: "Say new words, please",
    });
  });

  it("clamps stale native selections", () => {
    expect(insertTranscriptAtSelection("Hi", { end: 99, start: 99 }, "there")).toEqual({
      cursor: 8,
      text: "Hi there",
    });
  });
});
