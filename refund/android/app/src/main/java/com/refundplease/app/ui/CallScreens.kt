package com.refundplease.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.refundplease.app.CallSummary
import com.refundplease.app.CallUi
import com.refundplease.app.Rematch
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import com.refundplease.app.R
import kotlinx.coroutines.delay

/**
 * 09 통화 · 진상 / 10 통화 · 응대
 * 가운데 큰 통화 시간 + 역할 색 파형, 아래 접기형 힌트(진상) 또는 첫마디(응대), 공개 중단은 양쪽 모두
 */
@Composable
fun CallScreen(call: CallUi, level: Float, onMute: () -> Unit, onSpeaker: () -> Unit, onToggleHints: () -> Unit, onReport: () -> Unit, onStopPublic: () -> Unit, onEnd: () -> Unit) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(call.callId) { while (true) { delay(500); now = System.currentTimeMillis() } }
    val scene = call.scene
    val isCustomer = scene?.role == "customer"
    val accent = if (isCustomer) C.Red else C.Purple
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = Gutter, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(sceneIcon(scene?.icon ?: ""), null, tint = accent, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(8.dp))
            Text(scene?.place ?: "", style = MaterialTheme.typography.titleLarge, color = C.Text, modifier = Modifier.weight(1f))
            if (call.isPublic) ModePill("public", call.listeners)
            else if (call.mode == "private_intense") ModePill("private_intense")
            else Pill(stringResource(R.string.private_badge), C.Sub, C.Card, icon = Icons.Rounded.Lock)
        }
        if (scene != null) {
            Row(Modifier.padding(horizontal = Gutter), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                RoleBox(stringResource(R.string.my_role), scene.myRole, null, isCustomer, true, Modifier.weight(1f))
                RoleBox(stringResource(R.string.other_role), scene.otherRole, null, !isCustomer, false, Modifier.weight(1f))
            }
        }
        Column(Modifier.weight(1f).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            Text(stringResource(R.string.in_call), style = MaterialTheme.typography.bodySmall, color = C.Caption)
            Text(clock(((now - call.startedAt) / 1000).toInt()), style = MaterialTheme.typography.displaySmall.merge(Tnum).copy(fontSize = 52.sp, lineHeight = 58.sp), color = C.Text)
            Spacer(Modifier.height(4.dp))
            if (call.warnSec != null && call.remainingSec <= call.warnSec) {
                Pill(stringResource(R.string.low_balance, call.remainingSec) + " (" + clock(call.remainingSec) + ")", icon = Icons.Rounded.Timer)
            } else {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Rounded.Timer, null, tint = C.Caption, modifier = Modifier.size(14.dp))
                    Spacer(Modifier.width(4.dp))
                    Text(stringResource(R.string.call_left, clock(call.remainingSec)), style = MaterialTheme.typography.bodySmall.merge(Tnum), color = C.Caption)
                }
            }
            Spacer(Modifier.height(18.dp))
            Waveform(level, accent)
        }
        if (scene != null) HintPanel(isCustomer, scene.hints.orEmpty(), scene.openingLine, call.hintsOpen, onToggleHints)
        Column(Modifier.fillMaxWidth().background(C.Deep).padding(horizontal = Gutter, vertical = 12.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                CallControl(if (call.muted) Icons.Rounded.MicOff else Icons.Rounded.Mic, stringResource(R.string.mute), call.muted, onMute)
                CallControl(Icons.AutoMirrored.Rounded.VolumeUp, stringResource(R.string.speaker), call.speaker, onSpeaker)
                CallControl(Icons.Rounded.Flag, stringResource(R.string.report), false, onReport)
                if (call.isPublic) CallControl(Icons.Rounded.VisibilityOff, stringResource(R.string.stop_public), false, onStopPublic)
            }
            Spacer(Modifier.height(12.dp))
            BigButton(stringResource(R.string.end_call), onEnd, icon = Icons.Rounded.CallEnd)
        }
    }
}

