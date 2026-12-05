package com.refundplease.app

import android.app.Application
import android.content.Context
import androidx.annotation.StringRes
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.refundplease.app.net.*
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit

/** 화면 (핸드오프 명세 4절의 21개 화면 중 전체 화면인 것) */
sealed interface Screen {
    data object Login : Screen
    data object VerifyKr : Screen
    data object AgeDeclare : Screen
    data object Rules : Screen
    data object Home : Screen
    /** 새 상황극: 상대 언어 · 구경 허용 고르고 시작 (상황은 고르지 않는다, 늘 무작위) */
    data object MatchSetup : Screen
    data class Waiting(val language: String, val since: Long) : Screen
    data class Confirm(val callId: String, val scene: SceneForRole?, val isPublic: Boolean, val confirmBy: Long, val totalMs: Long, val accepted: Boolean = false, val mode: String = "public") : Screen
    data class Call(val call: CallUi) : Screen
    data class Ended(val summary: CallSummary, val rated: Boolean = false, val rematch: Rematch = Rematch.None) : Screen
    data object OutOfBalance : Screen
    data class Spectate(val watch: WatchUi) : Screen
    data object WatchAd : Screen
    data object WatchPass : Screen
    data object Charge : Screen
    data object Settings : Screen
    data object Blocked : Screen
}

/** 반대 역할로 한 번 더 */
enum class Rematch { None, Waiting, Requested, Expired }

/** 팝업 */
sealed interface Dialog {
    data class ReportCall(val callId: String) : Dialog
    data class ReportSpectate(val callId: String, val scene: ListenerScene?) : Dialog
    data class BlockOnly(val callId: String) : Dialog
    data object DeleteAccount : Dialog
    data object Language : Dialog
}

data class CallUi(
    val callId: String,
    val scene: SceneForRole?,
    val isPublic: Boolean,
    val notice: String,
    /** public / private_intense */
    val mode: String = "public",
    /** 경과 시간 표시용 (차감은 서버가 잰다) */
    val startedAt: Long,
    val remainingSec: Int,
    val listeners: Int = 0,
    val muted: Boolean = false,
    val speaker: Boolean = true,
    val hintsOpen: Boolean = false,
    val warnSec: Int? = null,
    /** 실시간 연결이 끊긴 시각 (재연결 안내) */
    val reconnectingSince: Long? = null,
)

data class CallSummary(val callId: String, val scene: SceneForRole?, val durationSec: Int, val remainingSec: Int)

data class WatchUi(
    val sessionId: String,
    val callId: String,
    val scene: ListenerScene?,
    val listeners: Int,
    /** 서버가 준 경과 초 + 받은 시각 (화면에서 계속 늘린다) */
    val elapsedBase: Int,
    val receivedAt: Long,
    val remainingSec: Int?,
    val unlimited: Boolean,
    val speakers: Map<String, String>,
)

data class UiState(
    val screen: Screen = Screen.Login,
    val dialog: Dialog? = null,
    val me: Me? = null,
    val config: PublicConfig = PublicConfig(),
    /** 이번 매칭의 상대 언어 (null = 설정의 대화 언어) */
    val matchLanguage: String? = null,
    val live: LiveList = LiveList(0, emptyList()),
    val sort: String = "listeners",
    /** 통화 방식: null = 아직 안 고름(기본 선택 없음), public = 공개, private_intense = 비공개 · 격한 감정 표현 합의 */
    val mode: String? = null,
    /** 비공개 · 격한 표현은 동의 체크가 있어야 시작할 수 있다 */
    val intenseConsent: Boolean = false,
    val products: List<Product> = emptyList(),
    val blocked: List<BlockedUser> = emptyList(),
    @StringRes val toast: Int? = null,
    val busy: Boolean = false,
)

class AppViewModel(app: Application) : AndroidViewModel(app) {
    private val http = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .pingInterval(10, TimeUnit.SECONDS)
        .build()
    private val prefs = app.getSharedPreferences("session", Context.MODE_PRIVATE)
    private var session: Session? = prefs.getString("session", null)?.let { runCatching { json.decodeFromString<Session>(it) }.getOrNull() }
    private val api = Api(BuildConfig.API_BASE, http) { session?.token }
    private val realtime = Realtime(BuildConfig.API_BASE, http)

    private val _state = MutableStateFlow(UiState())
    val state: StateFlow<UiState> = _state
    private var loopJob: Job? = null
    private var liveJob: Job? = null

