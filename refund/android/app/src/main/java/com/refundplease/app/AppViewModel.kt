package com.refundplease.app

import android.app.Application
import android.content.Context
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.refundplease.app.net.Api
import com.refundplease.app.net.ApiException
import com.refundplease.app.net.Me
import com.refundplease.app.net.PublicConfig
import com.refundplease.app.net.Realtime
import com.refundplease.app.net.SceneCard
import com.refundplease.app.net.SceneForRole
import com.refundplease.app.net.ServerEvent
import com.refundplease.app.net.Session
import com.refundplease.app.net.json
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/** 화면 (UI 시나리오 지시서 3절) */
sealed interface Screen {
    data object Login : Screen
    data object Home : Screen
    data object Scenes : Screen
    data class Waiting(val scene: SceneCard?) : Screen
    data class Confirm(val callId: String, val scene: SceneForRole?, val isPublic: Boolean, val confirmBy: Long, val accepted: Boolean = false) : Screen
    data class Call(val call: CallUi) : Screen
    data class Ended(val reason: String) : Screen
    data object Watch : Screen
}

data class CallUi(
    val callId: String,
    val scene: SceneForRole?,
    val isPublic: Boolean,
    val notice: String,
    /** 통화가 시작된 이 기기 시각 (경과 시간 표시용. 차감은 서버가 잰다) */
    val startedAt: Long,
    val remainingSec: Int,
    val listeners: Int = 0,
    val muted: Boolean = false,
    val speaker: Boolean = true,
    val hintsOpen: Boolean = true,
    val warnSec: Int? = null,
)

data class UiState(
    val screen: Screen = Screen.Login,
    val me: Me? = null,
    val config: PublicConfig = PublicConfig(),
    val scenes: List<SceneCard> = emptyList(),
    val publicConsent: Boolean = false,
    /** 화면에 잠깐 띄울 오류 코드 */
    val error: String? = null,
    val busy: Boolean = false,
)

