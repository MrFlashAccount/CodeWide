// WHY: This shared layout suite has no Expo runtime. The V1 row-menu suite runs
// the real native popup; here retain the row without loading Android Compose.
jest.mock("../src/ui/RowActionMenu", () => jest.requireActual("../src/ui/RowActionMenu.tsx"));
jest.mock("../src/ui/RowActionTrigger", () =>
  jest.requireActual("../src/ui/RowActionTrigger.web.tsx"),
);

import { act, fireEvent, within } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { useState } from "react";
import { Text, View } from "react-native";
import {
  SidebarProjectHeader,
  SidebarProjectRow,
  SidebarProjectsSheet,
} from "../src/features/projects/SidebarProjectViews";
import { AppListRow } from "../src/ui/AppListRow";
import { AppList } from "../src/ui/AppList";
import { listRowHeight } from "../src/ui/AppListRow.types";
import { colors } from "../src/theme";
import { management, project, render } from "./sidebar-projects.fixture";

// WHY: Node cannot mount the native bottom-sheet window. Keep the product
// navigation and selection controls real; substitute only Expo's native host.
jest.mock("@expo/ui/community/bottom-sheet", () => {
  const { ScrollView, View } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    BottomSheet: ({ children }: { children: ReactNode }) => <View>{children}</View>,
    BottomSheetScrollView: ScrollView,
    BottomSheetView: View,
  };
});
function ProjectNavigation() {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Text>Open conversation stays here</Text>
      {open ? (
        <SidebarProjectHeader
          archived={false}
          onBack={() => {
            setOpen(false);
          }}
          onRoot={() => {
            setOpen(false);
          }}
          project={project}
          serverName="Buddy"
        />
      ) : (
        <SidebarProjectRow
          onPress={() => {
            setOpen(true);
          }}
          project={project}
        />
      )}
    </View>
  );
}

it("opens project breadcrumbs without archive tabs and returns without removing the conversation", () => {
  const view = render(<ProjectNavigation />);
  expect(view.getByTestId(`project-unread:${project.key}`)).toBeVisible();
  fireEvent.press(view.getByLabelText("Open project Repo, unread chats"));
  expect(view.getByText("Buddy")).toBeVisible();
  expect(view.getByText("\\")).toBeVisible();
  expect(view.getByLabelText("Project Repo")).toBeVisible();
  expect(view.queryAllByRole("tab")).toHaveLength(0);
  expect(view.queryByText("Archive")).toBeNull();
  expect(view.getByText("Open conversation stays here")).toBeVisible();
  fireEvent.press(view.getByLabelText("Back to projects"));
  expect(view.getByLabelText("Open project Repo, unread chats")).toBeVisible();
});

it("keeps project-archive back navigation separate from the server breadcrumb", () => {
  const back = jest.fn();
  const root = jest.fn();
  const view = render(
    <SidebarProjectHeader
      archived
      onBack={back}
      onRoot={root}
      project={project}
      serverName="Buddy"
    />,
  );
  expect(view.getByText(String.raw`\ Archive`)).toBeVisible();
  expect(view.getByLabelText("Project Repo")).toBeVisible();
  fireEvent.press(view.getByLabelText("Back to project chats"));
  expect(back).toHaveBeenCalledTimes(1);
  expect(root).not.toHaveBeenCalled();
  fireEvent.press(view.getByLabelText("Back to Buddy projects"));
  expect(root).toHaveBeenCalledTimes(1);
  expect(view.queryAllByRole("tab")).toHaveLength(0);
});

it("removes only the unread dot when the last unread chat is read", () => {
  const view = render(<SidebarProjectRow onPress={jest.fn()} project={project} />);
  view.rerender(<SidebarProjectRow onPress={jest.fn()} project={{ ...project, unread: false }} />);
  expect(view.queryByTestId(`project-unread:${project.key}`)).toBeNull();
  expect(view.getByLabelText("Open project Repo")).toBeVisible();
});

