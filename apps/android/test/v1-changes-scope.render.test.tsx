import { fireEvent, render, waitFor } from "@testing-library/react-native";

import { createThreadResourcesModel } from "../src/data/thread-resources-model";
import type {
  ThreadChangeScope,
  ThreadResourcesValue,
} from "../src/data/workspace-resource-database";
import { ThreadResourceContextChips } from "../src/features/changes/ThreadResourceContextChips";
import type { ChangesPreferences } from "../src/features/changes/changePresentation";
import { threadAgentActions } from "../src/features/conversation/threadAgentActions";
import { colors } from "../src/theme";

const SCOPES: ThreadChangeScope[] = ["session", "uncommitted", "branch"];

function preferences(scope: ThreadChangeScope): ChangesPreferences {
  return { mode: "unified", scope, wrapLines: false };
}

it("reloads and displays the selected Changes scope without remounting", async () => {
  const model = createThreadResourcesModel();
  const calls: Array<ThreadChangeScope | undefined> = [];
  const load = async (
    scope?: ThreadChangeScope,
    kind?: "all" | "changes" | "attachments",
  ): Promise<ThreadResourcesValue> => {
    if (kind === "attachments") {
      throw new Error("Thread rollout was not found");
    }
    calls.push(scope);
    const value: ThreadResourcesValue = {
      attachments: [],
      changes:
        scope === "session"
          ? [
              {
                additions: 1,
                availability: "available",
                deletions: 0,
                itemId: "edit-1",
                kind: "update",
                path: "/workspace/file.ts",
                turnId: "turn-1",
              },
              {
                additions: 2,
                availability: "deleted",
                createdInScope: true,
                deletions: 2,
                itemId: "remove-1",
                kind: "delete",
                path: "/workspace/transient.ts",
                turnId: "turn-2",
              },
            ]
          : [],
      changeScope: scope ?? "branch",
      changeScopes: SCOPES,
      revision: `${scope ?? "branch"}-r1`,
      threadId: "thread",
    };
    model.put({
      connectionId: "server",
      error: null,
      id: "server\u0000thread",
      status: "ready",
      threadId: "thread",
      updatedAt: calls.length,
      value,
    });
    return value;
  };
  const common = {
    load,
    model,
    onOpen: jest.fn(),
    onPreferencesChange: jest.fn(),
    resourceId: "server\u0000thread",
    revision: "live",
  };
  const view = render(
    <ThreadResourceContextChips {...common} preferences={preferences("branch")} />,
  );

  await waitFor(() => {
    expect(calls).toEqual(["branch"]);
  });
  expect(
    view.getByRole("button", {
      name: "Changes, Branch · 0. Long press to choose changes scope.",
    }),
  ).toBeVisible();

  view.rerender(<ThreadResourceContextChips {...common} preferences={preferences("session")} />);

  await waitFor(() => {
    expect(calls).toEqual(["branch", "session"]);
  });
  expect(
    view.getByRole("button", {
      name: "Changes, Session · 1. Long press to choose changes scope.",
    }),
  ).toBeVisible();

  view.rerender(
    <ThreadResourceContextChips {...common} preferences={preferences("uncommitted")} />,
  );

  await waitFor(() => {
    expect(calls).toEqual(["branch", "session", "uncommitted"]);
  });
  expect(
    view.getByRole("button", {
      name: "Changes, Uncommitted · 0. Long press to choose changes scope.",
    }),
  ).toBeVisible();
});

it("does not send a restored scope until this provider advertises it", async () => {
  const model = createThreadResourcesModel();
  const calls: Array<ThreadChangeScope | undefined> = [];
  const load = async (
    scope?: ThreadChangeScope,
    kind?: "all" | "changes" | "attachments",
  ): Promise<ThreadResourcesValue> => {
    if (kind === "attachments") {
      throw new Error("Thread rollout was not found");
    }
    calls.push(scope);
    const value: ThreadResourcesValue = {
      attachments: [],
      changes: [
        {
          additions: 1,
          availability: "available",
          deletions: 0,
          itemId: "edit-1",
          kind: "update",
          path: "/workspace/file.ts",
          turnId: "turn-1",
        },
      ],
      changeScope: "branch",
      changeScopes: ["session", "branch"],
      revision: "arc-branch-r1",
      threadId: "thread",
    };
    model.put({
      connectionId: "server",
      error: null,
      id: "server\u0000thread",
      status: "ready",
      threadId: "thread",
      updatedAt: calls.length,
      value,
    });
    return value;
  };

  const view = render(
    <ThreadResourceContextChips
      load={load}
      model={model}
      onOpen={jest.fn()}
      onPreferencesChange={jest.fn()}
      preferences={preferences("uncommitted")}
      resourceId={"server\u0000thread"}
      revision="live"
    />,
  );

  await waitFor(() => {
    expect(
      view.getByRole("button", {
        name: "Changes, Branch · 1. Long press to choose changes scope.",
      }),
    ).toBeVisible();
  });
  expect(calls).toEqual([undefined]);
});