/** 진상: 힌트 3줄 (참고용) / 응대: 첫마디 예시. 접으면 한 줄만 */
@Composable
private fun HintPanel(isCustomer: Boolean, hints: List<String>, opening: String?, open: Boolean, onToggle: () -> Unit) {
    Panel(Modifier.fillMaxWidth().padding(horizontal = Gutter, vertical = 10.dp)) {
        Column(Modifier.padding(14.dp)) {
            Row(Modifier.fillMaxWidth().clickable(onClick = onToggle), verticalAlignment = Alignment.CenterVertically) {
                Icon(if (isCustomer) Icons.Rounded.Lightbulb else Icons.Rounded.ChatBubbleOutline, null, tint = if (isCustomer) C.Red else C.Purple, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text(stringResource(if (isCustomer) R.string.hint_title else R.string.opening_title), style = MaterialTheme.typography.titleSmall, color = C.Text, modifier = Modifier.weight(1f))
                Text(stringResource(if (open) R.string.fold else R.string.unfold), style = MaterialTheme.typography.bodySmall, color = C.Caption)
            }
            if (open) {
                Spacer(Modifier.height(10.dp))
                if (isCustomer) {
                    hints.forEach {
                        Text(it, style = MaterialTheme.typography.bodyMedium, color = C.Text, modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp).clip(RoundedCornerShape(10.dp)).background(C.Deep).padding(horizontal = 12.dp, vertical = 9.dp))
                    }
                } else {
                    Text("“${opening.orEmpty()}”", style = MaterialTheme.typography.bodyLarge, color = C.Text, modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(C.Deep).padding(12.dp))
                }
            } else if (isCustomer) {
                Text(stringResource(R.string.hint_note), style = MaterialTheme.typography.bodySmall, color = C.Caption, modifier = Modifier.padding(top = 4.dp))
            }
        }
    }
}

@Composable
private fun CallControl(icon: ImageVector, label: String, on: Boolean, onClick: () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.clickable(role = Role.Button, onClick = onClick)) {
        Box(Modifier.size(54.dp).clip(CircleShape).background(if (on) C.Purple else C.Card), contentAlignment = Alignment.Center) {
            Icon(icon, label, tint = if (on) Color.White else C.Text)
        }
        Spacer(Modifier.height(4.dp))
        Text(label, style = MaterialTheme.typography.bodySmall, color = C.Sub)
    }
}

/** 21 연결 끊김 · 재연결: 12초 카운트다운, 재연결 중 차감 없음, 다시 시도 / 통화 종료 */
@Composable
fun ReconnectOverlay(since: Long, onRetry: () -> Unit, onEnd: () -> Unit, limitSec: Int = 12) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(since) { while (true) { delay(250); now = System.currentTimeMillis() } }
    val left = (limitSec - ((now - since) / 1000).toInt()).coerceAtLeast(0)
    LaunchedEffect(left) { if (left == 0) onEnd() }
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.72f)).clickable(enabled = false) {}, contentAlignment = Alignment.Center) {
        Panel(Modifier.fillMaxWidth().padding(Gutter)) {
            Column(Modifier.padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                IconTile(Icons.Rounded.WifiOff, 56.dp, C.Red, C.RedTint)
                Spacer(Modifier.height(12.dp))
                Text(stringResource(R.string.reconnect_title), style = MaterialTheme.typography.titleLarge, color = C.Text)
                Spacer(Modifier.height(6.dp))
                Text(stringResource(R.string.reconnect_desc), style = MaterialTheme.typography.bodyMedium, color = C.Sub)
                Text(stringResource(R.string.reconnect_deadline, left), style = MaterialTheme.typography.bodyMedium.merge(Tnum), color = C.Text, textAlign = TextAlign.Center)
                Spacer(Modifier.height(12.dp))
                Pill(stringResource(R.string.reconnect_free), C.Purple, C.PurpleTint)
                Spacer(Modifier.height(16.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    GhostButton(stringResource(R.string.retry), onRetry, Modifier.weight(1f), icon = Icons.Rounded.Refresh)
                    BigButton(stringResource(R.string.end_call), onEnd, Modifier.weight(1f))
                }
            }
        }
    }
}

