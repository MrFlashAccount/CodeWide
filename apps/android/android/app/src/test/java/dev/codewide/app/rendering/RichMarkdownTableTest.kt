package dev.codewide.app.rendering

import android.text.Spanned
import android.text.style.BackgroundColorSpan
import android.text.style.ClickableSpan
import android.view.Gravity
import com.facebook.react.bridge.JavaOnlyArray
import com.facebook.react.bridge.JavaOnlyMap
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class RichMarkdownTableTest {
  private val ctx
    get() = RuntimeEnvironment.getApplication()

  private val style
    get() =
      TableAppearance(
        JavaOnlyMap.of(
          "border",
          "#555555",
          "borderWidth",
          1.0,
          "radius",
          8.0,
          "font",
          "sans-serif",
          "headerFont",
          "sans-serif-medium",
          "fontSize",
          14.0,
          "lineHeight",
          20.0,
          "paddingX",
          6.0,
          "paddingY",
          2.0,
          "stroke",
          1.0,
          "multiplier",
          1.0,
          "simpleBreaks",
          false,
          "textColor",
          "#ffffff",
          "muted",
          "#777777",
          "link",
          "#bbbbff",
          "code",
          "#000000",
          "copied",
          "#00ff00",
          "highlight",
          "#554400",
          "headerColor",
          "#333333",
          "ruleColor",
          "#444444",
        ),
        ctx,
      )

  @Test
  fun scrollingAndEditingRecycledRowsPreserveHeadingCoordinatesTextAndTotalHeight() {
    val activity =
      org.robolectric.Robolectric.buildActivity(android.app.Activity::class.java).setup().get()
    val scroll = android.widget.ScrollView(activity)
    val table = RichMarkdownTable(activity) { _, _ -> }
    val rows =
      List(160) { JavaOnlyArray.of(JavaOnlyMap.of("text", "Item $it", "spans", JavaOnlyArray())) }
    fun grid(values: List<JavaOnlyArray>) =
      JavaOnlyMap.of("alignments", JavaOnlyArray.of("left"), "rows", JavaOnlyArray.from(values))
    table.pendingAppearance = style.map
    fun bind(values: List<JavaOnlyArray>) {
      val source = grid(values)
      table.pendingGrid = source
      table.commit()
      table.applyGeometry(
        MarkdownTableGeometry.measure(
          activity,
          JavaOnlyMap.of("appearance", table.pendingAppearance, "grid", source),
          300,
        )
      )
    }
    bind(rows)
    val height = 160 * 25 + style.borderWidth * 2
    val content = android.widget.FrameLayout(activity)
    content.addView(table, -1, height)
    scroll.addView(content)
    val root = android.widget.FrameLayout(activity)
    root.addView(scroll, 300, 150)
    activity.setContentView(root)
    val decor = activity.window.decorView
    val exact = android.view.View.MeasureSpec.EXACTLY
    decor.measure(
      android.view.View.MeasureSpec.makeMeasureSpec(480, exact),
      android.view.View.MeasureSpec.makeMeasureSpec(640, exact),
    )
    decor.layout(0, 0, 480, 640)
    table.onPreDraw()
    fun visible() =
      (0 until table.childCount).map {
        (table.getChildAt(it) as android.view.ViewGroup).getChildAt(0) as RichTableCell
      }
    assertEquals(height, table.height)
    assertEquals(160, table.createAccessibilityNodeInfo().collectionInfo.rowCount)
    assertTrue(visible().first().isAccessibilityHeading)
    assertTrue(visible().size < rows.size)
    scroll.scrollTo(0, height)
    table.onPreDraw()
    assertEquals("Item 159", visible().last().text.toString())
    assertEquals(159, visible().last().createAccessibilityNodeInfo().collectionItemInfo.rowIndex)
    val survivor = visible().first()
    val edited = JavaOnlyArray.of(JavaOnlyMap.of("text", "Edited", "spans", JavaOnlyArray()))
    bind(rows.dropLast(1) + listOf(edited))
    table.onPreDraw()
    assertSame(survivor, visible().first())
    assertEquals("Edited", visible().last().text.toString())
    scroll.scrollTo(0, 0)
    table.onPreDraw()
    assertEquals("Item 0", visible().first().text.toString())
    assertTrue(visible().first().isAccessibilityHeading)
  }

  @Test
  fun replacingVisibleContentUsesTheNewWrappedRowsOnTheFirstDraw() {
    val activity =
      org.robolectric.Robolectric.buildActivity(android.app.Activity::class.java).setup().get()
    val container = android.widget.FrameLayout(activity)
    val table = RichMarkdownTable(activity) { _, _ -> }
    container.addView(table)
    activity.setContentView(container)
    val appearance = style
    table.pendingAppearance = appearance.map
    val width = 190
    for (body in listOf("small", "wrapped text ".repeat(9), "short again")) {
      fun row(text: String) =
        JavaOnlyArray.of(JavaOnlyMap.of("text", text, "spans", JavaOnlyArray()))
      val grid =
        JavaOnlyMap.of(
          "alignments",
          JavaOnlyArray.of("left"),
          "rows",
          JavaOnlyArray.of(row("Title"), row(body)),
        )
      val geometry =
        MarkdownTableGeometry.measure(
          activity,
          JavaOnlyMap.of("appearance", appearance.map, "grid", grid),
          width,
        )
      table.applyGeometry(geometry)
      table.pendingGrid = grid
      table.commit()
      table.layoutParams = android.widget.FrameLayout.LayoutParams(width, geometry.height)
      val exact = android.view.View.MeasureSpec.EXACTLY
      container.measure(
        android.view.View.MeasureSpec.makeMeasureSpec(width, exact),
        android.view.View.MeasureSpec.makeMeasureSpec(600, exact),
      )
      container.layout(0, 0, width, 600)
      table.onPreDraw()
      val bottomRow = table.getChildAt(table.childCount - 1) as android.view.ViewGroup
      val cell = bottomRow.getChildAt(0) as RichTableCell
      assertEquals(body, cell.text.toString())
      assertEquals(cell.measuredHeight, bottomRow.height)
      assertEquals(table.height, bottomRow.bottom + appearance.stroke + appearance.borderWidth)
    }
    table.pendingGrid = null
    table.commit()
    table.onPreDraw()
    assertEquals(0, table.childCount)
  }

  @Test
  fun exactHeightsSurviveWidthChangesForPlainRichAndMultilineCells() {
    val appearance = style
    for (text in
      listOf("small", "", "a long ".repeat(45), "你好 🌿", "مرحبا", "a\nb", "  ends with  ")) {
      val cell = JavaOnlyMap.of("text", text, "spans", JavaOnlyArray())
      val row = JavaOnlyArray.of(cell)
      val grid =
        JavaOnlyMap.of("alignments", JavaOnlyArray.of("left"), "rows", JavaOnlyArray.of(row, row))
      val model = JavaOnlyMap.of("appearance", appearance.map, "grid", grid)
      for (w in listOf(160, 360, 20, 750, 145, 80)) {
        val measured = MarkdownTableGeometry.measure(ctx, model, w)
        val reference = RichTableCell(ctx)
        reference.configure(appearance, false, Gravity.LEFT)
        reference.bindText(text)
        reference.measureColumn(w - appearance.borderWidth * 2)
        assertEquals(
          "height for '$text' at $w",
          reference.measuredHeight,
          measured.bottoms[1] - measured.top(1) - appearance.stroke,
        )
      }
    }
  }

  @Test
  fun linkAndHighlightUseUtf16OffsetsAndRetainTheTargetAfterResize() {
    val appearance = style
    val target = "/doc.md"
    val body = "🌿 guide"
    val action = JavaOnlyMap.of("kind", "link", "value", target)
    val span =
      JavaOnlyMap.of(
        "start",
        3,
        "end",
        body.length,
        "font",
        "sans-serif",
        "size",
        14.0,
        "italic",
        true,
        "tone",
        "link",
        "strike",
        false,
        "action",
        action,
      )
    val cell = JavaOnlyMap.of("text", body, "spans", JavaOnlyArray.of(span))
    val opened = mutableListOf<String>()
    val text = markdownInlineText(cell, appearance, listOf("UID"), opened::add) as Spanned
    val link = text.getSpans(0, text.length, ClickableSpan::class.java).single()
    val highlight = text.getSpans(0, text.length, BackgroundColorSpan::class.java).single()
    assertEquals(
      "guide",
      text.subSequence(text.getSpanStart(link), text.getSpanEnd(link)).toString(),
    )
    assertEquals(text.getSpanStart(link), text.getSpanStart(highlight))
    assertEquals(text.getSpanEnd(link), text.getSpanEnd(highlight))
    val reference =
      RichTableCell(ctx).apply {
        layoutParams = android.view.ViewGroup.LayoutParams(-2, -2)
        configure(appearance, false, Gravity.RIGHT)
        bindText(text)
      }
    for (width in listOf(35, 360, 80)) {
      reference.measureColumn(width - appearance.borderWidth * 2)
      val row = JavaOnlyArray.of(cell)
      val grid =
        JavaOnlyMap.of("alignments", JavaOnlyArray.of("right"), "rows", JavaOnlyArray.of(row, row))
      val measured =
        MarkdownTableGeometry.measure(
          ctx,
          JavaOnlyMap.of("appearance", appearance.map, "grid", grid),
          width,
        )
      assertEquals(
        reference.measuredHeight,
        measured.bottoms[1] - measured.top(1) - appearance.stroke,
      )
    }
    link.onClick(reference)
    assertEquals(listOf(target), opened)
    val cleared = markdownInlineText(cell, appearance, emptyList(), opened::add) as Spanned
    assertTrue(cleared.getSpans(0, cleared.length, BackgroundColorSpan::class.java).isEmpty())
  }
}
