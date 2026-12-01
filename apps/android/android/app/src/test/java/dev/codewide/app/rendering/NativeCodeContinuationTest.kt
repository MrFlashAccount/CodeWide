package dev.codewide.app.rendering

import android.text.SpannedString
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import java.time.Duration
import org.eclipse.tm4e.core.grammar.IGrammar
import org.eclipse.tm4e.core.grammar.IStateStack
import org.eclipse.tm4e.core.grammar.IToken
import org.eclipse.tm4e.core.grammar.ITokenizeLineResult
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE)
class NativeCodeContinuationTest {
  @Test
  fun appendResumesInsideCommentAndReplacesThePartialLine() {
    val grammar = CommentGrammar()
    val first = NativeCodeHighlighter.highlightSyntax("start\n/*\npar", "sample", grammar)
    grammar.lines.clear()
    val source = "start\n/*\npartial\n*/\nend"
    val updated = NativeCodeHighlighter.highlightSyntax(source, "sample", grammar, first)
    assertEquals(listOf("partial", "*/", "end"), grammar.lines)
    val fresh = NativeCodeHighlighter.highlightSyntax(source, "sample", CommentGrammar())
    assertEquals(source, updated.code.toString())
    assertEquals(styles(fresh.code), styles(updated.code))
  }

  @Test
  fun aTimedOutLineIsRetriedOnAppend() {
    val grammar = CommentGrammar()
    val first = NativeCodeHighlighter.highlightSyntax("first\nslow\nend", "sample", grammar)
    grammar.lines.clear()
    NativeCodeHighlighter.highlightSyntax("first\nslow\nending", "sample", grammar, first)
    assertEquals(listOf("slow", "ending"), grammar.lines)
  }

  @Test
  fun changedPrefixOrLanguageRestartsTheLexer() {
    val grammar = CommentGrammar()
    val first = NativeCodeHighlighter.highlightSyntax("/*\nold", "sample", grammar)
    for ((source, language) in listOf("ok\nnew" to "sample", "/*\nnew" to "other")) {
      grammar.lines.clear()
      val updated = NativeCodeHighlighter.highlightSyntax(source, language, grammar, first)
      assertEquals(source.lines(), grammar.lines)
      assertEquals(styles(NativeCodeHighlighter.highlightSyntax(source, language, CommentGrammar()).code), styles(updated.code))
    }
  }

  @Test
  fun appendingBelowTheHighlightBudgetDoesNotTokenizeAnotherWindow() {
    val grammar = CommentGrammar()
    val source = (0..259).joinToString("\n")
    val first = NativeCodeHighlighter.highlightSyntax(source, "sample", grammar)
    val appended = source + "\nlast"
    grammar.lines.clear()
    val updated = NativeCodeHighlighter.highlightSyntax(appended, "sample", grammar, first)
    assertEquals(emptyList<String>(), grammar.lines)
    assertEquals(appended, updated.code.toString())
    assertEquals(styles(NativeCodeHighlighter.highlightSyntax(appended, "sample", CommentGrammar()).code), styles(updated.code))
  }

  private fun styles(text: SpannedString): List<String> =
    text.getSpans(0, text.length, Any::class.java).map {
      val value = when (it) {
        is ForegroundColorSpan -> "color:" + it.foregroundColor
        is StyleSpan -> "style:" + it.style
        else -> error("Unexpected syntax span")
      }
      "${text.getSpanStart(it)}..${text.getSpanEnd(it)} $value"
    }.sorted()

  // Replace only the Android grammar engine. Its state distinguishes text inside
  // a multiline comment, and its input records which lines the renderer lexes.
  private class CommentGrammar : IGrammar {
    val lines = mutableListOf<String>()
    override fun getName() = "comments"
    override fun getScopeName() = "source.sample"
    override fun getFileTypes() = emptyList<String>()
    override fun tokenizeLine(line: String, previous: IStateStack?, budget: Duration?): ITokenizeLineResult<Array<IToken>> {
      lines.add(line)
      val comment = previous?.depth == 1 || line == "/*"
      val next = IStateStack { if (comment && line != "*/") 1 else 0 }
      val token = object : IToken {
        private var start = 0
        override fun getStartIndex() = start
        override fun setStartIndex(value: Int) { start = value }
        override fun getEndIndex() = line.length
        override fun getScopes() = listOf(if (comment) "comment.block" else "keyword")
      }
      return object : ITokenizeLineResult<Array<IToken>> {
        override fun getTokens() = arrayOf<IToken>(token)
        override fun getRuleStack() = next
        override fun isStoppedEarly() = line == "slow"
      }
    }
    override fun tokenizeLine(line: String) = tokenizeLine(line, null, null)
    override fun tokenizeLine2(line: String): ITokenizeLineResult<IntArray> = error("unused")
    override fun tokenizeLine2(line: String, previous: IStateStack?, budget: Duration?): ITokenizeLineResult<IntArray> = error("unused")
  }
}
