package dev.codewide.app.rendering

import android.text.Selection
import android.text.Spannable
import android.text.Spanned
import android.text.style.BackgroundColorSpan
import android.text.style.ClickableSpan
import android.view.View.MeasureSpec
import android.widget.TextView
import com.facebook.react.bridge.JavaOnlyArray
import com.facebook.react.bridge.JavaOnlyMap
import com.facebook.yoga.YogaMeasureMode
import com.facebook.yoga.YogaMeasureOutput
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import kotlin.math.roundToInt

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RichMarkdownListTest {
  private val ctx get() = RuntimeEnvironment.getApplication()
  private val appearance = JavaOnlyMap.of("code","#121212","copied","#52f111","textColor","#eeeeee","muted","#aaaaaa",
    "link","#ffffff","highlight","#445566","font","RobotoFlex-Regular","multiplier",1.0,"fontSize",14.0,"lineHeight",20.0,
    "gap",4.0,"inset",24.0,"icon",16.0,"simpleBreaks",false,"checkedGlyph","A","uncheckedGlyph","B")
  private fun row(text: String, marker: String, depth: Int, spans: JavaOnlyArray = JavaOnlyArray(), highlights: JavaOnlyArray = JavaOnlyArray()) =
    JavaOnlyMap.of("content", JavaOnlyMap.of("text",text,"spans",spans),"marker",marker,"depth",depth,"gap",3.0,"highlights",highlights)
  private fun model(vararg rows: JavaOnlyMap) = JavaOnlyMap.of("appearance",appearance,"query","word","review",true,"rows",JavaOnlyArray.of(*rows))
  private fun host() = RichMarkdownList(ctx, { _, _ -> }, { _, _, _, _ -> })
  @Test fun fabricSizeContainsEveryVisibleLineAfterWrappingAndResizing() {
    val data = model(row("A very long word in a numbered item. ".repeat(5),"123.",0),
      row("مرحبا\nстрока 😀","checked",1),row("", "•",0))
    val host = host()
    host.bind(data)
    for (width in listOf(150,370,240)) {
      val size = RichMarkdownListManager().measure(ctx,null,data,null,width.toFloat(),YogaMeasureMode.EXACTLY,0f,YogaMeasureMode.UNDEFINED,null)
      val height = YogaMeasureOutput.getHeight(size).roundToInt()
      host.layout(0,0,width,height)
      assertEquals(width, YogaMeasureOutput.getWidth(size).roundToInt())
      assertEquals("painted bottom at width $width", height, host.getChildAt(2).bottom)
      assertTrue((host.getChildAt(0) as TextView).lineCount > 1)
      val task = host.getChildAt(1).createAccessibilityNodeInfo()
      assertTrue(task.isCheckable && task.isChecked)
    }
    val short = model(row("abc","•",0))
    val fit = RichMarkdownListManager().measure(ctx,null,short,null,330f,YogaMeasureMode.AT_MOST,0f,YogaMeasureMode.UNDEFINED,null)
    assertTrue(YogaMeasureOutput.getWidth(fit) in 26f..95f)
  }

  @Test fun linkAndHighlightOffsetsSurviveUnicodeAndTailReplacement() {
    val link = JavaOnlyMap.of("start",3,"end",7,"font","RobotoFlex-SemiBold","size",14.0,"italic",false,"strike",false,
      "tone","link","action",JavaOnlyMap.of("kind","link","value","/report.md"))
    val first = row("😀 word", "4.",0,JavaOnlyArray.of(link),JavaOnlyArray.of(JavaOnlyMap.of("start",0,"end",2)))
    var opened = ""
    val host = RichMarkdownList(ctx,{ _, url -> opened = url },{ _, _, _, _ -> })
    host.bind(model(first,row("pending","unchecked",1)))
    val view = host.getChildAt(0) as TextView
    val text = view.text as Spannable
    text.getSpans(3,7,ClickableSpan::class.java).single().onClick(view)
    assertEquals("/report.md",opened)
    val ranges = text.getSpans(0,7,BackgroundColorSpan::class.java).map { text.getSpanStart(it) to text.getSpanEnd(it) }
    assertTrue(ranges.containsAll(listOf(0 to 2, 3 to 7)))
    Selection.setSelection(text,3,7)
    host.bind(model(first,row("finished","checked",1)))
    assertSame(text,view.text)
    assertEquals(3,view.selectionStart)
    assertEquals(7,view.selectionEnd)
    assertEquals("finished",(host.getChildAt(1) as TextView).text.toString())
  }
}