    init {
        viewModelScope.launch { realtime.events.collect(::onEvent) }
        viewModelScope.launch { realtime.connected.collect(::onConnection) }
        if (session != null) viewModelScope.launch { enter() }
    }

    private val s get() = _state.value
    private fun go(screen: Screen) {
        _state.update { it.copy(screen = screen, dialog = null) }
        if (screen == Screen.Home) startLivePolling() else liveJob?.cancel()
    }
    fun toast(@StringRes r: Int?) = _state.update { it.copy(toast = r) }
    fun closeDialog() = _state.update { it.copy(dialog = null) }

    /** 요청 하나를 돌리고 실패하면 안내를 띄운다. 성공하면 결과, 실패하면 null */
    private suspend fun <T> req(onError: ((ApiException) -> Int?)? = null, block: suspend () -> T): T? {
        _state.update { it.copy(busy = true) }
        return try {
            block()
        } catch (e: ApiException) {
            if (e.status == 401) refreshOrLogout()
            toast(onError?.invoke(e) ?: errorText(e.code))
            null
        } catch (e: Exception) {
            toast(R.string.error_generic)
            null
        } finally {
            _state.update { it.copy(busy = false) }
        }
    }

    private fun errorText(code: String): Int = when (code) {
        "no_call_balance" -> R.string.no_balance
        "no_public_calls", "no_public_call" -> R.string.no_public_now
        "identity_provider_not_configured" -> R.string.verify_not_ready
        "provider_not_configured" -> R.string.login_not_ready
        "under_age" -> R.string.under_age
        else -> R.string.error_generic
    }

    private suspend fun refreshOrLogout() {
        val rt = session?.refreshToken ?: return clearSession()
        val n = runCatching { api.refresh(rt) }.getOrNull() ?: return clearSession()
        saveSession(n)
        realtime.connect(n.token)
    }

    private fun saveSession(n: Session) {
        session = n
        prefs.edit().putString("session", json.encodeToString(Session.serializer(), n)).apply()
    }

    private fun clearSession() {
        session = null
        prefs.edit().remove("session").apply()
        realtime.close()
        _state.value = UiState()
    }

    // ── 진입: 로그인 → (국내) 본인인증 / (해외) 나이 확인 → 규칙 동의(최초 1회) → 메인 ──

    private suspend fun enter() {
        val n = session ?: return
        realtime.connect(n.token)
        val me = req { api.me() } ?: return
        val cfg = req { api.config() } ?: PublicConfig()
        _state.update { it.copy(me = me, config = cfg) }
        route(me)
    }

    private suspend fun route(me: Me) {
        when {
            !me.adult.verified -> go(if (me.adult.method == "kr_identity") Screen.VerifyKr else Screen.AgeDeclare)
            !me.adult.rulesAgreed -> go(Screen.Rules)
            else -> go(Screen.Home)
        }
    }

    fun devLogin(language: String) = viewModelScope.launch {
        val country = when (language) { "ko" -> "KR"; "ja" -> "JP"; "es" -> "MX"; "pt" -> "BR"; else -> "US" }
        val n = req { api.devLogin(language, country, grantCallSec = 600, grantWatchSec = 600) } ?: return@launch
        saveSession(n)
        enter()
    }

    /** Kakao · Google 로그인: SDK 연동 전 */
    fun socialLogin() = toast(R.string.login_not_ready)

    /** 국내 본인인증: 본인확인 업체(NHN KCP 예정) 연동 전에는 서버가 503 */
    fun verifyKr() = viewModelScope.launch {
        if (req { api.verifyKr("") } != null) refreshMe(thenRoute = true)
    }

    fun declareAge(year: Int) = viewModelScope.launch {
        if (req { api.declareAge(year) } != null) refreshMe(thenRoute = true)
    }

    fun agreeRules() = viewModelScope.launch {
        if (req { api.agreeRules(s.config.rulesVersion) } != null) refreshMe(thenRoute = true)
    }

    fun refreshMe(thenRoute: Boolean = false) = viewModelScope.launch {
        val me = req { api.me() } ?: return@launch
        _state.update { it.copy(me = me) }
        if (thenRoute) route(me)
    }

    // ── 메인 ──

    private fun startLivePolling() {
        if (liveJob?.isActive == true) return
        liveJob = viewModelScope.launch {
            while (isActive) {
                loadLive()
                delay(5000)
            }
        }
    }

    private suspend fun loadLive() {
        val me = s.me ?: return
        runCatching { api.live(me.language, s.sort) }.getOrNull()?.let { l -> _state.update { it.copy(live = l) } }
    }