it("uses a single compact project row without a path or navigation chevron", () => {
  const open = jest.fn();
  const view = render(<SidebarProjectRow onPress={open} project={project} />);
  expect(view.queryByText("/repo")).toBeNull();
  expect(view.queryByText("chevron-forward")).toBeNull();
  expect(view.getByLabelText("Open project Repo, unread chats")).toHaveStyle({
    height: 48,
    minHeight: 48,
    // The card edge plus its content inset keep the label on the list's 16 dp text column.
    marginHorizontal: 4,
    paddingHorizontal: 12,
  });
  fireEvent.press(view.getByLabelText("Open project Repo, unread chats"));
  expect(open).toHaveBeenCalledTimes(1);
  view.rerender(
    <SidebarProjectRow onPress={open} project={{ ...project, serverLabel: "Buddy" }} />,
  );
  expect(view.getByText("· Buddy", { exact: false })).toBeVisible();
  expect(view.getByLabelText("Open project Repo, Buddy, unread chats")).toBeVisible();
  expect(view.queryByText("/repo")).toBeNull();
});

it("leads a pinned project with one icon: its server when given, else the folder", () => {
  const view = render(<SidebarProjectRow onPress={jest.fn()} project={project} />);
  expect(view.queryByLabelText("Server Buddy")).toBeNull();
  expect(view.queryByText("folder-outline")).toBeVisible();
  view.rerender(
    <SidebarProjectRow
      onPress={jest.fn()}
      project={project}
      server={{ iconId: "desktop", name: "Buddy" }}
    />,
  );
  expect(view.getByLabelText("Server Buddy")).toBeVisible();
  expect(view.queryByText("folder-outline")).toBeNull();
});

it("keeps a failed pin update visible instead of pretending it was saved", async () => {
  const toggle = jest.fn(async () => {
    throw new Error("Server is offline");
  });
  const view = render(
    <SidebarProjectsSheet
      {...management}
      errors={[]}
      onClose={jest.fn()}
      onToggle={toggle}
      projects={[project]}
      visible
    />,
  );
  fireEvent.press(view.getByLabelText("Actions for Repo, /repo"));
  fireEvent.press(view.getByLabelText("Actions for Repo, /repo: Unpin project"));
  expect(await view.findByText("Server is offline")).toBeVisible();
  expect(view.getByLabelText("Actions for Repo, /repo")).toBeEnabled();
  expect(view.getByText("Pinned")).toBeVisible();
  expect(view.getByText("Repo")).toBeVisible();
  expect(toggle).toHaveBeenCalledWith(project);
});

it("offers durable reordering without moving the first or last project outside the list", async () => {
  const move = jest.fn(async () => undefined);
  const second = {
    ...project,
    key: "server:/second",
    name: "Second",
    path: "/second",
    subtitle: "/second",
  };
  const view = render(
    <SidebarProjectsSheet
      {...management}
      errors={[]}
      onClose={jest.fn()}
      onMove={move}
      onToggle={jest.fn()}
      projects={[project, second]}
      visible
    />,
  );
  expect(view.getByText("Manage Projects")).toBeVisible();
  expect(view.queryAllByRole("checkbox")).toHaveLength(0);
  expect(view.queryByText("Move up")).toBeNull();
  fireEvent.press(view.getByLabelText("Actions for Repo, /repo"));
  expect(view.getByLabelText("Actions for Repo, /repo: Move up")).toBeDisabled();
  fireEvent.press(view.getByLabelText("Actions for Repo, /repo: Move down"));
  expect(move).toHaveBeenCalledWith(project, 1);
  expect(
    await view.findByRole("button", { disabled: false, name: "Actions for Repo, /repo" }),
  ).toBeVisible();
  fireEvent.press(view.getByLabelText("Actions for Second, /second"));
  expect(view.getByLabelText("Actions for Second, /second: Move down")).toBeDisabled();
});

