import { fireEvent, render } from "@testing-library/react-native";

import type { StoredThreadSummary } from "../src/data/thread-summary-types";
import { colors, radii } from "../src/theme";
import { SubagentWorkspace } from "../src/features/agents/SubagentWorkspace";
import { projectSubagentLineage } from "../src/features/agents/lineageProjection";

const summary: StoredThreadSummary = {
  agentNickname: "Builder",
  agentRole: "worker",
  archived: false,
  connectionId: "buddy",
  cwd: "/repo",
  deleteCommandId: null,
  lastSeenCursor: 1,
  latestActivityCursor: 2,
  name: "Implementation",
  parentThreadId: "parent-1",
  pendingRequestCount: 0,
  pinned: false,
  preview: "**Implement the compact sidebar**",
  recencyAt: null,
  remoteThreadId: "subagent-1",
  status: { type: "idle" },
  unread: 1,
  updatedAt: 1_787_000_000,
};

it("uses the thread-sidebar geometry and real subagent preview", () => {
  const view = render(
    <SubagentWorkspace
      compact={false}
      detailOpen
      masterWidth={320}
      onClose={jest.fn()}
      onLayout={jest.fn()}
      onSelect={jest.fn()}
      restoreFocusThreadId={null}
      selected={summary}
      subagents={projectSubagentLineage([summary], "parent-1", "Release planning")}
    >
      {null}
    </SubagentWorkspace>,
  );

  fireEvent(view.getByTestId("subagent-workspace"), "layout", {
    nativeEvent: { layout: { width: 1000 } },
  });

  const row = view.getByLabelText(
    "Open subagent Builder, child of Release planning, depth 1, 1 unread message",
  );
  expect(row.props["accessibilityState"]).toEqual({ selected: true });
  expect(row).toHaveStyle({
    backgroundColor: colors.secondaryContainer,
    borderRadius: radii.selected,
    height: 64,
    marginHorizontal: 8,
    marginVertical: 2,
  });
  expect(view.getByText("Implement the compact sidebar")).toBeVisible();
  expect(view.queryByText("worker · idle")).toBeNull();
  expect(view.getByLabelText("1 unread message")).toBeVisible();
  expect(view.getByLabelText("1 subagent")).toBeVisible();
  const sectionLabel = view.getByText("Release planning");
  expect(sectionLabel).toBeVisible();
  expect(view.getByTestId("subagent-lineage-section")).toHaveStyle({ height: 32 });
  expect(view.queryByText("newest activity first")).toBeNull();
});
