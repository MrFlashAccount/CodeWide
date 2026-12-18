package dev.codewide.app.rendering

import android.graphics.Color
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.Layout
import android.text.SpannableStringBuilder
import android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE
import android.text.style.*
import android.util.Log
import android.util.TypedValue
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.facebook.react.bridge.*
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import kotlin.math.ceil
import kotlin.math.roundToInt

private val rowTag = com.facebook.react.R.id.react_test_id
private val ink = Color.rgb(235,239,244)
private val blue = Color.rgb(130,198,252)
private fun View.dp(n: Int) = (n * resources.displayMetrics.density).roundToInt()
private fun color(text: String) = Color.parseColor(text)
private data class Run(val text: String, val style: String)
private data class Row(val id: String, val user: Boolean, val first: Boolean, val last: Boolean, val kind: String, val cells: List<List<Run>>)

private fun parseRow(map: ReadableMap): Row {
  val cells = requireNotNull(map.getArray("cells"))
  return Row(requireNotNull(map.getString("id")), map.getString("role") == "user", map.getBoolean("first"),
    map.getBoolean("last"), requireNotNull(map.getString("kind")), List(cells.size()) { c ->
      val runs = requireNotNull(cells.getArray(c))
      List(runs.size()) { i ->
        val run = requireNotNull(runs.getMap(i))
        Run(requireNotNull(run.getString("text")), requireNotNull(run.getString("style")))
      }
    })
}
private fun styled(runs: List<Run>): CharSequence {
  val s = SpannableStringBuilder()
  for (run in runs) {
    val start = s.length
    s.append(run.text)
    fun span(value: Any) = s.setSpan(value, start, s.length, SPAN_EXCLUSIVE_EXCLUSIVE)
    when (run.style) {
      "bold" -> span(StyleSpan(Typeface.BOLD))
      "italic" -> span(StyleSpan(Typeface.ITALIC))
      "link" -> { span(ForegroundColorSpan(blue)); span(UnderlineSpan()) }
      "mono" -> { span(TypefaceSpan("monospace")); span(ForegroundColorSpan(color("#eac08a"))) }
      "" -> Unit
      else -> error("Unknown inline style")
    }
  }
  return s
}

private class Holder(val outer: LinearLayout, columns: Int): RecyclerView.ViewHolder(outer) {
  val bubble = LinearLayout(outer.context)
  val band = LinearLayout(outer.context)
  val stripe = View(outer.context)
  val body = LinearLayout(outer.context)
  val surface = GradientDrawable()
  val labels = List(columns) { TextView(outer.context) }
  init {
    outer.layoutParams = RecyclerView.LayoutParams(-1,-2)
    outer.orientation = LinearLayout.VERTICAL
    outer.addView(bubble, -1, -2)
    bubble.orientation = LinearLayout.VERTICAL
    bubble.background = surface
    bubble.addView(band, -1, -2)
    stripe.setBackgroundColor(blue)
    band.addView(stripe, outer.dp(4), -1)
    band.addView(body, LinearLayout.LayoutParams(0,-2,1f))
    for (label in labels) {
      body.addView(label, LinearLayout.LayoutParams(0,-2,1f))
      // RN CustomStyleSpan applies these paint flags to every styled typeface.
      label.paint.isSubpixelText = true
      label.paint.isLinearText = true
      label.includeFontPadding = false
      label.breakStrategy = Layout.BREAK_STRATEGY_SIMPLE
      label.hyphenationFrequency = Layout.HYPHENATION_FREQUENCY_NONE
      label.setTextColor(ink)
    }
  }
  fun bind(r: Row) = with(outer) {
    val table = r.kind == "table" || r.kind == "tableHead"
    val code = r.kind == "code"
    val quote = r.kind == "quote"
    setTag(rowTag, "rich-row-" + r.id)
    setPadding(dp(if(r.user) 64 else 12),0,dp(if(r.user) 12 else 36),dp(if(r.last) 8 else 0))
    val top = if(r.first) dp(12).toFloat() else 0f
    val bottom = if(r.last) dp(12).toFloat() else 0f
    surface.cornerRadii = floatArrayOf(top,top,top,top,bottom,bottom,bottom,bottom)
    surface.setColor(color(if(r.user) "#28465d" else "#232d38"))
    bubble.setPadding(dp(12),dp(if(r.first) 8 else 0),dp(12),dp(if(r.last) 8 else 0))
    stripe.visibility = if(quote) View.VISIBLE else View.GONE
    band.setBackgroundColor(when { code -> color("#18212c"); table -> color("#303e4d"); else -> Color.TRANSPARENT })
    val horizontal = dp(if(quote || code || table) 8 else 0)
    val vertical = dp(if(code) 0 else 4)
    body.setPadding(horizontal,vertical,horizontal,vertical)
    for ((i,label) in labels.withIndex()) {
      if(r.kind == "list" && i == 0) label.layoutParams = LinearLayout.LayoutParams(dp(20), -2)
      label.typeface = Typeface.create("sans-serif", if(r.kind == "heading" || r.kind == "tableHead") Typeface.BOLD else Typeface.NORMAL)
      val sp = if(r.kind == "heading") 20 else if(code || table) 14 else 16
      label.setTextSize(TypedValue.COMPLEX_UNIT_PX, ceil(sp * resources.displayMetrics.density))
      label.text = styled(r.cells[i])
    }
  }
}
private class Rows(val data: List<Row>): RecyclerView.Adapter<Holder>() {
  var created = 0
  var bound = 0
  override fun getItemCount() = data.size
  override fun getItemViewType(position: Int) = data[position].cells.size
  override fun onCreateViewHolder(parent: ViewGroup, type: Int): Holder {
    created++
    return Holder(LinearLayout(parent.context), type)
  }
  override fun onBindViewHolder(holder: Holder, position: Int) { bound++; holder.bind(data[position]) }
}

