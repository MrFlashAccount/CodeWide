package dev.codewide.app.rendering

import android.content.Context
import android.graphics.Canvas
import android.text.Layout
import android.text.Spanned
import android.text.style.ClickableSpan
import android.util.TypedValue
import android.view.ActionMode
import android.view.Menu
import android.view.MenuItem
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.TextView
import kotlin.math.abs

private const val reviewId = 0x434c
internal class RichListText(context: Context, private val review: (Int, Int) -> Unit) : TextView(context) {
  private var marker: ListMarker? = null
  private var markerLabel = ""
  private val taskPaint = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
  private var taskGlyph = ""
  private var taskEdge = 0
  private var reviewEnabled = false
  private var pressedLink: ClickableSpan? = null
  private var downX = 0f
  private var downY = 0f
  private val slop = ViewConfiguration.get(context).scaledTouchSlop
  init {
    setTextIsSelectable(true)
    includeFontPadding = false
    gravity = android.view.Gravity.TOP or android.view.Gravity.START
    customSelectionActionModeCallback = object : ActionMode.Callback {
      private fun update(menu: Menu): Boolean {
        val enabled = reviewEnabled && selectionStart >= 0 && selectionEnd >= 0 && selectionStart != selectionEnd
        if ((menu.findItem(reviewId) != null) == enabled) return false
        if (enabled) menu.add(Menu.NONE, reviewId, Menu.NONE, "Review").setShowAsAction(MenuItem.SHOW_AS_ACTION_IF_ROOM)
        else menu.removeItem(reviewId)
        return true
      }
      override fun onCreateActionMode(mode: ActionMode, menu: Menu): Boolean { update(menu); return true }
      override fun onPrepareActionMode(mode: ActionMode, menu: Menu) = update(menu)
      override fun onActionItemClicked(mode: ActionMode, item: MenuItem): Boolean {
        if (item.itemId != reviewId || !reviewEnabled || !hasSelection()) return false
        review(minOf(selectionStart, selectionEnd), maxOf(selectionStart, selectionEnd))
        mode.finish()
        return true
      }
      override fun onDestroyActionMode(mode: ActionMode) = Unit
    }
  }

  fun bind(row: RichListRow, model: RichListLayout) {
    val style = model.style
    reviewEnabled = model.review
    typeface = style.regular
    setTextSize(TypedValue.COMPLEX_UNIT_DIP, style.fontSize)
    setTextColor(style.text)
    minHeight = style.lineHeight
    breakStrategy = style.breaks
    hyphenationFrequency = Layout.HYPHENATION_FREQUENCY_NONE
    setPaddingRelative(row.gutter, 0, 0, 0)
    markerLabel = row.marker
    taskGlyph = when (row.marker) {
      "checked" -> style.map.getString("checkedGlyph").orEmpty()
      "unchecked" -> style.map.getString("uncheckedGlyph").orEmpty()
      else -> ""
    }
    taskEdge = row.gutter - model.markerGap
    if (taskGlyph.isNotEmpty()) {
      taskPaint.typeface = style.font("ionicons")
      taskPaint.textSize = model.iconSize.toFloat()
      taskPaint.color = if (row.marker == "checked") style.copied else style.muted
    }
    marker = if (row.marker.isEmpty() || taskGlyph.isNotEmpty()) null else
      ListMarker(row.marker, row.gutter, model.markerGap, model.iconSize, style.muted)
    pressedLink = null
    text = row.value
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val rtl = layoutDirection == LAYOUT_DIRECTION_RTL
    if (taskGlyph.isNotEmpty()) {
      taskPaint.textAlign = if (rtl) android.graphics.Paint.Align.LEFT else android.graphics.Paint.Align.RIGHT
      val center = baseline + (paint.ascent() + paint.descent()) / 2f
      val y = center - (taskPaint.ascent() + taskPaint.descent()) / 2f
      canvas.drawText(taskGlyph, (if (rtl) width - taskEdge else taskEdge).toFloat(), y, taskPaint)
    }
    marker?.drawLeadingMargin(canvas, paint, if (rtl) width else 0, if (rtl) -1 else 1,
      0, baseline, height, text, 0, text.length, true, layout)
  }

  private fun linkAt(x: Float, y: Float): ClickableSpan? {
    val spans = text as? Spanned ?: return null
    val lines = layout ?: return null
    val line = lines.getLineForVertical(y.toInt() - totalPaddingTop)
    val px = x - totalPaddingLeft + scrollX
    if (px < lines.getLineLeft(line) || px >= lines.getLineRight(line)) return null
    val offset = lines.getOffsetForHorizontal(line, px)
    return spans.getSpans(offset, offset, ClickableSpan::class.java).firstOrNull()
  }

  override fun onTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> { downX = event.x; downY = event.y; pressedLink = if (hasSelection()) null else linkAt(downX, downY) }
      MotionEvent.ACTION_MOVE -> if (abs(event.x - downX) > slop || abs(event.y - downY) > slop) pressedLink = null
      MotionEvent.ACTION_CANCEL -> pressedLink = null
    }
    val result = super.onTouchEvent(event)
    if (event.actionMasked == MotionEvent.ACTION_UP) {
      val link = pressedLink
      pressedLink = null
      if (link != null && !hasSelection() && event.eventTime - event.downTime < ViewConfiguration.getLongPressTimeout() && link === linkAt(event.x, event.y)) {
        link.onClick(this)
        return true
      }
    }
    return result
  }

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    when (markerLabel) {
      "checked", "unchecked" -> {
        info.isCheckable = true
        info.isChecked = markerLabel == "checked"
      }
      "", "•" -> Unit
      else -> androidx.core.view.accessibility.AccessibilityNodeInfoCompat.wrap(info).stateDescription = markerLabel
    }
  }
}
