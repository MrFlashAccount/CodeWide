package dev.codewide.app.rendering

import android.content.Context
import android.graphics.Color
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.SpannableString
import android.text.Spanned
import android.text.style.BackgroundColorSpan
import dev.codewide.app.diagnostics.NativeAppLogger
import android.util.TypedValue
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.widget.NestedScrollView
import dev.codewide.app.BuildConfig
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.atomic.AtomicInteger

private class CodeNestedScrollView(context: Context) : NestedScrollView(context) {
  private var embeddedInParentScroll = true
  private var touchStartX = 0f
  private var touchStartY = 0f
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop.toFloat()

  fun setEmbeddedInParentScroll(value: Boolean) {
    embeddedInParentScroll = value
    if (!value) parent?.requestDisallowInterceptTouchEvent(false)
  }

  override fun dispatchTouchEvent(event: MotionEvent): Boolean {
    if (embeddedInParentScroll) {
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          touchStartX = event.x
          touchStartY = event.y
          // Keep the gesture until its axis is known. Otherwise an enclosing
          // timeline or document preview can win before this viewport scrolls.
          parent?.requestDisallowInterceptTouchEvent(true)
        }
        MotionEvent.ACTION_MOVE -> {
          val deltaX = kotlin.math.abs(event.x - touchStartX)
          val deltaY = kotlin.math.abs(event.y - touchStartY)
          if (deltaX > touchSlop || deltaY > touchSlop) {
            val keepGesture = if (deltaX >= deltaY) {
              true
            } else {
              val direction = if (event.y < touchStartY) 1 else -1
              canScrollVertically(direction)
            }
            parent?.requestDisallowInterceptTouchEvent(keepGesture)
          }
        }
        MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL ->
          parent?.requestDisallowInterceptTouchEvent(false)
      }
    }
    return super.dispatchTouchEvent(event)
  }
}