class AppViewModel(app: Application) : AndroidViewModel(app) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .build()
    private val prefs = app.getSharedPreferences("session", Context.MODE_PRIVATE)
    private var session: Session? = prefs.getString("session", null)?.let { runCatching { json.decodeFromString<Session>(it) }.getOrNull() }
    private val api = Api(BuildConfig.API_BASE, http) { session?.token }
    private val realtime = Realtime(BuildConfig.API_BASE, http)

    private val _state = MutableStateFlow(UiState())
    val state: StateFlow<UiState> = _state
    private var heartbeatJob: Job? = null

    init {
        viewModelScope.launch { realtime.events.collect(::onEvent) }
        if (session != null) viewModelScope.launch { enter() }
    }

    private fun setScreen(s: Screen) = _state.update { it.copy(screen = s) }

    private suspend fun <T> guarded(block: suspend () -> T): T? {
        _state.update { it.copy(busy = true, error = null) }
        return try {
            block()
        } catch (e: ApiException) {
            if (e.status == 401) refreshOrLogout()
            _state.update { it.copy(error = e.code) }
            null
        } catch (e: Exception) {
            _state.update { it.copy(error = "network") }
            null
        } finally {
            _state.update { it.copy(busy = false) }
        }
    }

    private suspend fun refreshOrLogout() {
        val rt = session?.refreshToken ?: return logout()
        val s = runCatching { api.refresh(rt) }.getOrNull() ?: return logout()
        saveSession(s)
        realtime.connect(s.token)
    }

    private fun saveSession(s: Session) {
        session = s
        prefs.edit().putString("session", json.encodeToString(Session.serializer(), s)).apply()
    }

    private fun logout() {
        session = null
        prefs.edit().remove("session").apply()
        realtime.close()
        setScreen(Screen.Login)
    }

    /** 로그인 뒤: 실시간 연결, 내 정보 · 설정 · 장면 목록 */
    private suspend fun enter() {
        val s = session ?: return
        realtime.connect(s.token)
        guarded {
            val me = api.me()
            val cfg = api.config()
            val scenes = api.scenes(me.language)
            _state.update { it.copy(me = me, config = cfg, scenes = scenes, screen = Screen.Home) }
        }
    }

    /** 개발용 로그인 (소셜 로그인 · 본인인증이 붙기 전까지) */
    fun devLogin(language: String) = viewModelScope.launch {
        guarded {
            val country = when (language) { "ko" -> "KR"; "ja" -> "JP"; "es" -> "MX"; "pt" -> "BR"; else -> "US" }
            saveSession(api.devLogin(language, country, grantCallSec = 600))
            enter()
        }
    }

    fun refreshMe() = viewModelScope.launch { guarded { api.me() }?.let { me -> _state.update { it.copy(me = me) } } }

    fun openScenes() = setScreen(Screen.Scenes)
    fun openWatch() = setScreen(Screen.Watch)
    fun goHome() {
        refreshMe()
        setScreen(Screen.Home)
    }

    fun setPublicConsent(v: Boolean) = _state.update { it.copy(publicConsent = v) }
    fun clearError() = _state.update { it.copy(error = null) }

    /** 장면을 골라(또는 아무 장면) 대기열에 들어간다. 대기 중에는 차감이 없다 */
    fun startMatch(scene: SceneCard?) = viewModelScope.launch {
        setScreen(Screen.Waiting(scene))
        val r = guarded { api.requestMatch(scene?.id, _state.value.publicConsent) }
        if (r == null) setScreen(Screen.Scenes)
    }

    fun cancelMatch() = viewModelScope.launch {
        guarded { api.cancelMatch() }
        setScreen(Screen.Scenes)
    }

    fun confirm(accept: Boolean) = viewModelScope.launch {
        val c = _state.value.screen as? Screen.Confirm ?: return@launch
        val r = guarded { api.confirm(c.callId, accept) }
        if (!accept) setScreen(Screen.Scenes)
        else if (r != null) setScreen(c.copy(accepted = true))
    }

    private fun updateCall(f: (CallUi) -> CallUi) = _state.update { s ->
        val sc = s.screen
        if (sc is Screen.Call) s.copy(screen = Screen.Call(f(sc.call))) else s
    }

    fun toggleMute() = updateCall { it.copy(muted = !it.muted) }
    fun toggleSpeaker() = updateCall { it.copy(speaker = !it.speaker) }
    fun toggleHints() = updateCall { it.copy(hintsOpen = !it.hintsOpen) }

    fun endCall() = viewModelScope.launch {
        val c = (_state.value.screen as? Screen.Call)?.call ?: return@launch
        guarded { api.endCall(c.callId) }
    }

    fun stopPublic() = viewModelScope.launch {
        val c = (_state.value.screen as? Screen.Call)?.call ?: return@launch
        if (guarded { api.stopPublic(c.callId) } != null) updateCall { it.copy(isPublic = false) }
    }

    fun report(reason: String) = viewModelScope.launch {
        val c = (_state.value.screen as? Screen.Call)?.call ?: return@launch
        guarded { api.report(c.callId, reason) }
    }

    private fun onEvent(e: ServerEvent) {
        when (e) {
            is ServerEvent.Match -> setScreen(Screen.Confirm(e.callId, e.scene, e.isPublic, e.confirmBy))
            is ServerEvent.MatchCancelled -> setScreen(if (e.requeued) Screen.Waiting(null) else Screen.Scenes)
            is ServerEvent.CallStart -> {
                val c = _state.value.screen as? Screen.Confirm
                setScreen(Screen.Call(CallUi(e.callId, c?.scene, c?.isPublic ?: false, e.notice, System.currentTimeMillis(), e.remainingSec)))
                startHeartbeat(e.callId, e.heartbeatMs)
            }
            is ServerEvent.Lease -> updateCall {
                val warn = if (e.warn) e.remainingSec else it.warnSec
                it.copy(remainingSec = e.remainingSec, warnSec = warn)
            }
            is ServerEvent.PublicStopped -> updateCall { it.copy(isPublic = false) }
            is ServerEvent.CallEnd -> {
                heartbeatJob?.cancel()
                setScreen(Screen.Ended(e.reason))
                refreshMe()
            }
            is ServerEvent.Error -> _state.update { it.copy(error = e.error) }
            is ServerEvent.Voice -> Unit // 음성 연결은 다음 단계 (Cloudflare Realtime)
        }
    }

    /** 통화 중 5초마다 heartbeat. 서버가 리스를 갱신하고 남은 시간을 알려 준다 */
    private fun startHeartbeat(callId: String, everyMs: Long) {
        heartbeatJob?.cancel()
        heartbeatJob = viewModelScope.launch {
            while (isActive) {
                realtime.heartbeat(callId)
                delay(everyMs)
            }
        }
    }

    override fun onCleared() {
        heartbeatJob?.cancel()
        realtime.close()
    }
}
