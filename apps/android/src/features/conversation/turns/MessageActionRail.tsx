import type { RenderContentReference } from "@codewide/renderers";
import type { GetTransferAccess } from "../../../data/private-transfer";
import { useEvent } from "../../../react/useEvent";
import { useMessageText, type MessageSource } from "../content/useMessageText";
import * as Clipboard from "expo-clipboard";
import { useRef } from "react";
import { Pressable, View } from "react-native";
import { colors, controlHitSlop } from "../../../theme";
import { InlineIcon } from "../../../ui/InlineIcon";
import { useMessageActionMenu } from "../../../ui/MessageActionMenu";
import type { MessageActionMenuRequest } from "../../../ui/MessageActionMenu.types";
import { OverflowMenuButton } from "../../../ui/OverflowMenuButton";
import { styles } from "./MessageActionRail.styles";

export function CopyButton({
  compact = false,
  getText,
  text,
}: {
  compact?: boolean;
  getText?: () => string;
  text?: string;
}) {
  return (
    <Pressable
      accessibilityLabel="Copy"
      hitSlop={controlHitSlop.compact}
      onPress={() => void Clipboard.setStringAsync(getText?.() ?? text ?? "")}
      style={compact ? styles.copyButtonCompact : styles.copyButton}
    >
      <InlineIcon color={colors.textMuted} name="copy-outline" role="label" />
    </Pressable>
  );
}

export interface MessageActionRailProps {
  readonly getTransferAccess: GetTransferAccess | undefined;
  readonly reference: RenderContentReference | undefined;
  readonly request: MessageActionMenuRequest;
}

/** Copy never receives a transport preview, even while the message is loading. */
export function MessageActionRail(props: MessageActionRailProps) {
  const { getTransferAccess, reference, request } = props;
  return reference === undefined ? (
    <MessageActions request={request} />
  ) : (
    <ReferencedActions
      getTransferAccess={getTransferAccess}
      reference={reference}
      request={request}
    />
  );
}

function ReferencedActions(props: MessageActionRailProps & MessageSource) {
  const { data } = useMessageText(props);
  return <MessageActions copyText={data ?? ""} request={props.request} />;
}

interface MessageActionsProps {
  readonly copyText?: string;
  readonly request: MessageActionMenuRequest;
}

function MessageActions(props: MessageActionsProps) {
  const openMessageActions = useMessageActionMenu();
  const actionButtonRef = useRef<View>(null);
  const openActions = useEvent(() => {
    actionButtonRef.current?.measureInWindow((pageX, pageY, width, height) => {
      const request =
        props.copyText === undefined
          ? props.request
          : { ...props.request, copyText: props.copyText };
      openMessageActions(request, { height, pageX, pageY, width });
    });
  });
  return (
    <View style={styles.messageActionRail}>
      <OverflowMenuButton
        accessibilityLabel="Message actions"
        onPress={openActions}
        ref={actionButtonRef}
        size="compact"
        style={styles.messageActionButton}
        tone="dim"
      />
    </View>
  );
}
