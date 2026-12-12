package dev.codewide.app.rendering

import android.content.Context
import android.graphics.Paint
import android.text.Layout
import android.text.SpannableString
import android.text.Spanned
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import android.text.style.BackgroundColorSpan
import com.facebook.react.bridge.ReadableMap
import kotlin.math.ceil
import kotlin.math.roundToInt

internal class RichListRow(
  val value: CharSequence, val marker: String, val gutter: Int, val gap: Int,
)

internal class RichListLayout(context: Context, model: ReadableMap, open: (String) -> Unit) {
  val style = MarkdownTextAppearance(requireNotNull(model.getMap("appearance")), context)
  val review = model.getBoolean("review")
  val density = context.resources.displayMetrics.density
  val markerGap = style.px("gap")
  val iconSize = style.px("icon")
  val paint = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
    typeface = this@RichListLayout.style.regular
    textSize = this@RichListLayout.style.fontSize * this@RichListLayout.density
    this.density = context.resources.displayMetrics.density
  }
  private val direction = if (context.resources.configuration.layoutDirection == android.view.View.LAYOUT_DIRECTION_RTL)
    TextDirectionHeuristics.FIRSTSTRONG_RTL else TextDirectionHeuristics.FIRSTSTRONG_LTR
  val rows: List<RichListRow>
  init {
    val tokens = model.getString("query").orEmpty().trim().split(Regex("\\s+")).filter(String::isNotEmpty)
    val raw = requireNotNull(model.getArray("rows"))
    val inset = style.px("inset")
    rows = List(raw.size()) { index ->
      val row = requireNotNull(raw.getMap(index))
      val marker = row.getString("marker").orEmpty()
      val task = marker == "checked" || marker == "unchecked"
      val markerWidth = if (task) iconSize else ceil(paint.measureText(marker)).toInt()
      val gutter = inset * row.getInt("depth") + maxOf(inset, markerWidth + markerGap)
      val text = markdownInlineText(requireNotNull(row.getMap("content")), style, tokens, open)
      val value = SpannableString(text)
      if (value.isNotEmpty()) value.setSpan(ListLineHeight(style.lineHeight, 0, value.length), 0, value.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      val highlights = requireNotNull(row.getArray("highlights"))
      for (i in 0 until highlights.size()) {
        val range = requireNotNull(highlights.getMap(i))
        val start = range.getInt("start").coerceIn(0, value.length)
        val end = range.getInt("end").coerceIn(start, value.length)
        if (start < end) value.setSpan(BackgroundColorSpan(0x66B794F6), start, end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
      }
      RichListRow(value, marker, gutter, (row.getDouble("gap") * density).roundToInt())
    }
  }

  fun desiredWidth(): Int = rows.maxOfOrNull { it.gutter + ceil(Layout.getDesiredWidth(it.value, paint)).toInt() } ?: 0

  fun rowHeight(row: RichListRow, width: Int): Int {
    val text = row.value
    if (text.isEmpty()) return style.lineHeight
    val layout = StaticLayout.Builder.obtain(text, 0, text.length, paint, maxOf(1, width - row.gutter))
      .setIncludePad(false).setTextDirection(direction).setBreakStrategy(style.breaks)
      .setUseLineSpacingFromFallbacks(true).build()
    return maxOf(style.lineHeight, layout.height)
  }
}
