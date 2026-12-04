package com.refundplease.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.refundplease.app.ui.*

class MainActivity : ComponentActivity() {
    private val vm: AppViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            RefundTheme {
                val s by vm.state.collectAsStateWithLifecycle()
                var reporting by remember { mutableStateOf(false) }
                Surface(color = MaterialTheme.colorScheme.background, modifier = Modifier.fillMaxSize()) {
                    Box(Modifier.fillMaxSize().safeDrawingPadding()) {
                        when (val sc = s.screen) {
                            Screen.Login -> LoginScreen(s.busy, vm::devLogin)
                            Screen.Home -> HomeScreen(
                                remainingSec = s.me?.balances?.callSec ?: 0,
                                onFight = vm::openScenes,
                                onWatch = vm::openWatch,
                                onCharge = {}, // 인앱 결제(4차)에서 연결
                                onSettings = {},
                            )
                            Screen.Scenes -> SceneListScreen(s.scenes, s.publicConsent, vm::setPublicConsent, { vm.startMatch(it) }, vm::goHome)
                            is Screen.Waiting -> WaitingScreen(sc.scene, { vm.cancelMatch() })
                            is Screen.Confirm -> ConfirmScreen(sc.scene, sc.isPublic, sc.confirmBy, sc.accepted, { vm.confirm(true) }, { vm.confirm(false) })
                            is Screen.Call -> CallScreen(
                                call = sc.call,
                                level = 0f, // 음성 연결 뒤 실제 음량
                                onMute = vm::toggleMute,
                                onSpeaker = vm::toggleSpeaker,
                                onToggleHints = vm::toggleHints,
                                onStopPublic = { vm.stopPublic() },
                                onReport = { reporting = true },
                                onEnd = { vm.endCall() },
                            )
                            is Screen.Ended -> EndedScreen(onHome = vm::goHome, onAgain = vm::openScenes)
                            Screen.Watch -> WatchPlaceholder(vm::goHome)
                        }
                        if (reporting) ReportDialog(onPick = { vm.report(it); reporting = false }, onDismiss = { reporting = false })
                        Box(Modifier.align(Alignment.BottomCenter)) { ErrorBar(s.error, vm::clearError) }
                    }
                }
            }
        }
    }
}
