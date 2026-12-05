package com.refundplease.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.refundplease.app.ui.*
import kotlinx.coroutines.delay

class MainActivity : ComponentActivity() {
    private val vm: AppViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(C.Bg.toArgb()), SystemBarStyle.dark(C.Bg.toArgb()))
        super.onCreate(savedInstanceState)
        setContent { RefundTheme { App(vm) } }
    }
}

@Composable
fun App(vm: AppViewModel) {
    val s by vm.state.collectAsStateWithLifecycle()
    val me = s.me
    val b = me?.balances
    Box(Modifier.fillMaxSize().background(C.Bg).safeDrawingPadding()) {
        when (val sc = s.screen) {
            Screen.Login -> LoginScreen(s.busy, vm::socialLogin, vm::devLogin)
            Screen.VerifyKr -> VerifyKrScreen(s.busy, { vm.verifyKr() })
            Screen.AgeDeclare -> AgeDeclareScreen(s.busy) { vm.declareAge(it) }
            Screen.Rules -> RulesScreen(s.busy, readOnly = me?.adult?.rulesAgreed == true, onAgree = { vm.agreeRules() }, onBack = vm::openSettings)
            Screen.Home -> HomeScreen(
                callSec = b?.callSec ?: 0, watchSec = b?.watchSec ?: 0, unlimitedWatch = b?.unlimitedWatch == true,
                live = s.live, sort = s.sort,
                onCharge = { vm.openCharge() }, onSettings = vm::openSettings, onFight = vm::openScenes,
                onWatch = { vm.watch(it) }, onAi = vm::showAiNotice, onSort = { vm.setSort(it) },
            )
            Screen.MatchSetup -> MatchSetupScreen(s.matchLanguage ?: me?.language ?: "en", vm::setMatchLanguage, s.mode, vm::setMode, s.intenseConsent, vm::setIntenseConsent, { vm.startMatch() }, vm::goHome)
            is Screen.Waiting -> WaitingScreen(sc.language, sc.since, s.mode ?: "public") { vm.cancelMatch() }
            is Screen.Confirm -> ConfirmScreen(sc.scene, sc.mode, sc.confirmBy, sc.totalMs, sc.accepted, { vm.confirm(true) }, { vm.confirm(false) })
            is Screen.Call -> {
                CallScreen(sc.call, level = 0f, vm::toggleMute, vm::toggleSpeaker, vm::toggleHints, { vm.openReport(sc.call.callId) }, { vm.stopPublic() }, { vm.endCall() })
                sc.call.reconnectingSince?.let { ReconnectOverlay(it, vm::retryConnection, { vm.reconnectTimedOut() }) }
            }
            is Screen.Ended -> EndedScreen(sc.summary, sc.rated, sc.rematch, { a, f -> vm.rate(a, f) }, { vm.rematch() }, vm::openScenes, vm::goHome, { vm.openReport(sc.summary.callId) }, { vm.openBlock(sc.summary.callId) })
            Screen.OutOfBalance -> OutOfBalanceScreen({ vm.openCharge() }, vm::openWatchAd, vm::goHome)
            is Screen.Spectate -> SpectateScreen(sc.watch, speakingRole = null, levels = emptyMap(), onBack = { vm.leaveWatch() }, onAd = vm::openWatchAd, onFight = vm::openScenes, onNext = { vm.nextRoom() }, onReport = vm::openSpectateReport, onLeave = { vm.leaveWatch() })
            Screen.WatchAd -> WatchAdScreen(b?.watchSec ?: 0, PriceBook.of("watch_unlimited_monthly"), vm::goHome, { vm.watchAd() }, vm::openWatchPass)
            Screen.WatchPass -> WatchPassScreen(PriceBook.of("watch_unlimited_monthly"), vm::goHome) { vm.buy("watch_unlimited_monthly") }
            Screen.Charge -> ChargeScreen(b?.callSec ?: 0, b?.watchSec ?: 0, b?.unlimitedWatch == true, s.products, vm::goHome, vm::openWatchPass, vm::buy)
            Screen.Settings -> SettingsScreen(me?.nickname ?: "", me?.adult?.method == "kr_identity" && me.adult.verified, me?.language ?: "en", b?.callSec ?: 0, b?.unlimitedWatch == true, me?.ratings, null, vm::goHome, vm::openLanguage, { vm.openCharge() }, vm::openWatchPass, { vm.openBlocked() }, vm::openRules, { vm.logout() }, vm::askDelete)
            Screen.Blocked -> BlockedScreen(s.blocked, vm::openSettings) { vm.unblock(it) }
        }
        when (val d = s.dialog) {
            is Dialog.ReportCall -> ReportCallSheet({ r, block -> vm.report(d.callId, r, block) }, vm::closeDialog)
            is Dialog.ReportSpectate -> ReportSpectateSheet(d.scene, { role, r -> vm.report(d.callId, r, false, role) }, vm::closeDialog)
            is Dialog.BlockOnly -> BlockOnlySheet({ vm.block(d.callId) }, vm::closeDialog)
            Dialog.DeleteAccount -> DeleteAccountSheet({ vm.deleteAccount() }, vm::closeDialog)
            Dialog.Language -> LanguageSheet(me?.language ?: "en", { vm.setLanguage(it) }, vm::closeDialog)
            null -> Unit
        }
        s.toast?.let { t ->
            LaunchedEffect(t) { delay(2800); vm.toast(null) }
            Snackbar(Modifier.align(Alignment.BottomCenter).padding(12.dp), containerColor = C.Card, contentColor = C.Text) { Text(stringResource(t)) }
        }
    }
    // 뒤로 가기: 통화 · 확인 중에는 막고(종료 버튼으로), 나머지는 메인으로
    BackHandler(enabled = s.dialog != null || s.screen !in listOf(Screen.Home, Screen.Login) && s.screen !is Screen.Call && s.screen !is Screen.Confirm) {
        if (s.dialog != null) vm.closeDialog() else if (s.screen is Screen.Spectate) vm.leaveWatch() else vm.goHome()
    }
}