    fun setSort(sort: String) = viewModelScope.launch {
        _state.update { it.copy(sort = sort) }
        loadLive()
    }

    fun goHome() {
        refreshMe()
        go(Screen.Home)
    }

    fun openScenes() {
        if ((s.me?.balances?.callSec ?: 0) <= 0) return go(Screen.OutOfBalance)
        go(Screen.MatchSetup)
    }

    fun setMatchLanguage(lang: String) = _state.update { it.copy(matchLanguage = lang) }

    /** 설정: 기본 대화 언어 바꾸기 */
    fun openLanguage() = _state.update { it.copy(dialog = Dialog.Language) }
    fun setLanguage(lang: String) = viewModelScope.launch {
        closeDialog()
        if (req { api.setLanguage(lang) } != null) {
            _state.update { it.copy(me = it.me?.copy(language = lang), matchLanguage = null) }
            toast(R.string.language_saved)
        }
    }
    fun openCharge() = viewModelScope.launch {
        req { api.products() }?.let { p -> _state.update { it.copy(products = p) } }
        go(Screen.Charge)
    }
    fun openWatchPass() = go(Screen.WatchPass)
    fun openSettings() = go(Screen.Settings)
    fun openBlocked() = viewModelScope.launch {
        req { api.blocks() }?.let { b -> _state.update { it.copy(blocked = b) } }
        go(Screen.Blocked)
    }
    fun openRules() = go(Screen.Rules)
    fun showAiNotice() = toast(R.string.coming_soon_toast)

    // ── 구경 게이트: 공개 방 0개 → 안내만, 무제한 또는 남은 구경 시간 > 0 → 입장, 아니면 광고 화면 ──

    fun watch(item: LiveItem? = null) = viewModelScope.launch {
        loadLive()
        val live = s.live
        if (live.count == 0) return@launch toast(R.string.no_public_now)
        val target = item ?: live.items.firstOrNull { !it.full } ?: return@launch toast(R.string.no_public_now)
        val b = s.me?.balances
        if (b?.unlimitedWatch != true && (b?.watchSec ?: 0) <= 0) return@launch go(Screen.WatchAd)
        startWatch(target.callId)
    }

    private suspend fun startWatch(callId: String) {
        val w = req({ e -> if (e.code == "no_watch_balance") { go(Screen.WatchAd); 0 } else null }) { api.startWatch(callId) } ?: return
        go(Screen.Spectate(WatchUi(w.sessionId, w.callId, w.scene, w.listeners, w.elapsedSec, System.currentTimeMillis(), w.remainingSec, w.unlimited, w.speakers)))
        startLoop { (s.screen as? Screen.Spectate)?.watch?.let { realtime.watchHeartbeat(it.sessionId) } }
    }

    fun nextRoom() = viewModelScope.launch {
        val cur = (s.screen as? Screen.Spectate)?.watch ?: return@launch
        loadLive()
        val next = s.live.items.firstOrNull { it.callId != cur.callId && !it.full } ?: return@launch toast(R.string.no_public_now)
        startWatch(next.callId) // 서버가 이전 방 청취를 끝낸다
    }

    fun leaveWatch() = viewModelScope.launch {
        val cur = (s.screen as? Screen.Spectate)?.watch
        loopJob?.cancel()
        if (cur != null) req { api.endWatch(cur.sessionId) }
        goHome()
    }

    fun openWatchAd() {
        if (s.live.count == 0) return toast(R.string.no_public_now)
        go(Screen.WatchAd)
    }

    /** 광고 보고 구경권: 서버가 공개 방이 있는지 확인한 뒤 광고를 띄운다 (AdMob 연동 전) */
    fun watchAd() = viewModelScope.launch {
        if (req { api.rewardIntent() } != null) toast(R.string.ad_not_ready)
    }

    fun buy(productId: String) = toast(R.string.billing_not_ready)

    // ── 직접 싸우기 ──

    fun setMode(m: String) = _state.update { it.copy(mode = m) }
    fun setIntenseConsent(v: Boolean) = _state.update { it.copy(intenseConsent = v) }

    /** 매칭 시작. 상황은 서버가 무작위로, 역할은 지난번의 반대를 먼저 */
    fun startMatch() = viewModelScope.launch {
        val lang = s.matchLanguage ?: s.me?.language ?: "en"
        val mode = s.mode ?: return@launch
        if (mode == "private_intense" && !s.intenseConsent) return@launch
        go(Screen.Waiting(lang, System.currentTimeMillis()))
        if (req { api.requestMatch(mode, lang) } == null) go(Screen.MatchSetup)
    }