class NativeCodeBlockView(context: Context) : FrameLayout(context) {
  private val generation = AtomicInteger(0)
  private val mainHandler = Handler(Looper.getMainLooper())
  private val textView = TextView(context).apply {
    setTextColor(TEXT_COLOR)
    setTextSize(TypedValue.COMPLEX_UNIT_DIP, 11f)
    typeface = Typeface.MONOSPACE
    includeFontPadding = false
    setLineSpacing(dp(3f), 1f)
    // Copying is owned by the surrounding React Native card. A selectable
    // TextView consumes horizontal drags before HorizontalScrollView can pan,
    // which made long code and diff rows look permanently clipped.
    setTextIsSelectable(false)
    setHorizontallyScrolling(true)
    setPadding(dp(6f).toInt(), dp(4f).toInt(), dp(8f).toInt(), dp(4f).toInt())
    setBackgroundColor(Color.TRANSPARENT)
  }
  private val gutterView = TextView(context).apply {
    setTextColor(GUTTER_COLOR)
    setTextSize(TypedValue.COMPLEX_UNIT_DIP, 11f)
    typeface = Typeface.MONOSPACE
    includeFontPadding = false
    setLineSpacing(dp(3f), 1f)
    setHorizontallyScrolling(true)
    setPadding(dp(4f).toInt(), dp(4f).toInt(), dp(5f).toInt(), dp(4f).toInt())
    setBackgroundColor(GUTTER_BACKGROUND)
    visibility = View.GONE
  }
  private val horizontalScroll = HorizontalScrollView(context).apply {
    isFillViewport = true
    isHorizontalScrollBarEnabled = true
    overScrollMode = OVER_SCROLL_IF_CONTENT_SCROLLS
    isNestedScrollingEnabled = true
    addView(textView, LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
  }
  private val row = LinearLayout(context).apply {
    orientation = LinearLayout.HORIZONTAL
    addView(gutterView, LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT))
    addView(horizontalScroll, LinearLayout.LayoutParams(0, LayoutParams.WRAP_CONTENT, 1f))
  }
  private val verticalScroll = CodeNestedScrollView(context).apply {
    isFillViewport = false
    isNestedScrollingEnabled = true
    isVerticalScrollBarEnabled = true
    overScrollMode = OVER_SCROLL_IF_CONTENT_SCROLLS
    addView(row, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.WRAP_CONTENT))
  }

  private var code: String = ""
  private var searchQuery: String = ""
  private var language: String = "text"
  private var variant: String = "code"
  private var maxLines: Int = 0
  private var wrapLines = false
  private var previousHighlight: NativeCodeHighlight? = null
  private var pendingTask: Future<*>? = null
  private var scheduledHighlight: Runnable? = null
  init {
    clipChildren = true
    clipToPadding = true
    setBackgroundColor(Color.TRANSPARENT)
    addView(verticalScroll, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
  }

  fun setCode(value: String?) {
    code = value.orEmpty()
  }

  fun setEmbeddedInParentScroll(value: Boolean) {
    verticalScroll.setEmbeddedInParentScroll(value)
  }

  fun setSearchQuery(value: String?) {
    searchQuery = value.orEmpty()
  }

  fun setLanguage(value: String?) {
    language = value?.takeIf(String::isNotBlank) ?: "text"
  }

  fun setVariant(value: String?) {
    variant = when (value) {
      "diff" -> "diff"
      "terminal" -> "terminal"
      else -> "code"
    }
  }

  fun setMaximumLines(value: Int) {
    maxLines = value.coerceAtLeast(0)
  }

  /** Wraps long lines at the viewport width instead of scrolling them sideways. */
  fun setWrapLines(value: Boolean) {
    if (wrapLines == value) return
    wrapLines = value
    textView.setHorizontallyScrolling(!value)
    horizontalScroll.isHorizontalScrollBarEnabled = !value
    updateCodeViewportWidth(width)
  }

  fun commitProps() {
    val request = generation.incrementAndGet()
    val source = code
    val requestedLanguage = language
    val requestedVariant = variant
    val requestedSearch = searchQuery
    val previous = previousHighlight
    textView.maxLines = if (maxLines > 0) maxLines else Int.MAX_VALUE
    gutterView.maxLines = textView.maxLines
    gutterView.visibility = if (requestedVariant == "diff") View.VISIBLE else View.GONE
    if (requestedVariant != "diff") gutterView.text = ""
    // Paint source immediately. Highlighting never owns content availability.
    val immediateDiff = if (requestedVariant == "diff") NativeDiffProjector.project(source) else null
    val presentationSource = when {
      immediateDiff != null -> immediateDiff.code
      requestedVariant == "terminal" -> NativeAnsiProjector.project(source).text
      else -> source
    }
    if (immediateDiff != null) gutterView.text = immediateDiff.gutter
    if (textView.text.toString() != presentationSource) {
      textView.text = codePresentationWithRetainedSpans(textView.text, presentationSource)
    }
    pendingTask?.cancel(true)
    scheduledHighlight?.let(mainHandler::removeCallbacks)
    val schedule = Runnable {
      pendingTask = EXECUTOR.submit {
        try {
          val startedAt = SystemClock.elapsedRealtimeNanos()
          val highlighted = NativeCodeHighlighter.highlight(context, source, requestedLanguage, requestedVariant, previous)
          // Syntax spans are cached across views. Search owns a separate span
          // buffer so one focused message cannot highlight another bubble.
          val displayed = if (requestedSearch.isBlank()) highlighted.code else SpannableString(highlighted.code).apply {
            for (range in nativeSearchRanges(toString(), requestedSearch)) {
              setSpan(BackgroundColorSpan(Color.rgb(111, 86, 35)), range.first, range.last + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
          }
          val elapsedMs = (SystemClock.elapsedRealtimeNanos() - startedAt) / 1_000_000.0
          mainHandler.post {
            if (generation.get() == request) {
              previousHighlight = highlighted.takeIf { it.prefix != null }
              textView.text = displayed
              gutterView.text = highlighted.gutter ?: ""
              updateCodeViewportWidth(width)
              if (BuildConfig.DEBUG) {
                NativeAppLogger.debug(PERF_TAG, "native_code_highlight_ms=%.1f language=%s variant=%s chars=%d".format(elapsedMs, requestedLanguage, requestedVariant, source.length))
              }
            }
          }
        } catch (_: InterruptedException) {
          // A newer streaming revision superseded this work.
        } catch (_: Exception) {
          // Plain source is already visible. Highlighting is an enhancement and
          // must never turn a valid transcript row into an error boundary.
        }
      }
    }
    scheduledHighlight = schedule
    mainHandler.postDelayed(schedule, HIGHLIGHT_DEBOUNCE_MS)
  }

  fun release() {
    previousHighlight = null
    generation.incrementAndGet()
    pendingTask?.cancel(true)
    scheduledHighlight?.let(mainHandler::removeCallbacks)
    pendingTask = null
    scheduledHighlight = null
    mainHandler.removeCallbacksAndMessages(null)
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    updateCodeViewportWidth(w)
  }

  private fun updateCodeViewportWidth(viewportWidth: Int) {
    val gutterWidth = if (gutterView.visibility == View.VISIBLE) gutterView.measuredWidth else 0
    val codeWidth = (viewportWidth - gutterWidth).coerceAtLeast(0)
    // The horizontal scroller measures its child unbounded; a wrapping row is
    // bounded by the viewport so its lines break there.
    val maxCodeWidth = if (wrapLines && codeWidth > 0) codeWidth else Int.MAX_VALUE
    if (textView.minWidth == codeWidth && textView.maxWidth == maxCodeWidth) return
    textView.minWidth = codeWidth
    textView.maxWidth = maxCodeWidth
    // React Native measures this view only when its Yoga size changes, and the
    // bounds arrive in onSizeChanged after children were already measured; the
    // TextView's requestLayout is not honored, so remeasure the subtree here.
    removeCallbacks(remeasure)
    post(remeasure)
  }

  private val remeasure = Runnable {
    if (width <= 0 || height <= 0) return@Runnable
    measure(
      View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
      View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY),
    )
    layout(left, top, right, bottom)
  }

  private fun dp(value: Float): Float = value * resources.displayMetrics.density

  companion object {
    private val TEXT_COLOR = Color.rgb(211, 215, 222)
    private val GUTTER_COLOR = Color.rgb(105, 112, 122)
    private val GUTTER_BACKGROUND = Color.rgb(27, 28, 30)
    private const val HIGHLIGHT_DEBOUNCE_MS = 32L
    private const val PERF_TAG = "CodeWidePerf"
    private val EXECUTOR = Executors.newFixedThreadPool(2) { runnable ->
      Thread(runnable, "codex-native-code").apply { priority = Thread.NORM_PRIORITY - 1 }
    }
  }
}
