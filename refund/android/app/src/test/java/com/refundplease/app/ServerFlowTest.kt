package com.refundplease.app

import com.refundplease.app.net.Api
import com.refundplease.app.net.Realtime
import com.refundplease.app.net.ServerEvent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * 실제 서버와 앱의 통신 코드로 매칭 → 역할 공개 → 확인 → 통화 → 종료를 돌려 본다.
 * 서버를 띄우고 REFUND_API=http://127.0.0.1:8080 을 주면 실행된다 (없으면 건너뜀)
 */
class ServerFlowTest {
    private val base = System.getenv("REFUND_API")

    private class Client(base: String, http: OkHttpClient, scope: CoroutineScope) {
        var token: String? = null
        val api = Api(base, http) { token }
        val rt = Realtime(base, http)
        val inbox = Channel<ServerEvent>(Channel.UNLIMITED)
        init { scope.launch { rt.events.collect { inbox.send(it) } } }

        /** 그 종류의 다음 알림 (앞의 다른 알림은 버린다) */
        suspend inline fun <reified T : ServerEvent> next(): T = withTimeout(5000) {
            var e = inbox.receive()
            while (e !is T) e = inbox.receive()
            e
        }
    }

    @Test
    fun matchConfirmCallEnd() = runBlocking {
        assumeTrue("REFUND_API 가 없어 건너뜀", base != null)
        val http = OkHttpClient()
        val scope = CoroutineScope(Dispatchers.Default)
        val a = Client(base!!, http, scope)
        val b = Client(base, http, scope)
        for (c in listOf(a, b)) {
            c.token = c.api.devLogin("ko", "KR", 600).token
            c.rt.connect(c.token!!)
            withTimeout(5000) { c.rt.connected.first { it } }
        }
        val scenes = a.api.scenes("ko")
        assertEquals(25, scenes.size)
        val cafe = scenes.first { it.place == "카페" }

        assertEquals("waiting", a.api.requestMatch(cafe.id, true).status)
        assertEquals("matched", b.api.requestMatch(null, true).status)
        val ma = a.next<ServerEvent.Match>()
        val mb = b.next<ServerEvent.Match>()
        assertEquals("카페", ma.scene!!.place)
        val (cust, staff) = if (ma.role == "customer") ma to mb else mb to ma
        assertEquals(3, cust.scene!!.hints!!.size)
        assertNull(cust.scene!!.openingLine)
        assertNotNull(staff.scene!!.openingLine)
        assertNull(staff.scene!!.hints)

        a.api.confirm(ma.callId, true)
        b.api.confirm(mb.callId, true)
        val start = a.next<ServerEvent.CallStart>()
        assertEquals(600, start.remainingSec)
        a.rt.heartbeat(start.callId)
        b.rt.heartbeat(start.callId)
        val lease = a.next<ServerEvent.Lease>()
        assertEquals(start.callId, lease.callId)

        a.api.endCall(start.callId)
        val end = b.next<ServerEvent.CallEnd>()
        assertEquals("hangup", end.reason)
        a.rt.close(); b.rt.close()
        scope.cancel()
    }
}
