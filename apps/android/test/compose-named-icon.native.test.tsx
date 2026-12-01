import { render } from "@testing-library/react-native";
import type { ReactNode } from "react";

import { ComposeNamedIcon } from "../src/presentation/icons/ComposeNamedIcon";

// WHY: Expo's Compose host and asynchronous Android painter cannot execute in
// Node. Keep the real icon adapter/modifiers and simulate an unresolved painter.
jest.mock("@expo/ui/jetpack-compose", () => {
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    Box: (props: {
      children?: ReactNode;
      modifiers: { $type: string; height?: number; width?: number }[];
    }) => {
      const dimensions = props.modifiers.find((modifier) => modifier.$type === "size");
      return (
        <View
          style={{ height: dimensions?.height, width: dimensions?.width }}
          testID="native-icon-slot"
        >
          {props.children}
        </View>
      );
    },
    Icon: () => null,
  };
});

it("reserves exact icon geometry before the native painter loads and across recycled names", () => {
  const view = render(<ComposeNamedIcon color="#ffffff" name="folder-outline" size={24} />);
  expect(view.getByTestId("native-icon-slot")).toHaveStyle({ height: 24, width: 24 });
  view.rerender(<ComposeNamedIcon color="#888888" name="checkmark" size={18} />);
  expect(view.getByTestId("native-icon-slot")).toHaveStyle({ height: 18, width: 18 });
});
