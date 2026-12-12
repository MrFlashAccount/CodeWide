import { UpdateInfoType, type UpdateInfo, type UseUpdatesReturnType } from "expo-updates";

const SHORT_ID_LENGTH = 8;

/** Extracts the installed APK identity from CodeWide's versioned native runtime. */
export function settingsApkBuild(
  runtime: string | null,
  fallbackVersion: string,
): { readonly code: string | undefined; readonly version: string } {
  const match = runtime?.match(/^(?<version>\d+(?:\.\d+)+)-native-(?<code>\d+)$/u);
  return { code: match?.groups?.["code"], version: match?.groups?.["version"] ?? fallbackVersion };
}

/** Formats the running bundle or update target without confusing the two identities. */
export function otaBuildLabel(id: string | null | undefined, embedded: boolean): string {
  const source = embedded ? "Built into APK" : "OTA";
  return typeof id === "string" && id.length > 0
    ? `${source} ${id.slice(0, SHORT_ID_LENGTH)}`
    : source;
}

function updateTarget(update: UpdateInfo | undefined): string {
  return update === undefined
    ? "OTA update"
    : otaBuildLabel(update.updateId, update.type === UpdateInfoType.ROLLBACK);
}

/** Projects Expo's native update state into the availability line under the installed version. */
export function otaAvailability(state: UseUpdatesReturnType): string {
  if (state.isUpdatePending) {
    return `${updateTarget(state.downloadedUpdate)} · Ready on restart`;
  }
  if (state.isUpdateAvailable) {
    const target = updateTarget(state.availableUpdate);
    return state.downloadError !== undefined
      ? `${target} · Download failed`
      : `${target} available`;
  }
  if (state.checkError !== undefined) {
    return "Couldn’t check for OTA updates";
  }
  return state.lastCheckForUpdateTimeSinceRestart !== undefined
    ? "No OTA updates"
    : "OTA updates · Not checked yet";
}