/** 11 통화 종료: 요약 + 상대 평가(연기 · 재미) + 반대 역할로 한 번 더 + 다시 싸우기 / 처음으로 + 신고하기 · 이 사용자 차단(따로) */
@Composable
fun EndedScreen(summary: CallSummary, rated: Boolean, rematch: Rematch, onRate: (Int, Int) -> Unit, onRematch: () -> Unit, onAgain: () -> Unit, onHome: () -> Unit, onReport: () -> Unit, onBlock: () -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Gutter), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.height(12.dp))
        IconTile(Icons.Rounded.CallEnd, 48.dp, C.Sub, C.Card)
        Spacer(Modifier.height(10.dp))
        Text(stringResource(R.string.ended_title), style = MaterialTheme.typography.headlineSmall, color = C.Text)
        Spacer(Modifier.height(4.dp))
        Text(stringResource(R.string.ended_sub), style = MaterialTheme.typography.bodyMedium, color = C.Sub)
        Spacer(Modifier.height(14.dp))
        Panel(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconTile(sceneIcon(summary.scene?.icon ?: ""), 36.dp)
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(summary.scene?.place ?: "", style = MaterialTheme.typography.titleMedium, color = C.Text)
                        summary.scene?.let { Text(stringResource(R.string.ended_roles, it.myRole, it.otherRole), style = MaterialTheme.typography.bodySmall, color = C.Caption) }
                    }
                }
                HorizontalDivider(color = C.Border, modifier = Modifier.padding(vertical = 12.dp))
                Row {
                    Column(Modifier.weight(1f)) {
                        Text(stringResource(R.string.call_duration), style = MaterialTheme.typography.bodySmall, color = C.Caption)
                        Text(clock(summary.durationSec), style = MaterialTheme.typography.headlineSmall.merge(Tnum), color = C.Text)
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text(stringResource(R.string.call_time_left), style = MaterialTheme.typography.bodySmall, color = C.Caption)
                        Text(clock(summary.remainingSec), style = MaterialTheme.typography.headlineSmall.merge(Tnum), color = C.Text)
                    }
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        RatingCard(rated, onRate)
        Spacer(Modifier.height(10.dp))
        RematchCard(summary, rematch, onRematch)
        Spacer(Modifier.height(16.dp))
        BigButton(stringResource(R.string.fight_again), onAgain)
        Spacer(Modifier.height(8.dp))
        GhostButton(stringResource(R.string.home), onHome)
        Row(horizontalArrangement = Arrangement.spacedBy(20.dp), modifier = Modifier.padding(top = 6.dp)) {
            TextButton(onClick = onReport) {
                Icon(Icons.Rounded.Flag, null, Modifier.size(14.dp), tint = C.Caption)
                Spacer(Modifier.width(4.dp))
                Text(stringResource(R.string.report_link), color = C.Caption, style = MaterialTheme.typography.bodySmall)
            }
            TextButton(onClick = onBlock) {
                Icon(Icons.Rounded.Block, null, Modifier.size(14.dp), tint = C.Caption)
                Spacer(Modifier.width(4.dp))
                Text(stringResource(R.string.block_link), color = C.Caption, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}

/** 상대 평가: 연기 점수 · 재미 점수 (별 1~5). 받은 사람만 자기 평균을 본다 */
@Composable
private fun RatingCard(rated: Boolean, onRate: (Int, Int) -> Unit) {
    var acting by remember { mutableIntStateOf(0) }
    var fun_ by remember { mutableIntStateOf(0) }
    Panel(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp)) {
            Text(stringResource(R.string.rate_title), style = MaterialTheme.typography.titleSmall, color = C.Text)
            Spacer(Modifier.height(8.dp))
            Stars(stringResource(R.string.rate_acting), acting, enabled = !rated) { acting = it }
            Stars(stringResource(R.string.rate_fun), fun_, enabled = !rated) { fun_ = it }
            Spacer(Modifier.height(6.dp))
            if (rated) Text(stringResource(R.string.rate_done), style = MaterialTheme.typography.bodySmall, color = C.Purple)
            else {
                Text(stringResource(R.string.rate_private), style = MaterialTheme.typography.bodySmall, color = C.Caption)
                Spacer(Modifier.height(8.dp))
                Button(
                    onClick = { onRate(acting, fun_) },
                    enabled = acting > 0 && fun_ > 0,
                    modifier = Modifier.fillMaxWidth().height(44.dp),
                    shape = RoundedCornerShape(14.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = C.Deep, contentColor = C.Text, disabledContainerColor = C.Deep, disabledContentColor = C.Caption),
                ) { Text(stringResource(R.string.rate_submit)) }
            }
        }
    }
}

@Composable
private fun Stars(label: String, value: Int, enabled: Boolean, onChange: (Int) -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = C.Sub, modifier = Modifier.weight(1f))
        (1..5).forEach { n ->
            Icon(
                if (n <= value) Icons.Rounded.Star else Icons.Rounded.StarBorder,
                "$label $n",
                tint = if (n <= value) C.Red else C.Caption,
                modifier = Modifier.size(34.dp).clip(CircleShape).clickable(enabled = enabled, role = Role.Button) { onChange(n) }.padding(4.dp),
            )
        }
    }
}

