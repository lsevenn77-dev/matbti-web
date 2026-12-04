package com.refundplease.app.net

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

class ApiException(val status: Int, val code: String) : Exception("$status $code")

val json = Json { ignoreUnknownKeys = true; explicitNulls = false }

/**
 * 서버 REST API (설계서 9절). 모든 요청에 X-Client-Platform: android 를 붙인다
 * (서버는 허용된 플랫폼에서만 이용자끼리 매칭을 받는다)
 */
class Api(
    private val base: String,
    private val http: OkHttpClient,
    private val token: () -> String?,
) {
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    suspend fun <T> call(method: String, path: String, body: JsonObject?, parse: (String) -> T): T = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url(base.trimEnd('/') + path)
            .header("X-Client-Platform", "android")
            .apply { token()?.let { header("Authorization", "Bearer $it") } }
            .method(method, body?.toString()?.toRequestBody(jsonType) ?: if (method == "GET" || method == "DELETE") null else "{}".toRequestBody(jsonType))
            .build()
        http.newCall(req).execute().use { r ->
            val text = r.body?.string().orEmpty()
            if (!r.isSuccessful) {
                val code = runCatching { json.decodeFromString<ApiErrorBody>(text).error }.getOrDefault("http_${r.code}")
                throw ApiException(r.code, code)
            }
            parse(text)
        }
    }

    suspend fun devLogin(language: String, country: String, grantCallSec: Int): Session =
        call("POST", "/v1/auth/dev", buildJsonObject {
            put("language", language); put("country", country); put("grantCallSec", grantCallSec)
        }) { json.decodeFromString(it) }

    suspend fun refresh(refreshToken: String): Session =
        call("POST", "/v1/auth/refresh", buildJsonObject { put("refresh_token", refreshToken) }) { json.decodeFromString(it) }

    suspend fun me(): Me = call("GET", "/v1/me", null) { json.decodeFromString(it) }

    suspend fun config(): PublicConfig = call("GET", "/v1/config", null) { json.decodeFromString(it) }

    suspend fun scenes(language: String): List<SceneCard> =
        call("GET", "/v1/scenes?language=$language", null) { json.decodeFromString<SceneList>(it).scenes }

    suspend fun requestMatch(sceneId: Long?, publicConsent: Boolean): MatchResult =
        call("POST", "/v1/match/requests", buildJsonObject {
            sceneId?.let { put("scene_id", it) }; put("public_consent", publicConsent)
        }) { json.decodeFromString(it) }

    suspend fun cancelMatch() = call("DELETE", "/v1/match/requests/current", null) { }

    suspend fun confirm(callId: String, accept: Boolean): ConfirmResult =
        call("POST", "/v1/calls/$callId/confirm", buildJsonObject { put("accept", accept) }) { json.decodeFromString(it) }

    suspend fun endCall(callId: String) = call("POST", "/v1/calls/$callId/end", null) { }

    suspend fun stopPublic(callId: String) = call("POST", "/v1/calls/$callId/public/stop", null) { }

    suspend fun report(callId: String, reason: String) =
        call("POST", "/v1/reports", buildJsonObject { put("call_id", callId); put("reason", reason) }) { }
}
