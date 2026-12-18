package dev.codewide.app.rendering

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Rect
import android.view.Gravity
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.view.accessibility.AccessibilityNodeInfo
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableMap

private class MountedRow(val view: NativeRevealView) {
  var rowIndex = -1
  var rtl = false
  var alignments: IntArray? = null
  var row: ReadableArray? = null
  var style: TableAppearance? = null
  var query: String? = null
  var reveal: String? = null
}

/** The outer transcript owns vertical scrolling. Only rows crossing its clip need Android views. */
class RichMarkdownTable(context: Context, onLink: (RichMarkdownTable, String) -> Unit) :
  ViewGroup(context), ViewTreeObserver.OnPreDrawListener {
  var pendingGrid: ReadableMap? = null
  var pendingAppearance: ReadableMap? = null
  var pendingQuery = ""
  var reveal = ""
  private var grid: ReadableMap? = null
  private var style: TableAppearance? = null
  private var query = ""
  private var tokens = emptyList<String>()
  private var alignment = IntArray(0)
  private var rows: ReadableArray? = null
  private var geometry = MarkdownTableGeometry(0, IntArray(0), 0)
  private var bindVisible = true
  private var rtl = false
  private val spare = ArrayDeque<MountedRow>()
  private val mounted = mutableMapOf<Int, MountedRow>()
  private val clip = Rect()
  private val paint = Paint()
  private val open: (String) -> Unit = { url -> onLink(this, url) }

  init {
    setWillNotDraw(false)
  }

  fun commit() {
    val source = pendingGrid
    if (source !== grid) {
      val align = source?.getArray("alignments")
      val nextAlignment =
        IntArray(align?.size() ?: 0) {
          when (align?.getString(it)) {
            "center" -> Gravity.CENTER_HORIZONTAL
            "right" -> Gravity.RIGHT
            else -> Gravity.LEFT
          }
        }
      if (!alignment.contentEquals(nextAlignment)) alignment = nextAlignment
      rows = source?.getArray("rows")
      grid = source
    }
    if (pendingAppearance !== style?.map) {
      style = pendingAppearance?.let { TableAppearance(it, context) }
    }
    if (pendingQuery != query) {
      query = pendingQuery
      tokens = query.trim().split(Regex("\\s+")).filter(String::isNotEmpty)
    }
    bindVisible = true
    invalidate()
  }

  internal fun applyGeometry(value: MarkdownTableGeometry) {
    geometry = value
    bindVisible = true
    invalidate()
  }

  private fun edge(column: Int) = MarkdownTableGeometry.edge(column, alignment.size, geometry.width)

  private fun updateVisible() {
    val s = style
    val rowCount = rows?.size() ?: 0
    // Fabric delivers props, state and layout in one transaction. Read them together at draw.
    if (s == null || rowCount != geometry.bottoms.size || alignment.isEmpty()) {
      if (mounted.isNotEmpty()) {
        for (holder in mounted.values) holder.view.release()
        removeAllViewsInLayout()
        mounted.clear()
      }
      return
    }
    val isRtl = layoutDirection == LAYOUT_DIRECTION_RTL
    if (isRtl != rtl) bindVisible = true
    rtl = isRtl
    val visible = getLocalVisibleRect(clip)
    val first = if (visible) geometry.rowAt(clip.top - geometry.inset) else 0
    val end =
      if (visible) (geometry.rowAt(clip.bottom - 1 - geometry.inset) + 1).coerceAtMost(rowCount)
      else 0
    if (
      !bindVisible &&
        mounted.size == end - first &&
        (end == first || mounted.containsKey(first) && mounted.containsKey(end - 1))
    )
      return
    bindVisible = false
    val entries = mounted.iterator()
    while (entries.hasNext()) {
      val entry = entries.next()
      if (entry.key < first || entry.key >= end) {
        removeViewInLayout(entry.value.view)
        spare.addLast(entry.value)
        entries.remove()
      }
    }
    for (index in first until end) {
      val holder =
        mounted.getOrPut(index) {
          (spare.removeFirstOrNull() ?: MountedRow(NativeRevealView(context))).also {
            addViewInLayout(it.view, index - first, generateDefaultLayoutParams(), true)
          }
        }
      prepareReveal(holder, index)
      layoutRow(holder, index, s)
    }
    // A row often enters one frame before its predecessor leaves. Keep the spare across frames.
    while (spare.size > 2) spare.removeLast().view.release()
    invalidate()
  }

  private fun prepareReveal(holder: MountedRow, index: Int) {
    val key = if (reveal.isEmpty()) "" else "$reveal:row:$index"
    if (holder.reveal != key) {
      holder.view.setPendingRevealKey(key)
      holder.view.setPendingReduceMotion(key.isEmpty())
      holder.view.commitProps()
      holder.reveal = key
    }
  }

  private fun layoutRow(holder: MountedRow, index: Int, s: TableAppearance) {
    val row = requireNotNull(rows?.getArray(index))
    val view = holder.view
    val old = holder.row
    val refresh = holder.style !== s || holder.query != query
    val top = geometry.top(index) + geometry.inset
    val rowHeight = geometry.bottoms[index] - geometry.top(index) - s.stroke
    val sizeChanged =
      view.width != geometry.width ||
        view.height != rowHeight ||
        holder.rtl != rtl ||
        holder.alignments !== alignment
    if (!refresh && !sizeChanged && old === row && index == holder.rowIndex) {
      view.offsetTopAndBottom(top - view.top)
      return
    }
    view.measure(
      MeasureSpec.makeMeasureSpec(geometry.width, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(rowHeight, MeasureSpec.EXACTLY),
    )
    view.layout(geometry.inset, top, geometry.inset + geometry.width, top + rowHeight)
    while (view.childCount > row.size()) view.removeViewAt(view.childCount - 1)
    for (col in 0 until row.size()) {
      val cell =
        view.getChildAt(col) as? RichTableCell ?: RichTableCell(context).also { view.addView(it) }
      val changed =
        refresh ||
          index != holder.rowIndex ||
          (old == null || col >= old.size() || old.getMap(col) != row.getMap(col))
      cell.configure(s, index == 0, alignment[col])
      cell.rowIndex = index
      cell.columnIndex = col
      if (changed)
        cell.bindText(markdownInlineText(requireNotNull(row.getMap(col)), s, tokens, open))
      val logicalLeft = edge(col)
      val logicalRight = edge(col + 1)
      val x = if (rtl) geometry.width - logicalRight else logicalLeft
      val w = logicalRight - logicalLeft
      if (changed || sizeChanged || cell.width != w) {
        cell.measureColumn(w)
        cell.layout(x, 0, x + w, cell.measuredHeight)
      }
    }
    holder.rowIndex = index
    holder.alignments = alignment
    holder.rtl = rtl
    holder.row = row
    holder.query = query
    holder.style = s
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    updateVisible()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    viewTreeObserver.addOnPreDrawListener(this)
  }

  override fun onDetachedFromWindow() {
    viewTreeObserver.removeOnPreDrawListener(this)
    super.onDetachedFromWindow()
  }

  override fun onPreDraw(): Boolean {
    updateVisible()
    return true
  }

  override fun onDraw(canvas: Canvas) {
    val s = style ?: return
    if (geometry.bottoms.isEmpty() || alignment.isEmpty()) return
    if (!canvas.getClipBounds(clip)) return
    val inset = geometry.inset
    canvas.save()
    canvas.translate(inset.toFloat(), inset.toFloat())
    clip.offset(-inset, -inset)
    val innerRadius =
      (s.radius - inset).coerceAtLeast(0).toFloat().coerceAtMost(geometry.width * .5f)
    val headerHeight = (geometry.bottoms.first() - s.stroke).toFloat()
    // Only the cap needs a curve. Its GPU mask stays bounded even on very tall tables.
    val capRadius = innerRadius.coerceAtMost(headerHeight / 2)
    paint.color = s.header
    paint.isAntiAlias = true
    canvas.drawRoundRect(
      0f,
      0f,
      geometry.width.toFloat(),
      capRadius * 2,
      capRadius,
      capRadius,
      paint,
    )
    paint.isAntiAlias = false
    canvas.drawRect(0f, capRadius, geometry.width.toFloat(), headerHeight, paint)
    paint.color = s.rule
    var index = geometry.rowAt(clip.top)
    while (index < geometry.bottoms.size && geometry.top(index) < clip.bottom) {
      val bottom = geometry.bottoms[index++].toFloat()
      val trim = if (index == geometry.bottoms.size) innerRadius else 0f
      canvas.drawRect(trim, bottom - s.stroke, geometry.width - trim, bottom, paint)
    }
    for (column in 1 until alignment.size) {
      val x = (if (rtl) geometry.width - edge(column) + s.stroke else edge(column)).toFloat()
      canvas.drawRect(x - s.stroke, clip.top.toFloat(), x, clip.bottom.toFloat(), paint)
    }
    canvas.restore()

    drawMarkdownTableBorder(canvas, width, height, s, paint)
  }

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    info.collectionInfo =
      AccessibilityNodeInfo.CollectionInfo.obtain(geometry.bottoms.size, alignment.size, false)
  }
}
