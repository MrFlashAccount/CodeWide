package dev.codewide.scrollbench;

import android.os.SystemClock;
import android.view.InputDevice;
import android.view.InputEvent;
import android.view.MotionEvent;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.lang.reflect.Method;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/** Test-only touch producer in an independent shell process, paced on the Android clock. */
public final class Signal {
    private final Object manager;
    private final Method inject;

    private Signal() throws Exception {
        Class<?> service = Class.forName("android.hardware.input.InputManagerGlobal");
        manager = service.getMethod("getInstance").invoke(null);
        inject = service.getMethod("injectInputEvent", InputEvent.class, int.class);
    }

    private void send(long down, int action, int x, float y) throws Exception {
        MotionEvent event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x, y, 0);
        event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        try {
            // The platform shell input API accepts mode 0 for asynchronous dispatch.
            if (!Boolean.TRUE.equals(inject.invoke(manager, event, 0))) {
                throw new IllegalStateException("Input dispatch failed");
            }
        } finally {
            event.recycle();
        }
    }

    private void tap(int x, int y) throws Exception {
        long start = SystemClock.uptimeMillis();
        send(start, MotionEvent.ACTION_DOWN, x, y);
        waitUntil(start + 40);
        send(start, MotionEvent.ACTION_UP, x, y);
    }

    private static void waitUntil(long ms) {
        long left = ms - SystemClock.uptimeMillis();
        if (left > 0) SystemClock.sleep(left);
    }

    public static void main(String[] args) throws Exception {
        Signal input = new Signal();
        long born = System.nanoTime();
        Process log = new ProcessBuilder("logcat", "-T", "1", "-v", "raw", "-s", "RichTrial:I").start();
        BufferedReader in = new BufferedReader(new InputStreamReader(log.getInputStream()));
        try {
            FutureTask<Long> signal = new FutureTask<>(() -> {
                String line;
                while ((line = in.readLine()) != null) {
                    if (line.startsWith("COMMIT ")) {
                        long ts = Long.parseLong(line.substring(7).trim());
                        if (ts >= born) return ts;
                    }
                }
                throw new IllegalStateException("Frame stream ended");
            });
            Thread reader = new Thread(signal);
            reader.setDaemon(true);
            reader.start();
            SystemClock.sleep(120);
            int x = Integer.parseInt(args[0]), y = Integer.parseInt(args[1]);
            input.tap(x, y);
            long commit = signal.get(10, TimeUnit.SECONDS);
            long base = commit / 1_000_000;
            if (args.length > 6) {
                boolean jump = "jump".equals(args[6]);
                int next = Integer.parseInt(args[7]), top = Integer.parseInt(args[8]);
                int probe = Integer.parseInt(args[9]);
                if (jump) { waitUntil(base + 800); input.tap(next, y); }
                waitUntil(base + 1500);
                input.tap(probe, y);
                if (jump) { waitUntil(base + 1900); input.tap(top, y); }
                waitUntil(base + 2750);
                input.tap(probe, y);
            }
            waitUntil(base + Integer.parseInt(args[2]));
            if ("1".equals(args[3])) {
                System.out.println("drag=quiet");
            } else {
                int width = Integer.parseInt(args[4]), height = Integer.parseInt(args[5]);
                int start = height * 82 / 100, end = height * 18 / 100;
                long requested = System.nanoTime();
                long down = SystemClock.uptimeMillis();
                input.send(down, MotionEvent.ACTION_DOWN, width/2, start);
                long first = -1, last = -1, worst = 0;
                for (int i = 1; i <= 90; i++) {
                    long target = down + 750L * i / 90;
                    waitUntil(target);
                    long now = SystemClock.uptimeMillis();
                    worst = Math.max(worst, now-target);
                    float t = i / 90f;
                    float progress = t*t*(3-2*t);
                    float at = start + (end-start)*progress;
                    if (first < 0 && Math.abs(at-start) > 12) first = now;
                    input.send(down, MotionEvent.ACTION_MOVE, width/2, at);
                    last = now;
                }
                for (int i = 1; i <= 8; i++) {
                    waitUntil(down + 750 + 20L*i);
                    input.send(down, MotionEvent.ACTION_MOVE, width/2, end);
                }
                waitUntil(down+930);
                input.send(down, MotionEvent.ACTION_UP, width/2, end);
                System.out.println("input " + requested + " " + first + " " + last + " " + worst);
                System.out.println("drag=complete");
            }
        } finally {
            log.destroy();
            in.close();
        }
    }
}
