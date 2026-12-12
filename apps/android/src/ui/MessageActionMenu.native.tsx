import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import {
  createContext,
  forwardRef,
  useContext,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { StyleSheet, View } from "react-native";

import { useEvent } from "../react/useEvent";
import { useAppDialog } from "./AppDialog";
import { CodeWideMenu, type CodeWideMenuAction } from "./CodeWideMenu.native";
import type {
  MessageActionMenuProviderProps,
  MessageActionMenuRequest,
  OpenMessageActionMenu,
} from "./MessageActionMenu.types";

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

type MessageMenu = {
  readonly anchor: {
    readonly height: number;
    readonly left: number;
    readonly top: number;
    readonly width: number;
  };
  readonly generation: number;
  readonly request: MessageActionMenuRequest;
};

const MessageActionMenuHost = forwardRef<MessageActionMenuHandle>(
  function MessageActionMenuHost(_props, ref) {
    const rootRef = useRef<View>(null);
    const generationRef = useRef(0);
    const [menu, setMenu] = useState<MessageMenu | null>(null);
    const open = useEvent<OpenMessageActionMenu>((nextRequest, { height, pageX, pageY, width }) => {
      const generation = ++generationRef.current;
      rootRef.current?.measureInWindow((rootX, rootY) => {
        if (generation !== generationRef.current) {
          return;
        }
        setMenu({
          anchor: { height, left: pageX - rootX, top: pageY - rootY, width },
          generation,
          request: nextRequest,
        });
      });
    });

    useImperativeHandle(ref, () => ({ open }), [open]);

    const dismiss = useEvent(() => {
      setMenu(null);
    });
    return (
      <View collapsable={false} pointerEvents="box-none" ref={rootRef} style={styles.host}>
        {menu !== null && <OpenMessageMenu dismiss={dismiss} key={menu.generation} menu={menu} />}
      </View>
    );
  },
);

type OpenMessageMenuProps = { readonly dismiss: () => void; readonly menu: MessageMenu };
function OpenMessageMenu(props: OpenMessageMenuProps) {
  const { dismiss, menu } = props;
  const dialog = useAppDialog();
  const selectedRequest = menu.request;
  const handleSelect = useEvent((id: string) => {
    if (id !== "copy" && id !== "fork" && id !== "review") {
      return;
    }
    dismiss();
    void Haptics.selectionAsync().catch(() => undefined);
    if (id === "copy") {
      if (selectedRequest.copyText !== "") {
        Clipboard.setStringAsync(selectedRequest.copyText).catch((error: unknown) => {
          dialog.alert("Copy failed", error instanceof Error ? error.message : "Could not copy");
        });
      }
      return;
    }
    if (id === "review") {
      if (selectedRequest.onReview !== undefined) {
        void Promise.resolve(selectedRequest.onReview()).catch((error: unknown) => {
          dialog.alert(
            "Review failed",
            error instanceof Error ? error.message : "Could not review response",
          );
        });
      }
      return;
    }
    if (selectedRequest.onFork !== undefined) {
      void Promise.resolve(selectedRequest.onFork()).catch((error: unknown) => {
        dialog.alert(
          "Fork failed",
          error instanceof Error ? error.message : "Could not fork thread",
        );
      });
    }
  });
  const canCopy = selectedRequest.copyText !== "";
  const canFork = selectedRequest.onFork !== undefined;
  const canReview = selectedRequest.onReview !== undefined;
  const actions: readonly CodeWideMenuAction[] = [
    { disabled: !canCopy, icon: "copy-outline", id: "copy", label: "Copy" },
    { disabled: !canFork, icon: "git-branch-outline", id: "fork", label: "Fork" },
    {
      disabled: !canReview,
      icon: "chatbubble-ellipses-outline",
      id: "review",
      label: "Review response",
    },
  ];

  return (
    <CodeWideMenu
      actions={actions}
      expanded
      onDismiss={dismiss}
      onSelect={handleSelect}
      style={[styles.anchor, menu.anchor]}
    >
      <View pointerEvents="none" style={{ height: menu.anchor.height, width: menu.anchor.width }} />
    </CodeWideMenu>
  );
}

const styles = StyleSheet.create({
  anchor: {
    position: "absolute",
  },
  host: {
    bottom: 0,
    left: 0,
    position: "absolute",
    right: 0,
    top: 0,
  },
});
