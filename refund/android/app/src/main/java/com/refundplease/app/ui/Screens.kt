package com.refundplease.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.refundplease.app.CallUi
import com.refundplease.app.R
import com.refundplease.app.net.SceneCard
import com.refundplease.app.net.SceneForRole
import kotlinx.coroutines.delay

private val Gutter = 20.dp

@Composable
fun mmss(sec: Int): String = stringResource(R.string.minutes_seconds, sec.coerceAtLeast(0) / 60, sec.coerceAtLeast(0) % 60)

/** 개발용 로그인 (대화 언어 선택) */
@Composable
fun LoginScreen(busy: Boolean, onLogin: (String) -> Unit) {
    Column(Modifier.fillMaxSize().padding(Gutter), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        Logo()
        Spacer(Modifier.height(32.dp))
        Text(stringResource(R.string.dev_login), style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.height(12.dp))
        listOf("ko" to "한국어", "en" to "English", "ja" to "日本語", "es" to "Español", "pt" to "Português").forEach { (code, label) ->
            OutlinedButton(onClick = { onLogin(code) }, enabled = !busy, modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)) { Text(label) }
        }
    }
}

@Composable
fun Logo() {
    Text(
        stringResource(R.string.app_name),
        style = MaterialTheme.typography.displaySmall,
        color = MaterialTheme.colorScheme.primary,
        textAlign = TextAlign.Center,
    )
}

/** 메인: 로고, 잔여 통화시간, 충전하기, 직접 싸우기(가장 큼), 구경하기, AI랑 대화하기(비활성), 설정 */
@Composable
fun HomeScreen(remainingSec: Int, onFight: () -> Unit, onWatch: () -> Unit, onCharge: () -> Unit, onSettings: () -> Unit) {
    var aiNotice by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Gutter)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Logo()
            Spacer(Modifier.weight(1f))
            IconButton(onClick = onSettings) { Icon(Icons.Rounded.Settings, stringResource(R.string.settings)) }
        }
        Spacer(Modifier.height(16.dp))
        Surface(shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.secondaryContainer) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Rounded.Timer, null, tint = MaterialTheme.colorScheme.onSecondaryContainer)
                Spacer(Modifier.width(8.dp))
                Text(stringResource(R.string.remaining_call, mmss(remainingSec)), style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSecondaryContainer)
                Spacer(Modifier.weight(1f))
                FilledTonalButton(onClick = onCharge) { Text(stringResource(R.string.charge)) }
            }
        }
        Spacer(Modifier.height(20.dp))
        BigMenu(Icons.Rounded.RecordVoiceOver, stringResource(R.string.fight), stringResource(R.string.fight_sub), primary = true, onClick = onFight, height = 180.dp)
        Spacer(Modifier.height(12.dp))
        BigMenu(Icons.Rounded.Headphones, stringResource(R.string.watch), stringResource(R.string.watch_sub), primary = false, onClick = onWatch)
        Spacer(Modifier.height(12.dp))
        // AI 메뉴: 자리만. 눌러도 통화 · 결제 · 광고 · 권한 요청 · 네트워크 호출 없이 안내만
        BigMenu(Icons.Rounded.SmartToy, stringResource(R.string.ai_chat), stringResource(R.string.coming_soon), primary = false, enabled = false, onClick = { aiNotice = true })
        if (aiNotice) {
            Spacer(Modifier.height(8.dp))
            Text(stringResource(R.string.coming_soon_toast), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun BigMenu(icon: ImageVector, title: String, sub: String, primary: Boolean, onClick: () -> Unit, enabled: Boolean = true, height: androidx.compose.ui.unit.Dp = 96.dp) {
    val cs = MaterialTheme.colorScheme
    val bg = when {
        !enabled -> cs.surfaceVariant
        primary -> cs.primary
        else -> cs.primaryContainer
    }
    val fg = when {
        !enabled -> cs.onSurfaceVariant.copy(alpha = 0.7f)
        primary -> cs.onPrimary
        else -> cs.onPrimaryContainer
    }
    Surface(
        shape = RoundedCornerShape(24.dp),
        color = bg,
        modifier = Modifier.fillMaxWidth().height(height).clip(RoundedCornerShape(24.dp)).clickable(role = Role.Button, onClick = onClick),
    ) {
        Row(Modifier.padding(20.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(title, style = if (primary) MaterialTheme.typography.headlineSmall else MaterialTheme.typography.titleLarge, color = fg)
                Spacer(Modifier.height(4.dp))
                Text(sub, style = MaterialTheme.typography.bodyMedium, color = fg.copy(alpha = 0.85f))
            }
            Icon(icon, null, tint = fg, modifier = Modifier.size(if (primary) 56.dp else 36.dp))
        }
    }
}

@Composable
private fun TopBar(title: String, onBack: (() -> Unit)?) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        if (onBack != null) IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, stringResource(R.string.back_home)) }
        Text(title, style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(start = if (onBack == null) 12.dp else 0.dp))
    }
}

