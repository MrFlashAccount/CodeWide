import type { Page } from "@playwright/test";
import type { Thread, ThreadItem } from "@codewide/codex-protocol/v0.155.1/v2";
import {
  createFixtureThread,
  fixtureAgentMessage,
  fixtureUserMessage,
} from "../packages/fixtures/src/index.js";

const activeItems: ThreadItem[] = [
  fixtureUserMessage(
    "release-user",
    "Update the changelog for v1.4 with the latest commits, bump the version to 1.4.0, and open a PR.",
  ),
  { id: "release-plan", text: "Update release metadata and verify the build.", type: "plan" },
  {
    content: [],
    id: "release-reasoning",
    summary: ["Compared the release branch with v1.3.0."],
    type: "reasoning",
  },
  {
    aggregatedOutput: "a1b2c3d feat: release fixture",
    command: "git log v1.3.0..HEAD --oneline",
    commandActions: [],
    cwd: "/workspace/project",
    durationMs: 50,
    exitCode: 0,
    id: "release-command-1",
    pluginId: null,
    processId: null,
    scriptPath: null,
    source: "agent",
    status: "completed",
    type: "commandExecution",
  },
  {
    changes: [
      {
        diff: "- 1.3.0\n+ 1.4.0\n",
        kind: { move_path: null, type: "update" },
        path: "/workspace/project/CHANGELOG.md",
      },
    ],
    id: "release-files",
    status: "completed",
    type: "fileChange",
  },
  {
    aggregatedOutput: "tests passed",
    command: "pnpm test",
    commandActions: [],
    cwd: "/workspace/project",
    durationMs: 80,
    exitCode: 0,
    id: "release-command-2",
    pluginId: null,
    processId: null,
    scriptPath: null,
    source: "agent",
    status: "completed",
    type: "commandExecution",
  },
  {
    action: null,
    id: "release-search",
    query: "semantic version changelog conventions",
    results: [],
    type: "webSearch",
  },
  { id: "release-compaction", type: "contextCompaction" },
  fixtureAgentMessage(
    "release-agent",
    "I updated the changelog, bumped the version to 1.4.0, and opened a pull request.",
  ),
];

const activeThread: Thread = {
  ...createFixtureThread(),
  id: "release",
  name: "🚀 Release v1.4",
  preview: "Update changelog, bump version, and open PR.",
  turns: [
    {
      ...createFixtureThread().turns[0]!,
      durationMs: 88_000,
      id: "release-turn",
      items: activeItems,
    },
  ],
};

const workspace = {
  controls: {
    defaults: { effort: "high", model: "gpt-5.6", permissions: ":workspace" },
    models: [
      {
        defaultEffort: "high",
        efforts: ["low", "medium", "high", "xhigh"],
        id: "gpt-5.6",
        label: "GPT-5.6",
        supportsPersonality: true,
      },
      {
        defaultEffort: "medium",
        efforts: ["low", "medium", "high"],
        id: "gpt-5.6-luna",
        label: "GPT-5.6 Luna",
        supportsPersonality: false,
      },
    ],
    permissions: [
      { allowed: true, description: "Read workspace files", id: ":read-only" },
      { allowed: true, description: "Read and write inside the workspace", id: ":workspace" },
    ],
    skills: [
      {
        description: "Deterministic fixture skill",
        enabled: true,
        name: "fixture-skill",
        path: "/fixtures/SKILL.md",
      },
    ],
  },
  servers: [
    { emoji: "🚀", id: "orbit", name: "Orbit", status: "live" },
    { emoji: "🧪", id: "lab", name: "Lab", status: "live" },
    { emoji: "🏠", id: "home", name: "Home", status: "syncing" },
    { emoji: "🤖", id: "agents", name: "Agents", status: "offline" },
  ],
  thread: activeThread,
  threads: [
    {
      id: "release",
      pinned: true,
      preview: "Update changelog, bump version, and open PR.",
      serverId: "orbit",
      time: "10:42",
      title: "🚀 Release v1.4",
      unread: 2,
    },
    {
      id: "rag",
      pinned: true,
      preview: "Results for search quality tuning.",
      serverId: "orbit",
      time: "09:18",
      title: "🧪 Experiment: RAG eval",
      unread: 1,
    },
    {
      id: "chores",
      pinned: true,
      preview: "Add recurring cleanup and report summary.",
      serverId: "orbit",
      time: "Wed",
      title: "🏠 Weekly chores bot",
      unread: 0,
    },
    {
      id: "metrics",
      pinned: false,
      preview: "Expose /v1/metrics and tests.",
      serverId: "orbit",
      time: "Mon",
      title: "Add metrics endpoint",
      unread: 0,
    },
    {
      id: "backfill",
      pinned: false,
      preview: "Backfill missing events for April.",
      serverId: "orbit",
      state: "approval",
      time: "Mon",
      title: "Data pipeline backfill",
      unread: 0,
    },
    {
      archived: true,
      id: "backup",
      pinned: false,
      preview: "Verify incremental backup job.",
      serverId: "orbit",
      time: "Sun",
      title: "Home NAS backup",
      unread: 0,
    },
    {
      id: "renderer",
      pinned: true,
      preview: "Profile a large deterministic fixture.",
      serverId: "lab",
      state: "running",
      time: "11:04",
      title: "Rich renderer benchmark",
      unread: 4,
    },
    {
      id: "release",
      pinned: false,
      preview: "Same remote thread id on another server.",
      serverId: "lab",
      time: "10:58",
      title: "Duplicate ID isolation",
      unread: 0,
    },
    {
      id: "recovery",
      pinned: false,
      preview: "Replay after process recreation.",
      serverId: "lab",
      time: "Yesterday",
      title: "Sleep/wake recovery",
      unread: 0,
    },
    {
      id: "network",
      pinned: true,
      preview: "WebSocket and HMR proxy validation.",
      serverId: "home",
      time: "Sat",
      title: "Localhost tunnel",
      unread: 0,
    },
  ],
};

export async function installWorkspaceFixture(page: Page): Promise<void> {
  await page.addInitScript((value) => {
    (
      globalThis as typeof globalThis & { __CODEWIDE_TEST_WORKSPACE__?: unknown }
    ).__CODEWIDE_TEST_WORKSPACE__ = value;
  }, workspace);
}
