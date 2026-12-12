package dev.codewide.app.rendering

import android.content.Context
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import com.facebook.react.bridge.ReadableMap

/** Fabric owns this bounded group's size. Each paragraph has a real, individually selectable view. */
class RichMarkdownList(context: Context,
  private val onLink: (RichMarkdownList, String) -> Unit,
  private val onReview: (RichMarkdownList, Int, Int, Int) -> Unit,
) : ViewGroup(context) {
  private var model: RichListLayout? = null

  private var previous: ReadableMap? = null
  internal fun bind(raw: ReadableMap?) {
    val old = previous
    previous = raw
    val reusable = old != null && raw != null &&
      raw.getMap("appearance") == old.getMap("appearance") && raw.getBoolean("review") == old.getBoolean("review") &&
      raw.getString("query") == old.getString("query")
    val oldRows = if (reusable) old?.getArray("rows") else null
    val newRows = raw?.getArray("rows")
    val next = raw?.let { RichListLayout(context, it) { url -> onLink(this, url) } }
    model = next
    val count = next?.rows?.size ?: 0
    if (childCount > count) removeViews(count, childCount - count)
    next?.rows?.forEachIndexed { index, row ->
      if (oldRows != null && index < oldRows.size() && oldRows.getMap(index) == newRows?.getMap(index)) return@forEachIndexed
      val child = getChildAt(index) as? RichListText ?: RichListText(context) { start, end ->
        onReview(this, index, start, end)
      }.also { addView(it, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT)) }
      child.bind(row, next)
    }
    requestLayout()
    // A changed model can keep exactly the same Yoga bounds.
    if (isLaidOut) arrange(width)
  }

  override fun onMeasure(w: Int, h: Int) { setMeasuredDimension(MeasureSpec.getSize(w), MeasureSpec.getSize(h)) }
  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) = arrange(right - left)
  private fun arrange(width: Int) {
    val layout = model ?: return
    var y = 0
    layout.rows.forEachIndexed { index, row ->
      val child = getChildAt(index)
      child.measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), MeasureSpec.UNSPECIFIED)
      y += row.gap
      child.layout(0, y, width, y + child.measuredHeight)
      y += child.measuredHeight
    }
  }

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    info.collectionInfo = AccessibilityNodeInfo.CollectionInfo.obtain(childCount, 1, true)
  }
}
