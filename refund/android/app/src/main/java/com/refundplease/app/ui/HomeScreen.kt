package com.refundplease.app.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.refundplease.app.R
import com.refundplease.app.net.LiveItem
import com.refundplease.app.net.LiveList

/**
 * 04 메인 / 05 진행 중 없음
 * 헤더(로고 · 설정), 남은 통화시간 + 충전, 비대칭 벤토 3종(싸우기 대형, 구경, AI 비활성),
 * 지금 싸우는 중(개수 · 남은 구경시간 · 청취자순/최신순), 실제 목록(아이콘 · 장소 · 역할 · 청취자 수 · 경과 시간)
 */
@Composable
fun HomeScreen(
    callSec: Int,
    watchSec: Int,
    unlimitedWatch: Boolean,
    live: LiveList,
    sort: String,
    onCharge: () -> Unit,
    onSettings: () -> Unit,
    onFight: () -> Unit,
    onWatch: (LiveItem?) -> Unit,
    onAi: () -> Unit,
    onSort: (String) -> Unit,
) {
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        item {
            Row(Modifier.fillMaxWidth().padding(start = Gutter, end = 8.dp, top = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                BrandLogo()
                Spacer(Modifier.width(12.dp))
                Text(stringResource(R.string.tagline), style = MaterialTheme.typography.bodySmall, color = C.Sub, modifier = Modifier.weight(1f))
                IconButton(onClick = onSettings, modifier = Modifier.size(48.dp).clip(CircleShape).background(C.Card)) {
                    Icon(Icons.Rounded.Settings, stringResource(R.string.settings), tint = C.Text)
                }
            }
        }
        item {
            Panel(Modifier.fillMaxWidth().padding(horizontal = Gutter, vertical = 12.dp), shape = RoundedCornerShape(26.dp)) {
                Row(Modifier.padding(start = 16.dp, end = 6.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Rounded.Timer, null, tint = C.Red, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(8.dp))
                    Text(stringResource(R.string.call_time_left), style = MaterialTheme.typography.bodyMedium, color = C.Sub)
                    Spacer(Modifier.width(12.dp))
                    Text(clock(callSec), style = MaterialTheme.typography.headlineSmall.merge(Tnum), color = C.Text, modifier = Modifier.weight(1f))
                    Button(onClick = onCharge, shape = CircleShape, colors = ButtonDefaults.buttonColors(containerColor = C.Red), contentPadding = PaddingValues(horizontal = 16.dp)) {
                        Text(stringResource(R.string.charge_plus), style = MaterialTheme.typography.labelLarge)
                    }
                }
            }
        }
        item { Bento(onFight, { onWatch(null) }, onAi) }
        item { LiveHeader(live.count, watchSec, unlimitedWatch, sort, onSort) }
        if (live.items.isEmpty()) {
            item { EmptyLive(onFight) }
        } else {
            items(live.items, key = { it.callId }) { LiveRow(it) { onWatch(it) } }
        }
    }
}

@Composable
private fun Bento(onFight: () -> Unit, onWatch: () -> Unit, onAi: () -> Unit) {
    Row(Modifier.fillMaxWidth().height(232.dp).padding(horizontal = Gutter), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        // 직접 싸우기 (좌측 대형)
        ArtCard(R.drawable.card_fight, Modifier.weight(1.1f).fillMaxHeight(), onFight, C.Red.copy(alpha = 0.55f)) {
            Column(Modifier.align(Alignment.BottomEnd).padding(14.dp), horizontalAlignment = Alignment.End) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.fight_title), style = MaterialTheme.typography.displaySmall, color = Color.White, textAlign = TextAlign.End)
                    Spacer(Modifier.width(6.dp))
                    ArrowDot()
                }
                Text(stringResource(R.string.fight_sub), style = MaterialTheme.typography.labelMedium, color = Color.White.copy(alpha = 0.9f))
            }
        }
        Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            ArtCard(R.drawable.card_spectate, Modifier.weight(1f).fillMaxWidth(), onWatch, C.Purple.copy(alpha = 0.55f)) {
                Column(Modifier.align(Alignment.CenterEnd).padding(12.dp), horizontalAlignment = Alignment.End) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(stringResource(R.string.watch_title), style = MaterialTheme.typography.titleLarge, color = Color.White)
                        Spacer(Modifier.width(4.dp))
                        ArrowDot(C.Purple)
                    }
                    Text(stringResource(R.string.watch_sub), style = MaterialTheme.typography.labelMedium, color = Color.White.copy(alpha = 0.85f))
                }
            }
            // AI 랑 대화: 흑백 + 화살표 없음 + 비활성 (눌러도 안내만, 네트워크 호출 없음)
            ArtCard(R.drawable.card_ai, Modifier.weight(1f).fillMaxWidth(), onAi, Color.Black.copy(alpha = 0.55f), dim = true) {
                Column(Modifier.align(Alignment.CenterEnd).padding(12.dp), horizontalAlignment = Alignment.End) {
                    Text(stringResource(R.string.ai_title), style = MaterialTheme.typography.titleLarge, color = C.Sub)
                    Spacer(Modifier.height(4.dp))
                    Pill(stringResource(R.string.coming_soon), C.Caption, C.Deep)
                }
            }
        }
    }
}

