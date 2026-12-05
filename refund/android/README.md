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

## 지금 되는 것 (핸드오프 명세 21개 화면)

디자인: 다크 차콜 고정(명세 1절 컬러 토큰), 메인 벤토 3종만 3D 그림(`res/drawable-nodpi`), 나머지는 벡터 아이콘, 시간 · 숫자는 고정폭 숫자.

| 번호 | 화면 | 상태 |
|---|---|---|
| 01 | 로그인 (카카오 / Google) | 화면만. 버튼은 "준비 중" 안내. 디버그 빌드는 로고를 누르면 개발용 로그인 |
| 02 | 본인인증 (국내) | 화면 · 흐름 완료. 본인확인 업체 연동 전이라 "준비 중" 안내 |
| 03 | 최초 이용 규칙 | 완료. 기본 미체크, 체크 전 시작 버튼 비활성, 서버에 버전 저장 |
| 04 · 05 | 메인 · 진행 중 없음 | 완료. 실제 목록(5초마다 새로고침), 청취자순/최신순, 남은 구경시간, AI 비활성 |
| 06 · 07 · 08 | 장면 · 대기 · 매칭 확인 | 완료. 구경 허용 기본 꺼짐, 공개 여부는 서버 값 |
| 09 · 10 | 통화 진상 · 응대 | 완료(음성 제외). 양쪽 모두 공개 중단 |
| 11 | 통화 종료 | 완료. 신고하기 / 이 사용자 차단 분리 |
| 12 | 구경 | 완료(음성 제외). 입장 게이트, 남은 구경시간, 다음 방, 관전자 신고 |
| 13 · 14 · 15 | 광고 구경권 · 무제한 구경권 · 충전 | 화면 완료. 광고(AdMob) · 결제(Play Billing) 연동 전이라 "준비 중" 안내 |
| 16 | 설정 | 완료 (차단 관리, 규칙 다시 보기, 로그아웃, 탈퇴) |
| 17 · 18 · 19 | 신고 · 관전자 신고 · 단독 차단 | 완료 |
| 20 · 21 | 통화권 소진 · 연결 끊김 | 완료 |

## 아직 안 된 것

- 실제 음성(Cloudflare Realtime WebRTC): 파형 · 음소거 · 스피커 · 말하는 사람 강조는 화면만
- 카카오 · Google 로그인, 본인인증(NHN KCP 예정), AdMob 보상형 광고, Play Billing 결제 · 구독
- 화면 글자: 한국어 · 영어만. 일본어 · 스페인어 · 포르투갈어는 다음 단계(그전까지 영어로 보인다)
- 가격: 확정 가격(10분 ₩1,000 · 60분 ₩5,500 · 무제한 구경권 월 ₩2,900)을 원화로 표시. 결제 연동 뒤 Google Play 현지 가격으로 바꾼다

## 화면 캡처

`docs/screenshots/` (Robolectric 으로 실제 코드를 그린 것, 393×852dp)
