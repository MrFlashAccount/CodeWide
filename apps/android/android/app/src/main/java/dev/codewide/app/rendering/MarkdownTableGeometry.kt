package dev.codewide.app.rendering

import android.content.Context
import android.graphics.Paint
import android.text.BoringLayout
import android.text.Layout
import android.text.StaticLayout
import android.text.TextDirectionHeuristics
import android.text.TextPaint
import android.view.View
import com.facebook.react.bridge.ReadableMap
import kotlin.math.max

/** Pixel coordinates shared by Fabric's table size and the visible Android cells. */
internal class MarkdownTableGeometry(val width: Int, val bottoms: IntArray, val inset: Int) {
  val height
    get() = (bottoms.lastOrNull() ?: 0) + inset * 2

  fun top(row: Int) = if (row == 0) 0 else bottoms[row - 1]

  fun rowAt(y: Int): Int {
    var lo = 0
    var hi = bottoms.size
    while (lo < hi) {
      val mid = (lo + hi) ushr 1
      if (bottoms[mid] <= y) lo = mid + 1 else hi = mid
    }
    return lo
  }

  companion object {
    fun edge(column: Int, columns: Int, width: Int) = (column.toLong() * width / columns).toInt()

    fun measure(context: Context, model: ReadableMap, outerWidth: Int): MarkdownTableGeometry {
      val style = TableAppearance(requireNotNull(model.getMap("appearance")), context)
      val width = (outerWidth - style.borderWidth * 2).coerceAtLeast(0)
      val grid = requireNotNull(model.getMap("grid"))
      val rows = requireNotNull(grid.getArray("rows"))
      val columns = requireNotNull(grid.getArray("alignments")).size()
      val metrics = CellMetrics(context, style)
      var y = 0
      val bottoms =
        IntArray(rows.size()) { index ->
          val row = requireNotNull(rows.getArray(index))
          metrics.paint.typeface = if (index == 0) style.bold else style.regular
          var maxHeight = style.lineHeight
          for (col in 0 until columns) {
            val inner =
              edge(col + 1, columns, width) -
                edge(col, columns, width) -
                style.paddingX * 2 -
                style.stroke
            val content = requireNotNull(row.getMap(col))
            val value = markdownInlineText(content, style, emptyList()) {}
            maxHeight = max(maxHeight, metrics.height(value, inner.coerceAtLeast(1)))
          }
          y += maxHeight + style.paddingY * 2 + style.stroke
          y
        }
      return MarkdownTableGeometry(width, bottoms, style.borderWidth)
    }
  }
}

private class CellMetrics(context: Context, private val style: TableAppearance) {
  val paint =
    TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
      density = context.resources.displayMetrics.density
      textSize = this@CellMetrics.style.fontSize * density
      textLocales = context.resources.configuration.locales
    }
  private val direction =
    if (context.resources.configuration.layoutDirection == View.LAYOUT_DIRECTION_RTL)
      TextDirectionHeuristics.FIRSTSTRONG_RTL
    else TextDirectionHeuristics.FIRSTSTRONG_LTR
  private val boring = BoringLayout.Metrics()

  fun height(text: CharSequence, width: Int): Int {
    val single = BoringLayout.isBoring(text, paint, direction, true, boring)
    if (single != null && single.width <= width) return single.descent - single.ascent
    return StaticLayout.Builder.obtain(text, 0, text.length, paint, width)
      .setIncludePad(false)
      .setTextDirection(direction)
      .setUseLineSpacingFromFallbacks(true)
      .setLineSpacing((style.lineHeight - paint.getFontMetricsInt(null)).toFloat(), 1f)
      .setBreakStrategy(style.breaks)
      .setHyphenationFrequency(Layout.HYPHENATION_FREQUENCY_NONE)
      .build()
      .height
  }
}
