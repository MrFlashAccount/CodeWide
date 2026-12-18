package dev.codewide.app.rendering

import android.content.Context
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.ReactStylesDiffMap
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.StateWrapper
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.Event
import com.facebook.yoga.YogaMeasureMode
import com.facebook.yoga.YogaMeasureOutput
import kotlin.math.roundToInt

class RichMarkdownTableManager : SimpleViewManager<RichMarkdownTable>() {
  override fun getName() = "CodeWideMeasuredMarkdownTable"

  override fun createViewInstance(context: ThemedReactContext) =
    RichMarkdownTable(
      context,
      onLink = { view, url ->
        dispatch(
          context,
          view.id,
          "topRichTableLink",
          Arguments.createMap().apply { putString("url", url) },
        )
      },
    )

  private fun dispatch(context: ThemedReactContext, tag: Int, name: String, data: WritableMap) {
    UIManagerHelper.getEventDispatcherForReactTag(context, tag)
      ?.dispatchEvent(
        object : Event<Nothing>(UIManagerHelper.getSurfaceId(context), tag) {
          override fun getEventName() = name

          override fun getEventData() = data

          override fun canCoalesce() = false
        }
      )
  }

  override fun measure(
    context: Context,
    localData: ReadableMap?,
    props: ReadableMap?,
    state: ReadableMap?,
    width: Float,
    widthMode: YogaMeasureMode,
    height: Float,
    heightMode: YogaMeasureMode,
    attachmentsPositions: FloatArray?,
  ): Long {
    val geometry = MarkdownTableGeometry.measure(context, requireNotNull(props), width.roundToInt())
    val output = requireNotNull(localData as? WritableMap)
    val bottoms = Arguments.createArray()
    for (bottom in geometry.bottoms) bottoms.pushInt(bottom)
    output.putArray("bottoms", bottoms)
    output.putInt("width", geometry.width)
    output.putInt("inset", geometry.inset)
    return YogaMeasureOutput.make(
      width / context.resources.displayMetrics.density,
      geometry.height / context.resources.displayMetrics.density,
    )
  }

  override fun updateState(
    view: RichMarkdownTable,
    props: ReactStylesDiffMap?,
    stateWrapper: StateWrapper,
  ): Any? {
    val state = stateWrapper.stateData ?: return null
    if (!state.hasKey("bottoms")) return null
    val bottoms = state.getArray("bottoms") ?: return null
    view.applyGeometry(
      MarkdownTableGeometry(
        state.getInt("width"),
        IntArray(bottoms.size(), bottoms::getInt),
        state.getInt("inset"),
      )
    )
    return null
  }

  @ReactProp(name = "model")
  fun model(view: RichMarkdownTable, model: ReadableMap?) {
    view.pendingAppearance = model?.getMap("appearance")
    view.pendingGrid = model?.getMap("grid")
  }

  @ReactProp(name = "query")
  fun query(view: RichMarkdownTable, value: String?) {
    view.pendingQuery = value.orEmpty()
  }

  @ReactProp(name = "reveal")
  fun reveal(view: RichMarkdownTable, value: String?) {
    view.reveal = value.orEmpty()
  }

  override fun onAfterUpdateTransaction(view: RichMarkdownTable) {
    super.onAfterUpdateTransaction(view)
    view.commit()
  }

  override fun getExportedCustomDirectEventTypeConstants() =
    mutableMapOf<String, Any>("topRichTableLink" to mapOf("registrationName" to "onTableLink"))
}
