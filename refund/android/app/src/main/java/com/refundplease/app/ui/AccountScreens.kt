package com.refundplease.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.refundplease.app.BuildConfig
import com.refundplease.app.R
import com.refundplease.app.net.BlockedUser
import com.refundplease.app.net.Product

/**
 * 가격 표시. 실제 가격은 Google Play Billing 이 현지 통화로 준다(결제 연동 뒤 그 값으로 바꾼다).
 * 그전까지는 확정 가격(설계서 15절)을 원화로 보여 준다: 10분 1,000원, 60분 5,500원, 무제한 구경권 월 2,900원
 */
object PriceBook {
    private val confirmedKrw = mapOf("call_10min" to "₩1,000", "call_60min" to "₩5,500", "watch_unlimited_monthly" to "₩2,900")
    private val perMinuteKrw = mapOf("call_10min" to "₩100", "call_60min" to "₩92")
    fun of(productId: String): String = confirmedKrw[productId] ?: "—"
    fun perMinute(p: Product): String? = perMinuteKrw[p.productId]
}

/** 15 충전 · 이용권: 남은 통화 · 구경, 무제한 구경권(월 2,900원, 구경 전용), 통화권(10분 1,000원 · 60분 5,500원) */
@Composable
fun ChargeScreen(callSec: Int, watchSec: Int, unlimited: Boolean, products: List<Product>, onBack: () -> Unit, onPass: () -> Unit, onBuy: (String) -> Unit) {
    val packs = products.filter { it.kind == "call_pack" }
    var selected by remember(products) { mutableStateOf(packs.firstOrNull { it.badge == "default" }?.productId ?: packs.firstOrNull()?.productId) }
    Column(Modifier.fillMaxSize()) {
        TopBar(stringResource(R.string.charge_title), onBack)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = Gutter)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Balance(Icons.Rounded.Timer, C.Red, stringResource(R.string.left_call), clock(callSec), Modifier.weight(1f))
                Balance(Icons.Rounded.Headphones, C.Purple, stringResource(R.string.left_watch), if (unlimited) "∞" else clock(watchSec), Modifier.weight(1f))
            }
            Spacer(Modifier.height(12.dp))
            Panel(Modifier.fillMaxWidth(), color = C.PurpleTint, border = C.Purple.copy(alpha = 0.4f), onClick = onPass) {
                Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconTile(Icons.Rounded.WorkspacePremium, 40.dp, Color.White, C.Purple)
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(stringResource(R.string.pass_title), style = MaterialTheme.typography.titleSmall, color = C.Text)
                        Text(stringResource(R.string.pass_row_sub), style = MaterialTheme.typography.bodySmall, color = C.Sub)
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text(stringResource(R.string.price_per_month, PriceBook.of("watch_unlimited_monthly")), style = MaterialTheme.typography.titleSmall.merge(Tnum), color = C.Text)
                        Text(stringResource(R.string.subscribe), style = MaterialTheme.typography.labelMedium, color = C.Purple)
                    }
                }
            }
            SectionTitle(stringResource(R.string.call_packs), stringResource(R.string.no_wait_charge))
            packs.forEach { p ->
                val on = p.productId == selected
                Panel(Modifier.fillMaxWidth().padding(bottom = 8.dp), color = if (on) C.RedTint else C.Card, border = if (on) C.Red else C.Border, onClick = { selected = p.productId }) {
                    Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(on, null, colors = RadioButtonDefaults.colors(selectedColor = C.Red, unselectedColor = C.Caption))
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(stringResource(R.string.minutes_n, (p.grantSec ?: 0) / 60), style = MaterialTheme.typography.titleMedium, color = C.Text)
                                if (p.badge == "default") {
                                    Spacer(Modifier.width(6.dp))
                                    Pill(stringResource(R.string.badge_default))
                                }
                            }
                            PriceBook.perMinute(p)?.let { Text(stringResource(R.string.per_minute, it), style = MaterialTheme.typography.bodySmall, color = C.Caption) }
                        }
                        Text(PriceBook.of(p.productId), style = MaterialTheme.typography.titleMedium.merge(Tnum), color = C.Text)
                    }
                }
            }
        }
        Column(Modifier.background(C.Deep).padding(Gutter)) {
            val p = packs.firstOrNull { it.productId == selected }
            BigButton(if (p != null) stringResource(R.string.buy_pack, stringResource(R.string.minutes_n, (p.grantSec ?: 0) / 60), PriceBook.of(p.productId)) else stringResource(R.string.charge_title), { p?.let { onBuy(it.productId) } }, enabled = p != null)
            Spacer(Modifier.height(6.dp))
            Text(stringResource(R.string.play_safe), style = MaterialTheme.typography.bodySmall, color = C.Caption, modifier = Modifier.align(Alignment.CenterHorizontally))
        }
    }
}

