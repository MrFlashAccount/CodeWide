import { useContext } from "react";
import { Linking } from "react-native";

import { useEvent } from "../react/useEvent";
import { useAppDialog } from "../ui/AppDialog";
import { markdownLinkKind } from "./markdownLinkKind";
import { useMarkdownLocalLinkHandler } from "./MarkdownLinkHandler";
import { MarkdownWebLinkContext } from "./markdownWebLink";

/** Routes links from either text renderer through the same file, PR and web handlers. */
export function useMarkdownLinkAction(): Readonly<{
  localFiles: boolean;
  open: (url: string) => void;
}> {
  const local = useMarkdownLocalLinkHandler();
  const web = useContext(MarkdownWebLinkContext);
  const dialog = useAppDialog();
  const open = useEvent((url: string) => {
    const kind = markdownLinkKind(url, local !== null);
    if (kind === null) {
      return;
    }
    const route = kind === "external" ? (web ?? local) : local;
    if (route?.(url) !== true && kind === "external") {
      Linking.openURL(url).catch((error: unknown) => {
        dialog.alert(
          "Could not open link",
          error instanceof Error ? error.message : "Could not open link",
        );
      });
    }
  });
  return { localFiles: local !== null, open };
}
