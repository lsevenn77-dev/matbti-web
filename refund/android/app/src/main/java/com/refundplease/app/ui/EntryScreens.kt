package com.refundplease.app.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.refundplease.app.BuildConfig
import com.refundplease.app.R

/** 두 줄 로고: 흰 글자 + 빨간 글자 */
@Composable
fun BrandLogo(big: Boolean = false) {
    val style = if (big) MaterialTheme.typography.displaySmall else MaterialTheme.typography.headlineSmall
    Column {
        Text(stringResource(R.string.brand_top), style = style, color = C.Text)
        Text(stringResource(R.string.brand_bottom), style = style, color = C.Red)
    }
}

/** 01 로그인 · 회원가입: 카카오 / Google + 개발용 로그인(디버그 빌드) */
@Composable
fun LoginScreen(busy: Boolean, onSocial: () -> Unit, onDev: (String) -> Unit) {
    var devOpen by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().padding(Gutter), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.weight(1f))
        Image(painterResource(R.drawable.card_fight), null, contentScale = ContentScale.Crop, modifier = Modifier.size(96.dp).clip(RoundedCornerShape(24.dp)))
        Spacer(Modifier.height(18.dp))
        Box(Modifier.clickable(enabled = BuildConfig.DEV_LOGIN) { devOpen = !devOpen }) { BrandLogo(big = true) }
        Spacer(Modifier.height(10.dp))
        Text(stringResource(R.string.login_pitch), style = MaterialTheme.typography.bodyLarge, color = C.Sub, textAlign = TextAlign.Center)
        Spacer(Modifier.height(14.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Pill(stringResource(R.string.login_badge_free), C.Sub, C.Card)
            Pill(stringResource(R.string.login_badge_anon), C.Sub, C.Card)
        }
        Spacer(Modifier.weight(1.2f))
        if (devOpen) {
            Text(stringResource(R.string.dev_login), style = MaterialTheme.typography.labelMedium, color = C.Caption)
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(vertical = 8.dp)) {
                listOf("ko", "en", "ja", "es", "pt").forEach { l ->
                    OutlinedButton(onClick = { onDev(l) }, enabled = !busy, contentPadding = PaddingValues(horizontal = 10.dp)) { Text(l.uppercase()) }
                }
            }
        }
        Button(onClick = onSocial, modifier = Modifier.fillMaxWidth().height(54.dp), shape = RoundedCornerShape(16.dp), colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFFEE500), contentColor = Color(0xFF191600))) {
            Icon(Icons.Rounded.ChatBubble, null, Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
            Text(stringResource(R.string.login_kakao), style = MaterialTheme.typography.labelLarge)
        }
        Spacer(Modifier.height(10.dp))
        Button(onClick = onSocial, modifier = Modifier.fillMaxWidth().height(54.dp), shape = RoundedCornerShape(16.dp), colors = ButtonDefaults.buttonColors(containerColor = Color.White, contentColor = Color(0xFF1F1F1F))) {
            Text("G", style = MaterialTheme.typography.titleMedium, color = Color(0xFF4285F4))
            Spacer(Modifier.width(8.dp))
            Text(stringResource(R.string.login_google), style = MaterialTheme.typography.labelLarge)
        }
        Spacer(Modifier.height(12.dp))
        Text(stringResource(R.string.login_terms), style = MaterialTheme.typography.bodySmall, color = C.Caption, textAlign = TextAlign.Center)
        Spacer(Modifier.height(8.dp))
    }
}

@Composable
private fun CheckPoint(icon: ImageVector, text: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        IconTile(icon, 36.dp, C.Red, C.RedTint)
        Spacer(Modifier.width(12.dp))
        Text(text, style = MaterialTheme.typography.bodyLarge, color = C.Text)
    }
}