@Composable
private fun ArtCard(image: Int, modifier: Modifier, onClick: () -> Unit, shade: Color, dim: Boolean = false, content: @Composable BoxScope.() -> Unit) {
    val shape = RoundedCornerShape(22.dp)
    Box(modifier.clip(shape).background(C.Card).border(1.dp, C.Border, shape).clickable(role = Role.Button, onClick = onClick)) {
        Image(painterResource(image), null, contentScale = ContentScale.Crop, alpha = if (dim) 0.45f else 1f, modifier = Modifier.matchParentSize())
        Box(Modifier.matchParentSize().background(Brush.horizontalGradient(listOf(Color.Transparent, shade))))
        content()
    }
}

@Composable
private fun ArrowDot(color: Color = Color.White) {
    Box(Modifier.size(24.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.2f)), contentAlignment = Alignment.Center) {
        Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = if (color == Color.White) Color.White else Color.White, modifier = Modifier.size(18.dp))
    }
}

@Composable
private fun LiveHeader(count: Int, watchSec: Int, unlimited: Boolean, sort: String, onSort: (String) -> Unit) {
    var menu by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(start = Gutter, end = 8.dp, top = 18.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(if (count > 0) C.Red else C.Caption))
        Spacer(Modifier.width(8.dp))
        Text(stringResource(R.string.live_now), style = MaterialTheme.typography.titleLarge, color = C.Text)
        Spacer(Modifier.width(8.dp))
        Pill(count.toString(), if (count > 0) C.Red else C.Caption, C.Card)
        Spacer(Modifier.width(6.dp))
        // 남은 구경시간 (무제한이면 표시)
        Pill(if (unlimited) stringResource(R.string.unlimited) else clock(watchSec), C.Purple, C.PurpleTint, icon = Icons.Rounded.Headphones)
        Spacer(Modifier.weight(1f))
        Box {
            TextButton(onClick = { menu = true }) {
                Text(stringResource(if (sort == "recent") R.string.sort_recent else R.string.sort_listeners), color = C.Sub, style = MaterialTheme.typography.bodyMedium)
                Icon(Icons.Rounded.ExpandMore, null, tint = C.Sub)
            }
            DropdownMenu(menu, { menu = false }) {
                DropdownMenuItem({ Text(stringResource(R.string.sort_listeners)) }, { menu = false; onSort("listeners") })
                DropdownMenuItem({ Text(stringResource(R.string.sort_recent)) }, { menu = false; onSort("recent") })
            }
        }
    }
    HorizontalDivider(color = C.Border)
}

@Composable
private fun LiveRow(item: LiveItem, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).padding(horizontal = Gutter, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconTile(sceneIcon(item.scene?.icon ?: ""), 44.dp, C.Sub, C.Card)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(item.scene?.place ?: "", style = MaterialTheme.typography.titleMedium, color = C.Text, maxLines = 1)
            item.scene?.let { Text(stringResource(R.string.versus, it.roleCustomer, it.roleStaff), style = MaterialTheme.typography.bodyMedium, color = C.Sub, maxLines = 1) }
        }
        Column(horizontalAlignment = Alignment.End) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Rounded.Headphones, null, tint = C.Caption, modifier = Modifier.size(14.dp))
                Spacer(Modifier.width(4.dp))
                Text(if (item.full) stringResource(R.string.room_full) else item.listeners.coerceAtMost(100).toString(), style = MaterialTheme.typography.titleMedium.merge(Tnum), color = C.Text)
            }
            Text(clock(item.elapsedSec), style = MaterialTheme.typography.bodySmall.merge(Tnum), color = C.Caption)
        }
        Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, tint = C.Caption)
    }
    HorizontalDivider(color = C.Border, modifier = Modifier.padding(horizontal = Gutter))
}

@Composable
private fun EmptyLive(onFight: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = Gutter, vertical = 48.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        IconTile(Icons.Rounded.Headphones, 56.dp, C.Caption, C.Card)
        Spacer(Modifier.height(14.dp))
        Text(stringResource(R.string.empty_title), style = MaterialTheme.typography.titleMedium, color = C.Text)
        Spacer(Modifier.height(6.dp))
        Text(stringResource(R.string.empty_desc), style = MaterialTheme.typography.bodyMedium, color = C.Sub, textAlign = TextAlign.Center)
        Spacer(Modifier.height(18.dp))
        Button(onClick = onFight, shape = CircleShape, colors = ButtonDefaults.buttonColors(containerColor = C.Red)) {
            Icon(Icons.Rounded.Mic, null, Modifier.size(16.dp))
            Spacer(Modifier.width(6.dp))
            Text(stringResource(R.string.empty_cta))
        }
    }
}
