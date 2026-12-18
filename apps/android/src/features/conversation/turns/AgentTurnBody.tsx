import { View } from "react-native";
import { liveStreamMetricKey } from "../../../data/operational-metrics";
import {
  ArtifactImageReferences,
  artifactImageReferences,
} from "../../../rendering/ArtifactImageReferences";
import { BubbleContent } from "../../../rendering/Bubble";
import { MessageAttachmentCard } from "../../../rendering/MessageAttachmentCard";
import { MessageAttachmentGrid } from "../../../rendering/MessageAttachmentTile";
import { MessageVideoGallery } from "../../../rendering/MessageVideoGallery";
import type { UserMessageAttachment } from "../../../rendering/user-message-attachments";
import { isAttachmentVideo } from "../../../rendering/videoPreview";
import { richMarkdownLayout } from "../../../rendering/rich-markdown-layout";
import { AppText as Text } from "../../../ui/Typography";
import { AgentResponseMarkdown } from "../content/AgentResponseMarkdown";
import { ThinkingStatus } from "../protocol/ThinkingStatus";
import { CollapsedTurnActivity, CompletedTurnHistory } from "./CompletedTurnHistory";
import { LiveAgentResponse } from "./LiveAgentResponse";
import { PreTurnLifecycleRows } from "./PreTurnLifecycleRows";
import { TurnActivitySegment } from "./TurnActivity";
import type { projectTurnPresentation } from "./turnProjection";
import { styles } from "./TurnTimelineItem.styles";
import type { TurnTimelineItemProps } from "./TurnTimelineItem.types";
import { UserImageGallery, userMessageAttachmentReference } from "./UserMessageContent";

type LiveMessagePart = Extract<
  ReturnType<typeof projectTurnPresentation>["visibleLiveActivitySequence"][number],
  { kind: "agent" }
>;

