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

    /** 개발용 로그인. verified=false 면 본인인증 · 규칙 동의 화면부터 */
    suspend fun devLogin(language: String, country: String, grantCallSec: Int, grantWatchSec: Int = 0, verified: Boolean = true): Session =
        call("POST", "/v1/auth/dev", buildJsonObject {
            put("language", language); put("country", country); put("grantCallSec", grantCallSec); put("grantWatchSec", grantWatchSec); put("verified", verified)
        }) { json.decodeFromString(it) }

    suspend fun refresh(refreshToken: String): Session =
        call("POST", "/v1/auth/refresh", buildJsonObject { put("refresh_token", refreshToken) }) { json.decodeFromString(it) }

    suspend fun me(): Me = call("GET", "/v1/me", null) { json.decodeFromString(it) }

    suspend fun config(): PublicConfig = call("GET", "/v1/config", null) { json.decodeFromString(it) }

    suspend fun scenes(language: String): List<SceneCard> =
        call("GET", "/v1/scenes?language=$language", null) { json.decodeFromString<SceneList>(it).scenes }

    /**
     * 매칭 신청. 상황은 서버가 무작위로 고른다.
     * mode: public(공개) / private_intense(비공개, 서로 합의한 격한 감정 표현). language: 이번 통화의 상대 언어
     */
    suspend fun requestMatch(mode: String, language: String? = null): MatchResult =
        call("POST", "/v1/match/requests", buildJsonObject {
            put("mode", mode); language?.let { put("language", it) }
        }) { json.decodeFromString(it) }

    suspend fun setLanguage(language: String) = call("PATCH", "/v1/me", buildJsonObject { put("language", language) }) { }

    suspend fun rematch(callId: String): RematchResult = call("POST", "/v1/calls/$callId/rematch", null) { json.decodeFromString(it) }

    suspend fun rate(callId: String, acting: Int, fun_: Int) =
        call("POST", "/v1/calls/$callId/rating", buildJsonObject { put("acting", acting); put("fun", fun_) }) { }

    suspend fun cancelMatch() = call("DELETE", "/v1/match/requests/current", null) { }

    suspend fun confirm(callId: String, accept: Boolean): ConfirmResult =
        call("POST", "/v1/calls/$callId/confirm", buildJsonObject { put("accept", accept) }) { json.decodeFromString(it) }

    suspend fun endCall(callId: String) = call("POST", "/v1/calls/$callId/end", null) { }

    suspend fun stopPublic(callId: String) = call("POST", "/v1/calls/$callId/public/stop", null) { }

    suspend fun report(callId: String, reason: String, targetRole: String? = null) =
        call("POST", "/v1/reports", buildJsonObject {
            put("call_id", callId); put("reason", reason); targetRole?.let { put("target_role", it) }
        }) { }

    suspend fun block(callId: String, targetRole: String? = null): BlockResult =
        call("POST", "/v1/blocks", buildJsonObject { put("call_id", callId); targetRole?.let { put("target_role", it) } }) { json.decodeFromString(it) }

    suspend fun blocks(): List<BlockedUser> = call("GET", "/v1/blocks", null) { json.decodeFromString<BlockList>(it).blocks }

    suspend fun unblock(publicId: String) = call("DELETE", "/v1/blocks/$publicId", null) { }

    suspend fun live(language: String, sort: String): LiveList = call("GET", "/v1/live?language=$language&sort=$sort", null) { json.decodeFromString(it) }

    suspend fun startWatch(callId: String): WatchStart = call("POST", "/v1/live/$callId/watch", null) { json.decodeFromString(it) }

    suspend fun endWatch(sessionId: String) = call("POST", "/v1/watch/$sessionId/end", null) { }

    suspend fun products(): List<Product> = call("GET", "/v1/store/products", null) { json.decodeFromString<ProductList>(it).products }

    suspend fun rewardIntent() = call("POST", "/v1/ads/reward-intent", null) { }

    suspend fun agreeRules(version: Int) = call("POST", "/v1/me/rules-agreement", buildJsonObject { put("version", version) }) { }

    suspend fun verifyKr(token: String) = call("POST", "/v1/me/adult-verification", buildJsonObject { put("token", token) }) { }

    suspend fun declareAge(birthYear: Int) =
        call("POST", "/v1/me/adult-verification", buildJsonObject { put("method", "self_declared"); put("birth_year", birthYear) }) { }

    suspend fun logout() = call("POST", "/v1/auth/logout", null) { }

    suspend fun deleteAccount() = call("DELETE", "/v1/me", null) { }
}
