package com.refundplease.app.net

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject

@Serializable
data class Session(
    val userId: Long,
    val token: String,
    val expiresAt: Long,
    val refreshToken: String,
    val isNew: Boolean = false,
)

@Serializable
data class Balances(val callSec: Int, val watchSec: Int)

@Serializable
data class Me(
    @SerialName("public_id") val publicId: String,
    val nickname: String,
    val country: String,
    val language: String,
    val status: String,
    val balances: Balances,
)

/** 장면 목록 카드 (첫 대사 · 힌트 없음) */
@Serializable
data class SceneCard(
    val id: Long,
    val code: String,
    val group: String,
    val icon: String,
    val place: String,
    val roleCustomer: String,
    val roleStaff: String,
)

@Serializable
data class SceneList(val scenes: List<SceneCard>)

/** 매칭 뒤 내 역할에 맞춘 장면: 진상(customer)은 hints, 응대(staff)는 openingLine 만 온다 */
@Serializable
data class SceneForRole(
    val id: Long,
    val icon: String,
    val place: String,
    val myRole: String,
    val otherRole: String,
    val role: String,
    val openingLine: String? = null,
    val hints: List<String>? = null,
)

@Serializable
data class MatchResult(val status: String, val callId: String? = null)

@Serializable
data class ConfirmResult(val status: String)

@Serializable
data class PublicConfig(
    @SerialName("match_confirm_sec") val matchConfirmSec: Int = 10,
    @SerialName("heartbeat_interval_ms") val heartbeatIntervalMs: Long = 5000,
    @SerialName("low_balance_warn_sec") val lowBalanceWarnSec: List<Int> = listOf(60, 30, 10),
    @SerialName("call_start_notice") val callStartNotice: Map<String, String> = emptyMap(),
    @SerialName("rules_version") val rulesVersion: Int = 1,
    @SerialName("user_call_platforms") val userCallPlatforms: List<String> = listOf("android"),
)

@Serializable
data class ApiErrorBody(val error: String)

/** 서버 → 앱 WebSocket 알림 */
sealed interface ServerEvent {
    data class Match(val callId: String, val scene: SceneForRole?, val role: String, val isPublic: Boolean, val confirmBy: Long) : ServerEvent
    data class MatchCancelled(val callId: String, val reason: String, val requeued: Boolean) : ServerEvent
    data class CallStart(val callId: String, val notice: String, val heartbeatMs: Long, val remainingSec: Int) : ServerEvent
    data class Lease(val callId: String, val leaseUntil: Long, val remainingSec: Int, val ended: Boolean, val warn: Boolean) : ServerEvent
    data class CallEnd(val callId: String, val reason: String) : ServerEvent
    data class PublicStopped(val callId: String) : ServerEvent
    data class Error(val error: String, val callId: String?) : ServerEvent
    data class Voice(val raw: JsonObject) : ServerEvent
}
