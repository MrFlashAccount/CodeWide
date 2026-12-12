import { observable, type Observable } from "@legendapp/state";
import { useSelector } from "@legendapp/state/react";
import Ionicons from "@expo/vector-icons/Ionicons";
import { ActivityIndicator, View } from "react-native";
import type { ThreadResourcesModel } from "../../data/thread-resources-model";
import type { ThreadResourcesValue } from "../../data/workspace-resource-database";
import type { ThreadAttachmentResource } from "../../data/thread-resource-types";
import { useThreadResources } from "../../data/use-thread-resources";
import type { GetTransferAccess } from "../../data/private-transfer";
import type { DocumentPreviewRequest } from "../../rendering/DocumentPreviewHost";
import { useConstant } from "../../react/useConstant";
import { useEvent } from "../../react/useEvent";
import { colors, iconSize } from "../../theme";
import { AppList } from "../../ui/AppList";
import { useAppListItemState } from "../../ui/appListItemContext";
import { AppSheet, AppSheetScrollView } from "../../ui/AppSheet";
import { AppText as Text } from "../../ui/Typography";
import { AttachmentSearchField } from "./AttachmentSearchField";
import { styles } from "./AttachmentsFeature.styles";
import { ThreadAttachmentResourceRow } from "./ThreadAttachmentResourceRow";
import { useAttachmentRouteActions } from "./threadAttachmentRouteActions";
import { attachmentRouteState } from "./threadAttachmentRouteState";

const ATTACHMENTS_SHEET_PROPS: React.ComponentProps<typeof AppSheet>["contentProps"] = {
  contentContainerClassName: "h-full",
  dismissLabel: "Close attachments",
  enableDynamicSizing: false,
  enableOverDrag: false,
  index: 0,
  snapPoints: ["55%", "90%"],
};

/** Route-owned attachment list; media stays local while documents become child routes. */
export function ThreadAttachmentsRoute({
  cwd,
  getTransferAccess,
  model,
  onClose,
  onOpenBrowser,
  onOpenCodeDocument,
  onOpenDocument,
  onReload,
  resourceId,
  revision,
  visible,
}: {
  readonly cwd: string;
  readonly getTransferAccess: GetTransferAccess;
  readonly model: ThreadResourcesModel | null;
  readonly onClose: () => void;
  readonly onOpenBrowser: (title: string, url: string) => void;
  readonly onOpenCodeDocument: (request: DocumentPreviewRequest) => void;
  readonly onOpenDocument: (request: DocumentPreviewRequest) => void;
  readonly onReload?: () => Promise<ThreadResourcesValue>;
  readonly resourceId: string | null;
  readonly revision: string;
  readonly visible: boolean;
}): React.JSX.Element {
  const query$ = useConstant(() => observable(""));
  const handleOpenChange = useEvent((open: boolean) => {
    if (!open) {
      onClose();
    }
  });
  const resource = useThreadResources(model, resourceId, onReload, { revision });
  const { attachments, error, pending, ready } = attachmentRouteState(resource);
  const openAttachment = useAttachmentRouteActions({
    cwd,
    getTransferAccess,
    onOpenBrowser,
    onOpenCodeDocument,
    onOpenDocument,
  });
  return (
    <AppSheet
      contentProps={ATTACHMENTS_SHEET_PROPS}
      isOpen={visible}
      onOpenChange={handleOpenChange}
    >
      <AttachmentRouteHeader count={attachments.length} loading={pending && !ready} />
      <AttachmentSearchField query$={query$} />
      <AttachmentRouteList
        attachments={attachments}
        error={error}
        onOpenAttachment={openAttachment}
        query$={query$}
        ready={ready}
      />
    </AppSheet>
  );
}

function AttachmentRouteHeader({
  count,
  loading,
}: {
  readonly count: number;
  readonly loading: boolean;
}): React.JSX.Element {
  return (
    <View style={styles.menuTitleRow}>
      <View style={styles.sheetHeaderIconSlot}>
        <Ionicons color={colors.textMuted} name="attach-outline" size={iconSize.action} />
      </View>
      <Text numberOfLines={1} style={styles.sheetTitle}>
        {`Attachments · ${String(count)}`}
      </Text>
      <View style={styles.flex} />
      {loading ? <ActivityIndicator color={colors.accent} size="small" /> : null}
    </View>
  );
}

function AttachmentRouteList({
  attachments,
  error,
  onOpenAttachment,
  query$,
  ready,
}: {
  readonly attachments: readonly ThreadAttachmentResource[];
  readonly error: string | null;
  readonly onOpenAttachment: (attachment: ThreadAttachmentResource) => void;
  readonly query$: Observable<string>;
  readonly ready: boolean;
}): React.JSX.Element {
  const query = useSelector(() => query$.get().trim().toLowerCase());
  const matches =
    query === ""
      ? attachments
      : attachments.filter(
          (item) =>
            item.name.toLowerCase().includes(query) ||
            item.path?.toLowerCase().includes(query) === true,
        );
  const emptyMessage =
    attachments.length === 0 ? "No attachments in this thread." : "No matching attachments.";
  return (
    <>
      {error === null ? null : <Text style={styles.errorText}>{error}</Text>}
      <AppList
        contentContainerStyle={styles.threadResourcesContent}
        data={matches}
        empty={
          ready && error === null ? <Text style={styles.menuNotice}>{emptyMessage}</Text> : null
        }
        keyboardShouldPersistTaps="handled"
        keyExtractor={(attachment) => attachment.key}
        renderItem={({ item }) => (
          <AttachmentRouteRow attachment={item} onOpenAttachment={onOpenAttachment} />
        )}
        scrollComponent={AppSheetScrollView}
        style={styles.menuScroll}
        virtualized
      />
    </>
  );
}

function AttachmentRouteRow({
  attachment,
  onOpenAttachment,
}: {
  readonly attachment: ThreadAttachmentResource;
  readonly onOpenAttachment: (attachment: ThreadAttachmentResource) => void;
}): React.JSX.Element {
  const { position } = useAppListItemState();
  return (
    <View style={styles.threadAttachmentCell}>
      <ThreadAttachmentResourceRow
        attachment={attachment}
        onPress={() => {
          onOpenAttachment(attachment);
        }}
        position={position}
      />
    </View>
  );
}
