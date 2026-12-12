package dev.codewide.app.rendering

import android.content.Context
import android.text.Layout
import android.text.Spanned
import android.text.method.LinkMovementMethod
import android.text.style.*
import android.util.TypedValue
import android.view.Gravity
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.TextView
import com.facebook.react.bridge.ReadableMap

internal class TableAppearance(map: ReadableMap, context: Context) :
  MarkdownTextAppearance(map, context) {
  val border = color("border")
  val borderWidth = px("borderWidth")
  val radius = px("radius")
  val paddingX = px("paddingX")
  val paddingY = px("paddingY")
  val stroke = px("stroke")
  val header = color("headerColor")
  val rule = color("ruleColor")
  val bold = font(requireNotNull(map.getString("headerFont")))
}

internal class RichTableCell(context: Context) : TextView(context) {
  var rowIndex = 0
  var columnIndex = 0
  private var appearance: TableAppearance? = null
  private var header = false

  init {
    includeFontPadding = false
    isFallbackLineSpacing = true
    hyphenationFrequency = Layout.HYPHENATION_FREQUENCY_NONE
  }

  fun configure(style: TableAppearance, heading: Boolean, alignment: Int) {
    if (appearance !== style || header != heading) {
      appearance = style
      header = heading
      typeface = if (heading) style.bold else style.regular
      setTextSize(TypedValue.COMPLEX_UNIT_DIP, style.fontSize)
      lineHeight = style.lineHeight
      setPadding(style.paddingX, style.paddingY, style.paddingX + style.stroke, style.paddingY)
      minHeight = style.lineHeight + 2 * style.paddingY
      setTextColor(style.text)
      breakStrategy = style.breaks
      isAccessibilityHeading = heading
    }
    gravity = Gravity.CENTER_VERTICAL or alignment
  }

  fun bindText(value: CharSequence) {
    val clickable =
      value is Spanned &&
        value.nextSpanTransition(-1, value.length, ClickableSpan::class.java) < value.length
    if (clickable != (movementMethod != null)) {
      movementMethod = if (clickable) LinkMovementMethod.getInstance() else null
      isClickable = clickable
      isLongClickable = false
    }
    text = value
  }

  fun measureColumn(width: Int) =
    measure(MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY), MeasureSpec.UNSPECIFIED)

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    info.collectionItemInfo =
      AccessibilityNodeInfo.CollectionItemInfo.obtain(rowIndex, 1, columnIndex, 1, header)
  }
}
