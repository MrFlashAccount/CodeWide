import * as Haptics from "expo-haptics";
import { cloneElement, useState } from "react";
import {
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type GestureResponderEvent,
} from "react-native";

import { useEvent } from "../react/useEvent";
import type { ActionMenuProps } from "./ActionMenu.types";
import { CodeWideMenu } from "./CodeWideMenu.native";

export type { ActionMenuItem } from "./ActionMenu.types";

export function ActionMenu({
  accessibilityLabel,
  actions,
  children,
  menuWidth = 288,
  onOpenChange,
  onSelect,
  style,
  trigger = "press",
  triggerSize,
}: ActionMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const triggerAccessibilityLabel = children.props.accessibilityLabel ?? accessibilityLabel;
  const setOpen = useEvent((open: boolean) => {
    setIsOpen(open);
    onOpenChange?.(open);
  });
  const press = useEvent((event: GestureResponderEvent) => {
    children.props.onPress?.(event);
    setOpen(true);
  });
  const longPress = useEvent((event: GestureResponderEvent) => {
    children.props.onLongPress?.(event);
    setOpen(true);
  });
  const dismiss = useEvent(() => {
    setOpen(false);
  });
  const triggerElement = cloneElement(children, {
    accessibilityLabel: triggerAccessibilityLabel,
    ...(trigger === "long-press" ? { onLongPress: longPress } : { onPress: press }),
  });
  const select = useEvent((id: string) => {
    const action = actions.find((candidate) => candidate.id === id);
    if (action === undefined || action.disabled === true) {
      return;
    }
    if (action.keepOpen !== true) {
      setOpen(false);
    }
    void Haptics.selectionAsync().catch(() => undefined);
    onSelect(id);
  });

  return (
    <View style={[styles.root, style, triggerSize]}>
      {triggerElement}
      {isOpen && (
        <OpenMenuAnchor
          actions={actions}
          fixedSize={triggerSize}
          menuWidth={menuWidth}
          onDismiss={dismiss}
          onSelect={select}
        />
      )}
    </View>
  );
}

type MenuSize = NonNullable<ActionMenuProps["triggerSize"]>;

type OpenMenuAnchorProps = {
  readonly actions: ActionMenuProps["actions"];
  readonly fixedSize: MenuSize | undefined;
  readonly menuWidth: number;
  readonly onDismiss: () => void;
  readonly onSelect: ActionMenuProps["onSelect"];
};

function OpenMenuAnchor(props: OpenMenuAnchorProps) {
  const { actions, fixedSize, menuWidth, onDismiss, onSelect } = props;
  const { width } = useWindowDimensions();
  const [measured, setMeasured] = useState<MenuSize | null>(null);
  const measure = useEvent((event: LayoutChangeEvent) => {
    const { height, width: anchorWidth } = event.nativeEvent.layout;
    setMeasured(height > 0 && anchorWidth > 0 ? { height, width: anchorWidth } : null);
  });
  const size = fixedSize ?? measured;
  return (
    <View
      onLayout={fixedSize === undefined ? measure : undefined}
      pointerEvents="box-none"
      style={StyleSheet.absoluteFill}
    >
      {size !== null && (
        <CodeWideMenu
          actions={actions}
          expanded
          menuWidth={Math.min(menuWidth, width - 24)}
          onDismiss={onDismiss}
          onSelect={onSelect}
          triggerSize={size}
        >
          <View pointerEvents="none" style={size} />
        </CodeWideMenu>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    minWidth: 0,
  },
});
