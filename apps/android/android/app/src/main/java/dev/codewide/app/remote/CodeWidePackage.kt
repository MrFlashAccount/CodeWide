package dev.codewide.app.remote

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager
import dev.codewide.app.rendering.NativeCodeBlockManager
import dev.codewide.app.rendering.WorkspaceResizeCheckpointManager
import dev.codewide.app.perfetto.PerfettoTimelineManager
import dev.codewide.app.rendering.MarkdownTableManager
import dev.codewide.app.rendering.RichMarkdownTableManager
import dev.codewide.app.rendering.VideoPosterManager
import dev.codewide.app.rendering.MarkdownListManager
import dev.codewide.app.rendering.RichMarkdownListManager
import dev.codewide.app.rendering.AnimatedNumberManager
import dev.codewide.app.rendering.CompletedFooterManager
import dev.codewide.app.rendering.ContentReviewSelectionModule
import dev.codewide.app.rendering.DiagramPreviewModule
import dev.codewide.app.rendering.TimelineScrollHostManager
import dev.codewide.app.rendering.TextShimmerModule
import dev.codewide.app.rendering.NebulaOrbManager
import dev.codewide.app.rendering.VoiceAssistantOrbManager
import dev.codewide.app.rendering.NativeRevealManager
import dev.codewide.app.rendering.NativeStreamingRevealManager
import dev.codewide.app.rendering.NativeFluidLayoutManager
import dev.codewide.app.rendering.PaneSnapshotManager
import dev.codewide.app.rendering.SliderTouchCaptureManager
import dev.codewide.app.rendering.BrowserSheetContentManager
import dev.codewide.app.performance.CodexPerformanceModule
import dev.codewide.app.diagnostics.WindowDiagnosticsModule
import dev.codewide.app.input.DesktopInputHostManager

class CodeWidePackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(
      CodeWideModule(reactContext),
      AgentNotificationSettingsModule(reactContext),
      AppNoticeWindowModule(reactContext),
      CodexPerformanceModule(reactContext),
      WindowDiagnosticsModule(reactContext),
      ContentReviewSelectionModule(reactContext),
      DiagramPreviewModule(reactContext),
      GlobalVoiceForegroundModule(reactContext),
      GlobalVoiceAudioRouteModule(reactContext),
      LargePasteModule(reactContext),
      PersonalVoiceFilterModule(reactContext),
      TextShimmerModule(reactContext),
    )

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    listOf(
      NativeCodeBlockManager(),
      WorkspaceResizeCheckpointManager(),
      PerfettoTimelineManager(),
      MarkdownListManager(),
      RichMarkdownListManager(),
      MarkdownTableManager(),
      RichMarkdownTableManager(),
      VideoPosterManager(),
      AnimatedNumberManager(),
      CompletedFooterManager(),
      NativeRevealManager(),
      NativeStreamingRevealManager(),
      NativeFluidLayoutManager(),
      PaneSnapshotManager(),
      SliderTouchCaptureManager(),
      TimelineScrollHostManager(),
      BrowserSheetContentManager(),
      DesktopInputHostManager(),
      NebulaOrbManager(),
      VoiceAssistantOrbManager(),
    )
}
