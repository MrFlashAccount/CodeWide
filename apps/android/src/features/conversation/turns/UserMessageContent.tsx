import type { RenderContentProjection } from "@codewide/renderers";
import { ReferencedMessageText } from "../content/ReferencedMessageText";
import { isProtocolRecord } from "../protocol/protocolValue";
import { UserImageTile } from "./UserImageTile";
import Ionicons from "@expo/vector-icons/Ionicons";
import { View, type StyleProp, type ViewStyle } from "react-native";
import type { StoredDraftAttachment } from "../../../data/thread-ui-state-types";
import { MessageAttachmentCard } from "../../../rendering/MessageAttachmentCard";
import { MessageAttachmentGrid } from "../../../rendering/MessageAttachmentTile";
import { MessageVideoGallery } from "../../../rendering/MessageVideoGallery";
import { isAttachmentVideo } from "../../../rendering/videoPreview";
import { RichMarkdown } from "../../../rendering/RichMarkdown";
import { TwoRowHorizontalScroller } from "../../../rendering/TwoRowHorizontalScroller";
import {
  attachmentRenderKey,
  projectUserMessageAttachments,
  type UserMessageAttachment,
} from "../../../rendering/user-message-attachments";
import { occurrenceKey, textFingerprint } from "../../../rendering/listKey";
import { colors, iconSize } from "../../../theme";
import { AppText as Text } from "../../../ui/Typography";
import { WaveText } from "../../../ui/WaveText";
import { styles } from "./UserMessageContent.styles";
import type { TransferAccess } from "../../../data/private-transfer";

export interface UserMessageContentProps {
  content: unknown[];
  readonly fields?: RenderContentProjection["fields"] | undefined;
  getTransferAccess?: () => Promise<TransferAccess>;
  localAttachments?: readonly StoredDraftAttachment[];
  pendingText?: boolean;
  projectedAttachments?: unknown;
}

export function UserMessageContent(props: UserMessageContentProps) {
  const {
    content,
    fields,
    getTransferAccess,
    localAttachments = [],
    pendingText = false,
    projectedAttachments,
  } = props;
  function renderText(text: string, index: number, key: string) {
    const reference = fields?.[`/content/${String(index)}/text`];
    if (reference !== undefined) {
      return (
        <ReferencedMessageText
          getTransferAccess={getTransferAccess}
          key={key}
          reference={reference}
        >
          {(source) => <RichMarkdown source={source} />}
        </ReferencedMessageText>
      );
    }
    if (text.trim() === "") {
      return null;
    }
    return pendingText ? (
      <WaveText
        containerStyle={styles.pendingUserMessageShimmer}
        key={key}
        numberOfLines={0}
        style={styles.userBubbleText}
        testID="pending-user-message-shimmer"
        text={text}
      />
    ) : (
      <RichMarkdown key={key} source={text} />
    );
  }
  const attachments = projectUserMessageAttachments(
    content,
    projectedAttachments,
    localAttachments,
  );
  const imageAttachments = attachments.filter((attachment) => attachment.kind === "image");
  const videoAttachments = attachments.filter((attachment) => isAttachmentVideo(attachment.name));
  const otherAttachments = attachments.filter(
    (attachment) => attachment.kind !== "image" && !isAttachmentVideo(attachment.name),
  );
  // JSON pointers use the original index, including attachments omitted from the text layout.
  const bodyParts = content.flatMap((part, index) => {
    if (!isProtocolRecord(part)) {
      return [];
    }
    const type = typeof part["type"] === "string" ? part["type"] : "unknown";
    return ["image", "localImage", "audio", "localAudio", "mention"].includes(type)
      ? []
      : [{ index, part, type }];
  });
  const only = bodyParts.length === 1 ? bodyParts[0] : undefined;
  if (attachments.length === 0 && only?.type === "text" && typeof only.part["text"] === "string") {
    return renderText(only.part["text"], only.index, "text");
  }
  const bodyPartOccurrences = new Map<string, number>();
  return (
    <View style={userMessageContentStyle(imageAttachments.length)}>
      {imageAttachments.length > 0 && (
        <UserImageGallery
          attachments={imageAttachments}
          separatedFromBody={bodyParts.length > 0}
          {...(getTransferAccess === undefined ? {} : { getTransferAccess })}
        />
      )}
      {bodyParts.map(({ index, part, type }) => {
        const key = occurrenceKey(bodyPartOccurrences, userMessagePartIdentity(part, type));
        if (type === "text" && typeof part["text"] === "string") {
          return renderText(part["text"], index, key);
        }
        const label =
          type === "skill" && typeof part["name"] === "string"
            ? `Skill · ${part["name"]}`
            : `Attachment · ${type}`;
        return (
          <View key={key} style={styles.attachmentChip}>
            <Ionicons color={colors.textMuted} name="attach-outline" size={iconSize.inline} />
            <Text numberOfLines={1} style={styles.attachmentText}>
              {label}
            </Text>
          </View>
        );
      })}
      {videoAttachments.length > 0 && (
        <MessageVideoGallery style={userMessageAttachmentGridStyle(bodyParts.length)}>
          {videoAttachments.map((attachment) => (
            <MessageAttachmentCard
              attachment={attachment}
              key={`${attachment.kind}:${attachment.name}:${userMessageAttachmentReference(attachment)}`}
              {...(getTransferAccess === undefined ? {} : { getAccess: getTransferAccess })}
            />
          ))}
        </MessageVideoGallery>
      )}
      {otherAttachments.length > 0 && (
        <MessageAttachmentGrid style={userMessageAttachmentGridStyle(bodyParts.length)}>
          {otherAttachments.map((attachment) => (
            <MessageAttachmentCard
              attachment={attachment}
              key={`${attachment.kind}:${attachment.name}:${userMessageAttachmentReference(attachment)}`}
              {...(getTransferAccess === undefined ? {} : { getAccess: getTransferAccess })}
            />
          ))}
        </MessageAttachmentGrid>
      )}
    </View>
  );
}