it("keeps a failed Changes chip visible and red without hiding healthy attachments", () => {
  const open = jest.fn();
  const model = createThreadResourcesModel();
  model.put({
    connectionId: "server",
    error: "Arc plugin rejected the change scope",
    id: "server\u0000thread",
    pendingKinds: [],
    readyKinds: ["attachments"],
    resourceErrors: { changes: "Arc plugin rejected the change scope" },
    status: "error",
    threadId: "thread",
    updatedAt: 1,
    value: {
      attachments: [
        {
          itemId: "attachment-1",
          key: "key",
          kind: "file",
          name: "file.txt",
          origin: "user",
          path: "/workspace/file.txt",
          turnId: "turn-1",
          url: null,
        },
      ],
      changes: [],
      changeScope: "branch",
      changeScopes: ["session", "branch"],
      revision: "previous",
      threadId: "thread",
    },
  });
  const view = render(
    <ThreadResourceContextChips
      load={async () => new Promise<ThreadResourcesValue>(() => undefined)}
      model={model}
      onOpen={open}
      onPreferencesChange={jest.fn()}
      preferences={preferences("session")}
      resourceId={"server\u0000thread"}
      revision="live"
    />,
  );

  const changes = view.getByRole("button", {
    name: "Changes unavailable. Long press to choose changes scope.",
  });
  expect(changes).toHaveStyle({ backgroundColor: colors.errorContainer, borderColor: colors.red });
  expect(view.getByText("Changes unavailable")).toHaveStyle({ color: colors.red });
  expect(view.getByRole("button", { name: "Attachments · 1" })).toBeVisible();
  fireEvent.press(changes);
  expect(open).toHaveBeenCalledWith("changes");
});

it("offers the repository scopes in the Changes chip of a Claude thread", async () => {
  // The Companion's descriptor of a Claude thread with indexed history.
  const claudeThread = {
    codewideAgent: {
      capabilities: { "history.threadResources": true, "threads.crossProviderFork": true },
      primary: false,
      provider: "claude",
      providerName: "Claude",
    },
  };
  const model = createThreadResourcesModel();
  const calls: Array<ThreadChangeScope | undefined> = [];
  const loadThreadResources = async (
    scope?: ThreadChangeScope,
    kind?: "all" | "changes" | "attachments",
  ): Promise<ThreadResourcesValue> => {
    if (kind === "attachments") {
      throw new Error("Thread rollout was not found");
    }
    calls.push(scope);
    // `companion/threadChanges/read` of a Claude thread whose cwd is a git repository.
    const value: ThreadResourcesValue = {
      attachments: [],
      changes: [
        {
          additions: 1,
          availability: "available",
          deletions: 1,
          itemId: "vcs:snapshot:file",
          kind: "update",
          path: "/repo/src/lib.rs",
          turnId: "",
        },
      ],
      changeScope: scope ?? "branch",
      changeScopes: ["session", "uncommitted", "branch"],
      revision: "vcs.snapshot.attachments",
      threadId: "claude-thread",
    };
    model.put({
      connectionId: "server",
      error: null,
      id: "server\u0000claude-thread",
      status: "ready",
      threadId: "claude-thread",
      updatedAt: calls.length,
      value,
    });
    return value;
  };
  // WHY: the gate reads only the action members it filters; the remaining scope bindings are irrelevant here.
  const scope = { onLoadThreadResources: loadThreadResources } as unknown as Parameters<
    typeof threadAgentActions
  >[1];
  const load = threadAgentActions(claudeThread, scope, jest.fn()).onLoadThreadResources;
  if (load === undefined) {
    throw new Error("a Claude thread with history.threadResources must load its resources");
  }
  const onPreferencesChange = jest.fn();
  const view = render(
    <ThreadResourceContextChips
      load={load}
      model={model}
      onOpen={jest.fn()}
      onPreferencesChange={onPreferencesChange}
      preferences={{ mode: "unified", scope: null, wrapLines: false }}
      resourceId={"server\u0000claude-thread"}
      revision="live"
    />,
  );

  const chip = await waitFor(() =>
    view.getByRole("button", {
      name: "Changes, Branch · 1. Long press to choose changes scope.",
    }),
  );
  fireEvent(chip, "longPress");
  expect(view.getByLabelText("Choose changes scope: Session")).toBeVisible();
  expect(view.getByLabelText("Choose changes scope: Branch")).toBeVisible();
  fireEvent.press(view.getByLabelText("Choose changes scope: Uncommitted"));
  expect(onPreferencesChange).toHaveBeenCalledWith({
    mode: "unified",
    scope: "uncommitted",
    wrapLines: false,
  });
  await waitFor(() => {
    expect(calls).toEqual([undefined, "uncommitted"]);
  });
});