/** 장면 목록: 아이콘 · 장소명, 공통/현지 구분, 아무 장면 매칭, 공개 동의 */
@Composable
fun SceneListScreen(scenes: List<SceneCard>, publicConsent: Boolean, onPublicConsent: (Boolean) -> Unit, onPick: (SceneCard?) -> Unit, onBack: () -> Unit) {
    val common = scenes.filter { it.group == "common" }
    val local = scenes.filter { it.group != "common" }
    Column(Modifier.fillMaxSize()) {
        TopBar(stringResource(R.string.scenes_title), onBack)
        LazyVerticalGrid(columns = GridCells.Fixed(2), contentPadding = PaddingValues(horizontal = Gutter, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.weight(1f)) {
            item(span = { GridItemSpan(2) }) {
                Button(onClick = { onPick(null) }, modifier = Modifier.fillMaxWidth().height(56.dp), shape = RoundedCornerShape(16.dp)) {
                    Icon(Icons.Rounded.Shuffle, null)
                    Spacer(Modifier.width(8.dp))
                    Text(stringResource(R.string.random_match))
                }
            }
            if (local.isNotEmpty()) {
                item(span = { GridItemSpan(2) }) { SectionLabel(stringResource(R.string.scenes_local)) }
                items(local, key = { it.id }) { SceneTile(it) { onPick(it) } }
            }
            item(span = { GridItemSpan(2) }) { SectionLabel(stringResource(R.string.scenes_common)) }
            items(common, key = { it.id }) { SceneTile(it) { onPick(it) } }
        }
        Surface(tonalElevation = 2.dp) {
            Row(Modifier.fillMaxWidth().padding(horizontal = Gutter, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(stringResource(R.string.public_consent), style = MaterialTheme.typography.titleMedium)
                    Text(stringResource(R.string.public_consent_desc), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                Switch(checked = publicConsent, onCheckedChange = onPublicConsent)
            }
        }
    }
}

@Composable
private fun SectionLabel(text: String) {
    Text(text, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(top = 12.dp, bottom = 2.dp))
}

@Composable
private fun SceneTile(scene: SceneCard, onClick: () -> Unit) {
    Surface(
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surfaceVariant,
        modifier = Modifier.fillMaxWidth().heightIn(min = 112.dp).clip(RoundedCornerShape(18.dp)).clickable(role = Role.Button, onClick = onClick),
    ) {
        Column(Modifier.padding(14.dp)) {
            Icon(sceneIcon(scene.icon), null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(32.dp))
            Spacer(Modifier.height(10.dp))
            Text(scene.place, style = MaterialTheme.typography.titleMedium, maxLines = 2)
            Text("${scene.roleCustomer} · ${scene.roleStaff}", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
        }
    }
}

/** 대기: 장소 아이콘 · 장소명, 연결 상태, 취소 (대기 중 차감 없음) */
@Composable
fun WaitingScreen(scene: SceneCard?, onCancel: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(Gutter), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        PlaceBadge(scene?.icon ?: "shuffle", scene?.place ?: stringResource(R.string.random_match))
        Spacer(Modifier.height(32.dp))
        CircularProgressIndicator()
        Spacer(Modifier.height(16.dp))
        Text(stringResource(R.string.waiting_title), style = MaterialTheme.typography.titleLarge)
        Spacer(Modifier.height(6.dp))
        Text(stringResource(R.string.waiting_note), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
        Spacer(Modifier.height(32.dp))
        OutlinedButton(onClick = onCancel, modifier = Modifier.fillMaxWidth().height(52.dp)) { Text(stringResource(R.string.cancel)) }
    }
}

@Composable
private fun PlaceBadge(icon: String, place: String) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.size(88.dp).clip(CircleShape).background(MaterialTheme.colorScheme.primaryContainer), contentAlignment = Alignment.Center) {
            Icon(if (icon == "shuffle") Icons.Rounded.Shuffle else sceneIcon(icon), null, tint = MaterialTheme.colorScheme.onPrimaryContainer, modifier = Modifier.size(44.dp))
        }
        Spacer(Modifier.height(12.dp))
        Text(place, style = MaterialTheme.typography.headlineSmall, textAlign = TextAlign.Center)
    }
}

/** 매칭 확인: 장소, 내 역할 · 상대 역할, 공개 여부, 참여/거절, 남은 초 */
@Composable
fun ConfirmScreen(scene: SceneForRole?, isPublic: Boolean, confirmBy: Long, accepted: Boolean, onAccept: () -> Unit, onDecline: () -> Unit) {
    var left by remember(confirmBy) { mutableIntStateOf(((confirmBy - System.currentTimeMillis()) / 1000).toInt().coerceAtLeast(0)) }
    LaunchedEffect(confirmBy) {
        while (left > 0) {
            delay(250)
            left = ((confirmBy - System.currentTimeMillis()) / 1000).toInt().coerceAtLeast(0)
        }
    }
    Column(Modifier.fillMaxSize().padding(Gutter), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Text(stringResource(R.string.match_found), style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
        Spacer(Modifier.height(16.dp))
        if (scene != null) {
            PlaceBadge(scene.icon, scene.place)
            Spacer(Modifier.height(20.dp))
            RolePair(scene.myRole, scene.otherRole)
        }
        Spacer(Modifier.height(12.dp))
        AssistChip(onClick = {}, label = { Text(stringResource(if (isPublic) R.string.public_badge else R.string.private_badge)) }, leadingIcon = { Icon(if (isPublic) Icons.Rounded.Headphones else Icons.Rounded.Lock, null) })
        Spacer(Modifier.height(28.dp))
        if (accepted) {
            Text(stringResource(R.string.waiting_other), style = MaterialTheme.typography.bodyLarge)
        } else {
            Text(stringResource(R.string.confirm_in, left), style = MaterialTheme.typography.bodyLarge)
            Spacer(Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedButton(onClick = onDecline, modifier = Modifier.weight(1f).height(56.dp)) { Text(stringResource(R.string.decline)) }
                Button(onClick = onAccept, modifier = Modifier.weight(1f).height(56.dp)) { Text(stringResource(R.string.accept)) }
            }
        }
    }
}

@Composable
private fun RolePair(mine: String, theirs: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
        RoleBox(stringResource(R.string.my_role), mine, highlight = true, modifier = Modifier.weight(1f))
        RoleBox(stringResource(R.string.other_role), theirs, highlight = false, modifier = Modifier.weight(1f))
    }
}

@Composable
private fun RoleBox(label: String, role: String, highlight: Boolean, modifier: Modifier) {
    val cs = MaterialTheme.colorScheme
    Surface(shape = RoundedCornerShape(16.dp), color = if (highlight) cs.secondaryContainer else cs.surfaceVariant, modifier = modifier) {
        Column(Modifier.padding(14.dp)) {
            Text(label, style = MaterialTheme.typography.bodyMedium, color = cs.onSurfaceVariant)
            Text(role, style = MaterialTheme.typography.titleMedium)
        }
    }
}

/**
 * 통화: 장소명, 내/상대 역할, 경과 시간, 잔여 통화권, 파형, 힌트(진상) 또는 첫마디(응대) 접기/펼치기,
 * 음소거, 스피커, 공개 상태 · 공개 중단, 신고, 종료. 힌트는 아래 조작부를 가리지 않게 스크롤 영역 안에 둔다
 */
@Composable
fun CallScreen(call: CallUi, level: Float, onMute: () -> Unit, onSpeaker: () -> Unit, onToggleHints: () -> Unit, onStopPublic: () -> Unit, onReport: () -> Unit, onEnd: () -> Unit) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(call.callId) {
        while (true) {
            delay(500)
            now = System.currentTimeMillis()
        }
    }
    val scene = call.scene
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = Gutter, vertical = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(sceneIcon(scene?.icon ?: ""), null, tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.width(8.dp))
                Text(scene?.place ?: "", style = MaterialTheme.typography.titleLarge, modifier = Modifier.weight(1f))
                AssistChip(onClick = {}, label = { Text(if (call.isPublic) stringResource(R.string.listeners, call.listeners) else stringResource(R.string.private_badge)) })
            }
            Spacer(Modifier.height(12.dp))
            if (scene != null) RolePair(scene.myRole, scene.otherRole)
            Spacer(Modifier.height(16.dp))
            Row {
                Stat(stringResource(R.string.elapsed), mmss(((now - call.startedAt) / 1000).toInt()), Modifier.weight(1f))
                Stat(stringResource(R.string.remaining), mmss(call.remainingSec), Modifier.weight(1f))
            }
            call.warnSec?.let {
                Spacer(Modifier.height(8.dp))
                Text(stringResource(R.string.low_balance, it), color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
            }
            Spacer(Modifier.height(16.dp))
            Waveform(level)
            Spacer(Modifier.height(16.dp))
            if (call.notice.isNotBlank()) {
                Text(call.notice, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Spacer(Modifier.height(12.dp))
            }
            scene?.let { HintCard(it, call.hintsOpen, onToggleHints) }
        }
        Surface(tonalElevation = 3.dp) {
            Column(Modifier.fillMaxWidth().padding(horizontal = Gutter, vertical = 12.dp)) {
                Row(horizontalArrangement = Arrangement.SpaceEvenly, modifier = Modifier.fillMaxWidth()) {
                    RoundToggle(if (call.muted) Icons.Rounded.MicOff else Icons.Rounded.Mic, stringResource(if (call.muted) R.string.unmute else R.string.mute), call.muted, onMute)
                    RoundToggle(Icons.Rounded.VolumeUp, stringResource(R.string.speaker), call.speaker, onSpeaker)
                    RoundToggle(Icons.Rounded.Flag, stringResource(R.string.report), false, onReport)
                    if (call.isPublic) RoundToggle(Icons.Rounded.VisibilityOff, stringResource(R.string.stop_public), false, onStopPublic)
                }
                Spacer(Modifier.height(12.dp))
                Button(onClick = onEnd, colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error), modifier = Modifier.fillMaxWidth().height(56.dp)) {
                    Icon(Icons.Rounded.CallEnd, null)
                    Spacer(Modifier.width(8.dp))
                    Text(stringResource(R.string.end_call))
                }
            }
        }
    }
}

