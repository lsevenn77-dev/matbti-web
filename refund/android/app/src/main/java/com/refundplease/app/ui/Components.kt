package com.refundplease.app.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.refundplease.app.R

val Gutter = 16.dp
val Radius = RoundedCornerShape(18.dp)

/** 00:00 (분:초). 시간은 서버 기준 초 */
@Composable
fun clock(sec: Int): String {
    val s = sec.coerceAtLeast(0)
    return stringResource(R.string.mmss, s / 60, s % 60)
}

/** 카드 · 서피스: 차콜 + 1dp 흐린 테두리 */
@Composable
fun Panel(
    modifier: Modifier = Modifier,
    color: Color = C.Card,
    border: Color = C.Border,
    shape: androidx.compose.ui.graphics.Shape = Radius,
    onClick: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val m = modifier.clip(shape).background(color).border(1.dp, border, shape)
    Column((if (onClick != null) m.clickable(role = Role.Button, onClick = onClick) else m), content = content)
}

@Composable
fun BigButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, color: Color = C.Red, enabled: Boolean = true, icon: ImageVector? = null) {
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.fillMaxWidth().height(54.dp),
        shape = RoundedCornerShape(16.dp),
        colors = ButtonDefaults.buttonColors(containerColor = color, contentColor = Color.White, disabledContainerColor = C.Deep, disabledContentColor = C.Caption),
    ) {
        if (icon != null) {
            Icon(icon, null, Modifier.size(20.dp))
            Spacer(Modifier.width(8.dp))
        }
        Text(text, style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
fun GhostButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, icon: ImageVector? = null, height: Dp = 52.dp) {
    OutlinedButton(
        onClick = onClick,
        modifier = modifier.fillMaxWidth().height(height),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, C.Border),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = C.Card, contentColor = C.Text),
    ) {
        if (icon != null) {
            Icon(icon, null, Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
        }
        Text(text, style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
fun Pill(text: String, color: Color = C.Red, bg: Color = color.copy(alpha = 0.16f), modifier: Modifier = Modifier, icon: ImageVector? = null) {
    Row(modifier.clip(CircleShape).background(bg).padding(horizontal = 10.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) {
            Icon(icon, null, tint = color, modifier = Modifier.size(13.dp))
            Spacer(Modifier.width(4.dp))
        }
        Text(text, color = color, style = MaterialTheme.typography.labelMedium.merge(Tnum))
    }
}

@Composable
fun TopBar(title: String, onBack: (() -> Unit)?, trailing: @Composable RowScope.() -> Unit = {}) {
    Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        if (onBack != null) IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Rounded.ArrowBack, stringResource(R.string.back), tint = C.Text) }
        else Spacer(Modifier.width(12.dp))
        Text(title, style = MaterialTheme.typography.titleLarge, color = C.Text, modifier = Modifier.weight(1f))
        trailing()
        Spacer(Modifier.width(8.dp))
    }
}

/** 장소 아이콘 상자 */
@Composable
fun IconTile(icon: ImageVector, size: Dp = 40.dp, tint: Color = C.Sub, bg: Color = C.Deep) {
    Box(Modifier.size(size).clip(RoundedCornerShape(12.dp)).background(bg), contentAlignment = Alignment.Center) {
        Icon(icon, null, tint = tint, modifier = Modifier.size(size * 0.5f))
    }
}

/** 역할 상자: 진상(레드) / 응대(퍼플) */
@Composable
fun RoleBox(label: String, role: String, sub: String?, isCustomer: Boolean, highlight: Boolean, modifier: Modifier = Modifier) {
    val accent = if (isCustomer) C.Red else C.Purple
    Panel(modifier, color = if (highlight) accent.copy(alpha = 0.14f) else C.Card, border = if (highlight) accent.copy(alpha = 0.45f) else C.Border) {
        Column(Modifier.padding(14.dp)) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = if (highlight) accent else C.Caption)
            Spacer(Modifier.height(4.dp))
            Text(role, style = MaterialTheme.typography.titleLarge, color = C.Text, maxLines = 1)
            if (sub != null) Text(sub, style = MaterialTheme.typography.bodySmall, color = C.Caption)
        }
    }
}

/** 음성 파형 막대 (level 0~1) */
@Composable
fun Waveform(level: Float, color: Color, modifier: Modifier = Modifier, bars: Int = 21, maxHeight: Dp = 44.dp) {
    val l = level.coerceIn(0f, 1f)
    Row(modifier.height(maxHeight), horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        repeat(bars) { i ->
            val shape = 0.3f + 0.7f * kotlin.math.abs(kotlin.math.sin(i * 0.9f + 0.4f))
            val h = 6.dp + (maxHeight - 6.dp) * (0.15f + 0.85f * l) * shape
            Box(Modifier.width(4.dp).height(h).clip(CircleShape).background(color.copy(alpha = 0.35f + 0.65f * l)))
        }
    }
}

@Composable
fun SectionTitle(text: String, trailing: String? = null) {
    Row(Modifier.fillMaxWidth().padding(top = 14.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(text, style = MaterialTheme.typography.titleSmall, color = C.Red, modifier = Modifier.weight(1f))
        if (trailing != null) Text(trailing, style = MaterialTheme.typography.bodySmall, color = C.Caption)
    }
}

/** 라디오 행 (신고 사유 · 상품) */
@Composable
fun RadioRow(text: String, selected: Boolean, onClick: () -> Unit, accent: Color = C.Red) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(if (selected) accent.copy(alpha = 0.14f) else Color.Transparent)
            .clickable(role = Role.RadioButton, onClick = onClick).padding(horizontal = 12.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RadioButton(selected = selected, onClick = null, colors = RadioButtonDefaults.colors(selectedColor = accent, unselectedColor = C.Caption))
        Spacer(Modifier.width(10.dp))
        Text(text, style = MaterialTheme.typography.bodyLarge, color = C.Text)
    }
}