/** 02 본인인증 (국내 전용) */
@Composable
fun VerifyKrScreen(busy: Boolean, onVerify: () -> Unit) {
    Column(Modifier.fillMaxSize().padding(Gutter)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.verify_title), style = MaterialTheme.typography.titleLarge, color = C.Text, modifier = Modifier.weight(1f))
            Pill(stringResource(R.string.verify_required))
        }
        Spacer(Modifier.height(28.dp))
        IconTile(Icons.Rounded.VerifiedUser, 56.dp, C.Red, C.RedTint)
        Spacer(Modifier.height(18.dp))
        Text(stringResource(R.string.verify_headline), style = MaterialTheme.typography.headlineMedium, color = C.Text)
        Spacer(Modifier.height(10.dp))
        Text(stringResource(R.string.verify_desc), style = MaterialTheme.typography.bodyLarge, color = C.Sub)
        Spacer(Modifier.height(20.dp))
        Panel(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(14.dp)) {
                CheckPoint(Icons.Rounded.Cake, stringResource(R.string.verify_point_age))
                CheckPoint(Icons.Rounded.Block, stringResource(R.string.verify_point_abuse))
                CheckPoint(Icons.Rounded.Lock, stringResource(R.string.verify_point_private))
            }
        }
        Spacer(Modifier.weight(1f))
        BigButton(stringResource(R.string.verify_start), onVerify, enabled = !busy, icon = Icons.Rounded.PhoneIphone)
        Spacer(Modifier.height(10.dp))
        Text(stringResource(R.string.verify_methods), style = MaterialTheme.typography.bodySmall, color = C.Caption, modifier = Modifier.align(Alignment.CenterHorizontally))
    }
}

/** 해외 계정: 출생 연도 자기 신고 (본인인증 단계를 대신) */
@Composable
fun AgeDeclareScreen(busy: Boolean, onSubmit: (Int) -> Unit) {
    var year by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize().padding(Gutter)) {
        Spacer(Modifier.height(40.dp))
        IconTile(Icons.Rounded.Cake, 56.dp, C.Red, C.RedTint)
        Spacer(Modifier.height(18.dp))
        Text(stringResource(R.string.age_title), style = MaterialTheme.typography.headlineMedium, color = C.Text)
        Spacer(Modifier.height(8.dp))
        Text(stringResource(R.string.age_desc), style = MaterialTheme.typography.bodyLarge, color = C.Sub)
        Spacer(Modifier.height(20.dp))
        OutlinedTextField(year, { year = it.filter(Char::isDigit).take(4) }, label = { Text(stringResource(R.string.age_year)) }, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number), modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.weight(1f))
        BigButton(stringResource(R.string.age_confirm), { year.toIntOrNull()?.let(onSubmit) }, enabled = !busy && year.length == 4)
    }
}

/** 03 최초 이용 규칙: 기본 미체크, 체크 전에는 시작 버튼 비활성 */
@Composable
fun RulesScreen(busy: Boolean, readOnly: Boolean, onAgree: () -> Unit, onBack: () -> Unit) {
    var checked by remember { mutableStateOf(false) }
    val rules = listOf(
        Triple(Icons.Rounded.ChatBubbleOutline, R.string.rule1_t, R.string.rule1_d),
        Triple(Icons.Rounded.Shield, R.string.rule2_t, R.string.rule2_d),
        Triple(Icons.Rounded.Headphones, R.string.rule3_t, R.string.rule3_d),
        Triple(Icons.Rounded.Block, R.string.rule4_t, R.string.rule4_d),
    )
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(Gutter)) {
            Pill(stringResource(R.string.rules_badge))
            Spacer(Modifier.height(12.dp))
            Text(stringResource(R.string.rules_title), style = MaterialTheme.typography.headlineMedium, color = C.Text)
            Spacer(Modifier.height(6.dp))
            Text(stringResource(R.string.rules_sub), style = MaterialTheme.typography.bodyMedium, color = C.Sub)
            Spacer(Modifier.height(18.dp))
            rules.forEach { (icon, t, d) ->
                Panel(Modifier.fillMaxWidth().padding(bottom = 10.dp)) {
                    Row(Modifier.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                        IconTile(icon, 40.dp, C.Red, C.RedTint)
                        Spacer(Modifier.width(12.dp))
                        Column {
                            Text(stringResource(t), style = MaterialTheme.typography.titleMedium, color = C.Text)
                            Text(stringResource(d), style = MaterialTheme.typography.bodySmall, color = C.Sub)
                        }
                    }
                }
            }
        }
        Column(Modifier.background(C.Deep).padding(Gutter)) {
            if (readOnly) {
                GhostButton(stringResource(R.string.back), onBack)
            } else {
                Row(Modifier.fillMaxWidth().clickable { checked = !checked }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked, { checked = it }, colors = CheckboxDefaults.colors(checkedColor = C.Red, uncheckedColor = C.Caption))
                    Text(stringResource(R.string.rules_check), style = MaterialTheme.typography.bodyMedium, color = C.Text)
                }
                Spacer(Modifier.height(8.dp))
                BigButton(stringResource(R.string.rules_start), onAgree, enabled = checked && !busy)
            }
        }
    }
}
