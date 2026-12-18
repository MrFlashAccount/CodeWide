import { fireEvent, render } from "@testing-library/react-native";
import { clip, Shapes } from "@expo/ui/jetpack-compose/modifiers";
import type { ReactNode } from "react";
import { Pressable, Text } from "react-native";
import { AppListRow } from "../src/ui/AppListRow.android";
import { listRowHeight } from "../src/ui/AppListRow.types";
import { iconSize, radii } from "../src/theme";

// WHY: Jest cannot mount Expo Compose view managers. Preserve the real adapter and
// modifier dispatch; replace only external native hosts with React Native hosts.
jest.mock("@expo/ui/jetpack-compose", () => {
  const Native = jest.requireActual<typeof import("react-native")>("react-native");
  interface MockContainerProps {
    children?: ReactNode;
  }
  interface MockItemProps extends MockContainerProps {
    modifiers: { $type: string; eventListener?: () => void }[];
  }
  const Slot = (props: MockContainerProps) => <Native.View>{props.children}</Native.View>;
  const Host = (props: MockContainerProps) => <Native.View {...props} testID="native-list-host" />;
  const Icon = (props: { size: number; source: unknown; tint: string }) => (
    <Native.View {...props} testID="compose-icon" />
  );
  const CircularProgressIndicator = (props: {
    modifiers: { $type: string; height?: number; width?: number }[];
  }) => {
    const dimensions = props.modifiers.find((modifier) => modifier.$type === "size");
    return (
      <Native.View
        style={{ height: dimensions?.height, width: dimensions?.width }}
        testID="compose-progress"
      />
    );
  };
  const Item = (props: MockItemProps) => (
    <Native.Pressable
      dataSet={{ modifiers: JSON.stringify(props.modifiers) }}
      onPress={() =>
        props.modifiers.find((modifier) => modifier.$type === "clickable")?.eventListener?.()
      }
      testID="native-list-item"
    >
      {props.children}
    </Native.Pressable>
  );
  return {
    Box: Slot,
    Host,
    Icon,
    CircularProgressIndicator,
    Row: Slot,
    Text: Native.Text,
    ListItem: Object.assign(Item, {
      HeadlineContent: Slot,
      LeadingContent: Slot,
      SupportingContent: Slot,
      TrailingContent: Slot,
    }),
  };
});

it("keeps custom accessory rows entirely in RN without embedding native islands", () => {
  const view = render(
    <AppListRow
      description="Connected"
      descriptionLeading={<Text>Lock</Text>}
      leading={<Text>Server icon</Text>}
      title="Buddy"
      trailing={<Text>Open</Text>}
    />,
  );
  expect(view.queryByTestId("native-list-host")).toBeNull();
  expect(view.getByText("Server icon")).toBeVisible();
  expect(view.getByText("Lock")).toBeVisible();
  expect(view.getByText("Open")).toBeVisible();
  expect(view.getByText("Buddy")).toBeVisible();
  expect(view.getByText("Connected")).toBeVisible();
});

it("uses the latest callback when a virtual cell is reused and disables activation", () => {
  const first = jest.fn();
  const second = jest.fn();
  const view = render(<AppListRow description="User · file" onPress={first} title="First file" />);
  fireEvent.press(view.getByTestId("native-list-item"));
  expect(first).toHaveBeenCalledTimes(1);
  view.rerender(<AppListRow onPress={second} title="Second file" />);
  expect(view.queryByText("User · file")).toBeNull();
  fireEvent.press(view.getByTestId("native-list-item"));
  expect(second).toHaveBeenCalledTimes(1);
  expect(first).toHaveBeenCalledTimes(1);
  view.rerender(<AppListRow disabled onPress={second} title="Second file" />);
  fireEvent.press(view.getByTestId("native-list-item"));
  expect(second).toHaveBeenCalledTimes(1);
});

it.each([listRowHeight.single, listRowHeight.double])(
  "keeps exact virtual-cell geometry at height %s without waiting for native measurement",
  (fixedHeight) => {
    const title = "A very long filename ".repeat(30);
    const view = render(
      <AppListRow fixedHeight={fixedHeight} position="first" testID="file" title={title} />,
    );
    expect(view.getByTestId("file")).toHaveStyle({ height: fixedHeight });
    expect(view.getByTestId("native-list-host")).toHaveStyle({ height: fixedHeight });
    expect(view.getByTestId("native-list-host").props["matchContents"]).toEqual({
      vertical: false,
    });
    expect(view.getByTestId("file").props["accessibilityLabel"]).toBe(title);
    expect(view.getByText(title).props["maxLines"]).toBe(1);
  },
);

it("clips the Compose surface to the grouped bottom corners of the last row", () => {
  const view = render(<AppListRow position="last" title="Last option" />);
  const modifiers = JSON.parse(view.getByTestId("native-list-item").props["dataSet"].modifiers);
  expect(modifiers).toContainEqual(
    clip(Shapes.RoundedCorner({ bottomEnd: radii.medium, bottomStart: radii.medium })),
  );
});

it("keeps secondary actions separate and exposes selection and the description accessory", () => {
  const open = jest.fn();
  const secondary = jest.fn();
  const view = render(
    <AppListRow
      description="localhost"
      descriptionLeading={<Text>Secure connection</Text>}
      onPress={open}
      selected
      title="Server"
      trailing={
        <Pressable accessibilityLabel="Row actions" accessibilityRole="button" onPress={secondary}>
          <Text>Menu</Text>
        </Pressable>
      }
    />,
  );
  expect(view.getByText("checkmark")).toBeVisible();
  expect(view.getByText("Secure connection")).toBeVisible();
  expect(view.getByRole("radio", { checked: true, name: "Server" })).toBeVisible();
  fireEvent.press(view.getByRole("button", { name: "Row actions" }));
  expect(secondary).toHaveBeenCalledTimes(1);
  expect(open).not.toHaveBeenCalled();
  fireEvent.press(view.getByRole("radio", { checked: true, name: "Server" }));
  expect(open).toHaveBeenCalledTimes(1);
});

