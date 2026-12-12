import Ionicons from "@expo/vector-icons/Ionicons";
import * as Clipboard from "expo-clipboard";
import {
  createContext,
  forwardRef,
  useContext,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useEvent } from "../react/useEvent";
import { colors, spacing, typeScale, iconSize, layoutSize, radii } from "../theme";
import { OverlayPresentation, type OverlayLifetime } from "./OverlayPresentation";
import { PresentedAppSheet } from "./AppSheet";
import { useAppDialog } from "./AppDialog";
import type {
  MessageActionMenuProviderProps,
  MessageActionMenuRequest,
  OpenMessageActionMenu,
} from "./MessageActionMenu.types";
import { AppText as Text } from "./Typography";

type MessageActionMenuHandle = {
  open: OpenMessageActionMenu;
};

const MessageActionMenuContext = createContext<OpenMessageActionMenu | null>(null);

export function useMessageActionMenu(): OpenMessageActionMenu {
  const open = useContext(MessageActionMenuContext);
  if (open === null) {
    throw new Error("Message actions require MessageActionMenuProvider");
  }
  return open;
}

export function MessageActionMenuProvider({ children }: MessageActionMenuProviderProps) {
  const hostRef = useRef<MessageActionMenuHandle>(null);
  const open = useEvent<OpenMessageActionMenu>((request, event) => {
    hostRef.current?.open(request, event);
  });

  return (
    <MessageActionMenuContext.Provider value={open}>
      {children}
      <MessageActionMenuHost ref={hostRef} />
    </MessageActionMenuContext.Provider>
  );
}

const MessageActionMenuHost = forwardRef<MessageActionMenuHandle>(
  function MessageActionMenuHost(_props, ref) {
    const [request, setRequest] = useState<MessageActionMenuRequest | null>(null);
    const open = useEvent<OpenMessageActionMenu>((nextRequest) => {
      setRequest(nextRequest);
    });
    useImperativeHandle(ref, () => ({ open }), [open]);
    const setOpen = useEvent((next: boolean) => {
      if (!next) {
        setRequest(null);
      }
    });
    return (
      <OverlayPresentation value={request}>
        {(current, lifetime) => (
          <OpenMessageMenu {...lifetime} request={current} setOpen={setOpen} />
        )}
      </OverlayPresentation>
    );
  },
);

type OpenMessageMenuProps = OverlayLifetime & {
  readonly request: MessageActionMenuRequest;
  readonly setOpen: (open: boolean) => void;
};
function OpenMessageMenu(props: OpenMessageMenuProps) {
  const { request, setOpen, ...lifetime } = props;
  const dialog = useAppDialog();
  const copy = useEvent(() => {
    if (request.copyText === "") {
      return;
    }
    setOpen(false);
    Clipboard.setStringAsync(request.copyText).catch((error: unknown) => {
      dialog.alert("Copy failed", error instanceof Error ? error.message : "Could not copy");
    });
  });
  const fork = useEvent(() => {
    const onFork = request.onFork;
    if (onFork === undefined) {
      return;
    }
    setOpen(false);
    void Promise.resolve(onFork()).catch((error: unknown) => {
      dialog.alert("Fork failed", error instanceof Error ? error.message : "Could not fork thread");
    });
  });
  const review = useEvent(() => {
    const onReview = request.onReview;
    if (onReview === undefined) {
      return;
    }
    setOpen(false);
    void Promise.resolve(onReview()).catch((error: unknown) => {
      dialog.alert(
        "Review failed",
        error instanceof Error ? error.message : "Could not review response",
      );
    });
  });

  return (
    <PresentedAppSheet
      {...lifetime}
      contentProps={{ enableDynamicSizing: true, index: 0 }}
      onOpenChange={setOpen}
    >
      <View style={styles.content}>
        <Pressable
          accessibilityRole="menuitem"
          disabled={request.copyText === ""}
          onPress={copy}
          style={({ pressed }) => [
            styles.item,
            pressed && styles.pressed,
            request.copyText === "" && styles.disabled,
          ]}
        >
          <Ionicons color={colors.textMuted} name="copy-outline" size={iconSize.action} />
          <Text style={styles.label}>Copy</Text>
        </Pressable>
        <Pressable
          accessibilityRole="menuitem"
          disabled={request.onFork === undefined}
          onPress={fork}
          style={({ pressed }) => [
            styles.item,
            pressed && styles.pressed,
            request.onFork === undefined && styles.disabled,
          ]}
        >
          <Ionicons color={colors.textMuted} name="git-branch-outline" size={iconSize.action} />
          <Text style={styles.label}>Fork</Text>
        </Pressable>
        <Pressable
          accessibilityRole="menuitem"
          disabled={request.onReview === undefined}
          onPress={review}
          style={({ pressed }) => [
            styles.item,
            pressed && styles.pressed,
            request.onReview === undefined && styles.disabled,
          ]}
        >
          <Ionicons
            color={colors.textMuted}
            name="chatbubble-ellipses-outline"
            size={iconSize.action}
          />
          <Text style={styles.label}>Review response</Text>
        </Pressable>
      </View>
    </PresentedAppSheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.optical },
  disabled: { opacity: 0.42 },
  item: {
    alignItems: "center",
    borderRadius: radii.medium,
    flexDirection: "row",
    gap: spacing.sm,
    minHeight: layoutSize.header,
    paddingHorizontal: spacing.sm,
  },
  label: {
    color: colors.text,
    flex: 1,
    ...typeScale.body,
    fontFamily: "RobotoFlex-Medium",
  },
  pressed: { backgroundColor: colors.surfaceContainerHigh },
});
