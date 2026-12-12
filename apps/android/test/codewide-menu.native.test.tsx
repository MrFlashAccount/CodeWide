import { fireEvent, render, within } from "@testing-library/react-native";
import type { ReactNode } from "react";
import { Image, Pressable, Text, View } from "react-native";

import type { AppDialogProvider as DialogProvider } from "../src/ui/AppDialog";
import { useEvent } from "../src/react/useEvent";
import { ActionMenu } from "../src/ui/ActionMenu.native";
import { ComposerDeliveryMenu } from "../src/features/composer/ComposerDeliveryMenu.native";
import {
  MessageActionMenuProvider,
  useMessageActionMenu,
} from "../src/ui/MessageActionMenu.native";
import { CodeWideMenu } from "../src/ui/CodeWideMenu.native";

// The shared Jest resolver maps the extensionless provider to a dialog recorder.
const { AppDialogProvider } = jest.requireActual<{ AppDialogProvider: typeof DialogProvider }>(
  "../src/ui/AppDialog.tsx",
);

// WHY: Compose slots cannot mount in Node. Replace only the Expo native host;
// exercise the real menu's selection updates and action dispatch across renders.
jest.mock("@expo/ui/jetpack-compose", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  const Host = (props: { children?: ReactNode }) => <View>{props.children}</View>;
  const RNHostView = (props: { children?: ReactNode }) => (
    <View testID="rn-bridge">{props.children}</View>
  );
  return {
    Host,
    RNHostView,
    DropdownMenu: Object.assign(Host, { Items: Host, Trigger: Host }),
  };
});
jest.mock("@expo/ui/jetpack-compose/modifiers", () => ({
  width: jest.fn(),
  fillMaxSize: () => ({}),
}));

it("keeps closed popup content outside the measured trigger and opens with the current actions", () => {
  const select = jest.fn();
  const menu = (expanded: boolean, label: string) => (
    <CodeWideMenu
      actions={[{ id: "action", label }]}
      expanded={expanded}
      onDismiss={jest.fn()}
      onSelect={select}
    >
      <Text>Trigger</Text>
    </CodeWideMenu>
  );
  const view = render(menu(false, "First choice"));
  const trigger = view.getByText("Trigger");
  expect(view.queryByTestId("rn-bridge")).toBeNull();
  expect(view.queryByText("First choice")).toBeNull();
  view.rerender(menu(true, "First choice"));
  fireEvent.press(view.getByRole("menuitem", { name: "First choice" }));
  expect(select).toHaveBeenCalledWith("action");
  view.rerender(menu(false, "Second choice"));
  expect(view.queryByText("Second choice")).toBeNull();
  expect(view.getByText("Trigger")).toBe(trigger);
  view.rerender(menu(true, "Second choice"));
  expect(view.getByRole("menuitem", { name: "Second choice" })).toBeOnTheScreen();
});

it.each([{ label: "legacy", Menu: CodeWideMenu }])(
  "$label moves selection without remounting menu rows",
  ({ Menu }) => {
    const select = jest.fn();
    const menu = (selected: string) => (
      <Menu
        actions={[
          { id: "model-a", label: "Model A", selected: selected === "model-a" },
          { id: "model-b", label: "Model B", selected: selected === "model-b" },
          { id: "other", label: "Ordinary action" },
        ]}
        expanded
        onDismiss={jest.fn()}
        onSelect={select}
      >
        <Text>Models</Text>
      </Menu>
    );
    const view = render(menu("model-a"));
    const first = view.getByRole("menuitem", { name: /Model A/ });
    const second = view.getByRole("menuitem", { name: /Model B/ });

    expect(view.getAllByText("checkmark")).toHaveLength(1);
    expect(first.props["accessibilityState"].selected).toBe(true);
    expect(within(first).getByText("checkmark")).toBeOnTheScreen();
    expect(within(second).queryByText("checkmark")).toBeNull();
    fireEvent.press(second);
    expect(select).toHaveBeenCalledWith("model-b");
    view.rerender(menu("model-b"));
    expect(view.getByRole("menuitem", { name: /Model A/ })).toBe(first);
    expect(view.getByRole("menuitem", { name: /Model B/ })).toBe(second);
    expect(view.getAllByText("checkmark")).toHaveLength(1);
    expect(within(first).queryByText("checkmark")).toBeNull();
    expect(second.props["accessibilityState"].selected).toBe(true);
    expect(within(second).getByText("checkmark")).toBeOnTheScreen();
    view.rerender(menu("model-a"));
    expect(view.getAllByText("checkmark")).toHaveLength(1);
    expect(within(first).getByText("checkmark")).toBeOnTheScreen();
    expect(within(second).queryByText("checkmark")).toBeNull();
    view.rerender(menu("none"));
    expect(view.queryByText("checkmark")).toBeNull();
  },
);

it.each([{ label: "legacy", Menu: CodeWideMenu }])(
  "$label restores RN named icons while preserving image-source icons",
  ({ Menu }) => {
    const imageSource = { uri: "https://example.invalid/icon.png" };
    const view = render(
      <Menu
        actions={[
          { icon: "folder-outline", id: "named", label: "Named icon" },
          { icon: imageSource, id: "source", label: "Image icon" },
        ]}
        expanded
        onDismiss={jest.fn()}
        onSelect={jest.fn()}
      >
        <Text>Actions</Text>
      </Menu>,
    );

    expect(view.getByText("folder-outline")).toBeOnTheScreen();
    const icons = view.UNSAFE_getAllByType(Image);
    expect(icons).toHaveLength(1);
    expect(icons[0]?.props["source"]).toBe(imageSource);
  },
);