class RichScrollManager: SimpleViewManager<RecyclerView>() {
  override fun getName() = "RichScrollList"
  override fun createViewInstance(c: ThemedReactContext) = RecyclerView(c).apply {
    layoutManager = LinearLayoutManager(c)
    itemAnimator = null
    isVerticalScrollBarEnabled = false
  }
  @ReactProp(name="rows")
  fun rows(view: RecyclerView, data: ReadableArray?) {
    if(data != null) view.adapter = Rows(List(data.size()) { parseRow(requireNotNull(data.getMap(it))) })
  }
  @ReactProp(name="alignment")
  fun align(view: RecyclerView, target: ReadableMap?) {
    if(target != null && target.getInt("sequence") > 0) {
      view.stopScroll()
      (view.layoutManager as LinearLayoutManager).scrollToPositionWithOffset(target.getInt("index"),0)
      view.post { view.measure(View.MeasureSpec.makeMeasureSpec(view.width, View.MeasureSpec.EXACTLY),
        View.MeasureSpec.makeMeasureSpec(view.height, View.MeasureSpec.EXACTLY)); view.layout(view.left,view.top,view.right,view.bottom) }
    }
  }
}

/** Walk only on an explicit probe tap, outside the measured interval. */
class RichScrollProbe(c: ReactApplicationContext): ReactContextBaseJavaModule(c) {
  override fun getName() = "RichScrollProbe"
  @ReactMethod fun inspect(arm: String, total: Int, density: Double) {
    val activity = reactApplicationContext.currentActivity ?: return
    activity.runOnUiThread {
      val visible = sortedMapOf<Int,String>()
      val viewport = Rect()
      var mounted = 0
      var extras = ""
      fun visit(v: View) {
        val key = v.getTag(rowTag) as? String
        if(key == "rich-viewport") v.getGlobalVisibleRect(viewport)
        if(v is RecyclerView) (v.adapter as? Rows)?.let { extras = " created=${it.created} bound=${it.bound}" }
        if(key?.startsWith("rich-row-") == true) {
          mounted++
          val y = IntArray(2)
          v.getLocationOnScreen(y)
          if(y[1] < viewport.bottom && y[1]+v.height > viewport.top && v.height > 0)
            visible[key.removePrefix("rich-row-").toInt()] = "${y[1]-viewport.top}:${v.height}"
        }
        if(v is ViewGroup) for(i in 0 until v.childCount) visit(v.getChildAt(i))
      }
      visit(activity.window.decorView)
      Log.i("RichScrollProbe", "arm=$arm total=$total density=$density viewport=${viewport.flattenToString()} mounted=$mounted$extras rows=" +
        visible.entries.joinToString(",") { "${it.key}:${it.value}" })
    }
  }
}

/** Finds two semantic row edges before the timed section, then observes only scroll deltas. */
class RichScrollRange {
  private var remove: (() -> Unit)? = null
  fun handle(activity: android.app.Activity, e: android.view.MotionEvent) {
    if(e.actionMasked == android.view.MotionEvent.ACTION_UP || e.actionMasked == android.view.MotionEvent.ACTION_CANCEL) {
      remove?.invoke()
      remove = null
      return
    }
    if(e.actionMasked != android.view.MotionEvent.ACTION_DOWN) return
    remove?.invoke()
    remove = null
    val root = activity.window.decorView
    val rect = Rect()
    var scroll: View? = null
    val locations = sortedMapOf<Int,Int>()
    fun visit(v: View) {
      val id = v.getTag(rowTag) as? String
      if(id == "rich-viewport") v.getGlobalVisibleRect(rect)
      if(v is RecyclerView || v is android.widget.ScrollView) scroll = v
      if(id?.startsWith("rich-row-") == true) {
        val xy = IntArray(2)
        v.getLocationOnScreen(xy)
        if(v.height > 0 && xy[1]+v.height > rect.top && xy[1] < rect.bottom)
          locations[id.removePrefix("rich-row-").toInt()] = xy[1]-rect.top
      }
      if(v is ViewGroup) for(i in 0 until v.childCount) visit(v.getChildAt(i))
    }
    // Ignore the toolbar. Locating the rows precedes the measured portion of the drag.
    if(e.rawY < root.height/2) return
    visit(root)
    val base = locations.entries.firstOrNull { kotlin.math.abs(it.value) <= 3 }?.key ?: return
    val startId = base + 2
    val endId = base + 12
    val start = locations[startId] ?: return
    val end = locations[endId] ?: return
    var started = false
    var finished = false
    fun mark(label: String, id: Int, excess: Int) {
      val frame = System.nanoTime()
      Log.i("RichScrollRange", "$label $id $frame $excess")
    }
    fun moved(distance: Int) {
      if(!started && distance >= start) { started = true; mark("FROM", startId, distance-start) }
      if(!finished && distance >= end) { finished = true; mark("TO", endId, distance-end) }
    }
    when(val v = scroll) {
      is RecyclerView -> {
        var distance = 0
        val listener = object : RecyclerView.OnScrollListener() {
          override fun onScrolled(rv: RecyclerView, dx: Int, dy: Int) { distance += dy; moved(distance) }
        }
        v.addOnScrollListener(listener)
        remove = { v.removeOnScrollListener(listener) }
      }
      is android.widget.ScrollView -> {
        val startY = v.scrollY
        val listener = android.view.ViewTreeObserver.OnScrollChangedListener { moved(v.scrollY-startY) }
        v.viewTreeObserver.addOnScrollChangedListener(listener)
        remove = { if(v.viewTreeObserver.isAlive) v.viewTreeObserver.removeOnScrollChangedListener(listener) }
      }
    }
  }
}
