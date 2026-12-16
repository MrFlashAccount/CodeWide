import type { ReactElement } from "react";
import { Pressable } from "react-native";
import { useEvent } from "../../../react/useEvent";
import { typeScale } from "../../../theme";
import { AppText } from "../../../ui/Typography";
import { WaveText } from "../../../ui/WaveText";
import { styles } from "./AgentResponseMarkdown.styles";
import { useMessageText, type MessageSource } from "./useMessageText";

interface ReferencedMessageTextProps extends MessageSource {
  readonly children: (text: string) => ReactElement;
}

/** Transport previews are never message text, including while a previous version's cache loads. */
export function ReferencedMessageText(props: ReferencedMessageTextProps): ReactElement {
  const query = useMessageText(props);
  const retry = useEvent(() => {
    // The query owns the error and renders its retry action again on failure.
    query.refetch().catch(() => undefined);
  });
  if (query.data !== undefined) {
    return props.children(query.data);
  }
  if (props.getTransferAccess === undefined) {
    return <AppText style={styles.errorText}>Message content unavailable</AppText>;
  }
  if (query.isError) {
    return (
      <Pressable accessibilityRole="button" onPress={retry}>
        <AppText style={styles.errorText}>Couldn’t load message · Retry</AppText>
      </Pressable>
    );
  }
  return <WaveText style={typeScale.body} text="Message" />;
}
