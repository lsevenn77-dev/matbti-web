package com.refundplease.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.refundplease.app.R
import com.refundplease.app.net.ListenerScene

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

/** 아래에서 올라오는 시트 (배경 어둡게) */
@Composable
fun Sheet(onDismiss: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.62f)).clickable(onClick = onDismiss), contentAlignment = Alignment.BottomCenter) {
        Column(
            Modifier.fillMaxWidth().padding(10.dp).clip(RoundedCornerShape(24.dp)).background(C.Card).clickable(enabled = false) {}.padding(18.dp)
                .verticalScroll(rememberScrollState()),
            content = content,
        )
    }
}

/** 17 참여자 신고: 사유 + 이 사용자 함께 차단하기 */
@Composable
fun ReportCallSheet(onSubmit: (reason: String, alsoBlock: Boolean) -> Unit, onDismiss: () -> Unit) {
    var reason by remember { mutableStateOf("abuse") }
    var alsoBlock by remember { mutableStateOf(true) }
    Sheet(onDismiss) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Rounded.Flag, null, tint = C.Red, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(6.dp))
            Text(stringResource(R.string.report_title), style = MaterialTheme.typography.titleMedium, color = C.Text, modifier = Modifier.weight(1f))
            IconButton(onClick = onDismiss) { Icon(Icons.Rounded.Close, stringResource(R.string.cancel), tint = C.Caption) }
        }
        REPORT_REASONS.forEach { (code, label) -> RadioRow(stringResource(label), reason == code, { reason = code }) }
        Spacer(Modifier.height(8.dp))
        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(C.Deep).clickable { alsoBlock = !alsoBlock }.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.report_and_block), style = MaterialTheme.typography.titleSmall, color = C.Text)
                Text(stringResource(R.string.report_block_desc), style = MaterialTheme.typography.bodySmall, color = C.Caption)
            }
            Checkbox(alsoBlock, { alsoBlock = it }, colors = CheckboxDefaults.colors(checkedColor = C.Red, uncheckedColor = C.Caption))
        }
        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            GhostButton(stringResource(R.string.cancel), onDismiss, Modifier.weight(1f))
            BigButton(stringResource(if (alsoBlock) R.string.report_submit_block else R.string.report_submit), { onSubmit(reason, alsoBlock) }, Modifier.weight(1f))
        }
    }
}

/** 18 관전자 신고: 신고 대상(진상 역할 / 응대 역할) 선택 필수 + 사유 */
@Composable
fun ReportSpectateSheet(scene: ListenerScene?, onSubmit: (targetRole: String, reason: String) -> Unit, onDismiss: () -> Unit) {
    var target by remember { mutableStateOf<String?>(null) }
    var reason by remember { mutableStateOf("abuse") }
    Sheet(onDismiss) {
        Text(stringResource(R.string.report_spectate_title), style = MaterialTheme.typography.titleMedium, color = C.Text)
        Spacer(Modifier.height(12.dp))
        Text(stringResource(R.string.report_target), style = MaterialTheme.typography.labelMedium, color = C.Caption)
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            listOf("customer" to (scene?.roleCustomer ?: stringResource(R.string.role_customer)), "staff" to (scene?.roleStaff ?: stringResource(R.string.role_staff))).forEach { (code, name) ->
                val on = target == code
                val color = if (code == "customer") C.Red else C.Purple
                Panel(Modifier.weight(1f), color = if (on) color.copy(alpha = 0.16f) else C.Deep, border = if (on) color else C.Border, onClick = { target = code }) {
                    Column(Modifier.padding(12.dp)) {
                        Text(name, style = MaterialTheme.typography.titleSmall, color = C.Text)
                        Text(stringResource(if (code == "customer") R.string.role_customer else R.string.role_staff), style = MaterialTheme.typography.bodySmall, color = color)
                    }
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        REPORT_REASONS.forEach { (code, label) -> RadioRow(stringResource(label), reason == code, { reason = code }) }
        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            GhostButton(stringResource(R.string.cancel), onDismiss, Modifier.weight(1f))
            BigButton(stringResource(R.string.report_submit), { target?.let { onSubmit(it, reason) } }, Modifier.weight(1f), enabled = target != null)
        }
    }
}

/** 19 단독 차단 확인 (신고 없이) */
@Composable
fun BlockOnlySheet(onBlock: () -> Unit, onDismiss: () -> Unit) {
    Sheet(onDismiss) {
        Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            IconTile(Icons.Rounded.Block, 52.dp, C.Red, C.RedTint)
            Spacer(Modifier.height(12.dp))
            Text(stringResource(R.string.block_title), style = MaterialTheme.typography.titleLarge, color = C.Text)
            Spacer(Modifier.height(6.dp))
            Text(stringResource(R.string.block_desc), style = MaterialTheme.typography.bodyMedium, color = C.Sub, textAlign = TextAlign.Center)
            Spacer(Modifier.height(10.dp))
            Pill(stringResource(R.string.block_where), C.Caption, C.Deep)
            Spacer(Modifier.height(16.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                GhostButton(stringResource(R.string.cancel), onDismiss, Modifier.weight(1f))
                BigButton(stringResource(R.string.block_do), onBlock, Modifier.weight(1f))
            }
        }
    }
}

@Composable
fun DeleteAccountSheet(onDelete: () -> Unit, onDismiss: () -> Unit) {
    Sheet(onDismiss) {
        Text(stringResource(R.string.delete_account), style = MaterialTheme.typography.titleLarge, color = C.Text)
        Spacer(Modifier.height(8.dp))
        Text(stringResource(R.string.delete_confirm), style = MaterialTheme.typography.bodyMedium, color = C.Sub)
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            GhostButton(stringResource(R.string.cancel), onDismiss, Modifier.weight(1f))
            BigButton(stringResource(R.string.delete_account), onDelete, Modifier.weight(1f))
        }
    }
}

/** 설정: 기본 대화 언어 (매칭할 상대 언어) */
@Composable
fun LanguageSheet(current: String, onPick: (String) -> Unit, onDismiss: () -> Unit) {
    Sheet(onDismiss) {
        Text(stringResource(R.string.conversation_language), style = MaterialTheme.typography.titleMedium, color = C.Text)
        Text(stringResource(R.string.partner_language_desc), style = MaterialTheme.typography.bodySmall, color = C.Caption)
        Spacer(Modifier.height(8.dp))
        LANGUAGES.forEach { (code, name) -> RadioRow(name, code == current, { onPick(code) }) }
    }
}
