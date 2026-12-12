package dev.codewide.app.rendering

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.text.Layout
import android.text.SpannableString
import android.text.Spanned
import android.text.TextPaint
import android.text.style.*
import android.view.View
import android.widget.TextView
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.common.assets.ReactFontManager
import kotlin.math.roundToInt

internal open class MarkdownTextAppearance(val map: ReadableMap, context: Context) {
  private val density = context.resources.displayMetrics.density
  fun px(key: String) = (map.getDouble(key) * density).roundToInt()
  fun color(key: String) = Color.parseColor(map.getString(key))
  val fontSize = map.getDouble("fontSize").toFloat()
  val scaledPixels = map.getDouble("multiplier") * density
  val lineHeight = px("lineHeight")
  val text = color("textColor")
  val muted = color("muted")
  val link = color("link")
  val code = color("code")
  val copied = color("copied")
  val highlight = color("highlight")
  val breaks = if (map.getBoolean("simpleBreaks")) Layout.BREAK_STRATEGY_SIMPLE else Layout.BREAK_STRATEGY_HIGH_QUALITY
  private val assets = context.assets
  fun font(name: String, italic: Boolean = false): Typeface = ReactFontManager.getInstance()
    .getTypeface(name, if (italic) Typeface.ITALIC else Typeface.NORMAL, assets)
  val regular = font(requireNotNull(map.getString("font")))
}

private const val flags = Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
private val words = Regex("\\S+")

internal fun markdownInlineText(source: ReadableMap, style: MarkdownTextAppearance, tokens: List<String>, open: (String) -> Unit): CharSequence {
    val text = source.getString("text").orEmpty()
    val spans = requireNotNull(source.getArray("spans"))
    if (spans.size() == 0 && tokens.isEmpty()) return text
    val result = SpannableString(text)
    for (i in 0 until spans.size()) {
      val span = requireNotNull(spans.getMap(i))
      val start = span.getInt("start")
      val end = span.getInt("end")
      if (start !in 0 until end || end > text.length) continue
      fun apply(value: Any) = result.setSpan(value, start, end, flags)
      apply(TypefaceSpan(style.font(requireNotNull(span.getString("font")), span.getBoolean("italic"))))
      apply(AbsoluteSizeSpan((span.getDouble("size") * style.scaledPixels).roundToInt()))
      if (span.getBoolean("strike")) {
        apply(StrikethroughSpan())
        apply(ForegroundColorSpan(style.muted))
      }
      when (span.getString("tone")) {
        "secondary" -> apply(ForegroundColorSpan(style.muted))
        "code" -> apply(BackgroundColorSpan(style.code))
      }
      span.getMap("action")?.let { action ->
        val value = requireNotNull(action.getString("value"))
        val isLink = action.getString("kind") == "link"
        apply(object : ClickableSpan() {
          override fun updateDrawState(ds: TextPaint) {
            if (isLink) { ds.color = style.link; ds.isUnderlineText = true }
          }
          override fun onClick(widget: View) {
            if (isLink) { open(value); return }
            widget.context.getSystemService(ClipboardManager::class.java)
              .setPrimaryClip(ClipData.newPlainText("", value))
            val cell = widget as? TextView ?: return
            val painted = cell.text as? android.text.Spannable ?: return
            val done = ForegroundColorSpan(style.copied)
            val currentStart = painted.getSpanStart(this)
            val currentEnd = painted.getSpanEnd(this)
            if (currentStart < 0 || currentEnd <= currentStart) return
            painted.setSpan(done, currentStart, currentEnd, flags)
            cell.postDelayed({ painted.removeSpan(done) }, 900)
          }
        })
      }
    }
    if (tokens.isNotEmpty()) for (word in words.findAll(text)) {
      if (tokens.any { word.value.contains(it, ignoreCase = true) }) {
        result.setSpan(BackgroundColorSpan(style.highlight), word.range.first, word.range.last + 1, flags)
        result.setSpan(ForegroundColorSpan(style.text), word.range.first, word.range.last + 1, flags)
      }
    }
    return result
}
