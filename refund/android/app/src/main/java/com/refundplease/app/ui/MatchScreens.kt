package com.refundplease.app.ui

import androidx.compose.animation.core.*
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.refundplease.app.R
import com.refundplease.app.net.SceneForRole
import kotlinx.coroutines.delay

/** 대화 언어 (상대 언어) 이름 */
val LANGUAGES = listOf("ko" to "한국어", "en" to "English", "ja" to "日本語", "es" to "Español", "pt" to "Português")
fun languageName(code: String) = LANGUAGES.firstOrNull { it.first == code }?.second ?: code

/**
 * 06 새 상황극: 상대 언어 + 방식(공개 / 비공개 · 격한 감정 표현 합의) 고르고 시작.
 * 방식은 기본 선택이 없다. 비공개 · 격한 표현은 동의 체크가 있어야 시작된다. 상황은 늘 무작위, 역할은 지난번의 반대 우선
 */
@Composable
fun MatchSetupScreen(language: String, onLanguage: (String) -> Unit, mode: String?, onMode: (String) -> Unit, intenseConsent: Boolean, onIntenseConsent: (Boolean) -> Unit, onStart: () -> Unit, onBack: () -> Unit) {
    val canStart = mode == "public" || (mode == "private_intense" && intenseConsent)
    Column(Modifier.fillMaxSize()) {
        TopBar(stringResource(R.string.setup_title), onBack)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = Gutter)) {
            Panel(Modifier.fillMaxWidth()) {
                Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconTile(Icons.Rounded.Shuffle, 40.dp, C.Red, C.RedTint)
                    Spacer(Modifier.width(12.dp))
                    Column {
                        Text(stringResource(R.string.setup_random), style = MaterialTheme.typography.titleSmall, color = C.Text)
                        Text(stringResource(R.string.setup_role_note), style = MaterialTheme.typography.bodySmall, color = C.Sub)
                    }
                }
            }
            SectionTitle(stringResource(R.string.choose_mode))
            ModeCard(Icons.Rounded.Headphones, stringResource(R.string.mode_public), stringResource(R.string.mode_public_desc), C.Purple, mode == "public") { onMode("public") }
            Spacer(Modifier.height(8.dp))
            ModeCard(Icons.Rounded.Whatshot, stringResource(R.string.mode_intense), stringResource(R.string.mode_intense_desc), C.Red, mode == "private_intense") { onMode("private_intense") }
            if (mode == "private_intense") {
                Row(Modifier.fillMaxWidth().padding(top = 8.dp).clip(RoundedCornerShape(12.dp)).background(C.Deep).clickable { onIntenseConsent(!intenseConsent) }.padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(intenseConsent, onIntenseConsent, colors = CheckboxDefaults.colors(checkedColor = C.Red, uncheckedColor = C.Caption))
                    Column {
                        Text(stringResource(R.string.intense_consent), style = MaterialTheme.typography.titleSmall, color = C.Text)
                        Text(stringResource(R.string.intense_still_banned), style = MaterialTheme.typography.bodySmall, color = C.Caption)
                    }
                }
            }
            Text(stringResource(R.string.mode_matching_note), style = MaterialTheme.typography.bodySmall, color = C.Caption, modifier = Modifier.padding(top = 8.dp))
            SectionTitle(stringResource(R.string.partner_language))
            LANGUAGES.chunked(3).forEach { row ->
                Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    row.forEach { (code, name) ->
                        val on = code == language
                        Panel(Modifier.weight(1f).height(46.dp), color = if (on) C.RedTint else C.Card, border = if (on) C.Red else C.Border, onClick = { onLanguage(code) }) {
                            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                                Text(name, style = MaterialTheme.typography.titleSmall, color = if (on) C.Text else C.Sub)
                            }
                        }
                    }
                    repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
            Text(stringResource(R.string.partner_language_desc), style = MaterialTheme.typography.bodySmall, color = C.Caption)
            Spacer(Modifier.height(12.dp))
        }
        Column(Modifier.background(C.Deep).padding(horizontal = Gutter, vertical = 12.dp)) {
            BigButton(stringResource(R.string.start_match), onStart, enabled = canStart, icon = Icons.Rounded.Mic)
        }
    }
}

@Composable
private fun ModeCard(icon: androidx.compose.ui.graphics.vector.ImageVector, title: String, desc: String, color: Color, selected: Boolean, onClick: () -> Unit) {
    Panel(Modifier.fillMaxWidth(), color = if (selected) color.copy(alpha = 0.14f) else C.Card, border = if (selected) color else C.Border, onClick = onClick) {
        Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            IconTile(icon, 40.dp, color, color.copy(alpha = 0.16f))
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(title, style = MaterialTheme.typography.titleMedium, color = C.Text)
                Text(desc, style = MaterialTheme.typography.bodySmall, color = C.Sub)
            }
            RadioButton(selected, null, colors = RadioButtonDefaults.colors(selectedColor = color, unselectedColor = C.Caption))
        }
    }
}