    fun cancelMatch() = viewModelScope.launch {
        req { api.cancelMatch() }
        go(Screen.MatchSetup)
    }

    private fun updateEnded(f: (Screen.Ended) -> Screen.Ended) = _state.update { st ->
        val sc = st.screen
        if (sc is Screen.Ended) st.copy(screen = f(sc)) else st
    }

    /** 연기 · 재미 점수 (1~5) */
    fun rate(acting: Int, fun_: Int) = viewModelScope.launch {
        val e = s.screen as? Screen.Ended ?: return@launch
        if (req { api.rate(e.summary.callId, acting, fun_) } != null) {
            updateEnded { it.copy(rated = true) }
            toast(R.string.rate_done)
        }
    }

    /** 반대 역할로 한 번 더 */
    fun rematch() = viewModelScope.launch {
        val e = s.screen as? Screen.Ended ?: return@launch
        val r = req({ ex -> if (ex.code == "rematch_expired" || ex.code == "no_recent_call") { updateEnded { it.copy(rematch = Rematch.Expired) }; R.string.rematch_expired } else null }) { api.rematch(e.summary.callId) } ?: return@launch
        if (r.status == "waiting_other") updateEnded { it.copy(rematch = Rematch.Waiting) }
    }

    fun confirm(accept: Boolean) = viewModelScope.launch {
        val c = s.screen as? Screen.Confirm ?: return@launch
        val r = req { api.confirm(c.callId, accept) }
        if (!accept) go(Screen.MatchSetup) else if (r != null) go(c.copy(accepted = true))
    }

    private fun updateCall(f: (CallUi) -> CallUi) = _state.update { st ->
        val sc = st.screen
        if (sc is Screen.Call) st.copy(screen = Screen.Call(f(sc.call))) else st
    }

    fun toggleMute() = updateCall { it.copy(muted = !it.muted) }
    fun toggleSpeaker() = updateCall { it.copy(speaker = !it.speaker) }
    fun toggleHints() = updateCall { it.copy(hintsOpen = !it.hintsOpen) }

    fun endCall() = viewModelScope.launch {
        val c = (s.screen as? Screen.Call)?.call ?: return@launch
        if (req { api.endCall(c.callId) } == null) showEnded(c, s.me?.balances?.callSec ?: c.remainingSec)
    }

    fun stopPublic() = viewModelScope.launch {
        val c = (s.screen as? Screen.Call)?.call ?: return@launch
        if (req { api.stopPublic(c.callId) } != null) updateCall { it.copy(isPublic = false) }
    }

    fun retryConnection() {
        session?.let { realtime.connect(it.token) }
    }

    private fun showEnded(c: CallUi, remaining: Int) {
        loopJob?.cancel()
        go(Screen.Ended(CallSummary(c.callId, c.scene, ((System.currentTimeMillis() - c.startedAt) / 1000).toInt(), remaining)))
        refreshMe()
    }

    // ── 신고 · 차단 ──

    fun openReport(callId: String) = _state.update { it.copy(dialog = Dialog.ReportCall(callId)) }
    fun openBlock(callId: String) = _state.update { it.copy(dialog = Dialog.BlockOnly(callId)) }
    fun openSpectateReport() {
        val w = (s.screen as? Screen.Spectate)?.watch ?: return
        _state.update { it.copy(dialog = Dialog.ReportSpectate(w.callId, w.scene)) }
    }

    fun report(callId: String, reason: String, alsoBlock: Boolean, targetRole: String? = null) = viewModelScope.launch {
        val ok = req { api.report(callId, reason, targetRole) } != null
        if (ok && alsoBlock) req { api.block(callId, targetRole) }
        closeDialog()
        if (ok) toast(if (alsoBlock) R.string.blocked_done else R.string.report_sent)
    }

    fun block(callId: String) = viewModelScope.launch {
        val ok = req { api.block(callId) } != null
        closeDialog()
        if (ok) toast(R.string.blocked_done)
    }

    fun unblock(publicId: String) = viewModelScope.launch {
        if (req { api.unblock(publicId) } != null) _state.update { st -> st.copy(blocked = st.blocked.filter { it.publicId != publicId }) }
    }

    // ── 계정 ──

    fun logout() = viewModelScope.launch {
        req { api.logout() }
        clearSession()
    }

    fun askDelete() = _state.update { it.copy(dialog = Dialog.DeleteAccount) }
    fun deleteAccount() = viewModelScope.launch {
        if (req { api.deleteAccount() } != null) clearSession()
    }

