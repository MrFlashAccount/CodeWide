package dev.codewide.app.remote

import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], application = android.app.Application::class)
class NativeCommandStoreRetryTest {
  @Test
  fun failedQueuePutReusesItsEnvelopeAndInnerMessageAcrossRestart() {
    val context = RuntimeEnvironment.getApplication()
    val payload = """{"command":{"commandId":"message","remoteThreadId":"thread","params":{}}}"""
    val store = NativeCommandStore(context)
    try {
      store.markFailed(store.enqueue("server", "put", "companion/queue/put", payload), "rejected")
    } finally {
      store.close()
    }
    val reopened = NativeCommandStore(context)
    try {
      reopened.retryFailed("server", "put")
      val pending = requireNotNull(reopened.nextReady("server"))
      assertEquals("put", pending.commandId)
      assertEquals(payload, pending.paramsJson)
      assertEquals(1, reopened.list("server").size)
    } finally {
      reopened.close()
    }
  }
}
