import type { PropsWithChildren } from "react";
import { Pressable, ScrollView, View, type ScrollViewProps } from "react-native";

interface PresentationSheetViewProps extends PropsWithChildren {
  contentProps?: { dismissLabel?: string; enablePanDownToClose?: boolean };
  isOpen: boolean;
  onOpenChange?(open: boolean): void;
}

export function PresentationSheetView({
  children,
  contentProps,
  isOpen,
  onOpenChange,
}: PresentationSheetViewProps): React.JSX.Element | null {
  return isOpen ? (
    <View>
      <Pressable
        accessibilityLabel={contentProps?.dismissLabel ?? "Dismiss sheet"}
        accessibilityRole="button"
        disabled={contentProps?.enablePanDownToClose === false}
        onPress={() => onOpenChange?.(false)}
      />
      {children}
    </View>
  ) : null;
}

export function PresentationSheetScrollView(props: ScrollViewProps): React.JSX.Element {
  return <ScrollView {...props} />;
}