it("separates pinned order from recent activity and keeps other projects available", () => {
  const discovered = Array.from({ length: 10 }, (_, index) => ({
    ...project,
    key: `server:/${index}`,
    lastUsedAt: index,
    name: `History ${index}`,
    path: `/${index}`,
    pinned: false,
    subtitle: `/${index}`,
  }));
  const second = {
    ...project,
    key: "server:/second",
    lastUsedAt: 100,
    name: "Second",
    path: "/second",
    subtitle: "/second",
  };
  const view = render(
    <SidebarProjectsSheet
      {...management}
      errors={[]}
      onClose={jest.fn()}
      onToggle={jest.fn()}
      projects={[...discovered, project, second]}
      visible
    />,
  );
  const list = within(view.getByTestId("project-management-list"));
  expect(list.getAllByRole("button").map((row) => row.props["accessibilityLabel"])).toEqual([
    "Actions for Repo, /repo",
    "Actions for Second, /second",
    "Recent projects, 8",
    ...[9, 8, 7, 6, 5, 4, 3, 2].map((index) => `Actions for History ${index}, /${index}`),
    "Other projects, 2",
  ]);
  expect(list.queryByText("History 1")).toBeNull();
  fireEvent.press(list.getByLabelText("Other projects, 2"));
  expect(list.getByText("History 1")).toBeVisible();
  expect(list.getByText("History 0")).toBeVisible();
  fireEvent.press(list.getByLabelText("Recent projects, 8"));
  expect(list.queryByText("History 9")).toBeNull();
  expect(list.getByText("Repo")).toBeVisible();
});

it("leaves the header add action available for an empty list without empty sections", () => {
  const browse = jest.fn();
  const view = render(
    <SidebarProjectsSheet
      {...management}
      errors={[]}
      onBrowse={browse}
      onClose={jest.fn()}
      onToggle={jest.fn()}
      projects={[]}
      visible
    />,
  );
  const header = within(view.getByTestId("project-management-header"));
  expect(header.getByRole("header", { name: "Manage Projects" })).toBeVisible();
  expect(header.getByLabelText("Add project")).toHaveStyle({ height: 48, width: 48 });
  expect(header.getByLabelText("Add project")).not.toHaveStyle({
    backgroundColor: colors.surfaceContainer,
  });
  expect(header.getByText("add")).toHaveStyle({ fontSize: 20 });
  expect(view.queryByText("Pinned")).toBeNull();
  expect(view.queryByText("Recent")).toBeNull();
  expect(view.queryByText("Other")).toBeNull();
  fireEvent.press(header.getByLabelText("Add project"));
  expect(browse).toHaveBeenCalledWith("server");
});

it("virtualizes each project independently instead of mounting an expanded section as one item", () => {
  const projects = Array.from({ length: 100 }, (_, index) => ({
    ...project,
    key: `server:/${index}`,
    lastUsedAt: index,
    name: `Project ${index}`,
    path: `/${index}`,
    pinned: false,
    subtitle: `/${index}`,
  }));
  const view = render(
    <SidebarProjectsSheet
      {...management}
      errors={[]}
      onClose={jest.fn()}
      onToggle={jest.fn()}
      projects={projects}
      visible
    />,
  );
  const list = view.UNSAFE_getByType(AppList);
  expect(list.props["virtualized"]).toBe(true);
  for (const row of view.UNSAFE_getAllByType(AppListRow)) {
    expect(row.props["fixedHeight"]).toBe(listRowHeight.double);
  }
  expect(
    list.props["data"].filter((item: { kind: string }) => item.kind === "project"),
  ).toHaveLength(8);
  fireEvent.press(view.getByLabelText("Other projects, 92"));
  const expandedItems = view.UNSAFE_getByType(AppList).props["data"];
  expect(expandedItems.filter((item: { kind: string }) => item.kind === "project")).toHaveLength(
    100,
  );
  expect(expandedItems.filter((item: { kind: string }) => item.kind === "section")).toHaveLength(2);
  fireEvent.press(view.getByLabelText("Other projects, 92"));
  expect(
    view
      .UNSAFE_getByType(AppList)
      .props["data"].filter((item: { kind: string }) => item.kind === "project"),
  ).toHaveLength(8);
});