    // ── 실시간 알림 ──

    private fun onEvent(e: ServerEvent) {
        when (e) {
            is ServerEvent.Match -> {
                val total = (e.confirmBy - System.currentTimeMillis()).coerceAtLeast(1000)
                // 한 번 더(rematchOf)는 두 사람이 이미 원했으므로 확인 없이 곧 시작된다
                go(Screen.Confirm(e.callId, e.scene, e.isPublic, e.confirmBy, total, accepted = e.rematchOf != null, mode = e.mode))
            }
            is ServerEvent.MatchCancelled -> if (e.requeued) go(Screen.Waiting((s.screen as? Screen.Waiting)?.language ?: s.me?.language ?: "en", System.currentTimeMillis())) else go(Screen.MatchSetup)
            is ServerEvent.RematchRequested -> updateEnded { if (it.summary.callId == e.callId && it.rematch == Rematch.None) it.copy(rematch = Rematch.Requested) else it }
            is ServerEvent.RematchExpired -> updateEnded { if (it.summary.callId == e.callId) it.copy(rematch = Rematch.Expired) else it }
            is ServerEvent.CallStart -> {
                val c = s.screen as? Screen.Confirm
                go(Screen.Call(CallUi(e.callId, c?.scene, c?.isPublic ?: false, e.notice, c?.mode ?: "public", System.currentTimeMillis(), e.remainingSec)))
                startLoop { (s.screen as? Screen.Call)?.call?.let { realtime.heartbeat(it.callId) } }
            }
            is ServerEvent.Lease -> updateCall { it.copy(remainingSec = e.remainingSec, warnSec = if (e.warn) e.remainingSec else it.warnSec) }
            is ServerEvent.Listeners -> {
                updateCall { if (it.callId == e.callId) it.copy(listeners = e.count) else it }
                (s.screen as? Screen.Spectate)?.let { sp -> if (sp.watch.callId == e.callId) go(sp.copy(watch = sp.watch.copy(listeners = e.count))) }
            }
            is ServerEvent.PublicStopped -> updateCall { it.copy(isPublic = false) }
            is ServerEvent.CallEnd -> {
                val c = (s.screen as? Screen.Call)?.call ?: return
                if (e.reason == "balance" && c.remainingSec <= 1) {
                    loopJob?.cancel()
                    refreshMe()
                    go(Screen.OutOfBalance)
                } else showEnded(c, c.remainingSec)
            }
            is ServerEvent.WatchLease -> (s.screen as? Screen.Spectate)?.let { sp ->
                if (sp.watch.sessionId == e.sessionId) go(sp.copy(watch = sp.watch.copy(remainingSec = e.remainingSec, unlimited = e.unlimited)))
            }
            is ServerEvent.WatchEnd -> {
                val sp = s.screen as? Screen.Spectate ?: return
                if (sp.watch.sessionId != e.sessionId) return
                loopJob?.cancel()
                refreshMe()
                when (e.reason) {
                    "no_balance" -> go(Screen.WatchAd)
                    "public_stopped" -> { go(Screen.Home); toast(R.string.watch_public_stopped) }
                    else -> { go(Screen.Home); toast(R.string.watch_ended) }
                }
            }
            is ServerEvent.Error -> toast(errorText(e.error))
            is ServerEvent.Voice -> Unit // 음성 연결(Cloudflare Realtime)은 다음 단계
        }
    }

    /** 통화 중 실시간 연결이 끊기면 재연결 안내 (12초 안에 돌아오지 않으면 통화를 끝낸다. 그동안 서버는 차감하지 않는다) */
    private fun onConnection(connected: Boolean) {
        val c = (s.screen as? Screen.Call)?.call ?: return
        if (connected) updateCall { it.copy(reconnectingSince = null) }
        else if (c.reconnectingSince == null) {
            updateCall { it.copy(reconnectingSince = System.currentTimeMillis()) }
            viewModelScope.launch {
                delay(1500)
                retryConnection()
            }
        }
    }

    fun reconnectTimedOut() = endCall()

    /** heartbeat 반복 (통화 · 구경 공통, 서버 설정 간격) */
    private fun startLoop(beat: () -> Unit) {
        loopJob?.cancel()
        loopJob = viewModelScope.launch {
            while (isActive) {
                beat()
                delay(s.config.heartbeatIntervalMs)
            }
        }
    }

    override fun onCleared() {
        loopJob?.cancel()
        liveJob?.cancel()
        realtime.close()
    }
}
