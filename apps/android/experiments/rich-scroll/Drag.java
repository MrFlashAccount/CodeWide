package dev.codewide.scrollbench;

import android.app.Activity;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.graphics.Point;
import android.hardware.display.DisplayManager;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.Display;
import android.view.InputDevice;
import android.view.MotionEvent;

/** System UI automation injects touch from a process separate from the benchmark app. */
public class Drag extends Instrumentation {
    @Override public void onCreate(Bundle args) {
        super.onCreate(args);
        start();
    }

    private void send(UiAutomation ui, long down, long when, int action, int x, float y) {
        SystemClock.sleep(Math.max(0, when - SystemClock.uptimeMillis()));
        MotionEvent event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x, y, 0);
        event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        try {
            if (!ui.injectInputEvent(event, false)) throw new IllegalStateException("Input delivery failed");
        } finally {
            event.recycle();
        }
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            Point size = new Point();
            getContext().getSystemService(DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY).getRealSize(size);
            int x = size.x / 2, start = size.y * 82 / 100, end = size.y * 18 / 100;
            UiAutomation ui = getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
            long down = SystemClock.uptimeMillis();
            send(ui, down, down, MotionEvent.ACTION_DOWN, x, start);
            for (int i = 1; i <= 90; i++) {
                float t = i / 90f;
                // Ease into drag recognition and out of scrolling before releasing the finger.
                float progress = t * t * (3 - 2 * t);
                send(ui, down, down + 750L * i / 90, MotionEvent.ACTION_MOVE, x, start + (end - start) * progress);
            }
            for (int i = 1; i <= 8; i++) {
                send(ui, down, down + 750 + 20L * i, MotionEvent.ACTION_MOVE, x, end);
            }
            send(ui, down, down + 930, MotionEvent.ACTION_UP, x, end);
            result.putString("drag", "complete");
            finish(Activity.RESULT_OK, result);
        } catch (RuntimeException e) {
            result.putString("driverError", e.toString());
            finish(Activity.RESULT_CANCELED, result);
        }
    }
}
