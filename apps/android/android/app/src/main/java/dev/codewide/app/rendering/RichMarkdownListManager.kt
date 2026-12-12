package dev.codewide.app.rendering

import android.content.Context
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.UIManagerHelper
import com.facebook.react.uimanager.annotations.ReactProp
import com.facebook.react.uimanager.events.Event
import com.facebook.yoga.YogaMeasureMode
import com.facebook.yoga.YogaMeasureOutput
import kotlin.math.floor

class RichMarkdownListManager : SimpleViewManager<RichMarkdownList>() {
  override fun getName() = "CodeWideRichMarkdownList"
  override fun createViewInstance(context: ThemedReactContext) = RichMarkdownList(context,
    onLink = { host, url -> event(context, host.id, "topRichListLink", Arguments.createMap().apply { putString("url", url) }) },
    onReview = { host, index, start, end -> event(context, host.id, "topRichListSelection", Arguments.createMap().apply {
      putInt("index", index); putInt("start", start); putInt("end", end)
    }) },
  )

  @ReactProp(name = "model")
  fun model(view: RichMarkdownList, model: ReadableMap?) = view.bind(model)

  // Fabric calls this on its layout thread before the first mount, with Yoga's actual constraints.
  override fun measure(context: Context, localData: ReadableMap?, props: ReadableMap?, state: ReadableMap?,
    width: Float, widthMode: YogaMeasureMode, height: Float, heightMode: YogaMeasureMode, attachmentsPositions: FloatArray?): Long {
    if (props == null) return YogaMeasureOutput.make(0, 0)
    val layout = RichListLayout(context, props) {}
    val w = when (widthMode) {
      YogaMeasureMode.EXACTLY -> floor(width).toInt()
      YogaMeasureMode.AT_MOST -> minOf(floor(width).toInt(), layout.desiredWidth())
      YogaMeasureMode.UNDEFINED -> layout.desiredWidth()
    }
    val naturalHeight = layout.rows.sumOf { it.gap + layout.rowHeight(it, w) }
    val h = when (heightMode) {
      YogaMeasureMode.EXACTLY -> height
      YogaMeasureMode.AT_MOST -> minOf(height, naturalHeight.toFloat())
      YogaMeasureMode.UNDEFINED -> naturalHeight.toFloat()
    }
    return YogaMeasureOutput.make(w / layout.density, h / layout.density)
  }

  private fun event(context: ThemedReactContext, id: Int, name: String, data: WritableMap) {
    UIManagerHelper.getEventDispatcherForReactTag(context, id)?.dispatchEvent(
      object : Event<Nothing>(UIManagerHelper.getSurfaceId(context), id) {
        override fun getEventName() = name
        override fun getEventData() = data
        override fun canCoalesce() = false
      })
  }
  override fun getExportedCustomDirectEventTypeConstants() = mutableMapOf<String, Any>(
    "topRichListLink" to mapOf("registrationName" to "onListLink"),
    "topRichListSelection" to mapOf("registrationName" to "onListSelection"),
  )
}
