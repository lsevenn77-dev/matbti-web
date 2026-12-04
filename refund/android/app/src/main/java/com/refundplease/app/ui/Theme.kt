package com.refundplease.app.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/** 핸드오프 명세 1절: 다크 차콜 고정 컬러 토큰 */
object C {
    val Bg = Color(0xFF111217)
    val Card = Color(0xFF1D1E27)
    val Deep = Color(0xFF16171F)
    val Border = Color.White.copy(alpha = 0.068f)
    /** 싸우기 · 진상 */
    val Red = Color(0xFFFF4D52)
    /** 구경 · 응대 */
    val Purple = Color(0xFF8274DF)
    val Text = Color(0xFFF2F2F5)
    /** 역할 · 보조 */
    val Sub = Color(0xFFA7AAB9)
    /** 시간 · 캡션 */
    val Caption = Color(0xFF828596)
    val RedTint = Red.copy(alpha = 0.14f)
    val PurpleTint = Purple.copy(alpha = 0.16f)
}

/** 시간 · 숫자는 고정폭 숫자(tnum) */
val Tnum = TextStyle(fontFeatureSettings = "tnum")

private val Scheme = darkColorScheme(
    primary = C.Red,
    onPrimary = Color.White,
    secondary = C.Purple,
    onSecondary = Color.White,
    background = C.Bg,
    onBackground = C.Text,
    surface = C.Card,
    onSurface = C.Text,
    surfaceVariant = C.Deep,
    onSurfaceVariant = C.Sub,
    outline = C.Border,
    error = C.Red,
)

private val Type = Typography(
    displaySmall = TextStyle(fontSize = 30.sp, lineHeight = 34.sp, fontWeight = FontWeight.Black, letterSpacing = (-0.5).sp),
    headlineMedium = TextStyle(fontSize = 26.sp, lineHeight = 33.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = (-0.3).sp),
    headlineSmall = TextStyle(fontSize = 22.sp, lineHeight = 28.sp, fontWeight = FontWeight.ExtraBold),
    titleLarge = TextStyle(fontSize = 19.sp, lineHeight = 25.sp, fontWeight = FontWeight.Bold),
    titleMedium = TextStyle(fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.Bold),
    titleSmall = TextStyle(fontSize = 14.sp, lineHeight = 19.sp, fontWeight = FontWeight.Bold),
    bodyLarge = TextStyle(fontSize = 15.sp, lineHeight = 22.sp),
    bodyMedium = TextStyle(fontSize = 13.sp, lineHeight = 19.sp),
    bodySmall = TextStyle(fontSize = 12.sp, lineHeight = 17.sp),
    labelLarge = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Bold),
    labelMedium = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Bold),
)

@Composable
fun RefundTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = Scheme, typography = Type, content = content)
}
