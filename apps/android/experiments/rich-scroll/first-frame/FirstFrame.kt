package dev.codewide.app.rendering

import android.app.Activity
import android.graphics.Rect
import android.util.Log
import android.view.Choreographer
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.widget.ScrollView
import android.widget.TextView
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil

/** Used only by the two-arm RN benchmark; each trial runs in a fresh process. */
object FirstFrame {
    private var armed = false
    private var ready = false
    private var waiter: Promise? = null
    fun await(p: Promise) { if (ready) p.resolve(null) else waiter = p }
    fun mark(message: String) = Log.i("RichTrial", "$message ${System.nanoTime()}")
    private fun find(view: View, predicate: (View) -> Boolean): View? {
        if (predicate(view)) return view
        if (view is ViewGroup) for (i in 0 until view.childCount) {
            val hit = find(view.getChildAt(i), predicate)
            if (hit != null) return hit
        }
        return null
    }
    private fun key(v: View) = v.getTag(com.facebook.react.R.id.react_test_id) as? String
    fun touch(activity: Activity, event: MotionEvent) {
        val root = activity.window.decorView
        if (event.actionMasked == MotionEvent.ACTION_DOWN && event.rawY > root.height/2 && armed) {
            mark("DOWN")
        }
        if (armed || event.actionMasked != MotionEvent.ACTION_UP || event.rawY >= root.height/3) return
        armed = true
        mark("OPEN")
        val audit = activity.intent.getBooleanExtra("audit", false)
        val listener = object : ViewTreeObserver.OnPreDrawListener {
            var first = true
            var previous = ""
            override fun onPreDraw(): Boolean {
                val row = find(root) { key(it) == "rich-row-0" } ?: return true
                val rect = Rect()
                val text = find(row) { it is TextView && it.text.isNotEmpty() && it.getGlobalVisibleRect(rect) && rect.height()>0 }
                if (first && text != null) {
                    first = false
                    mark("ROW_DRAW")
                    root.viewTreeObserver.registerFrameCommitCallback {
                        mark("COMMIT")
                        val choreographer = Choreographer.getInstance()
                        choreographer.postFrameCallback {
                            choreographer.postFrameCallback {
                                ready = true
                                mark("RELEASE")
                                waiter?.resolve(null)
                                waiter = null
                            }
                        }
                    }
                    if (!audit) root.viewTreeObserver.removeOnPreDrawListener(this)
                }
                if (audit) {
                    val viewport = find(root) { key(it) == "rich-viewport" } ?: return true
                    val loc = IntArray(2)
                    viewport.getLocationOnScreen(loc)
                    val top = loc[1]
                    var count = 0
                    var anchor = -1
                    var offset = 0
                    var scroll = 0
                    find(viewport) {
                        if (it is ScrollView) scroll = it.scrollY
                        val tag = key(it)
                        if (tag != null && tag.startsWith("rich-row-")) {
                            count++
                            it.getLocationOnScreen(loc)
                            if (loc[1] <= top && loc[1]+it.height > top) {
                                anchor = tag.substringAfterLast('-').toInt()
                                offset = loc[1]-top
                            }
                        }
                        false
                    }
                    val signature = "$count $anchor $offset $scroll"
                    if (previous != signature) {
                        mark("GEOMETRY $signature")
                        previous = signature
                    }
                }
                return true
            }
        }
        root.viewTreeObserver.addOnPreDrawListener(listener)
    }
}
class FirstFrameModule(context: ReactApplicationContext): ReactContextBaseJavaModule(context) {
    override fun getName() = "RichFirstFrame"
    @ReactMethod fun afterFirst(promise: Promise) {
        UiThreadUtil.runOnUiThread { FirstFrame.await(promise) }
    }
    @ReactMethod fun stamp(value: String) { FirstFrame.mark(value) }
}
