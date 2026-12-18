import { describe, expect, it } from "vitest";
import { projectAgentArtifacts } from "../src/rendering/agent-artifacts";
import { compactTurnArtifactReferences } from "../src/data/turn-artifacts";

describe("bubble attachment projections", () => {
  it.each(["content", "contentItems", "output"])(
    "retains %s image references when activity is unloaded",
    (field) => {
      const asset = { byteLength: 1234, contentType: "image/png", id: "a".repeat(64), version: 1 };
      const full = {
        items: [
          {
            [field]: [
              { codewideAsset: asset, type: "image" },
              { type: "resource_link", uri: "/tmp/report.txt" },
              { text: "Very long tool output", type: "text" },
            ],
            type: "dynamicToolCall",
          },
        ],
      };
      const references = compactTurnArtifactReferences(full);
      const summary = { items: [], codewide: { artifacts: references } };
      expect(projectAgentArtifacts(summary)).toEqual(projectAgentArtifacts(full));
      expect(projectAgentArtifacts(summary).map((item) => item.kind)).toEqual(["image", "file"]);
      expect(JSON.stringify(summary)).not.toContain("Very long tool output");
      expect(compactTurnArtifactReferences({ ...full, codewide: summary.codewide })).toEqual(
        references,
      );
    },
  );
  it("retains MCP result image references without its output body", () => {
    const full = {
      items: [
        {
          result: {
            content: [
              {
                codewideAsset: {
                  byteLength: 20,
                  contentType: "image/webp",
                  id: "b".repeat(64),
                  version: 1,
                },
                type: "image",
              },
            ],
          },
          type: "mcpToolCall",
        },
      ],
    };
    const references = compactTurnArtifactReferences(full);
    expect(references).toHaveLength(1);
    expect(projectAgentArtifacts({ codewide: { artifacts: references }, items: [] })).toEqual(
      projectAgentArtifacts(full),
    );
  });
  it("shows generated artifacts without loading activity or waiting for prose", () => {
    expect(
      projectAgentArtifacts({
        codewide: { artifacts: [{ savedPath: "/tmp/output.png" }] },
        items: [],
        status: "inProgress",
      }),
    ).toEqual([
      { kind: "image", name: "output.png", source: { path: "/tmp/output.png", type: "path" } },
    ]);
  });
  it("deduplicates metadata, tool output and the authored artifact link", () => {
    const turn = {
      codewide: { artifacts: [{ savedPath: "/tmp/output.png" }] },
      items: [
        { savedPath: "/tmp/output.png", type: "imageGeneration" },
        {
          text: "Done. [Picture](/tmp/output.png) ![Picture](/tmp/output.png) [Report](/tmp/report.md)",
          type: "agentMessage",
        },
      ],
    };
    expect(projectAgentArtifacts(turn).map((item) => item.name)).toEqual([
      "output.png",
      "report.md",
    ]);
  });
  it("does not invent outputs from commands, changed files, image inputs, code or ordinary web links", () => {
    expect(
      projectAgentArtifacts({
        items: [
          { aggregatedOutput: "/tmp/output.png", type: "commandExecution" },
          { path: "/tmp/input.png", type: "imageView" },
          { changes: [{ path: "/tmp/source.ts" }], type: "fileChange" },
          {
            text: "`[not an artifact](/tmp/code.png)` [Reference](/tmp/source.ts:12) [Docs](https://example.com)",
            type: "agentMessage",
          },
        ],
      }),
    ).toEqual([]);
  });
  it("supports reference links and sandbox artifact paths", () => {
    expect(
      projectAgentArtifacts({
        items: [
          {
            text: "[Report][result]\n\n[result]: sandbox:/mnt/data/report.pdf",
            type: "agentMessage",
          },
        ],
      })[0]?.source,
    ).toEqual({ path: "/mnt/data/report.pdf", type: "path" });
  });
  it("attaches host file URLs as the paths they name", () => {
    expect(
      projectAgentArtifacts({
        items: [
          {
            text: "[Repro](file:///srv/out/My%20Repro.mp4) [Frame](file://localhost/srv/out/frame.png) [Remote](file://build-host/srv/report.pdf)",
            type: "agentMessage",
          },
        ],
      }),
    ).toEqual([
      {
        kind: "file",
        name: "My Repro.mp4",
        source: { path: "/srv/out/My Repro.mp4", type: "path" },
      },
      { kind: "image", name: "frame.png", source: { path: "/srv/out/frame.png", type: "path" } },
    ]);
  });
  it("projects an SVG artifact into the image gallery", () => {
    expect(
      projectAgentArtifacts({
        items: [{ text: "[Diagram](sandbox:/mnt/data/flow.SVG)", type: "agentMessage" }],
      }),
    ).toEqual([
      { kind: "image", name: "flow.SVG", source: { path: "/mnt/data/flow.SVG", type: "path" } },
    ]);
  });
  it("rejects malformed metadata rather than manufacturing broken cards", () => {
    expect(
      projectAgentArtifacts({
        codewide: { artifacts: [null, { savedPath: 3 }, { codewideAsset: {} }] },
        items: [null, 3],
      }),
    ).toEqual([]);
  });
});