it("keeps the real project path instead of inserting a synthetic leading ellipsis", () => {
  const path = "/home/sergeigarin/Projects/CodeWide";
  const view = render(
    <SidebarProjectsSheet
      {...management}
      errors={[]}
      onClose={jest.fn()}
      onToggle={jest.fn()}
      projects={[{ ...project, path, subtitle: path }]}
      visible
    />,
  );
  expect(view.getByText(path)).toBeVisible();
  expect(view.queryByText("…/Projects/CodeWide")).toBeNull();
  expect(view.getByLabelText(`Actions for Repo, ${path}`)).toBeVisible();
});

it("keeps matching project paths on separate servers independently actionable", async () => {
  const toggle = jest.fn(async () => undefined);
  const alpha = { ...project, connectionId: "a", key: "a:/repo", subtitle: "Alpha · /repo" };
  const beta = { ...project, connectionId: "b", key: "b:/repo", subtitle: "Beta · /repo" };
  const view = render(
    <SidebarProjectsSheet
      {...management}
      errors={[]}
      onClose={jest.fn()}
      onToggle={toggle}
      projects={[alpha, beta]}
      servers={[
        { id: "a", name: "Alpha" },
        { id: "b", name: "Beta" },
      ]}
      visible
    />,
  );
  expect(view.getByText("Alpha · /repo")).toBeVisible();
  expect(view.getByText("Beta · /repo")).toBeVisible();
  fireEvent.press(view.getByLabelText("Actions for Repo, Beta · /repo"));
  fireEvent.press(view.getByLabelText("Actions for Repo, Beta · /repo: Unpin project"));
  expect(toggle).toHaveBeenCalledWith(beta);
  expect(
    await view.findByRole("button", { disabled: false, name: "Actions for Repo, Beta · /repo" }),
  ).toBeVisible();
});

it("prevents another project mutation until the current pin request settles", async () => {
  let settle: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const toggle = jest.fn(() => promise);
  const view = render(
    <SidebarProjectsSheet
      {...management}
      errors={[]}
      onClose={jest.fn()}
      onToggle={toggle}
      projects={[{ ...project, pinned: false }]}
      visible
    />,
  );
  fireEvent.press(view.getByLabelText("Actions for Repo, /repo"));
  fireEvent.press(view.getByLabelText("Actions for Repo, /repo: Pin project"));
  expect(view.getByLabelText("Actions for Repo, /repo")).toBeDisabled();
  expect(view.queryByText("ellipsis-vertical")).toBeNull();
  expect(view.getByLabelText("Add project")).toBeDisabled();
  fireEvent.press(view.getByLabelText("Actions for Repo, /repo: Pin project"));
  expect(toggle).toHaveBeenCalledTimes(1);
  await act(async () => {
    settle();
    await promise;
  });
  expect(view.getByLabelText("Actions for Repo, /repo")).toBeEnabled();
  expect(view.getByText("ellipsis-vertical")).toBeVisible();
});

it("browses the chosen server without changing the active conversation project", () => {
  const browse = jest.fn();
  const view = render(
    <SidebarProjectsSheet
      {...management}
      errors={[]}
      onBrowse={browse}
      onClose={jest.fn()}
      onToggle={jest.fn()}
      projects={[]}
      servers={[
        { id: "a", name: "Alpha" },
        { id: "b", name: "Beta" },
      ]}
      visible
    />,
  );
  fireEvent.press(view.getByLabelText("Add project"));
  expect(browse).toHaveBeenLastCalledWith(null);
  fireEvent.press(view.getByLabelText("Filter projects: Alpha"));
  fireEvent.press(view.getByLabelText("Add project"));
  expect(browse).toHaveBeenLastCalledWith("a");
  expect(view.queryByText("Add on server")).toBeNull();
  fireEvent.press(view.getByLabelText("Filter projects: Beta"));
  fireEvent.press(view.getByLabelText("Add project"));
  expect(browse).toHaveBeenLastCalledWith("b");
});
