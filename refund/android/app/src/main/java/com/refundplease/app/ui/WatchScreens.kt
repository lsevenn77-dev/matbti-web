package com.refundplease.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.refundplease.app.R
import com.refundplease.app.WatchUi
import kotlinx.coroutines.delay

/**
 * 12 구경 화면: 남은 구경시간(무제한 표시), 양쪽 화자 개별 파형(말하는 쪽만 강조), 다음 방, 신고, 나가기. 마이크 없음
 * speakingRole: 지금 말하는 쪽 (customer / staff / null). 음성 연결 뒤 실제 음량으로 정한다
 */
@Composable
fun SpectateScreen(w: WatchUi, speakingRole: String?, levels: Map<String, Float>, onBack: () -> Unit, onAd: () -> Unit, onFight: () -> Unit, onNext: () -> Unit, onReport: () -> Unit, onLeave: () -> Unit) {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(w.sessionId) { while (true) { delay(1000); now = System.currentTimeMillis() } }
    val elapsed = w.elapsedBase + ((now - w.receivedAt) / 1000).toInt()
    Column(Modifier.fillMaxSize()) {
        TopBar(w.scene?.place ?: "", onBack) {
            Pill(w.listeners.toString(), C.Purple, C.PurpleTint, icon = Icons.Rounded.Headphones)
            Spacer(Modifier.width(8.dp))
            Text(clock(elapsed), style = MaterialTheme.typography.bodySmall.merge(Tnum), color = C.Caption)
        }
        Panel(Modifier.fillMaxWidth().padding(horizontal = Gutter)) {
            Row(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Rounded.Headphones, null, tint = C.Purple, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(6.dp))
                Text(stringResource(R.string.watch_left), style = MaterialTheme.typography.bodyMedium, color = C.Sub)
                Spacer(Modifier.width(8.dp))
                Text(if (w.unlimited) "∞" else clock(w.remainingSec ?: 0), style = MaterialTheme.typography.titleMedium.merge(Tnum), color = C.Text, modifier = Modifier.weight(1f))
                if (w.unlimited) Pill(stringResource(R.string.unlimited), Color.White, C.Purple)
                else TextButton(onClick = onAd) { Text(stringResource(R.string.watch_ad_plus), color = C.Purple, style = MaterialTheme.typography.labelMedium) }
            }
        }
        Spacer(Modifier.weight(1f))
        Row(Modifier.padding(horizontal = Gutter), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Speaker(w.scene?.roleCustomer ?: "", Icons.Rounded.Campaign, C.Red, speakingRole == "customer", levels["customer"] ?: 0f, Modifier.weight(1f))
            Speaker(w.scene?.roleStaff ?: "", sceneIcon(w.scene?.icon ?: ""), C.Purple, speakingRole == "staff", levels["staff"] ?: 0f, Modifier.weight(1f))
        }
        Spacer(Modifier.height(14.dp))
        Text(stringResource(R.string.listen_only), style = MaterialTheme.typography.bodySmall, color = C.Caption, modifier = Modifier.align(Alignment.CenterHorizontally))
        Spacer(Modifier.height(12.dp))
        Panel(Modifier.fillMaxWidth().padding(horizontal = Gutter), onClick = onFight) {
            Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(stringResource(R.string.try_fight), style = MaterialTheme.typography.bodyMedium, color = C.Sub, modifier = Modifier.weight(1f))
                Text(stringResource(R.string.go_fight), style = MaterialTheme.typography.labelMedium, color = C.Red)
            }
        }
        Spacer(Modifier.weight(1f))
        Column(Modifier.fillMaxWidth().background(C.Deep).padding(horizontal = Gutter, vertical = 12.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                RoundAction(Icons.AutoMirrored.Rounded.VolumeUp, stringResource(R.string.speaker), true) {}
                RoundAction(Icons.Rounded.SkipNext, stringResource(R.string.next_room), false, onNext)
                RoundAction(Icons.Rounded.Flag, stringResource(R.string.report), false, onReport)
            }
            Spacer(Modifier.height(12.dp))
            GhostButton(stringResource(R.string.leave_watch), onLeave)
        }
    }
}

@Composable
private fun Speaker(role: String, icon: ImageVector, color: Color, speaking: Boolean, level: Float, modifier: Modifier) {
    Panel(modifier.height(150.dp), color = if (speaking) color.copy(alpha = 0.14f) else C.Card, border = if (speaking) color.copy(alpha = 0.6f) else C.Border) {
        Column(Modifier.fillMaxSize().padding(12.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
            IconTile(icon, 40.dp, if (speaking) color else C.Caption, if (speaking) color.copy(alpha = 0.2f) else C.Deep)
            Spacer(Modifier.height(8.dp))
            Text(role, style = MaterialTheme.typography.titleMedium, color = C.Text, maxLines = 1)
            Text(stringResource(if (speaking) R.string.speaking else R.string.idle), style = MaterialTheme.typography.bodySmall, color = if (speaking) color else C.Caption)
            Spacer(Modifier.height(6.dp))
            Waveform(if (speaking) level else 0f, if (speaking) color else C.Caption, bars = 11, maxHeight = 26.dp)
        }
    }
}

@Composable
fun RoundAction(icon: ImageVector, label: String, on: Boolean, onClick: () -> Unit) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        IconButton(onClick = onClick, modifier = Modifier.size(54.dp).clip(CircleShape).background(if (on) C.Purple else C.Card)) {
            Icon(icon, label, tint = if (on) Color.White else C.Text)
        }
        Spacer(Modifier.height(4.dp))
        Text(label, style = MaterialTheme.typography.bodySmall, color = C.Sub)
    }
}