@Composable
private fun Stat(label: String, value: String, modifier: Modifier) {
    Column(modifier) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.headlineSmall)
    }
}

/** 말하는 쪽 음량을 막대로 (음성 연결 전에는 낮은 막대) */
@Composable
fun Waveform(level: Float) {
    val bars = 24
    Row(Modifier.fillMaxWidth().height(48.dp), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        repeat(bars) { i ->
            val shape = 0.35f + 0.65f * kotlin.math.abs(kotlin.math.sin(i * 0.7f))
            val h = (6f + 42f * level.coerceIn(0f, 1f) * shape).dp
            Box(Modifier.weight(1f).height(h).clip(RoundedCornerShape(3.dp)).background(MaterialTheme.colorScheme.primary.copy(alpha = 0.35f + 0.65f * level.coerceIn(0f, 1f))))
        }
    }
}

/** 진상 역할: 힌트(참고용). 응대 역할: 첫마디 예시. 상대 것은 오지 않는다 */
@Composable
private fun HintCard(scene: SceneForRole, open: Boolean, onToggle: () -> Unit) {
    val isCustomer = scene.role == "customer"
    Surface(shape = RoundedCornerShape(18.dp), color = MaterialTheme.colorScheme.secondaryContainer) {
        Column(Modifier.fillMaxWidth().padding(16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(if (isCustomer) Icons.Rounded.Lightbulb else Icons.Rounded.ChatBubble, null)
                Spacer(Modifier.width(8.dp))
                Text(stringResource(if (isCustomer) R.string.hint_title else R.string.opening_title), style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                TextButton(onClick = onToggle) { Text(stringResource(if (open) R.string.hide else R.string.show)) }
            }
            if (open) {
                if (isCustomer) {
                    scene.hints.orEmpty().forEach { Text("· $it", style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(vertical = 3.dp)) }
                    Text(stringResource(R.string.hint_note), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSecondaryContainer.copy(alpha = 0.7f), modifier = Modifier.padding(top = 6.dp))
                } else {
                    Text("“${scene.openingLine.orEmpty()}”", style = MaterialTheme.typography.bodyLarge)
                }
            }
        }
    }
}

@Composable
private fun RoundToggle(icon: ImageVector, label: String, on: Boolean, onClick: () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        FilledIconToggleButton(checked = on, onCheckedChange = { onClick() }, modifier = Modifier.size(56.dp)) { Icon(icon, label) }
        Text(label, style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
fun EndedScreen(onHome: () -> Unit, onAgain: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(Gutter), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
        Icon(Icons.Rounded.CallEnd, null, modifier = Modifier.size(56.dp), tint = MaterialTheme.colorScheme.primary)
        Spacer(Modifier.height(12.dp))
        Text(stringResource(R.string.call_ended), style = MaterialTheme.typography.headlineSmall)
        Spacer(Modifier.height(28.dp))
        Button(onClick = onAgain, modifier = Modifier.fillMaxWidth().height(56.dp)) { Text(stringResource(R.string.fight)) }
        Spacer(Modifier.height(8.dp))
        OutlinedButton(onClick = onHome, modifier = Modifier.fillMaxWidth().height(52.dp)) { Text(stringResource(R.string.back_home)) }
    }
}

/** 구경하기: 서버의 공개 방송 목록 · 청취(5차)가 붙기 전까지 자리만 */
@Composable
fun WatchPlaceholder(onBack: () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        TopBar(stringResource(R.string.watch), onBack)
        Box(Modifier.fillMaxSize().padding(Gutter), contentAlignment = Alignment.Center) {
            Text(stringResource(R.string.coming_soon), style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
fun ErrorBar(code: String?, onDismiss: () -> Unit) {
    if (code == null) return
    val msg = when (code) {
        "no_call_balance" -> stringResource(R.string.no_balance)
        else -> stringResource(R.string.error_generic)
    }
    Snackbar(modifier = Modifier.padding(12.dp), action = { TextButton(onClick = onDismiss) { Text("OK") } }) { Text(msg) }
}

val REPORT_REASONS = listOf(
    "abuse" to R.string.reason_abuse,
    "sexual" to R.string.reason_sexual,
    "threat" to R.string.reason_threat,
    "discrimination" to R.string.reason_discrimination,
    "personal_info" to R.string.reason_personal_info,
    "spam" to R.string.reason_spam,
    "minor" to R.string.reason_minor,
    "other" to R.string.reason_other,
)

/** 신고 사유 고르기 */
@Composable
fun ReportDialog(onPick: (String) -> Unit, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.report)) },
        text = {
            Column {
                REPORT_REASONS.forEach { (code, label) ->
                    Text(stringResource(label), style = MaterialTheme.typography.bodyLarge, modifier = Modifier.fillMaxWidth().clickable { onPick(code) }.padding(vertical = 12.dp))
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } },
    )
}
