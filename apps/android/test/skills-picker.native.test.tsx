import { fireEvent, render, waitFor } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { SkillsPicker } from "../src/features/composer/skills/SkillsPicker";
import { parseCatalogSkills, assignSkillPlugins } from "../src/data/skill-catalog-adapter";
import { SkillPluginIcon } from "../src/ui/SkillPluginIcon";
import { AppList } from "../src/ui/AppList";
import { listRowHeight } from "../src/ui/AppListRow.types";
import { urlTransport } from "../src/native/urlTransport";

// WHY: Node cannot mount the Expo sheet window; the actual list and row sizing remain under test.
jest.mock("@expo/ui/community/bottom-sheet", () => {
  const { ScrollView, View } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    BottomSheet: ({ children }: { children: ReactNode }) => <View>{children}</View>,
    BottomSheetScrollView: ScrollView,
    BottomSheetView: View,
  };
});

// WHY: Expo's filesystem bridge cannot initialize in Node; icon-less fixtures still exercise the real picker and image resource owner.
jest.mock("expo-file-system/legacy", () => ({ cacheDirectory: null }));

afterEach(() => jest.restoreAllMocks());

const skills = assignSkillPlugins(
  parseCatalogSkills({
    data: [
      {
        skills: [
          {
            description: "Inspect a change",
            enabled: true,
            name: "inspect",
            path: "/inspect",
            scope: "repo",
          },
          {
            description: "Write a summary",
            enabled: true,
            name: "write",
            path: "/write",
            scope: "user",
          },
          {
            description: "Hidden",
            enabled: false,
            name: "disabled-skill",
            path: "/disabled",
            scope: "repo",
          },
        ],
      },
    ],
  }),
  new Map([
    ["/inspect", { icon: null, id: "tools", label: "Developer tools" }],
    ["/write", { icon: null, id: "writing", label: "Writing" }],
  ]),
  true,
);

it("renders plugin sections, hides disabled skills and invokes the canonical skill on tap", () => {
  const onSelect = jest.fn();
  const view = render(
    <SkillsPicker error={null} loading={false} onSelect={onSelect} skills={skills} />,
  );
  expect(view.getByText("Developer tools")).toBeVisible();
  expect(view.getByText("Writing")).toBeVisible();
  expect(view.queryByText("disabled-skill")).toBeNull();
  expect(view.queryByRole("radio")).toBeNull();
  const list = view.UNSAFE_getByType(AppList);
  expect(list.props["virtualized"]).toBe(true);
  expect(list.props["data"]).toHaveLength(4);
  expect(view.getByRole("button", { name: "inspect" })).toHaveStyle({
    height: listRowHeight.double,
  });
  fireEvent.press(view.getByRole("button", { name: "inspect" }));
  expect(onSelect).toHaveBeenCalledWith(skills[0]);
});

it("keeps search and source filters independent of plugin grouping", () => {
  const view = render(
    <SkillsPicker error={null} loading={false} onSelect={() => undefined} skills={skills} />,
  );
  fireEvent.changeText(view.getByLabelText("Search skills"), "summary");
  expect(view.queryByText("Developer tools")).toBeNull();
  expect(view.getByText("Writing")).toBeVisible();
  fireEvent.press(view.getByLabelText("Clear skill search"));
  fireEvent.press(view.getByLabelText("Filter skills: All sources"));
  fireEvent.press(view.getByLabelText("Filter skills: Project"));
  expect(view.getByText("Developer tools")).toBeVisible();
  expect(view.queryByText("Writing")).toBeNull();
  fireEvent.press(view.getByLabelText("Clear skill source filter"));
  expect(view.getByText("Writing")).toBeVisible();
});

it("distinguishes loading, unavailable and an empty enabled catalog", () => {
  const view = render(<SkillsPicker error={null} loading onSelect={() => undefined} skills={[]} />);
  expect(view.queryByText("No enabled skills for this workspace")).toBeNull();
  view.rerender(
    <SkillsPicker
      error="Server unavailable"
      loading={false}
      onSelect={() => undefined}
      skills={[]}
    />,
  );
  expect(view.getByText("Server unavailable")).toBeVisible();
  expect(view.queryByText("No enabled skills for this workspace")).toBeNull();
  view.rerender(
    <SkillsPicker
      error={null}
      loading={false}
      onSelect={() => undefined}
      skills={skills.filter((skill) => !skill.enabled)}
    />,
  );
  expect(view.getByText("No enabled skills for this workspace")).toBeVisible();
});

it("loads plugin SVG artwork through authenticated host transfer, not a phone file path", async () => {
  const fetch = jest
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(
      new Response(
        '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><path d="M0 0L24 24" /></svg>',
        { headers: { "content-type": "image/svg+xml" } },
      ),
    );
  const getAccess = jest.fn(async () => ({
    authorization: "Bearer test",
    baseUrl: "https://companion.example",
    transport: urlTransport,
  }));
  render(
    <SkillPluginIcon
      getTransferAccess={getAccess}
      plugin={{
        icon: { kind: "path", path: "/plugins/example/logo.svg" },
        id: "svg-plugin",
        label: "Example",
      }}
    />,
  );
  await waitFor(() => {
    expect(fetch).toHaveBeenCalled();
  });
  expect(getAccess).toHaveBeenCalled();
  const [url, options] = fetch.mock.calls[0] ?? [];
  expect(String(url)).toContain("https://companion.example/");
  expect(new Headers(options?.headers).get("authorization")).toBe("Bearer test");
});
