import type { RenderBlock } from "@codewide/renderers";
import { View } from "react-native";
import type { TransferAccess } from "../../../data/private-transfer";
import { CompleteMarkdownDocument } from "../../../rendering/CompleteMarkdown";
import { prepareCompleteMarkdown } from "../../../rendering/prepareCompleteMarkdown";
import { completeMarkdownStyles } from "../../../rendering/CompleteMarkdown.styles";
import type { ContentReviewTarget } from "../../../rendering/content-review";
import { SearchMessage } from "../../../rendering/SearchMessageFocus";
import { ReferencedMessageText } from "./ReferencedMessageText";

/** Render one complete response for inline and referenced Markdown alike. */
export function AgentResponseMarkdown({
  block,
  getTransferAccess,
  onVisibilityLayout,
  visibilityRef,
}: {
  block: RenderBlock;
  getTransferAccess?: (forceRefresh?: boolean) => Promise<TransferAccess>;
  onVisibilityLayout?: () => void;
  visibilityRef?: (node: View | null) => void;
}) {
  const reviewTarget: ContentReviewTarget = {
    id: `agent-response:${block.key}`,
    label: "Completed agent response",
    reference: block.key,
  };
  const reference = block.content?.fields["/text"] ?? null;
  function renderText(source: string) {
    const document = prepareCompleteMarkdown(source);
    return (
      <View
        onLayout={onVisibilityLayout}
        ref={visibilityRef}
        style={[
          completeMarkdownStyles.document,
          document.fill && completeMarkdownStyles.documentFill,
        ]}
      >
        <SearchMessage itemId={block.raw["id"]}>
          <CompleteMarkdownDocument document={document} reviewTarget={reviewTarget} />
        </SearchMessage>
      </View>
    );
  }
  return reference === null ? (
    renderText(block.body ?? "")
  ) : (
    <ReferencedMessageText getTransferAccess={getTransferAccess} reference={reference}>
      {renderText}
    </ReferencedMessageText>
  );
}
