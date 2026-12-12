import type { BottomSheetProps } from "@expo/ui/community/bottom-sheet";
import {
  Host,
  ModalBottomSheet,
  RNHostView,
  type ModalBottomSheetRef,
} from "@expo/ui/jetpack-compose";
import { width as composeWidth } from "@expo/ui/jetpack-compose/modifiers";
import { useEffect, useRef, type ComponentPropsWithRef, type ReactNode } from "react";
import {
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { useEvent } from "../react/useEvent";
import { spacing } from "../theme";
import type { SheetPerformanceSurface } from "../presentation/diagnostics/sheetPerformanceSurface";
import { OverlaySurfaceProvider } from "./OverlaySurfaceContext";
import { RecoverableRenderBoundary } from "./RecoverableRenderBoundary";
import { APP_SHEET_MAX_WIDTH } from "./appSheetGeometry";
import { SheetBackProvider, useSheetDismissController } from "./sheetNavigation";
import { OverlayPresentation, type OverlayLifetime } from "./OverlayPresentation";

// Material's standard sheet width. Both layout trees must receive the same
// constraint: RNHostView(matchContents) otherwise forces window-wide Yoga
// content into the narrower Material surface on tablets and unfolded devices.
type AppSheetContentProps = Omit<
  BottomSheetProps,
  "children" | "index" | "onChange" | "onClose" | "onDismiss" | "ref"
> & {
  backgroundClassName?: string;
  bottomInset?: number;
  className?: string;
  contentContainerClassName?: string;
  detached?: boolean;
  /** Non-Android compatibility; Material owns the native handle semantics. */
  dismissLabel?: string;
  index?: number;
  maxDynamicContentSize?: number;
  performanceSurface?: SheetPerformanceSurface;
  style?: StyleProp<ViewStyle>;
  topInset?: number;
};

type AppSheetProps = {
  children: ReactNode;
  contentProps: AppSheetContentProps;
  isOpen: boolean;
  onDismissRequest?: () => void;
  onOpenChange: (isOpen: boolean) => void;
};

/** Keeps window geometry and back navigation attached only through presentation and dismissal. */
export function AppSheet(props: AppSheetProps): React.JSX.Element {
  return (
    <OverlayPresentation value={props.isOpen ? true : null}>
      {(_, lifetime) => <PresentedAppSheet {...props} {...lifetime} />}
    </OverlayPresentation>
  );
}

/** The platform surface for a sheet whose feature hooks live inside OverlayPresentation. */
export function PresentedAppSheet(props: AppSheetProps & OverlayLifetime): React.JSX.Element {
  const { children, contentProps, isOpen, onDismissed, onDismissRequest, onOpenChange } = props;
  const { width: windowWidth } = useWindowDimensions();
  const width = Math.min(windowWidth, APP_SHEET_MAX_WIDTH);
  const sheetRef = useRef<ModalBottomSheetRef>(null);
  const closeSheet = useEvent(() => {
    if (isOpen) {
      onOpenChange(false);
    }
  });
  const dismiss = useSheetDismissController(closeSheet, onDismissRequest);
  const expanded = contentProps.enableDynamicSizing === false;
  const fitToContents =
    contentProps.enableDynamicSizing !== false &&
    (contentProps.snapPoints === undefined || contentProps.snapPoints.length === 0);
  const hasMultipleSnapPoints = (contentProps.snapPoints?.length ?? 0) > 1;
  const maxIndex = Math.max(0, (contentProps.snapPoints?.length ?? 1) - 1);
  const initialFullyExpanded = hasMultipleSnapPoints && (contentProps.index ?? 0) === maxIndex;
  const finishClose = useEvent(onDismissed);
  useEffect(() => {
    if (isOpen) {
      return;
    }
    const hide = sheetRef.current?.hide();
    if (hide === undefined) {
      finishClose();
    } else {
      void hide.then(finishClose, finishClose);
    }
  }, [finishClose, isOpen]);

  return (
    <Host colorScheme="dark" pointerEvents="none" style={{ position: "absolute", width }}>
      <ModalBottomSheet
        initialFullyExpanded={initialFullyExpanded}
        modifiers={[composeWidth(width)]}
        {...(isOpen && dismiss.canGoBack ? { onBackPress: dismiss.requestDismiss } : {})}
        onDismissRequest={closeSheet}
        properties={{
          shouldDismissOnBackPress: contentProps.enablePanDownToClose ?? true,
          shouldDismissOnClickOutside: contentProps.enablePanDownToClose ?? true,
        }}
        ref={sheetRef}
        sheetGesturesEnabled={contentProps.enablePanDownToClose ?? true}
        showDragHandle={contentProps.enablePanDownToClose ?? true}
        skipPartiallyExpanded={fitToContents || !hasMultipleSnapPoints}
      >
        <RNHostView matchContents={fitToContents}>
          <View
            style={[
              styles.content,
              expanded && styles.expandedContent,
              !fitToContents && styles.fixedHostContent,
              contentProps.style,
            ]}
            testID={`performance-sheet:${contentProps.performanceSurface ?? "sheet"}`}
          >
            <OverlaySurfaceProvider surface="native-sheet">
              <RecoverableRenderBoundary label="Bottom sheet content" scope="dialog">
                <SheetBackProvider register={dismiss.register}>{children}</SheetBackProvider>
              </RecoverableRenderBoundary>
            </OverlaySurfaceProvider>
          </View>
        </RNHostView>
      </ModalBottomSheet>
    </Host>
  );
}

/** Also serves as LegendList's scroll host, preserving its ref, events and sheet gesture handoff. */
export function AppSheetScrollView(props: ComponentPropsWithRef<typeof ScrollView>) {
  return <ScrollView {...props} nestedScrollEnabled={props.nestedScrollEnabled ?? true} />;
}

const styles = StyleSheet.create({
  content: {
    alignSelf: "stretch",
    minWidth: 0,
    paddingBottom: spacing.sm,
    paddingHorizontal: spacing.md,
  },
  expandedContent: {
    flex: 1,
    minHeight: 0,
    paddingBottom: 0,
  },
  fixedHostContent: {
    flexGrow: 1,
    height: 0,
  },
});
