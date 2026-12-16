import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import { lintV1Source } from "./oxlint-fixture";

const androidRoot = fileURLToPath(new URL("..", import.meta.url));
const workspaceRoot = join(androidRoot, "../..");

describe("V1 feature gate coverage", () => {
  it("checks shipped code including WebView entries and excludes non-product files", () => {
    const run = (binary: string, args: string[]) =>
      execFileSync(join(workspaceRoot, "node_modules/.bin", binary), args, {
        cwd: workspaceRoot,
        encoding: "utf8",
      });
    const linted = run("oxlint", ["--debug", "files", "."]).trim().split(/\r?\n/u);
    const graph = JSON.parse(run("fallow", ["list", "--files", "--format", "json", "--quiet"]));
    for (const files of [linted, graph.files]) {
      expect(files).toEqual(
        expect.arrayContaining([
          "apps/android/index.js",
          "apps/android/app/(workspace)/_layout.tsx",
          "apps/android/assets/diagram-preview.js",
          "apps/android/src/features/review/editor/webview/entry.web.ts",
          "packages/agent-protocol/src/index.ts",
          "packages/domain/src/index.ts",
        ]),
      );
      for (const pattern of [
        /(^|\/)(?:test|tests|fixtures|experiments|scripts|e2e|docs|build|dist|coverage)\//u,
        /\.(?:config|spec|test|bench|stories)\./u,
        /^apps\/android\/android\/app\/src\/main\/assets\//u,
        /^packages\/codex-protocol\/src\/generated\//u,
      ]) {
        expect(files).not.toContainEqual(expect.stringMatching(pattern));
      }
    }
  });

  it("routes the required V1 gate through every quality owner", async () => {
    const hygiene = (await import(new URL("../oxlint.v1.config.mjs", import.meta.url))).default;
    expect(hygiene.rules["hygiene/require-type-assertion-justification"]).toBe("error");
    expect(JSON.stringify(hygiene.rules["no-restricted-imports"])).toContain("useCallback");
    expect(JSON.stringify(hygiene.rules["no-restricted-imports"])).toContain("useMemo");
    const compilerOwnedAllocationRules = hygiene.overrides.find(({ files }) =>
      files?.includes("app/(workspace)/**/*.tsx"),
    )?.rules;
    expect(compilerOwnedAllocationRules).toMatchObject({
      "react-doctor/context-provider-value-from-unmemoized-local-literal": "off",
      "react-doctor/jsx-no-constructed-context-values": "off",
      "react-doctor/jsx-no-new-array-as-prop": "off",
      "react-doctor/jsx-no-new-function-as-prop": "off",
      "react-doctor/jsx-no-new-object-as-prop": "off",
    });
    expect(hygiene.ignorePatterns).not.toContain("app/legacy.tsx");
    expect(hygiene.ignorePatterns).not.toContain("src/boot/**");
    expect(hygiene.ignorePatterns).not.toContain("src/presentation/**");

    const knip = (await import(new URL("../knip.v1.config.mjs", import.meta.url))).default;
    expect(knip.project).not.toContain("test/**/*.{ts,tsx}");
    expect(knip.ignore).toContain("test/**");
    expect(knip.entry).toEqual(
      expect.arrayContaining([
        "app/legacy.tsx",
        "app/(workspace)/**/*.{ts,tsx}",
        "test/**/*.{ts,tsx}",
      ]),
    );
    expect(knip.project).toEqual(
      expect.arrayContaining([
        "app/legacy.tsx",
        "app/(workspace)/**/*.{ts,tsx}",
        "src/**/*.{ts,tsx}",
      ]),
    );
  });

  it("applies presentation, React, layout, style, and public-API rules to a V1 feature path", () => {
    const diagnostics = lintV1Source(
      `
      import { useState } from "react";
      import { StyleSheet, Text } from "react-native";
      export function WorkspaceScreen({ enabled }) {
        if (enabled) useState(0);
        return <Text style={[styles.root, { fontSize: 15 }]} />;
      }
      const styles = StyleSheet.create({ root: { color: "red", flex: 1 } });
    `,
      "WorkspaceScreen.tsx",
    );
    expect(diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "codewide-v1(imports-separated-from-code)" }),
        expect.objectContaining({ code: "codewide-v1(require-public-export-jsdoc)" }),
        expect.objectContaining({ code: "codewide-v1(stylesheet-properties-multiline)" }),
        expect.objectContaining({ code: "codewide-presentation(presentation-tokens)" }),
        expect.objectContaining({ code: "react-hooks-js(rules-of-hooks)" }),
      ]),
    );
  });

  it("rejects manual React memoization through named and namespace imports", () => {
    const diagnostics = lintV1Source(
      `
      import React, { useMemo as memo } from "react";

      export function MemoizedValues() {
        const first = memo(() => ({}), []);
        const second = React.useCallback(() => undefined, []);
        return [first, second];
      }
    `,
      "MemoizedValues.tsx",
    );
    expect(
      diagnostics.filter(({ code }) => code === "codewide-v1(no-manual-react-memoization)"),
    ).toHaveLength(2);
    expect(diagnostics.filter(({ code }) => code === "eslint(no-restricted-imports)")).toHaveLength(
      1,
    );
  });

  it("allows lower capability consumption and rejects reversed, V2, and type-cycle edges", () => {
    const fixture = mkdtempSync(join(tmpdir(), "codewide-v1-boundary-"));
    const files = {
      "src/data/capability.ts": "export type Capability = { read(): void };",
      "src/features/allowed/contracts.ts":
        'import type { Capability } from "../../data/capability"; export type Feature = Capability;',
      "src/data/forbidden.ts":
        'import type { Feature } from "../features/allowed/contracts"; export type Lower = Feature;',
      "src/native/forbidden.ts":
        'import type { Feature } from "../features/allowed/contracts"; export type Native = Feature;',
      "src/v2/contract.ts": "export type V2 = { generation: 2 };",
      "app/legacy.tsx":
        'import type { V2 } from "../src/v2/contract"; export type LegacyRoute = V2;',
      "src/features/forbidden/v2.ts":
        'import type { V2 } from "../../v2/contract"; export type Legacy = V2;',
      "src/features/cycle/a.ts": 'import type { B } from "./b"; export type A = { b: B };',
      "src/features/cycle/b.ts": 'import type { A } from "./a"; export type B = { a: A };',
      "src/features/projects/projectPickerContract.ts": "export type Project = { path: string };",
      "src/features/projects/privateSession.ts": "export type Private = { pending: boolean };",
      "src/features/allowed/project.ts":
        'import type { Project } from "../projects/projectPickerContract"; export type Public = Project;',
      "src/features/forbidden/private.ts":
        'import type { Private } from "../projects/privateSession"; export type Leaked = Private;',
      "src/features/conversation/privateScope.ts": "export type Scope = { thread: string };",
      "src/features/agents/RouteSubagentWorkspace.tsx":
        "export type AgentComposition = { route: true };",
      "src/features/conversation/ConversationReadSurface.tsx":
        'import type { AgentComposition } from "../agents/RouteSubagentWorkspace"; export type ReadSurface = AgentComposition;',
      "src/features/conversation/ConversationDetail.tsx":
        'import type { AgentComposition } from "../agents/RouteSubagentWorkspace"; export type Detail = AgentComposition;',
      "src/features/conversation/SubagentConversation.tsx":
        'import type { AgentComposition } from "../agents/RouteSubagentWorkspace"; export type Child = AgentComposition;',
      "src/features/conversation/timeline/forbiddenAgent.tsx":
        'import type { AgentComposition } from "../../agents/RouteSubagentWorkspace"; export type Timeline = AgentComposition;',
      "src/features/conversation/turns/forbiddenAgent.tsx":
        'import type { AgentComposition } from "../../agents/RouteSubagentWorkspace"; export type Turn = AgentComposition;',
      "src/features/conversation/protocol/forbiddenAgent.tsx":
        'import type { AgentComposition } from "../../agents/RouteSubagentWorkspace"; export type Protocol = AgentComposition;',
      "src/features/conversation/content/forbiddenAgent.tsx":
        'import type { AgentComposition } from "../../agents/RouteSubagentWorkspace"; export type Content = AgentComposition;',
      "src/features/goal/ThreadGoalChip.tsx": "export type GoalChip = { goal: true };",
      "src/features/requests/RequestFeature.tsx": "export type RequestPrompt = { request: true };",
      "src/features/conversation/timeline/forbiddenGoal.tsx":
        'import type { GoalChip } from "../../goal/ThreadGoalChip"; export type Leaked = GoalChip;',
      "src/features/conversation/turns/forbiddenRequest.tsx":
        'import type { RequestPrompt } from "../../requests/RequestFeature"; export type Leaked = RequestPrompt;',
      "src/features/conversation/workspaceAdapter.ts": "export type Adapter = { commands: true };",
      "src/features/allowed/readSurface.ts":
        'import type { ReadSurface } from "../conversation/ConversationReadSurface"; export type Read = ReadSurface;',
      "src/features/forbidden/conversationScope.ts":
        'import type { Scope } from "../conversation/privateScope"; export type Leaked = Scope;',
      "src/features/forbidden/adapter.ts":
        'import type { Adapter } from "../conversation/workspaceAdapter"; export type Leaked = Adapter;',
      "src/features/workspace/createWorkspaceFeatures.ts":
        'import type { Adapter } from "../conversation/workspaceAdapter"; export type Bound = Adapter;',
      "src/data/use-remote-workspace.ts": "export type Workspace = { all: true };",
      "src/features/search/forbiddenFacade.ts":
        'import type { Workspace } from "../../data/use-remote-workspace"; export type Leaked = Workspace;',
      "src/CodeWideScreen.tsx": "export type Composition = { route: string };",
      "src/features/forbidden/root.ts":
        'import type { Composition } from "../../CodeWideScreen"; export type Feature = Composition;',
      "src/services/forbidden/router.ts":
        'import type { Href } from "expo-router"; export type Route = Href;',
      "app/(workspace)/private.ts": "export type RoutePrivate = { route: true };",
      "src/components/forbidden/route.ts":
        'import type { RoutePrivate } from "../../../app/(workspace)/private"; export type View = RoutePrivate;',
    };
    try {
      for (const [relativePath, source] of Object.entries(files)) {
        const path = join(fixture, relativePath);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, source);
      }
      // The fixture uses the production rules and resolver; only the config file location differs.
      writeFileSync(
        join(fixture, "config.mjs"),
        `
        import config from ${JSON.stringify(new URL("../dependency-cruiser.v1.config.mjs", import.meta.url).href)};
        export default { ...config, options: { ...config.options, tsConfig: { fileName: ${JSON.stringify(join(androidRoot, "tsconfig.json"))} } } };
      `,
      );
      const rejection = spawnSync(
        process.execPath,
        [
          join(androidRoot, "node_modules/dependency-cruiser/bin/dependency-cruise.mjs"),
          "--config",
          "config.mjs",
          "--output-type",
          "err",
          "app",
          "src",
        ],
        { cwd: fixture, encoding: "utf8" },
      );
      expect(rejection.error).toBeUndefined();
      expect(rejection.status, rejection.stderr || rejection.stdout).toBeGreaterThan(0);
      const result = spawnSync(
        process.execPath,
        [
          join(androidRoot, "node_modules/dependency-cruiser/bin/dependency-cruise.mjs"),
          "--config",
          "config.mjs",
          "--output-type",
          "json",
          "app",
          "src",
        ],
        { cwd: fixture, encoding: "utf8" },
      );
      expect(result.error).toBeUndefined();
      // JSON is a report-only output; the production err reporter above owns the failing exit code.
      expect(result.status, result.stderr).toBe(0);
      const report = JSON.parse(result.stdout);
      expect(report.summary.violations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            from: "src/features/forbidden/conversationScope.ts",
            rule: expect.objectContaining({ name: "v1-conversation-private-modules-stay-local" }),
          }),
          expect.objectContaining({
            from: "src/features/forbidden/adapter.ts",
            rule: expect.objectContaining({ name: "v1-conversation-adapter-is-composition-only" }),
          }),
          expect.objectContaining({
            from: "src/features/forbidden/private.ts",
            rule: expect.objectContaining({ name: "v1-projects-private-modules-stay-local" }),
            to: "src/features/projects/privateSession.ts",
          }),
          expect.objectContaining({
            from: "src/features/search/forbiddenFacade.ts",
            rule: expect.objectContaining({
              name: "v1-migrated-features-do-not-import-workspace-facade",
            }),
          }),
          expect.objectContaining({
            from: "src/data/forbidden.ts",
            rule: expect.objectContaining({ name: "v1-lower-owners-do-not-import-features" }),
            to: "src/features/allowed/contracts.ts",
          }),
          expect.objectContaining({
            from: "src/native/forbidden.ts",
            rule: expect.objectContaining({ name: "v1-lower-owners-do-not-import-features" }),
            to: "src/features/allowed/contracts.ts",
          }),
          expect.objectContaining({
            from: "src/features/forbidden/v2.ts",
            rule: expect.objectContaining({ name: "v1-does-not-import-v2" }),
            to: "src/v2/contract.ts",
          }),
          expect.objectContaining({
            from: "app/legacy.tsx",
            rule: expect.objectContaining({ name: "v1-does-not-import-v2" }),
            to: "src/v2/contract.ts",
          }),
          expect.objectContaining({
            from: "src/features/cycle/a.ts",
            rule: expect.objectContaining({ name: "v1-no-circular-dependencies" }),
          }),
          expect.objectContaining({
            from: "src/features/forbidden/root.ts",
            rule: expect.objectContaining({ name: "v1-features-do-not-import-root-composition" }),
            to: "src/CodeWideScreen.tsx",
          }),
          expect.objectContaining({
            from: "src/features/conversation/timeline/forbiddenGoal.tsx",
            rule: expect.objectContaining({
              name: "v1-conversation-core-read-owners-do-not-import-feature-composition",
            }),
            to: "src/features/goal/ThreadGoalChip.tsx",
          }),
          expect.objectContaining({
            from: "src/features/conversation/turns/forbiddenRequest.tsx",
            rule: expect.objectContaining({
              name: "v1-conversation-core-read-owners-do-not-import-feature-composition",
            }),
            to: "src/features/requests/RequestFeature.tsx",
          }),
          expect.objectContaining({
            from: "src/services/forbidden/router.ts",
            rule: expect.objectContaining({ name: "v1-router-imports-stay-in-routes" }),
          }),
          expect.objectContaining({
            from: "src/components/forbidden/route.ts",
            rule: expect.objectContaining({ name: "v1-source-does-not-import-routes" }),
          }),
        ]),
      );
      expect(
        report.summary.violations
          .filter(
            (violation) =>
              violation.to === "src/features/agents/RouteSubagentWorkspace.tsx" &&
              violation.rule.name ===
                "v1-conversation-read-owners-do-not-import-feature-composition",
          )
          .map((violation) => violation.from)
          .sort(),
      ).toEqual([
        "src/features/conversation/ConversationDetail.tsx",
        "src/features/conversation/ConversationReadSurface.tsx",
        "src/features/conversation/SubagentConversation.tsx",
        "src/features/conversation/content/forbiddenAgent.tsx",
        "src/features/conversation/protocol/forbiddenAgent.tsx",
        "src/features/conversation/timeline/forbiddenAgent.tsx",
        "src/features/conversation/turns/forbiddenAgent.tsx",
      ]);
      expect(report.summary.violations).not.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ from: "src/features/allowed/contracts.ts" }),
          expect.objectContaining({ from: "src/features/allowed/project.ts" }),
          expect.objectContaining({ from: "src/features/allowed/readSurface.ts" }),
          expect.objectContaining({ from: "src/features/workspace/createWorkspaceFeatures.ts" }),
        ]),
      );
      expect(report.summary.violations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            from: "src/services/forbidden/router.ts",
            rule: expect.objectContaining({ name: "v1-no-unresolved-dependencies" }),
          }),
        ]),
      );
    } finally {
      rmSync(fixture, { force: true, recursive: true });
    }
  });
});
