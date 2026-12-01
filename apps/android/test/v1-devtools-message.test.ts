import { describe, expect, it } from "vitest";
import { parseDevToolsMessage } from "../src/features/browser/devToolsMessage";

describe("browser DevTools bridge messages", () => {
  it("admits dock, health and transport events from the existing bridge protocol", () => {
    expect(
      parseDevToolsMessage(JSON.stringify({ source: "codewide-devtools-dock", side: "left" })),
    ).toEqual({ side: "left", source: "codewide-devtools-dock" });
    expect(
      parseDevToolsMessage(
        JSON.stringify({
          source: "codewide-devtools-health",
          state: "error",
          message: "Empty document",
        }),
      ),
    ).toEqual({ message: "Empty document", source: "codewide-devtools-health", state: "error" });
    expect(
      parseDevToolsMessage(
        JSON.stringify({
          source: "codewide-devtools-transport",
          event: "close",
          code: 1001,
          reason: "Closed",
        }),
      ),
    ).toEqual({
      code: 1001,
      event: "close",
      reason: "Closed",
      source: "codewide-devtools-transport",
    });
  });
  it("rejects unrelated or malformed messages without changing the session", () => {
    for (const payload of [
      null,
      [],
      { source: "other" },
      { side: "top", source: "codewide-devtools-dock" },
      { source: "codewide-devtools-health", state: "loading" },
      { event: "message", source: "codewide-devtools-transport" },
    ]) {
      expect(parseDevToolsMessage(JSON.stringify(payload))).toBeNull();
    }
    expect(parseDevToolsMessage("not json")).toBeNull();
  });
});
