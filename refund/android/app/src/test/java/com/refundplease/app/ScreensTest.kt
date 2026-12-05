package com.refundplease.app

import android.graphics.Bitmap
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.*
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import com.refundplease.app.net.*
import com.refundplease.app.ui.*
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** 21개 화면: 동작 확인 + build/screenshots 캡처 (Robolectric, 에뮬레이터 없이) */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "ko-rKR-w393dp-h852dp-xxhdpi")
class ScreensTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    private fun show(name: String, content: @Composable () -> Unit) {
        rule.mainClock.autoAdvance = false
        rule.setContent { RefundTheme { Box(Modifier.fillMaxSize().background(C.Bg)) { content() } } }
        rule.mainClock.advanceTimeBy(1_000)
        val view = rule.activity.window.decorView
        val bmp = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        view.draw(Canvas(bmp))
        val dir = File("build/screenshots").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        rule.mainClock.autoAdvance = true
    }

    private val now get() = System.currentTimeMillis()
    private val cust = SceneForRole(1, "local_cafe", "카페", "손님", "카페 직원", "customer", hints = listOf("이 날씨에 누가 뜨거운 걸 마셔요?", "얼음 적게 넣는 대신 우유로 끝까지 채워주세요.", "다른 지점에서는 다 그냥 해주던데요?"))
    private val staff = SceneForRole(1, "local_cafe", "카페", "카페 직원", "손님", "staff", openingLine = "안녕하세요, 따뜻한 걸로 드릴까요?")
    private fun live(n: Int) = LiveList(n, listOf(
        LiveItem("c1", ListenerScene(1, "local_cafe", "카페", "손님", "카페 직원"), 48, 522),
        LiveItem("c2", ListenerScene(16, "outdoor_grill", "고깃집", "손님", "고깃집 직원"), 36, 377),
        LiveItem("c3", ListenerScene(2, "fastfood", "치킨집", "손님", "치킨집 직원"), 31, 669),
        LiveItem("c4", ListenerScene(21, "computer", "PC방", "손님", "PC방 알바생"), 27, 328),
        LiveItem("c5", ListenerScene(3, "checkroom", "옷가게", "손님", "옷가게 직원"), 24, 231),
        LiveItem("c6", ListenerScene(4, "content_cut", "미용실", "손님", "헤어 디자이너"), 100, 456, full = true),
    ).take(n))
    private val scenes = listOf(
        SceneCard(16, "ko_01", "ko", "outdoor_grill", "고깃집", "손님", "고깃집 직원"),
        SceneCard(17, "ko_02", "ko", "ramen_dining", "중국집", "손님", "중국집 사장님"),
        SceneCard(18, "ko_03", "ko", "directions_car", "대리운전", "고객", "대리 기사"),
        SceneCard(21, "ko_06", "ko", "computer", "PC방", "손님", "PC방 알바생"),
        SceneCard(1, "common_01", "common", "local_cafe", "카페", "손님", "카페 직원"),
        SceneCard(2, "common_02", "common", "fastfood", "치킨집", "손님", "치킨집 직원"),
        SceneCard(5, "common_05", "common", "hotel", "호텔", "투숙객", "프런트 직원"),
        SceneCard(7, "common_07", "common", "local_taxi", "택시", "승객", "택시 기사"),
    )

    @Test fun s01_login() = show("01_login") { LoginScreen(false, {}, {}) }

    @Test fun s02_verifyKr() {
        show("02_verify_kr") { VerifyKrScreen(false) {} }
        rule.onNodeWithText("휴대폰 본인인증 진행하기").assertIsDisplayed()
    }

    @Test fun s03_rules_defaultUnchecked() {
        var agreed = 0
        show("03_rules") { RulesScreen(false, readOnly = false, onAgree = { agreed++ }, onBack = {}) }
        rule.onNodeWithText("동의하고 시작하기").assertIsNotEnabled()
        rule.onNodeWithText("위 규칙을 확인했으며 매너 있게 참여할게요").performClick()
        rule.onNodeWithText("동의하고 시작하기").assertIsEnabled().performClick()
        assertEquals(1, agreed)
    }

    @Test fun s04_home_aiIsPlaceholder() {
        var ai = 0
        var watched: LiveItem? = null
        show("04_home") { HomeScreen(600, 555, false, live(6), "listeners", {}, {}, {}, { watched = it }, { ai++ }, {}) }
        rule.onNodeWithText("추후 추가 예정").assertIsDisplayed()
        rule.onNodeWithText("AI랑 대화").performClick()
        assertEquals(1, ai)
        rule.onNodeWithText("고깃집").performClick()
        assertEquals("c2", watched?.callId)
    }

    @Test fun s05_homeEmpty() {
        var fight = 0
        show("05_home_empty") { HomeScreen(600, 0, false, LiveList(0, emptyList()), "listeners", {}, {}, { fight++ }, {}, {}, {}) }
        rule.onNodeWithText("진행 중인 상황극이 없어요").assertIsDisplayed()
        rule.onNodeWithText("직접 싸우기 시작").performClick()
        assertEquals(1, fight)
    }

    @Test fun s06_matchSetup_randomScene_partnerLanguage() {
        var lang = ""
        var started = 0
        val mode = androidx.compose.runtime.mutableStateOf<String?>(null)
        val consent = androidx.compose.runtime.mutableStateOf(false)
        show("06_match_setup") { MatchSetupScreen("ko", { lang = it }, mode.value, { mode.value = it }, consent.value, { consent.value = it }, { started++ }, {}) }
        rule.onNodeWithText("상황은 매번 무작위로 정해져요.").assertIsDisplayed()
        rule.onNodeWithText("랜덤 상황극 시작").assertIsNotEnabled() // 방식은 기본 선택 없음
        rule.onNodeWithText("비공개 · 격한 감정 표현").performClick()
        assertEquals("private_intense", mode.value)
        rule.onNodeWithText("랜덤 상황극 시작").assertIsNotEnabled() // 동의 체크 전
        rule.onNodeWithText("격한 감정 표현에 동의해요").assertIsDisplayed().performClick()
        assertEquals(true, consent.value)
        rule.onNodeWithText("日本語").performScrollTo().performClick()
        assertEquals("ja", lang)
        rule.onNodeWithText("랜덤 상황극 시작").assertIsEnabled().performClick()
        assertEquals(1, started)
    }

    @Test fun s06b_matchSetup_intenseSelected() = show("06b_match_setup_intense") { MatchSetupScreen("ko", {}, "private_intense", {}, true, {}, {}, {}) }

    @Test fun s07_waiting() = show("07_waiting") { WaitingScreen("ja", now - 7_000, "private_intense") {} }

    @Test fun s08_confirm() {
        show("08_confirm") { ConfirmScreen(cust, "private_intense", now + 5_000, 8_000, false, {}, {}) }
        rule.onNodeWithText("비공개 · 격한 표현").assertIsDisplayed()
        rule.onNodeWithText("참여하기").assertIsDisplayed()
    }

    @Test fun s09_callCustomer() {
        show("09_call_customer") { CallScreen(CallUi("c", cust, true, "", startedAt = now - 83_000, remainingSec = 517, listeners = 48, hintsOpen = true), 0.7f, {}, {}, {}, {}, {}, {}) }
        rule.onNodeWithText("진상 힌트").assertIsDisplayed()
        rule.onNodeWithText("공개 중단").assertIsDisplayed()
        rule.onNodeWithText("첫마디 예시").assertDoesNotExist()
    }

    @Test fun s10_callStaff_canAlsoStopPublic() {
        show("10_call_staff") { CallScreen(CallUi("c", staff, true, "", startedAt = now - 45_000, remainingSec = 30, listeners = 48, hintsOpen = true, warnSec = 30), 0.4f, {}, {}, {}, {}, {}, {}) }
        rule.onNodeWithText("첫마디 예시").assertIsDisplayed()
        rule.onNodeWithText("진상 힌트").assertDoesNotExist()
        rule.onNodeWithText("공개 중단").assertIsDisplayed()
    }

    @Test fun s11_ended_reportAndBlockSeparate() {
        var report = 0
        var block = 0
        var rated: Pair<Int, Int>? = null
        var rematch = 0
        show("11_ended") { EndedScreen(CallSummary("c", cust, 222, 378), false, Rematch.None, { a, f -> rated = a to f }, { rematch++ }, {}, {}, { report++ }, { block++ }) }
        rule.onNodeWithText("평가 보내기").assertIsNotEnabled()
        rule.onNodeWithContentDescription("연기 점수 4").performClick()
        rule.onNodeWithContentDescription("재미 점수 5").performClick()
        rule.onNodeWithText("평가 보내기").performClick()
        assertEquals(4 to 5, rated)
        rule.onNodeWithText("반대 역할로 한 번 더").performClick()
        assertEquals(1, rematch)
        rule.onNodeWithText("신고하기").performScrollTo().performClick()
        rule.onNodeWithText("이 사용자 차단").performScrollTo().performClick()
        assertEquals(1, report)
        assertEquals(1, block)
    }

    @Test fun s11b_ended_partnerWantsRematch() {
        show("11b_ended_rematch_requested") { EndedScreen(CallSummary("c", cust, 222, 378), true, Rematch.Requested, { _, _ -> }, {}, {}, {}, {}, {}) }
        rule.onNodeWithText("상대가 반대 역할로 한 번 더 하고 싶어 해요!").assertIsDisplayed()
        rule.onNodeWithText("평가를 보냈어요.").assertIsDisplayed()
    }

    @Test fun s12_spectate() {
        val w = WatchUi("s", "c1", ListenerScene(1, "local_cafe", "카페", "손님", "바리스타"), 48, 522, now, 555, false, mapOf("a" to "customer", "b" to "staff"))
        show("12_spectate") { SpectateScreen(w, "customer", mapOf("customer" to 0.7f), {}, {}, {}, {}, {}, {}) }
        rule.onNodeWithText("말하는 중").assertIsDisplayed()
        rule.onNodeWithText("다음 방").assertIsDisplayed()
    }

    @Test fun s13_watchAd() = show("13_watch_ad") { WatchAdScreen(0, "₩2,900", {}, {}, {}) }
    @Test fun s14_watchPass() = show("14_watch_pass") { WatchPassScreen("₩2,900", {}, {}) }

    @Test fun s15_charge_confirmedPrices() {
        val products = listOf(Product("call_10min", "call_pack", 600), Product("call_60min", "call_pack", 3600), Product("watch_unlimited_monthly", "watch_sub"))
        show("15_charge") { ChargeScreen(600, 555, false, products, {}, {}, {}) }
        rule.onAllNodesWithText("가장 많이 선택").assertCountEquals(0)
        rule.onNodeWithText("10분 · ₩1,000 충전하기").assertIsDisplayed()
        rule.onNodeWithText("₩5,500").assertIsDisplayed()
    }

    @Test fun s16_settings() {
        var lang = 0
        show("16_settings") { SettingsScreen("회원1234", true, "ko", 600, false, RatingSummary(3, 4.3, 4.7), 2, {}, { lang++ }, {}, {}, {}, {}, {}, {}) }
        rule.onNodeWithText("연기 ★4.3 · 재미 ★4.7").assertIsDisplayed()
        rule.onNodeWithText("대화 언어").performClick()
        assertEquals(1, lang)
    }

    @Test fun s17_reportCall() {
        var sent: Pair<String, Boolean>? = null
        show("17_report_call") { Box(Modifier.fillMaxSize()) { EndedScreen(CallSummary("c", cust, 222, 378), false, Rematch.None, { _, _ -> }, {}, {}, {}, {}, {}); ReportCallSheet({ r, b -> sent = r to b }, {}) } }
        rule.onNodeWithText("협박 · 공포감 조성").performClick()
        rule.onNodeWithText("신고 및 차단").performClick()
        assertEquals("threat" to true, sent)
    }

    @Test fun s18_reportSpectate_targetRequired() {
        var sent: Pair<String, String>? = null
        show("18_report_spectate") { ReportSpectateSheet(ListenerScene(1, "local_cafe", "카페", "손님", "바리스타"), { t, r -> sent = t to r }, {}) }
        rule.onNodeWithText("신고하기").assertIsNotEnabled()
        rule.onNodeWithText("바리스타").performClick()
        rule.onNodeWithText("신고하기").assertIsEnabled().performClick()
        assertEquals("staff" to "abuse", sent)
    }

    @Test fun s19_blockOnly() {
        var blocked = 0
        show("19_block_only") { Box(Modifier.fillMaxSize()) { EndedScreen(CallSummary("c", cust, 222, 378), false, Rematch.None, { _, _ -> }, {}, {}, {}, {}, {}); BlockOnlySheet({ blocked++ }, {}) } }
        rule.onNodeWithText("차단하기").performClick()
        assertEquals(1, blocked)
    }

    @Test fun s20_outOfBalance() = show("20_out_of_balance") { OutOfBalanceScreen({}, {}, {}) }

    @Test fun s21_reconnect() = show("21_reconnect") { Box(Modifier.fillMaxSize()) { CallScreen(CallUi("c", cust, false, "", mode = "private_intense", startedAt = now - 83_000, remainingSec = 517), 0f, {}, {}, {}, {}, {}, {}); ReconnectOverlay(now, {}, {}) } }

    @Test fun modeHasNoDefault() { assertEquals(null, UiState().mode); assertFalse(UiState().intenseConsent) }
}
