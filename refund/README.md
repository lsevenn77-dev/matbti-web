# 환불해주세요! (I WANT A REFUND!) — 백엔드

설계서: https://claude.ai/artifact/7B8m4H8DNKfbhuLqm4tq1y

> 이 폴더는 맛BTI 저장소 안에 임시로 둔 독립 프로젝트다(나솔너솔과 같은 방식). 루트 Next.js 앱과 코드·의존성을 공유하지 않는다.
> 별도 저장소로 옮길 때는 이 폴더를 그대로 옮기면 된다.

Node.js 22.18 이상은 TypeScript 를 빌드 없이 바로 실행한다(타입만 지우는 문법만 사용).

## 실행

```bash
cd refund
npm install
# PostgreSQL 16 (refund / refund_test 데이터베이스), Redis 7
npm run migrate      # DATABASE_URL (기본 postgres://refund:refund@localhost:5432/refund)
AUTH_SECRET=$(openssl rand -hex 32) DEV_AUTH=1 npm start   # http://localhost:8080
npm test             # TEST_DATABASE_URL, TEST_REDIS_URL. DB · Redis 가 없으면 그 테스트는 건너뛴다
npm run typecheck
```

환경변수 설명은 `src/index.ts` 맨 위에 있다. Cloudflare 키가 없으면 음성만 꺼지고 나머지(매칭 · 차감)는 동작한다.

## 진행 상황

| 주차 | 범위 | 상태 |
|---|---|---|
| 1 | DB 스키마(회원 · 설정 · 지갑 · 통화), 지갑, 초 단위 차감 엔진, 정산, 통화 음성 권한 | 완료 |
| 2~3 | HTTP/WebSocket 서버, 개발용 로그인, 매칭 대기열(Redis), 매칭 → 확인 → 통화 → 정산 연결 | 완료 |
| 1~2 | Cloudflare Realtime 실제 연결 시험 (요금 · 동시 세션 한도 확인 포함) | Cloudflare 키 대기 |
| 3~4 | Apple · Google · Kakao 로그인, 성인 확인(국내 본인인증 · 해외 자기 신고), 이용 규칙 동의, 장면 50종, 신고 · 차단 · 자동 비공개 | 완료 (본인인증 업체 연동 제외) |
| 4 | UI 시나리오 지시서 반영: 장면 65개 · 역할별 힌트/첫 대사 · iOS 는 이용자 통화 차단(`user_call_platforms`) | 완료 |
| 5~ | Android 앱 (`android/`), 본인인증 업체(NHN KCP 예정) 연동 | 진행 중 |

## 구조

| 파일 | 역할 |
|---|---|
| `db/migrations/001_core.sql` | users, app_config, wallets, wallet_lots, wallet_ledger, wallet_ops, calls, call_participants |
| `src/wallet/wallet.ts` | 지급 · 차감(무료 먼저, 그다음 오래된 유료) · 멱등 키 · 스토어 환불 시 빚 · 영구 제한 환불 계산과 회수 |
| `src/billing/lease.ts` | 통화 시간 엔진. heartbeat 마다 15초 리스, 두 사람 모두 연결된 시간만 누적, 잔액 소진 · 끊김 · 연결 시간 초과 시 서버가 종료, 30초마다 누적 정산 |
| `src/billing/settle.ts` | 엔진의 정산 이벤트를 지갑과 `call_participants.billed_sec` 에 한 트랜잭션으로 반영. 재시작 뒤 고아 통화 정리 |
| `src/voice/realtime-voice.js` | 나솔너솔의 Cloudflare SFU 연동을 그대로 가져옴 |
| `src/match/matcher.ts` | 언어별 대기열. 장면 맞추기, 처음 3초 같은 지역 우선, 차단 · 최근 만남 제외. 찾기와 빼기를 Lua 한 번으로 |
| `src/calls/call-service.ts` | 매칭 → 참여 확인(거절 · 시간 초과 시 남은 사람은 원래 순서로 대기열 복귀) → 차감 엔진 → 정산 → 음성 권한 |
| `src/http/server.ts` | REST API(설계서 9절 중 인증 · 회원 · 설정 · 매칭 · 통화)와 WebSocket(heartbeat · 음성 SDP · 알림) |
| `src/auth/tokens.ts` | HMAC 서명 액세스 토큰 |
| `src/auth/providers.ts` | Apple · Google ID 토큰 서명 검증(JWKS), Kakao 액세스 토큰 확인 |
| `src/auth/auth-service.ts` | 로그인(처음이면 가입), 리프레시 토큰 교체 |
| `src/auth/adult.ts` | 국내 본인인증(CI 해시로 중복 · 재가입 차단, 무료 통화권 10분 CI 당 한 번), 해외 출생 연도 신고, 규칙 동의. 업체는 `IdentityVerifier` 로 연결 |
| `src/scenes/scenes.ts` · `db/seed/scenes.json` | 장면 65개(공통 15 + 언어권 특화 10 × 5). 언어마다 25개가 보인다. 진상 역할은 힌트 3개(4개 이상이면 무작위 3개), 응대 역할은 첫 대사만 받는다. 이미지 없이 아이콘 이름으로 |
| `scripts/build-scenes.ts` | 기획 원문(`db/seed/source/scenarios_65.md`)과 공통 번역(`db/seed/common_i18n.json`)으로 `scenes.json` 을 만든다 |
| `src/safety/safety.ts` | 신고(공개 방송 자동 비공개, 긴급 사유 알림, 신고자 가중치), 차단(매칭 제외 · 통화 종료) |
| `src/config/app-config.ts` | 운영 값 기본값과 DB(app_config) 덮어쓰기. 앱에 보여도 되는 값만 공개 |
| `src/voice/call-perms.ts` | 통화 한 건의 음성 권한(참여자 서로 듣기, 공개면 청취자 듣기만). 비공개 전환 시 청취자 구독만 닫힌다 |

## 차감이 정확한 이유

- 시간은 서버 시계로만 잰다. 앱은 5초마다 heartbeat 만 보내고, 서버는 그때마다 15초 리스를 준다.
- 두 사람 모두 리스 안에 있는 시간만 쌓는다. 한쪽 리스가 끝난 시점부터 돌아올 때까지는 차감하지 않는다.
- 리스는 남은 잔액보다 길게 주지 않는다. 먼저 바닥나는 사람 잔액에 닿으면 서버가 끝낸다.
- 정산은 '누적 초'를 멱등 키(`call:{id}:{user}:upto:{초}`)로 쓰므로 같은 이벤트가 여러 번 와도 한 번만 빠진다.
- 서버가 죽으면 마지막 정산(30초 간격) 이후 시간은 차감하지 않는다. 회원에게 유리한 쪽으로만 잃는다.

## 아직 한 서버 기준인 것

통화 상태(차감 엔진 · 확인 대기)는 서버 메모리에 있다. 돈은 30초마다 DB 에 남기므로 서버가 죽어도 더 빠지지 않는다.
서버를 여러 대로 늘릴 때 통화 상태를 Redis 로 옮긴다(설계서 4절). 매칭 대기열은 이미 Redis 라 여러 대에서도 맞다.