@Composable
private fun Balance(icon: androidx.compose.ui.graphics.vector.ImageVector, color: Color, label: String, value: String, modifier: Modifier) {
    Panel(modifier) {
        Column(Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(icon, null, tint = color, modifier = Modifier.size(14.dp))
                Spacer(Modifier.width(4.dp))
                Text(label, style = MaterialTheme.typography.bodySmall, color = C.Sub)
            }
            Text(value, style = MaterialTheme.typography.headlineSmall.merge(Tnum), color = C.Text)
        }
    }
}

/** 16 설정 및 계정 관리 */
@Composable
fun SettingsScreen(nickname: String, verified: Boolean, language: String, callSec: Int, unlimited: Boolean, ratings: com.refundplease.app.net.RatingSummary?, blockedCount: Int?, onBack: () -> Unit, onLanguage: () -> Unit, onCharge: () -> Unit, onPass: () -> Unit, onBlocked: () -> Unit, onRules: () -> Unit, onLogout: () -> Unit, onDelete: () -> Unit) {
    Column(Modifier.fillMaxSize()) {
        TopBar(stringResource(R.string.settings), onBack)
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = Gutter)) {
            Panel(Modifier.fillMaxWidth()) {
                Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(40.dp).clip(CircleShape).background(C.Deep), contentAlignment = Alignment.Center) { Icon(Icons.Rounded.Person, null, tint = C.Sub) }
                    Spacer(Modifier.width(12.dp))
                    Text(nickname, style = MaterialTheme.typography.titleMedium, color = C.Text, modifier = Modifier.weight(1f))
                    if (verified) Pill(stringResource(R.string.verified_done), C.Purple, C.PurpleTint)
                }
            }
            Group(stringResource(R.string.settings_usage)) {
                Row1(stringResource(R.string.conversation_language), languageName(language), onLanguage)
                Row1(stringResource(R.string.top_up_row), stringResource(R.string.left_suffix, clock(callSec)), onCharge)
                Row1(stringResource(R.string.pass_title), stringResource(if (unlimited) R.string.pass_status_active else R.string.pass_status_none), onPass)
                Row1(
                    stringResource(R.string.my_ratings),
                    if (ratings == null || ratings.count == 0) stringResource(R.string.no_ratings)
                    else stringResource(R.string.my_ratings_value, "★" + (ratings.acting ?: 0.0), "★" + (ratings.funScore ?: 0.0)),
                    null,
                )
            }
            Group(stringResource(R.string.settings_safety)) {
                Row1(stringResource(R.string.blocked_users), blockedCount?.let { stringResource(R.string.blocked_count, it) } ?: "", onBlocked)
                Row1(stringResource(R.string.rules_again), "", onRules)
            }
            Group(stringResource(R.string.settings_account)) {
                Row1(stringResource(R.string.app_version), "v" + BuildConfig.VERSION_NAME, null)
                Row1(stringResource(R.string.logout), "", onLogout)
                Row1(stringResource(R.string.delete_account), "", onDelete, danger = true)
            }
            Spacer(Modifier.height(24.dp))
        }
    }
}


@Composable
private fun Group(title: String, content: @Composable ColumnScope.() -> Unit) {
    Text(title, style = MaterialTheme.typography.labelMedium, color = C.Caption, modifier = Modifier.padding(top = 18.dp, bottom = 8.dp))
    Panel(Modifier.fillMaxWidth(), content = content)
}

@Composable
private fun Row1(title: String, value: String, onClick: (() -> Unit)?, danger: Boolean = false) {
    Row(
        Modifier.fillMaxWidth().then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier).padding(horizontal = 14.dp, vertical = 15.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, style = MaterialTheme.typography.titleSmall, color = if (danger) C.Red else C.Text, modifier = Modifier.weight(1f))
        Text(value, style = MaterialTheme.typography.bodySmall, color = C.Caption)
        if (onClick != null && !danger) Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = C.Caption, modifier = Modifier.size(18.dp))
    }
}

/** 차단한 사용자 관리 */
@Composable
fun BlockedScreen(blocked: List<BlockedUser>, onBack: () -> Unit, onUnblock: (String) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        TopBar(stringResource(R.string.blocked_users), onBack)
        if (blocked.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text(stringResource(R.string.no_blocked), color = C.Caption) }
        } else {
            LazyColumn(Modifier.fillMaxSize().padding(horizontal = Gutter)) {
                items(blocked, key = { it.publicId }) { b ->
                    Panel(Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
                        Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(b.nickname, style = MaterialTheme.typography.titleSmall, color = C.Text, modifier = Modifier.weight(1f))
                            TextButton(onClick = { onUnblock(b.publicId) }) { Text(stringResource(R.string.unblock), color = C.Red) }
                        }
                    }
                }
            }
        }
    }
}