it.each([{ label: "legacy", Menu: CodeWideMenu }])(
  "$label preserves an Ionicons name outside the Compose inventory",
  ({ Menu }) => {
    const view = render(
      <Menu
        actions={[{ icon: "american-football-outline", id: "custom", label: "Custom icon" }]}
        expanded
        onDismiss={jest.fn()}
        onSelect={jest.fn()}
      >
        <Text>Actions</Text>
      </Menu>,
    );
    expect(view.getByText("american-football-outline")).toBeOnTheScreen();

    expect(view.UNSAFE_queryAllByType(Image)).toHaveLength(0);
  },
);

it("mounts the native popup only while the menu is open and retains the trigger", () => {
  const change = jest.fn();
  const select = jest.fn();
  const view = render(
    <ActionMenu
      accessibilityLabel="Options"
      actions={[
        { id: "pin", keepOpen: true, label: "Pin" },
        { id: "apply", label: "Apply" },
      ]}
      onOpenChange={change}
      onSelect={select}
      triggerSize={{ height: 48, width: 48 }}
    >
      <Pressable accessibilityRole="button">
        <Text>Open</Text>
      </Pressable>
    </ActionMenu>,
  );
  const trigger = view.getByRole("button", { name: "Options" });
  expect(view.queryAllByTestId("rn-bridge")).toHaveLength(0);
  fireEvent.press(trigger);
  expect(view.getByRole("button", { name: "Options" })).toBe(trigger);
  fireEvent.press(view.getByRole("menuitem", { name: "Pin" }));
  expect(view.getByRole("menuitem", { name: "Apply" })).toBeVisible();
  fireEvent.press(view.getByRole("menuitem", { name: "Apply" }));
  expect(select.mock.calls).toEqual([["pin"], ["apply"]]);
  expect(change.mock.calls).toEqual([[true], [false]]);
  expect(view.queryAllByTestId("rn-bridge")).toHaveLength(0);
  expect(view.getByRole("button", { name: "Options" })).toBe(trigger);
});

it("adds the delivery menu only on long press and keeps the drag target mounted", () => {
  const select = jest.fn();
  const view = render(
    <ComposerDeliveryMenu
      actions={[{ id: "queue", label: "Queue" }]}
      onOpen={jest.fn()}
      onSelect={select}
    >
      <Pressable accessibilityRole="button" accessibilityLabel="Send">
        <Text>Send</Text>
      </Pressable>
    </ComposerDeliveryMenu>,
  );
  const trigger = view.getByRole("button", { name: "Send" });
  expect(view.queryByTestId("rn-bridge")).toBeNull();
  fireEvent(trigger, "longPress");
  fireEvent.press(view.getByRole("menuitem", { name: "Queue" }));
  expect(select).toHaveBeenCalledWith("queue");
  expect(view.queryByTestId("rn-bridge")).toBeNull();
  expect(view.getByRole("button", { name: "Send" })).toBe(trigger);
});

it("anchors a variable-width popup to the current trigger layout after release and resize", () => {
  const view = render(
    <ActionMenu
      accessibilityLabel="Options"
      actions={[{ id: "apply", label: "Apply" }]}
      onSelect={jest.fn()}
    >
      <Pressable accessibilityRole="button">
        <Text>Open</Text>
      </Pressable>
    </ActionMenu>,
  );
  const trigger = view.getByRole("button", { name: "Options" });
  fireEvent.press(trigger);
  const anchor = view.UNSAFE_getByProps({ pointerEvents: "box-none" });
  const initialWidth = 96;
  const resizedWidth = 144;
  const height = 40;
  for (const width of [initialWidth, resizedWidth]) {
    fireEvent(anchor, "layout", { nativeEvent: { layout: { height, width, x: 0, y: 0 } } });
    expect(view.UNSAFE_getByType(CodeWideMenu).props.triggerSize).toEqual({ height, width });
    expect(view.getByRole("button", { name: "Options" })).toBe(trigger);
  }
  fireEvent.press(view.getByRole("menuitem", { name: "Apply" }));
  expect(view.queryByTestId("rn-bridge")).toBeNull();
});

it("mounts message actions at the first long press and releases the host after selecting an action", () => {
  const review = jest.fn();
  const viewport = { height: 480, width: 320 };
  const anchor = { height: 20, pageX: 35, pageY: 40, width: 20 };
  const measure = jest.spyOn(View.prototype, "measureInWindow").mockImplementation((callback) => {
    callback(0, 0, viewport.width, viewport.height);
  });
  function Message() {
    const open = useMessageActionMenu();
    const handleLongPress = useEvent(() => {
      open({ copyText: "body", onReview: review }, anchor);
    });
    return (
      <Pressable accessibilityLabel="Message" onLongPress={handleLongPress}>
        <Text>Body</Text>
      </Pressable>
    );
  }
  try {
    const view = render(
      <AppDialogProvider>
        <MessageActionMenuProvider>
          <Message />
        </MessageActionMenuProvider>
      </AppDialogProvider>,
    );
    const trigger = view.getByLabelText("Message");
    expect(view.queryByTestId("rn-bridge")).toBeNull();
    fireEvent(trigger, "longPress");
    fireEvent.press(view.getByRole("menuitem", { name: "Review response" }));
    expect(review).toHaveBeenCalledTimes(1);
    expect(view.queryByTestId("rn-bridge")).toBeNull();
    expect(view.getByLabelText("Message")).toBe(trigger);
  } finally {
    measure.mockRestore();
  }
});