/** 13 광고 보고 구경권 받기 (+ 무제한 업셀) */
@Composable
fun WatchAdScreen(watchSec: Int, passPrice: String, onBack: () -> Unit, onWatchAd: () -> Unit, onPass: () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        TopBar(stringResource(R.string.watch_ad_title), onBack)
        Column(Modifier.weight(1f).padding(Gutter), verticalArrangement = Arrangement.Center) {
            Panel(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    IconTile(Icons.Rounded.PlayArrow, 56.dp, C.Purple, C.PurpleTint)
                    Spacer(Modifier.height(12.dp))
                    Pill(stringResource(R.string.ad_rule), C.Purple, C.PurpleTint)
                    Spacer(Modifier.height(10.dp))
                    Text(stringResource(R.string.ad_headline), style = MaterialTheme.typography.headlineSmall, color = C.Text, textAlign = TextAlign.Center)
                    Spacer(Modifier.height(6.dp))
                    Text(stringResource(R.string.ad_desc), style = MaterialTheme.typography.bodySmall, color = C.Sub, textAlign = TextAlign.Center)
                    Spacer(Modifier.height(14.dp))
                    Row(Modifier.fillMaxWidth().clip(CircleShape).background(C.Deep).padding(horizontal = 14.dp, vertical = 10.dp)) {
                        Text(stringResource(R.string.ad_current), style = MaterialTheme.typography.bodySmall, color = C.Sub, modifier = Modifier.weight(1f))
                        Text(clock(watchSec), style = MaterialTheme.typography.titleSmall.merge(Tnum), color = if (watchSec <= 0) C.Red else C.Text)
                    }
                    Spacer(Modifier.height(14.dp))
                    BigButton(stringResource(R.string.ad_watch), onWatchAd, color = C.Purple, icon = Icons.Rounded.PlayArrow)
                }
            }
            Spacer(Modifier.height(12.dp))
            Panel(Modifier.fillMaxWidth(), onClick = onPass) {
                Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconTile(Icons.Rounded.WorkspacePremium, 40.dp, Color.White, C.Purple)
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(stringResource(R.string.upsell_title), style = MaterialTheme.typography.titleSmall, color = C.Text)
                        Text(stringResource(R.string.upsell_sub, passPrice), style = MaterialTheme.typography.bodySmall, color = C.Sub)
                    }
                    Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = C.Caption)
                }
            }
        }
    }
}

/** 14 무제한 구경권 (월 구독, Google Play 정기 결제 고지) */
@Composable
fun WatchPassScreen(price: String, onBack: () -> Unit, onSubscribe: () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        TopBar(stringResource(R.string.pass_title), onBack)
        Column(Modifier.weight(1f).padding(Gutter), verticalArrangement = Arrangement.Center) {
            Panel(Modifier.fillMaxWidth(), color = C.PurpleTint, border = C.Purple.copy(alpha = 0.4f)) {
                Column(Modifier.padding(20.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconTile(Icons.Rounded.WorkspacePremium, 44.dp, Color.White, C.Purple)
                        Spacer(Modifier.weight(1f))
                        Pill(stringResource(R.string.pass_monthly), C.Text, C.Card)
                    }
                    Spacer(Modifier.height(16.dp))
                    Text(stringResource(R.string.pass_title), style = MaterialTheme.typography.titleLarge, color = C.Text)
                    Row(verticalAlignment = Alignment.Bottom) {
                        Text(price, style = MaterialTheme.typography.displaySmall.merge(Tnum), color = C.Text)
                        Spacer(Modifier.width(6.dp))
                        Text(stringResource(R.string.pass_per_month), style = MaterialTheme.typography.bodySmall, color = C.Sub, modifier = Modifier.padding(bottom = 6.dp))
                    }
                    Spacer(Modifier.height(14.dp))
                    listOf(R.string.pass_b1, R.string.pass_b2, R.string.pass_b3).forEach {
                        Row(Modifier.padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Rounded.CheckCircle, null, tint = C.Purple, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text(stringResource(it), style = MaterialTheme.typography.bodyMedium, color = C.Text)
                        }
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
            Panel(Modifier.fillMaxWidth()) {
                Text(stringResource(R.string.pass_note), style = MaterialTheme.typography.bodySmall, color = C.Sub, modifier = Modifier.padding(14.dp))
            }
        }
        Column(Modifier.padding(Gutter)) {
            BigButton(stringResource(R.string.pass_buy, price), onSubscribe, color = C.Purple)
            Spacer(Modifier.height(8.dp))
            Text(stringResource(R.string.pass_terms), style = MaterialTheme.typography.bodySmall, color = C.Caption, textAlign = TextAlign.Center, modifier = Modifier.fillMaxWidth())
        }
    }
}
