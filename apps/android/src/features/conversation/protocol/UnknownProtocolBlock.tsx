/** V1 UnknownProtocolBlock owner, extracted without changing interaction or resource lifetime. */
import type { RenderBlock } from "@codewide/renderers";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useContext, useState } from "react";
import { Pressable, View } from "react-native";
import { useInsideBubbleSurface } from "../../../rendering/Bubble";
import { useEvent } from "../../../react/useEvent";
import { colors, iconSize } from "../../../theme";
import { InlineIcon } from "../../../ui/InlineIcon";
import { AppText as Text } from "../../../ui/Typography";
import { CopyButton } from "../turns/MessageActionRail";
import type { GetTransferAccess } from "../../../data/private-transfer";
import { blockContentDocument } from "../content/blockContentDocument";
import { LargeContentViewerContext } from "../content/contentViewerContext";
import { protocolCopyText } from "./protocolCopyText";
import { styles } from "./UnknownProtocolBlock.styles";

export function UnknownProtocolBlock({
  block,
  getTransferAccess,
  onFixUnsupportedBlock,
}: {
  block: RenderBlock;
  getTransferAccess?: GetTransferAccess;
  onFixUnsupportedBlock?: (block: RenderBlock) => Promise<void>;
}) {
  const insideBubbleSurface = useInsideBubbleSurface();
  const openContent = useContext(LargeContentViewerContext);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rawType = typeof block.raw["type"] === "string" ? block.raw["type"] : block.kind;
  const document = blockContentDocument({
    block,
    getTransferAccess: getTransferAccess ?? null,
    inline: { presentation: "text", text: protocolCopyText(block) },
    title: `Unsupported · ${rawType}`,
  });
  const openRawContent = useEvent(() => {
    if (openContent !== null && document !== null) {
      openContent(document);
    }
  });
  const fix = async () => {
    if (onFixUnsupportedBlock === undefined || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onFixUnsupportedBlock(block);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not create renderer fix thread");
      setBusy(false);
    }
  };
  return (
    <View style={[styles.unknownCard, insideBubbleSurface && styles.bubbleNestedSurface]}>
      <Ionicons color={colors.amber} name="cube-outline" size={iconSize.action} />
      <Pressable
        accessibilityLabel={`Open unsupported block ${rawType}`}
        accessibilityRole="button"
        disabled={openContent === null || document === null}
        onPress={openRawContent}
        style={styles.flex}
      >
        <Text style={styles.unknownText}>Unsupported · {rawType}</Text>
        {error !== null && <Text style={styles.errorText}>{error}</Text>}
      </Pressable>
      <CopyButton getText={() => protocolCopyText(block)} />
      <Pressable
        accessibilityLabel={`Fix unsupported block ${rawType} in new thread`}
        accessibilityRole="button"
        disabled={busy || onFixUnsupportedBlock === undefined}
        onPress={() => void fix()}
        style={[
          styles.unknownFixButton,
          (busy || onFixUnsupportedBlock === undefined) && styles.disabled,
        ]}
      >
        <InlineIcon
          color={colors.onPrimary}
          name={busy ? "hourglass-outline" : "construct-outline"}
          role="label"
        />
        <Text style={styles.unknownFixText}>{busy ? "Starting" : "Fix"}</Text>
      </Pressable>
    </View>
  );
}
