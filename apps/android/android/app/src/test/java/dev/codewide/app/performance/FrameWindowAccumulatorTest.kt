package dev.codewide.app.performance

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class FrameWindowAccumulatorTest {
  @Test
  fun keepsLatestDrawnFramesInOrderAcrossSamplesUntilReset() {
    val accumulator = FrameWindowAccumulator(historyCapacity = 4)
    val budget = 16_666_667L
    fun frame(ms: Int) = accumulator.record(ms * 1_000_000L, budget, budget)

    frame(6)
    frame(52)
    frame(7)
    val first = accumulator.drain(1000)
    frame(5)
    frame(8)
    val next = accumulator.drain(1000)
    assertArrayEquals(doubleArrayOf(6.0, 52.0, 7.0), first.recentFrameTimesMs, 0.0)
    assertArrayEquals(doubleArrayOf(52.0, 7.0, 5.0, 8.0), next.recentFrameTimesMs, 0.0)
    assertArrayEquals(next.recentFrameTimesMs, accumulator.drain(1000).recentFrameTimesMs, 0.0)
    for (ms in 1..6) frame(ms)
    assertArrayEquals(doubleArrayOf(3.0, 4.0, 5.0, 6.0), accumulator.drain(1000).recentFrameTimesMs, 0.0)
    accumulator.reset()
    assertEquals(0, accumulator.drain(1000).recentFrameTimesMs.size)
  }

  @Test
  fun drainsFramePacingWindowAndResetsIt() {
    val accumulator = FrameWindowAccumulator()
    val interval = 16_666_667L
    accumulator.record(8_000_000L, interval, interval)
    accumulator.record(17_000_000L, interval, interval)
    accumulator.record(40_000_000L, interval, interval)

    val snapshot = accumulator.drain(1_000L)

    assertEquals(3, snapshot.renderedFrames)
    assertEquals(3.0, snapshot.renderedFps, 0.001)
    assertEquals(2, snapshot.jankFrames)
    assertEquals(3, snapshot.droppedFrameEstimate)
    assertEquals(40.0, snapshot.p95FrameMs, 0.001)
    assertTrue(snapshot.averageOverrunMs > 0.0)
    assertEquals(0, accumulator.drain(1_000L).renderedFrames)
  }

  @Test
  fun usesDisplayIntervalWhenDeadlineIsUnavailable() {
    val accumulator = FrameWindowAccumulator()
    val interval = 10_000_000L
    accumulator.record(9_000_000L, -1L, interval)
    accumulator.record(21_000_000L, -1L, interval)

    val snapshot = accumulator.drain(500L)

    assertEquals(4.0, snapshot.renderedFps, 0.001)
    assertEquals(1, snapshot.jankFrames)
    assertEquals(2, snapshot.droppedFrameEstimate)
  }
}
