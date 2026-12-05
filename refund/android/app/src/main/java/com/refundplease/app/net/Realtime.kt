package com.refundplease.app.net

import kotlinx.coroutines.channels.BufferOverflow
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.decodeFromJsonElement
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

/** 서버 알림 한 줄을 해석한다 (모르는 종류는 null) */
fun parseServerEvent(text: String): ServerEvent? {
    val o = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull() ?: return null
    fun s(k: String) = o[k]?.jsonPrimitive?.content
    fun l(k: String) = o[k]?.jsonPrimitive?.longOrNull
    fun i(k: String) = o[k]?.jsonPrimitive?.intOrNull
    fun b(k: String) = o[k]?.jsonPrimitive?.booleanOrNull
    return when (s("t")) {
        "match" -> ServerEvent.Match(
            callId = s("callId") ?: return null,
            scene = (o["scene"] as? JsonObject)?.let { json.decodeFromJsonElement<SceneForRole>(it) },
            role = s("role") ?: return null,
            isPublic = b("isPublic") ?: false,
            confirmBy = l("confirmBy") ?: 0,
            rematchOf = s("rematchOf"),
            mode = s("mode") ?: if (b("isPublic") == true) "public" else "private_intense",
        )
        "rematch_requested" -> ServerEvent.RematchRequested(s("callId") ?: return null)
        "rematch_expired" -> ServerEvent.RematchExpired(s("callId") ?: return null)
        "match_cancelled" -> ServerEvent.MatchCancelled(s("callId") ?: "", s("reason") ?: "", b("requeued") ?: false)
        "call_start" -> ServerEvent.CallStart(s("callId") ?: return null, s("notice") ?: "", l("heartbeatMs") ?: 5000, i("remainingSec") ?: 0)
        "lease" -> ServerEvent.Lease(s("callId") ?: return null, l("leaseUntil") ?: 0, i("remainingSec") ?: 0, b("ended") ?: false, b("warn") ?: false)
        "call_end" -> ServerEvent.CallEnd(s("callId") ?: return null, s("reason") ?: "")
        "public_stopped" -> ServerEvent.PublicStopped(s("callId") ?: return null)
        "error" -> ServerEvent.Error(s("error") ?: "", s("callId"))
        "voice" -> ServerEvent.Voice(o)
        "listeners" -> ServerEvent.Listeners(s("callId") ?: return null, i("count") ?: 0)
        "watch_lease" -> ServerEvent.WatchLease(s("sessionId") ?: return null, i("remainingSec"), b("ended") ?: false, b("unlimited") ?: false)
        "watch_end" -> ServerEvent.WatchEnd(s("sessionId") ?: return null, s("callId") ?: "", s("reason") ?: "")
        else -> null
    }
}

/** 실시간 채널 (/v1/ws). 끊기면 호출하는 쪽이 다시 connect 한다 */
class Realtime(private val base: String, private val http: OkHttpClient) {
    private val _events = MutableSharedFlow<ServerEvent>(extraBufferCapacity = 64, onBufferOverflow = BufferOverflow.DROP_OLDEST)
    val events: SharedFlow<ServerEvent> = _events
    private val _connected = MutableSharedFlow<Boolean>(replay = 1)
    val connected: SharedFlow<Boolean> = _connected
    private var ws: WebSocket? = null

    fun connect(token: String) {
        ws?.close(1000, null)
        val url = base.trimEnd('/').replaceFirst("http", "ws") + "/v1/ws?token=" + java.net.URLEncoder.encode(token, "UTF-8")
        ws = http.newWebSocket(Request.Builder().url(url).header("X-Client-Platform", "android").build(), object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) { _connected.tryEmit(true) }
            override fun onMessage(webSocket: WebSocket, text: String) { parseServerEvent(text)?.let { _events.tryEmit(it) } }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { _connected.tryEmit(false) }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { _connected.tryEmit(false) }
        })
    }

    fun heartbeat(callId: String): Boolean = ws?.send(buildJsonObject { put("t", "hb"); put("callId", callId) }.toString()) ?: false

    fun watchHeartbeat(sessionId: String): Boolean = ws?.send(buildJsonObject { put("t", "whb"); put("sessionId", sessionId) }.toString()) ?: false

    fun close() {
        ws?.close(1000, null)
        ws = null
    }
}
