package com.refundplease.app

import com.refundplease.app.net.Api
import com.refundplease.app.net.ApiException
import com.refundplease.app.net.ServerEvent
import com.refundplease.app.net.parseServerEvent
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProtocolTest {
    @Test
    fun matchForCustomerHasHintsOnly() {
        val e = parseServerEvent(
            """{"t":"match","callId":"c1","sceneId":3,"scene":{"id":3,"icon":"local_cafe","place":"카페","myRole":"손님","otherRole":"카페 직원","role":"customer","hints":["a","b","c"]},"role":"customer","isPublic":true,"confirmBy":123}""",
        ) as ServerEvent.Match
        assertEquals("customer", e.role)
        assertEquals(listOf("a", "b", "c"), e.scene!!.hints)
        assertNull(e.scene!!.openingLine)
        assertTrue(e.isPublic)
    }

    @Test
    fun matchForStaffHasOpeningOnly() {
        val e = parseServerEvent(
            """{"t":"match","callId":"c1","scene":{"id":3,"icon":"local_cafe","place":"카페","myRole":"카페 직원","otherRole":"손님","role":"staff","openingLine":"안녕하세요"},"role":"staff","isPublic":false,"confirmBy":1}""",
        ) as ServerEvent.Match
        assertEquals("안녕하세요", e.scene!!.openingLine)
        assertNull(e.scene!!.hints)
    }

    @Test
    fun otherEvents() {
        assertEquals(ServerEvent.Lease("c", 10, 595, false, false), parseServerEvent("""{"t":"lease","callId":"c","leaseUntil":10,"remainingSec":595,"ended":false}"""))
        assertEquals(ServerEvent.CallEnd("c", "balance"), parseServerEvent("""{"t":"call_end","callId":"c","reason":"balance"}"""))
        assertNull(parseServerEvent("""{"t":"unknown"}"""))
        assertNull(parseServerEvent("not json"))
    }

    @Test
    fun apiSendsPlatformAndToken_andParsesErrors() = runBlocking {
        val server = MockWebServer()
        server.enqueue(MockResponse().setResponseCode(402).setBody("""{"error":"no_call_balance"}"""))
        server.start()
        val api = Api(server.url("/").toString(), OkHttpClient()) { "tok" }
        val err = runCatching { api.requestMatch(null, false) }.exceptionOrNull() as ApiException
        assertEquals(402, err.status)
        assertEquals("no_call_balance", err.code)
        val req = server.takeRequest()
        assertEquals("android", req.getHeader("X-Client-Platform"))
        assertEquals("Bearer tok", req.getHeader("Authorization"))
        assertEquals("/v1/match/requests", req.path)
        server.shutdown()
    }
}