/** 반대 역할로 한 번 더 */
@Composable
private fun RematchCard(summary: CallSummary, state: Rematch, onRematch: () -> Unit) {
    val requested = state == Rematch.Requested
    Panel(Modifier.fillMaxWidth(), color = if (requested) C.PurpleTint else C.Card, border = if (requested) C.Purple else C.Border) {
        Column(Modifier.padding(16.dp)) {
            if (requested) {
                Text(stringResource(R.string.rematch_requested), style = MaterialTheme.typography.titleSmall, color = C.Text)
                Spacer(Modifier.height(8.dp))
            }
            summary.scene?.let {
                Text(stringResource(R.string.ended_roles, it.otherRole, it.myRole), style = MaterialTheme.typography.bodySmall, color = C.Caption)
                Spacer(Modifier.height(8.dp))
            }
            when (state) {
                Rematch.Waiting -> Text(stringResource(R.string.rematch_waiting), style = MaterialTheme.typography.bodyMedium, color = C.Purple)
                Rematch.Expired -> Text(stringResource(R.string.rematch_expired), style = MaterialTheme.typography.bodyMedium, color = C.Caption)
                else -> BigButton(stringResource(R.string.rematch), onRematch, color = C.Purple, icon = Icons.Rounded.SwapHoriz)
            }
        }
    }
}

/** 20 통화권 소진: 충전 또는 광고 보고 구경 */
@Composable
fun OutOfBalanceScreen(onCharge: () -> Unit, onAd: () -> Unit, onHome: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(Gutter), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.weight(1f))
        IconTile(Icons.Rounded.Timer, 60.dp, C.Red, C.RedTint)
        Spacer(Modifier.height(16.dp))
        Text(stringResource(R.string.out_title), style = MaterialTheme.typography.headlineSmall, color = C.Text)
        Spacer(Modifier.height(8.dp))
        Text(stringResource(R.string.out_desc), style = MaterialTheme.typography.bodyMedium, color = C.Sub, textAlign = TextAlign.Center)
        Spacer(Modifier.height(20.dp))
        Panel(Modifier.fillMaxWidth()) {
            Row(Modifier.padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.call_time_left), style = MaterialTheme.typography.bodyMedium, color = C.Sub, modifier = Modifier.weight(1f))
                Text(clock(0), style = MaterialTheme.typography.titleLarge.merge(Tnum), color = C.Red)
            }
        }
        Spacer(Modifier.weight(1.5f))
        BigButton(stringResource(R.string.out_charge), onCharge)
        Spacer(Modifier.height(10.dp))
        BigButton(stringResource(R.string.out_ad), onAd, color = C.Card, icon = Icons.Rounded.PlayArrow)
        TextButton(onClick = onHome) { Text(stringResource(R.string.back_home), color = C.Caption) }
    }
}
