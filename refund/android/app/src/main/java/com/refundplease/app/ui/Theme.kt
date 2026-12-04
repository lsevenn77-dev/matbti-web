package com.refundplease.app.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

// 밝고 위트 있는 색: 따지는 빨강(primary) + 영수증 노랑(secondary). 이미지 없이 글자와 아이콘으로만 꾸민다
private val Light = lightColorScheme(
    primary = Color(0xFFE5482F),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFFFDAD2),
    onPrimaryContainer = Color(0xFF3B0900),
    secondary = Color(0xFFF2B705),
    onSecondary = Color(0xFF231A00),
    secondaryContainer = Color(0xFFFFF0C2),
    onSecondaryContainer = Color(0xFF3A2C00),
    background = Color(0xFFFFFBF5),
    onBackground = Color(0xFF1F1B16),
    surface = Color(0xFFFFFBF5),
    onSurface = Color(0xFF1F1B16),
    surfaceVariant = Color(0xFFF3E9DC),
    onSurfaceVariant = Color(0xFF52463A),
    outline = Color(0xFF85766A),
)

private val Dark = darkColorScheme(
    primary = Color(0xFFFF8A70),
    onPrimary = Color(0xFF5F1500),
    primaryContainer = Color(0xFF86230C),
    onPrimaryContainer = Color(0xFFFFDAD2),
    secondary = Color(0xFFF7C948),
    onSecondary = Color(0xFF3D2E00),
    secondaryContainer = Color(0xFF574400),
    onSecondaryContainer = Color(0xFFFFE08A),
    background = Color(0xFF17130F),
    onBackground = Color(0xFFEDE0D4),
    surface = Color(0xFF17130F),
    onSurface = Color(0xFFEDE0D4),
    surfaceVariant = Color(0xFF2B241D),
    onSurfaceVariant = Color(0xFFD7C3B3),
    outline = Color(0xFFA08D7E),
)

private val Type = Typography(
    displaySmall = TextStyle(fontSize = 34.sp, fontWeight = FontWeight.Black, letterSpacing = (-0.5).sp),
    headlineSmall = TextStyle(fontSize = 24.sp, fontWeight = FontWeight.ExtraBold),
    titleLarge = TextStyle(fontSize = 22.sp, fontWeight = FontWeight.Bold),
    titleMedium = TextStyle(fontSize = 17.sp, fontWeight = FontWeight.Bold),
    bodyLarge = TextStyle(fontSize = 16.sp, lineHeight = 23.sp),
    bodyMedium = TextStyle(fontSize = 14.sp, lineHeight = 20.sp),
    labelLarge = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Bold),
)

@Composable
fun RefundTheme(dark: Boolean = isSystemInDarkTheme(), content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (dark) Dark else Light, typography = Type, content = content)
}