/** 방식 배지: 공개 / 비공개 · 격한 표현 */
@Composable
fun ModePill(mode: String, listeners: Int? = null) {
    if (mode == "private_intense") Pill(stringResource(R.string.badge_intense), C.Red, C.RedTint, icon = Icons.Rounded.Whatshot)
    else if (listeners != null) Pill(stringResource(R.string.public_listeners, listeners), icon = Icons.Rounded.Circle)
    else Pill(stringResource(R.string.mode_public), C.Purple, C.PurpleTint, icon = Icons.Rounded.Headphones)
}

/** 07 매칭 대기: 펄스 레이더, 대기 시간, 차감 없음 안내, 취소 */
@Composable
fun WaitingScreen(language: String, since: Long, mode: String, onCancel: () -> Unit) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(since) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    val pulse = rememberInfiniteTransition(label = "pulse")
    val k by pulse.animateFloat(0.85f, 1.25f, infiniteRepeatable(tween(1400), RepeatMode.Reverse), label = "k")
    Column(Modifier.fillMaxSize().padding(Gutter), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            ModePill(mode)
            Spacer(Modifier.weight(1f))
            Text(stringResource(R.string.waiting_elapsed, clock(((now - since) / 1000).toInt())), style = MaterialTheme.typography.bodySmall.merge(Tnum), color = C.Caption)
        }
        Spacer(Modifier.weight(1f))
        Box(contentAlignment = Alignment.Center) {
            Box(Modifier.size(150.dp).scale(k).clip(CircleShape).border(1.dp, C.Red.copy(alpha = 0.35f), CircleShape).background(C.Red.copy(alpha = 0.06f)))
            Box(Modifier.size(104.dp).clip(CircleShape).border(1.dp, C.Red.copy(alpha = 0.5f), CircleShape))
            IconTile(Icons.Rounded.Shuffle, 56.dp, C.Red, C.RedTint)
        }
        Spacer(Modifier.height(16.dp))
        Pill(languageName(language), icon = Icons.Rounded.Language)
        Spacer(Modifier.height(14.dp))
        Text(stringResource(R.string.waiting_title), style = MaterialTheme.typography.headlineSmall, color = C.Text)
        Spacer(Modifier.height(6.dp))
        Text(stringResource(R.string.waiting_note), style = MaterialTheme.typography.bodyMedium, color = C.Sub, textAlign = TextAlign.Center)
        Spacer(Modifier.weight(1.3f))
        GhostButton(stringResource(R.string.cancel_match), onCancel)
    }
}

/** 08 매칭 확인: 장소, 내 역할(진상 레드 / 응대 퍼플) vs 상대 역할, 서버가 정한 공개 여부, 남은 시간 막대 */
@Composable
fun ConfirmScreen(scene: SceneForRole?, mode: String, confirmBy: Long, totalMs: Long, accepted: Boolean, onAccept: () -> Unit, onDecline: () -> Unit) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(confirmBy) { while (now < confirmBy) { delay(100); now = System.currentTimeMillis() } }
    val leftMs = (confirmBy - now).coerceAtLeast(0)
    val isCustomer = scene?.role == "customer"
    Column(Modifier.fillMaxSize().padding(Gutter), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.weight(1f))
        Pill(stringResource(R.string.match_found), icon = Icons.Rounded.Circle)
        Spacer(Modifier.height(16.dp))
        IconTile(sceneIcon(scene?.icon ?: ""), 60.dp, C.Text, C.Card)
        Spacer(Modifier.height(10.dp))
        Text(scene?.place ?: "", style = MaterialTheme.typography.headlineMedium, color = C.Text)
        Spacer(Modifier.height(20.dp))
        if (scene != null) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                RoleBox(stringResource(R.string.my_role), scene.myRole, stringResource(if (isCustomer) R.string.role_customer else R.string.role_staff), isCustomer, true, Modifier.weight(1f))
                RoleBox(stringResource(R.string.other_role), scene.otherRole, stringResource(if (isCustomer) R.string.role_staff else R.string.role_customer), !isCustomer, false, Modifier.weight(1f))
            }
        }
        Spacer(Modifier.height(12.dp))
        Panel(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    ModePill(mode)
                    Spacer(Modifier.weight(1f))
                    Text(stringResource(R.string.choose_within, ((leftMs + 999) / 1000).toInt()), style = MaterialTheme.typography.labelMedium.merge(Tnum), color = C.Red)
                }
                Spacer(Modifier.height(10.dp))
                LinearProgressIndicator(progress = { leftMs.toFloat() / totalMs }, Modifier.fillMaxWidth().height(6.dp).clip(CircleShape), color = C.Red, trackColor = C.Deep)
            }
        }
        Spacer(Modifier.weight(1.4f))
        if (accepted) {
            Text(stringResource(R.string.waiting_other), style = MaterialTheme.typography.bodyLarge, color = C.Sub)
            Spacer(Modifier.height(20.dp))
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                GhostButton(stringResource(R.string.decline), onDecline, Modifier.weight(1f), height = 54.dp)
                BigButton(stringResource(R.string.join), onAccept, Modifier.weight(1f))
            }
        }
    }
}