function userMessagePartIdentity(part: Record<string, unknown>, type: string): string {
  if (typeof part["id"] === "string") {
    return `${type}:id:${part["id"]}`;
  }
  for (const field of ["text", "name", "path", "url"] as const) {
    const value = part[field];
    if (typeof value === "string") {
      return `${type}:${field}:${textFingerprint(value)}`;
    }
  }
  return type;
}

export function userMessageAttachmentReference(attachment: UserMessageAttachment): string {
  return attachmentRenderKey(attachment.source);
}

export function UserImageGallery({
  attachments,
  getTransferAccess,
  separatedFromBody = false,
}: {
  attachments: UserMessageAttachment[];
  getTransferAccess?: () => Promise<TransferAccess>;
  separatedFromBody?: boolean;
}) {
  const tiles = attachments.map((attachment, index) => (
    <UserImageTile
      attachment={attachment}
      attachmentCount={attachments.length}
      getTransferAccess={getTransferAccess}
      index={index}
      key={userMessageAttachmentReference(attachment)}
    />
  ));
  const galleryStyle = [
    styles.userImageGallery,
    separatedFromBody && styles.userImageSeparatedFromBody,
  ];
  return attachments.length === 1 ? (
    <View style={galleryStyle} testID="user-image-gallery">
      {tiles}
    </View>
  ) : (
    <TwoRowHorizontalScroller items={tiles} style={galleryStyle} testID="user-image-gallery" />
  );
}

function userMessageContentStyle(imageAttachmentCount: number): StyleProp<ViewStyle> {
  const contentStyles: ViewStyle[] = [styles.userMessageContent];
  if (imageAttachmentCount > 0) {
    contentStyles.push(styles.userMessageMediaContent);
  }
  return contentStyles;
}

function userMessageAttachmentGridStyle(bodyPartCount: number): StyleProp<ViewStyle> {
  return bodyPartCount > 0 ? styles.userMessageAttachmentGridSeparated : undefined;
}
