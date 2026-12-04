package com.refundplease.app

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import android.graphics.Canvas
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.refundplease.app.net.SceneCard
import com.refundplease.app.net.SceneForRole
import com.refundplease.app.ui.*
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** 화면 동작 확인 + build/screenshots 에 화면 캡처 (Robolectric, 에뮬레이터 없이) */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "ko-rKR-w411dp-h891dp-xxhdpi")
class ScreensTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()

    /** 화면을 띄우고 build/screenshots/<name>.png 로 저장한다 (무한 애니메이션이 있어도 멈추지 않게 시계를 직접 넘긴다) */
    private fun show(name: String, content: @Composable () -> Unit) {
        rule.mainClock.autoAdvance = false
        rule.setContent { RefundTheme(dark = false) { androidx.compose.material3.Surface { content() } } }
        rule.mainClock.advanceTimeBy(1_000)
        val view = rule.activity.window.decorView
        val bmp = Bitmap.createBitmap(view.width, view.height, Bitmap.Config.ARGB_8888)
        view.draw(Canvas(bmp))
        val dir = File("build/screenshots").apply { mkdirs() }
        File(dir, "$name.png").outputStream().use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
        rule.mainClock.autoAdvance = true
    }

    private val customerScene = SceneForRole(1, "local_cafe", "카페", "손님", "카페 직원", "customer", hints = listOf("이 날씨에 누가 뜨거운 걸 마셔요?", "얼음 적게 넣는 대신 우유로 끝까지 채워주세요.", "다른 지점에서는 다 그냥 해주던데요?"))
    private val staffScene = SceneForRole(1, "local_cafe", "카페", "카페 직원", "손님", "staff", openingLine = "안녕하세요, 따뜻한 걸로 드릴까요?")

    @Test
    fun home_aiMenuIsPlaceholderOnly() {
        var fight = 0
        show("1_home") { HomeScreen(600, onFight = { fight++ }, onWatch = {}, onCharge = {}, onSettings = {}) }
        rule.onNodeWithText("직접 싸우기").assertIsDisplayed()
        rule.onNodeWithText("남의 싸움 구경하기").assertIsDisplayed()
        rule.onNodeWithText("추후 추가 예정").assertIsDisplayed()
        rule.onNodeWithText("AI랑 대화하기").performClick()
        rule.onNodeWithText("이 기능은 나중에 추가될 예정이에요.").assertIsDisplayed()
        assertEquals(0, fight)
        rule.onNodeWithText("직접 싸우기").performClick()
        assertEquals(1, fight)
    }

    @Test
    fun sceneList_commonAndLocalSections() {
        val scenes = listOf(
            SceneCard(1, "common_01", "common", "local_cafe", "카페", "손님", "카페 직원"),
            SceneCard(2, "common_02", "common", "fastfood", "치킨집", "손님", "치킨집 직원"),
            SceneCard(16, "ko_01", "ko", "outdoor_grill", "고깃집", "손님", "고깃집 직원"),
            SceneCard(21, "ko_06", "ko", "computer", "PC방", "손님", "PC방 알바생"),
        )
        var picked: SceneCard? = SceneCard(0, "", "", "", "", "", "")
        show("2_scenes") { SceneListScreen(scenes, false, {}, { picked = it }, {}) }
        rule.onNodeWithText("공통 장면").assertIsDisplayed()
        rule.onNodeWithText("현지 장면").assertIsDisplayed()
        rule.onNodeWithText("아무 장면이나").performClick()
        assertEquals(null, picked)
        rule.onNodeWithText("고깃집").performClick()
        assertEquals(16L, picked?.id)
    }

    @Test
    fun waiting() {
        show("3_waiting") { WaitingScreen(SceneCard(1, "c", "common", "local_cafe", "카페", "손님", "카페 직원"), {}) }
        rule.onNodeWithText("기다리는 동안은 통화권이 차감되지 않아요.").assertIsDisplayed()
    }

    @Test
    fun confirm_showsRoles() {
        show("4_confirm") { ConfirmScreen(customerScene, true, System.currentTimeMillis() + 9_000, false, {}, {}) }
        rule.onNodeWithText("손님").assertIsDisplayed()
        rule.onNodeWithText("카페 직원").assertIsDisplayed()
        rule.onNodeWithText("참여").assertIsDisplayed()
    }

    @Test
    fun call_customerSeesHintsOnly() {
        val call = CallUi("c1", customerScene, true, "상황극일 뿐입니다. 통화가 끝날 때는 서로 매너를 지키며 인사해 주세요.", System.currentTimeMillis() - 83_000, 517, listeners = 12)
        show("5_call_customer") { CallScreen(call, 0.6f, {}, {}, {}, {}, {}, {}) }
        rule.onNodeWithText("진상 힌트").assertIsDisplayed()
        rule.onNodeWithText("· 이 날씨에 누가 뜨거운 걸 마셔요?").assertIsDisplayed()
        rule.onNodeWithText("공개 중단").assertIsDisplayed()
        rule.onNodeWithText("첫마디 예시").assertDoesNotExist()
    }

    @Test
    fun call_staffSeesOpeningOnly() {
        val call = CallUi("c1", staffScene, false, "", System.currentTimeMillis() - 5_000, 40, warnSec = 30)
        show("6_call_staff") { CallScreen(call, 0.2f, {}, {}, {}, {}, {}, {}) }
        rule.onNodeWithText("첫마디 예시").assertIsDisplayed()
        rule.onNodeWithText("“안녕하세요, 따뜻한 걸로 드릴까요?”").assertIsDisplayed()
        rule.onNodeWithText("진상 힌트").assertDoesNotExist()
        rule.onNodeWithText("공개 중단").assertDoesNotExist()
        rule.onNodeWithText("통화권이 30초 남았어요").assertIsDisplayed()
    }
}