/** Agent response body preserves ordered activity, streamed output and attachment presentation. */
export function renderAgentTurnBody(
  turn: TurnTimelineItemProps["turn"],
  presentation: ReturnType<typeof projectTurnPresentation>,
  {
    animateLiveUpdates,
    compact,
    forceExpanded,
    getTransferAccess,
    latestAgentRef,
    onFixUnsupportedBlock,
    onLatestAgentLayout,
    onLoadItems,
    requestPrompt,
  }: {
    animateLiveUpdates: boolean;
    compact: boolean;
    forceExpanded: boolean;
    getTransferAccess: TurnTimelineItemProps["getTransferAccess"];
    latestAgentRef: TurnTimelineItemProps["latestAgentRef"];
    onFixUnsupportedBlock: TurnTimelineItemProps["onFixUnsupportedBlock"];
    onLatestAgentLayout: TurnTimelineItemProps["onLatestAgentLayout"];
    onLoadItems: TurnTimelineItemProps["onLoadItems"];
    requestPrompt: TurnTimelineItemProps["requestPrompt"];
  },
) {
  const artifactGroups = groupArtifacts(presentation.artifacts);
  function renderLiveMessage(part: LiveMessagePart) {
    if (part.block.content?.fields["/text"] !== undefined) {
      return (
        <AgentResponseMarkdown
          block={part.block}
          key={part.key}
          {...(getTransferAccess === undefined ? {} : { getTransferAccess })}
        />
      );
    }
    return (
      <LiveAgentResponse
        animateNew={animateLiveUpdates}
        cacheKey={part.block.key}
        fill={richMarkdownLayout(renderBlockBody(part.block)) === "fill"}
        key={part.key}
        projection={liveMarkdownProjection(presentation, part.block.key)}
        streamMetricKey={
          animateLiveUpdates
            ? liveStreamMetricKey(
                turn.connectionId,
                turn.threadId,
                presentation.rawTurn.id,
                part.block.raw["id"],
              )
            : null
        }
      />
    );
  }
  return (
    <ArtifactImageReferences.Provider value={artifactImageReferences(presentation.artifacts)}>
      <BubbleContent>
        {presentation.preTurnBlocks.length > 0 && (
          <PreTurnLifecycleRows
            blocks={presentation.preTurnBlocks}
            turnKey={turn.key}
            turnStatus={presentation.rawTurn.status}
            {...(getTransferAccess === undefined ? {} : { getTransferAccess })}
            {...(onFixUnsupportedBlock === undefined ? {} : { onFixUnsupportedBlock })}
          />
        )}
        {presentation.rawTurn.status !== "inProgress" && (
          <CompletedTurnHistory
            compact={compact}
            forceExpanded={forceExpanded}
            item={turn}
            {...(getTransferAccess === undefined ? {} : { getTransferAccess })}
            {...(onFixUnsupportedBlock === undefined ? {} : { onFixUnsupportedBlock })}
            {...(onLoadItems === undefined ? {} : { onLoadItems })}
          />
        )}
        {presentation.searchedAgentBlock !== null && (
          <AgentResponseMarkdown
            block={presentation.searchedAgentBlock}
            {...(getTransferAccess === undefined ? {} : { getTransferAccess })}
          />
        )}
        {presentation.rawTurn.status !== "inProgress" &&
          presentation.latestAgentBlock !== null &&
          presentation.hasGeneratedAgentResponse && (
            <AgentResponseMarkdown
              block={presentation.latestAgentBlock}
              {...(getTransferAccess === undefined ? {} : { getTransferAccess })}
              {...(latestAgentRef === undefined ? {} : { visibilityRef: latestAgentRef })}
              {...(onLatestAgentLayout === undefined
                ? {}
                : { onVisibilityLayout: onLatestAgentLayout })}
            />
          )}
        {presentation.rawTurn.status === "inProgress" &&
          presentation.visibleLiveActivitySequence.map((part) => {
            if (part.kind === "collapsedActivity") {
              return (
                <CollapsedTurnActivity
                  compact={compact}
                  indexes={part.indexes}
                  item={turn}
                  key={part.key}
                  {...(getTransferAccess === undefined ? {} : { getTransferAccess })}
                  {...(onFixUnsupportedBlock === undefined ? {} : { onFixUnsupportedBlock })}
                />
              );
            }
            if (part.kind === "activity") {
              return (
                <TurnActivitySegment
                  animateNew={animateLiveUpdates}
                  compact={compact}
                  key={part.key}
                  part={part}
                  turnKey={turn.key}
                  turnStatus={presentation.rawTurn.status}
                  {...(getTransferAccess === undefined ? {} : { getTransferAccess })}
                  {...(onFixUnsupportedBlock === undefined ? {} : { onFixUnsupportedBlock })}
                />
              );
            }
            return renderLiveMessage(part);
          })}
        {presentation.artifacts.length > 0 && (
          <View style={styles.userMessageContent} testID="agent-artifacts">
            {artifactGroups.images.length > 0 && (
              <UserImageGallery
                attachments={artifactGroups.images}
                {...(getTransferAccess === undefined ? {} : { getTransferAccess })}
              />
            )}
            {artifactGroups.videos.length > 0 && (
              <MessageVideoGallery style={styles.agentAttachmentGrid}>
                {artifactGroups.videos.map((attachment) => (
                  <MessageAttachmentCard
                    attachment={attachment}
                    key={userMessageAttachmentReference(attachment)}
                    {...(getTransferAccess === undefined ? {} : { getAccess: getTransferAccess })}
                  />
                ))}
              </MessageVideoGallery>
            )}
            {artifactGroups.files.length > 0 && (
              <MessageAttachmentGrid style={styles.agentAttachmentGrid}>
                {artifactGroups.files.map((attachment) => (
                  <MessageAttachmentCard
                    attachment={attachment}
                    key={userMessageAttachmentReference(attachment)}
                    {...(getTransferAccess === undefined ? {} : { getAccess: getTransferAccess })}
                  />
                ))}
              </MessageAttachmentGrid>
            )}
          </View>
        )}
        {requestPrompt}
        {presentation.showEmptyResponsePlaceholder && (
          <Text style={styles.agentPlaceholder}>
            {presentation.rawTurn.status === "interrupted"
              ? "Stopped before response was generated"
              : "No response was generated"}
          </Text>
        )}
        {!presentation.hasAgentContent && presentation.rawTurn.status === "inProgress" && (
          <ThinkingStatus running testID="turn-thinking-placeholder" text="Thinking" />
        )}
      </BubbleContent>
    </ArtifactImageReferences.Provider>
  );
}

function groupArtifacts(artifacts: readonly UserMessageAttachment[]): {
  readonly files: UserMessageAttachment[];
  readonly images: UserMessageAttachment[];
  readonly videos: UserMessageAttachment[];
} {
  const files: UserMessageAttachment[] = [];
  const images: UserMessageAttachment[] = [];
  const videos: UserMessageAttachment[] = [];
  for (const artifact of artifacts) {
    if (artifact.kind === "image") {
      images.push(artifact);
    } else if (isAttachmentVideo(artifact.name)) {
      videos.push(artifact);
    } else {
      files.push(artifact);
    }
  }
  return { files, images, videos };
}

function renderBlockBody(block: { body: string | null }): string {
  return block.body ?? "";
}

function liveMarkdownProjection(
  presentation: ReturnType<typeof projectTurnPresentation>,
  blockKey: string,
) {
  const projection = presentation.liveMarkdownProjections.get(blockKey);
  if (projection === undefined) {
    throw new Error(`Live Markdown projection is missing for block ${blockKey}`);
  }
  return projection;
}