it("keeps controlled selection rows in one renderer before and after selection", () => {
  const view = render(
    <AppListRow description="Calm and clear" onPress={() => {}} selected={false} title="Voice" />,
  );
  expect(view.queryByTestId("native-list-host")).toBeNull();
  expect(view.getByRole("radio", { checked: false, name: "Voice" })).toBeVisible();

  view.rerender(
    <AppListRow description="Calm and clear" onPress={() => {}} selected title="Voice" />,
  );
  expect(view.queryByTestId("native-list-host")).toBeNull();
  expect(view.getByRole("radio", { checked: true, name: "Voice" })).toBeVisible();
});

it("reserves a secondary action slot but exposes its button only when visible", () => {
  const play = jest.fn();
  const view = render(
    <AppListRow
      onPress={() => {}}
      selected={false}
      title="Voice"
      trailingAction={{
        accessibilityLabel: "Play voice sample",
        busy: false,
        icon: { name: "play-circle-outline" },
        onPress: play,
        visible: false,
      }}
    />,
  );
  expect(view.queryByRole("button", { name: "Play voice sample" })).toBeNull();

  view.rerender(
    <AppListRow
      onPress={() => {}}
      selected
      title="Voice"
      trailingAction={{
        accessibilityLabel: "Play voice sample",
        busy: false,
        icon: { name: "play-circle-outline" },
        onPress: play,
        visible: true,
      }}
    />,
  );
  fireEvent.press(view.getByRole("button", { name: "Play voice sample" }));
  expect(play).toHaveBeenCalledTimes(1);
});

it("exposes primary and secondary custom-row buttons as separate labelled targets", () => {
  const open = jest.fn();
  const pin = jest.fn();
  const view = render(
    <AppListRow
      accessibilityLabel="Open folder"
      onPress={open}
      title="Folder"
      trailing={
        <Pressable accessibilityLabel="Pin folder" accessibilityRole="button" onPress={pin}>
          <Text>Pin</Text>
        </Pressable>
      }
    />,
  );
  fireEvent.press(view.getByRole("button", { name: "Open folder" }));
  expect(open).toHaveBeenCalledTimes(1);
  expect(pin).not.toHaveBeenCalled();
  fireEvent.press(view.getByRole("button", { name: "Pin folder" }));
  expect(pin).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledTimes(1);
});

it("renders icon-bearing rows with the synchronous RN icon renderer", () => {
  const open = jest.fn();
  const view = render(
    <AppListRow
      description="Local folder"
      descriptionIcon={{ name: "lock-closed", size: 14 }}
      leadingIcon={{ color: "#123456", name: "folder-outline", size: 24 }}
      onPress={open}
      selected
      title="Project"
      trailingIcon={{ name: "chevron-forward" }}
    />,
  );
  expect(view.queryByTestId("native-list-host")).toBeNull();
  expect(view.getByText("folder-outline")).toHaveStyle({ color: "#123456", fontSize: 24 });
  expect(view.getByText("lock-closed")).toBeVisible();
  expect(view.getByText("chevron-forward")).toBeVisible();
  expect(view.getByText("checkmark")).toBeVisible();
  expect(view.getByRole("radio", { checked: true, name: "Project" })).toBeVisible();
  fireEvent.press(view.getByRole("radio", { checked: true, name: "Project" }));
  expect(open).toHaveBeenCalledTimes(1);
});

it("switches from native progress to a synchronous RN icon when a cell is recycled", () => {
  const view = render(<AppListRow onPress={() => {}} title="Project" trailingBusy />);
  expect(view.getByTestId("compose-progress")).toBeVisible();
  expect(view.getByTestId("compose-progress")).toHaveStyle({
    height: iconSize.inline,
    width: iconSize.inline,
  });
  expect(view.getByRole("button", { busy: true, name: "Project" })).toBeVisible();
  view.rerender(
    <AppListRow onPress={() => {}} title="Project" trailingIcon={{ name: "chevron-forward" }} />,
  );
  expect(view.queryByTestId("compose-progress")).toBeNull();
  expect(view.queryByTestId("native-list-host")).toBeNull();
  expect(view.getByText("chevron-forward")).toBeVisible();
  expect(view.getByRole("button", { busy: false, name: "Project" })).toBeVisible();
});

it("preserves fixed dimensions and updates actions when custom content changes", () => {
  const first = jest.fn();
  const second = jest.fn();
  const view = render(
    <AppListRow
      fixedHeight={72}
      leading={<Text>Avatar</Text>}
      onPress={first}
      selected
      testID="row"
      title="First"
    />,
  );
  expect(view.getByTestId("row")).toHaveStyle({ height: 72 });
  fireEvent.press(view.getByText("First"));
  view.rerender(
    <AppListRow
      fixedHeight={72}
      leading={<Text>Avatar 2</Text>}
      onPress={second}
      selected
      testID="row"
      title="Second"
    />,
  );
  fireEvent.press(view.getByText("Second"));
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(1);
  expect(view.queryByTestId("native-list-host")).toBeNull();
  expect(view.getByRole("radio", { checked: true, name: "Second" })).toBeVisible();
});
