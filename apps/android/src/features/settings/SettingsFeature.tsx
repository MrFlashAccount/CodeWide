import { connectionSettingsSections } from "../connections/ConnectionFeature";
/** V1 SettingsFeature owner, extracted without changing interaction or resource lifetime. */
import { useSelector } from "@legendapp/state/react";
import { useLiveQuery } from "@tanstack/react-db";
import Constants from "expo-constants";
import { runtimeVersion } from "expo-updates";
import { Platform } from "react-native";
import type { AccountPoolSnapshot, AccountResetCreditConsumption } from "../../data/account-pool";
import type { AccountRateLimitsRow } from "../../data/account-rate-limits";
import type { AccountRateLimitsDatabase } from "../../data/account-rate-limits-database";
import type { AgentProvidersResource } from "../../data/agentProvidersResource";
import { androidReleaseAvailability } from "../../data/androidReleaseAvailability";
import { availableAndroidRelease } from "../../data/androidReleaseContract";
import type { StoredConnection } from "../../data/connection-profile-types";
import type { ConnectionUpdateInput } from "../../data/connection-validation";
import type { HostUpdateView } from "../connections/connectionSettingsContract";
import type { GlobalVoiceName } from "../../data/globalVoicePreferences";
import type { VoiceAssistantModelCatalog } from "../../data/voiceAssistantModelCatalog";
import { hasCustomVoiceAssistantPersonality } from "../../data/voiceAssistantPersonality";
import { useEvent } from "../../react/useEvent";
import { PerformanceDiagnostics } from "../diagnostics/PerformanceDiagnostics";
import { PeleDiagramRendererSettings } from "./PeleDiagramRendererSettings";
import { SecuritySettings } from "./SecuritySettings";
import { ChatSettings } from "./ChatSettings";
import { DownloadSettings } from "./DownloadSettings";
import { SettingsSection, SettingsSheet } from "./SettingsSheet";
import { settingsApkBuild } from "./settingsOta";
import { SettingsVersion } from "./SettingsVersion";
import { TimelineRowMeasurementSettings } from "./TimelineRowMeasurementSettings";
import { VoiceAssistantSettings } from "./VoiceAssistantSettings";
import { globalVoiceLabel } from "./globalVoicePresentation";
import { useGlobalVoicePreference } from "./useGlobalVoicePreference";
import { useGlobalVoiceOrbStyle } from "./useGlobalVoiceOrbStyle";
import { usePersonalVoiceFilter } from "./usePersonalVoiceFilter";
import { useVoiceAssistantPersonality } from "./useVoiceAssistantPersonality";
import { useVoiceAssistantBackgroundModel } from "./useVoiceAssistantBackgroundModel";

export function SubscribedConnectionSettings({
  accountRateLimitsDatabase,
  ...props
}: Omit<Parameters<typeof ConnectionSettings>[0], "accountRateLimits"> & {
  accountRateLimitsDatabase: AccountRateLimitsDatabase | null;
}) {
  const query = useLiveQuery(
    () => accountRateLimitsDatabase?.collection,
    [accountRateLimitsDatabase],
  );
  return <ConnectionSettings {...props} accountRateLimits={query.data ?? []} />;
}

