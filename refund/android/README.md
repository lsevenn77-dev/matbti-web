# 환불해주세요! — Android 앱

Kotlin + Jetpack Compose. 서버는 `../` (refund 백엔드). UI 는 UI 시나리오 지시서 3절 기준(이미지 없이 아이콘 · 글자).

## 빌드 · 테스트

```bash
# JDK 17 이상, Android SDK (platforms;android-35, build-tools;35.0.0). local.properties 에 sdk.dir
./gradlew :app:assembleDebug                 # app/build/outputs/apk/debug/app-debug.apk
./gradlew :app:testDebugUnitTest             # 화면 테스트(Robolectric) + 통신 테스트, 캡처는 app/build/screenshots
REFUND_API=http://127.0.0.1:8080 ./gradlew :app:testDebugUnitTest --tests '*ServerFlowTest'   # 실제 서버로 매칭~종료
./gradlew :app:assembleDebug -PapiBase=https://개발서버주소   # 서버 주소 바꾸기 (기본: 에뮬레이터용 10.0.2.2:8080)
```

## 지금 되는 것

- 메인: 로고, 남은 통화시간, 충전하기(자리), 직접 싸우기, 남의 싸움 구경하기(자리), AI랑 대화하기(추후 추가 예정 · 눌러도 안내만, 네트워크 호출 없음), 설정(자리)
- 장면 고르기(공통 / 현지 구분, 아무 장면, 공개 동의) → 대기 → 매칭 확인(내 역할 · 상대 역할, 10초) → 통화(경과 · 남은 시간, 진상 힌트 또는 첫마디 접기/펼치기, 음소거 · 스피커 · 신고 · 공개 중단 · 종료) → 종료
- 통화 중 5초마다 heartbeat, 서버가 준 남은 시간 · 잔액 경고 표시
- 로그인은 개발용(대화 언어만 고르면 통화권 10분이 있는 계정 생성)

## 아직 안 된 것

- 실제 음성(Cloudflare Realtime WebRTC) — Cloudflare 키 필요. 파형 · 음소거 · 스피커는 화면만
- 구경하기(서버 5차), 인앱 결제(4차), Google · Kakao 로그인 · 본인인증 화면, 설정 화면
- 실제 기기 · 에뮬레이터 확인 (이 개발 환경에는 에뮬레이터가 없다)

## 화면 캡처

| 메인 | 장면 | 대기 | 매칭 확인 | 통화(진상) | 통화(응대) |
|---|---|---|---|---|---|
| ![](docs/screenshots/1_home.png) | ![](docs/screenshots/2_scenes.png) | ![](docs/screenshots/3_waiting.png) | ![](docs/screenshots/4_confirm.png) | ![](docs/screenshots/5_call_customer.png) | ![](docs/screenshots/6_call_staff.png) |