export function ConnectionSettings({
  accountRateLimits,
  agentProviders,
  connections,
  entryPage = "overview",
  entryRequest,
  hostUpdates,
  onActivateAccountProfile,
  onAddServer,
  onApplyHostUpdate,
  onApplyRelayUpdate,
  onCancelAccountLogin,
  onCheckHostUpdate,
  onCheckRelayUpdate,
  onClose,
  onConsumeAccountResetCredit,
  onConsumeProviderRateLimitReset,
  onDelete,
  onPreviewGlobalVoice,
  onReconnect,
  onRefreshAccountPool,
  onRemoveAccountProfile,
  onStartAccountLogin,
  onToggle,
  onUpdate,
  onUpdateAccountProfile,
  relayUpdates,
  renderPullRequests,
  visible,
  voiceAssistantModelCatalog,
}: {
  accountRateLimits: AccountRateLimitsRow[];
  agentProviders?: Pick<AgentProvidersResource, "refresh" | "state$">;
  connections: StoredConnection[];
  entryPage?: "overview" | "voiceAssistant" | "pullRequests";
  entryRequest?: string;
  hostUpdates: Readonly<Record<string, HostUpdateView>>;
  onActivateAccountProfile?: (
    connectionId: string,
    profileId: string,
  ) => Promise<AccountPoolSnapshot>;
  onAddServer: () => void;
  onApplyHostUpdate: (connectionId: string, targetFingerprint: string) => Promise<void>;
  onApplyRelayUpdate: (connectionId: string, targetFingerprint: string) => Promise<void>;
  onCancelAccountLogin?: (connectionId: string, loginId: string) => Promise<void>;
  onCheckHostUpdate: (connectionId: string) => Promise<void>;
  onCheckRelayUpdate: (connectionId: string) => Promise<void>;
  onClose: () => void;
  onConsumeAccountResetCredit?: (
    connectionId: string,
    profileId: string,
    creditId: string | null,
  ) => Promise<AccountResetCreditConsumption>;
  onConsumeProviderRateLimitReset: (
    connectionId: string,
    providerId: string,
    grantId: string,
  ) => Promise<void>;
  onDelete: (connectionId: string) => Promise<void>;
  onPreviewGlobalVoice: (voice: GlobalVoiceName) => Promise<void>;
  onReconnect: (connectionId: string) => Promise<void>;
  onRefreshAccountPool?: (connectionId: string) => Promise<AccountPoolSnapshot>;
  onRemoveAccountProfile?: (
    connectionId: string,
    profileId: string,
  ) => Promise<AccountPoolSnapshot>;
  onStartAccountLogin?: (
    connectionId: string,
  ) => Promise<{ loginId: string; userCode: string; verificationUrl: string }>;
  onToggle: (connectionId: string, enabled: boolean) => Promise<void>;
  onUpdate: (connectionId: string, input: ConnectionUpdateInput) => Promise<void>;
  onUpdateAccountProfile?: (
    connectionId: string,
    profileId: string,
    update: { enabled?: boolean; priority?: number },
  ) => Promise<AccountPoolSnapshot>;
  relayUpdates: Readonly<Record<string, HostUpdateView>>;
  renderPullRequests?: Parameters<typeof SettingsSheet>[0]["renderPullRequests"];
  visible: boolean;
  voiceAssistantModelCatalog: VoiceAssistantModelCatalog;
}) {
  const voicePreference = useGlobalVoicePreference();
  const voiceOrbStyle = useGlobalVoiceOrbStyle();
  const voiceAssistantPersonality = useVoiceAssistantPersonality();
  const voiceAssistantModels = useSelector(() => voiceAssistantModelCatalog.snapshot$.value.get());
  const androidRelease = useSelector(() => androidReleaseAvailability.snapshot$.value.get());
  const build = settingsApkBuild(runtimeVersion, Constants.expoConfig?.version ?? "unknown");
  const voiceAssistantBackgroundModel = useVoiceAssistantBackgroundModel(voiceAssistantModels);
  const personalVoiceFilter = usePersonalVoiceFilter();
  const openVoiceAssistantSettings = useEvent(() => {
    voiceAssistantModelCatalog.refresh().catch(() => undefined);
  });
  return (
    <SettingsSheet
      entryPage={entryPage}
      {...(renderPullRequests === undefined ? {} : { renderPullRequests })}
      {...(entryRequest === undefined ? {} : { entryRequest })}
      advanced={
        <>
          <SettingsSection title="Experiments">
            <PeleDiagramRendererSettings />
            <TimelineRowMeasurementSettings />
          </SettingsSection>
          <SettingsSection title="Diagnostics">
            <PerformanceDiagnostics />
          </SettingsSection>
        </>
      }
      chats={<ChatSettings />}
      downloads={<DownloadSettings />}
      onAddServer={onAddServer}
      onClose={onClose}
      security={Platform.OS === "web" ? null : <SecuritySettings />}
      servers={connectionSettingsSections({
        accountRateLimits,
        ...(agentProviders === undefined ? {} : { agentProviders }),
        connections,
        hostUpdates,
        onApplyHostUpdate,
        onApplyRelayUpdate,
        onCheckHostUpdate,
        onCheckRelayUpdate,
        onDelete,
        onReconnect,
        onToggle,
        onUpdate,
        relayUpdates,
        ...(onRefreshAccountPool === undefined ? {} : { onRefreshAccountPool }),
        ...(onStartAccountLogin === undefined ? {} : { onStartAccountLogin }),
        ...(onCancelAccountLogin === undefined ? {} : { onCancelAccountLogin }),
        ...(onConsumeAccountResetCredit === undefined ? {} : { onConsumeAccountResetCredit }),
        onConsumeProviderRateLimitReset,
        ...(onActivateAccountProfile === undefined ? {} : { onActivateAccountProfile }),
        ...(onUpdateAccountProfile === undefined ? {} : { onUpdateAccountProfile }),
        ...(onRemoveAccountProfile === undefined ? {} : { onRemoveAccountProfile }),
      })}
      version={
        <SettingsVersion
          buildCode={build.code}
          update={availableAndroidRelease(build.version, androidRelease)}
          version={build.version}
        />
      }
      visible={visible}
      voiceAssistant={{
        content: (
          <VoiceAssistantSettings
            backgroundModelCatalog={voiceAssistantModels}
            onEnrollPersonalVoice={personalVoiceFilter.enroll}
            onPreviewVoice={onPreviewGlobalVoice}
            onRefreshBackgroundModels={voiceAssistantModelCatalog.refresh}
            onSavePersonality={voiceAssistantPersonality.savePersonality}
            onSelectBackgroundModel={voiceAssistantBackgroundModel.selectModelSettings}
            onSelectOrbStyle={voiceOrbStyle.selectStyle}
            onSelectVoice={voicePreference.selectVoice}
            onSetPersonalVoiceFilterEnabled={personalVoiceFilter.setEnabled}
            personality={voiceAssistantPersonality.personality}
            personalVoiceFilterEnabled={personalVoiceFilter.enabled}
            personalVoiceProfileAvailable={personalVoiceFilter.hasProfile}
            selectedBackgroundEffort={voiceAssistantBackgroundModel.selectedEffort}
            selectedBackgroundModel={voiceAssistantBackgroundModel.selectedModel}
            selectedOrbStyle={voiceOrbStyle.selectedStyle}
            selectedVoice={voicePreference.selectedVoice}
          />
        ),
        description: `${globalVoiceLabel(voicePreference.selectedVoice)} · ${
          voiceOrbStyle.selectedStyle === "particles" ? "Particles" : "Nebula"
        } · ${
          hasCustomVoiceAssistantPersonality(voiceAssistantPersonality.personality)
            ? "Custom personality"
            : "Default personality"
        }`,
        onOpen: openVoiceAssistantSettings,
      }}
    />
  );
}
