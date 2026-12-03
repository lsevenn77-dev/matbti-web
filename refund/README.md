# 환불해주세요! (I WANT A REFUND!) — 백엔드

설계서: https://claude.ai/artifact/7B8m4H8DNKfbhuLqm4tq1y

> 이 폴더는 맛BTI 저장소 안에 임시로 둔 독립 프로젝트다(나솔너솔과 같은 방식). 루트 Next.js 앱과 코드·의존성을 공유하지 않는다.
> 별도 저장소로 옮길 때는 이 폴더를 그대로 옮기면 된다.

Node.js 22.18 이상은 TypeScript 를 빌드 없이 바로 실행한다(타입만 지우는 문법만 사용).

## 실행

```bash
cd refund
npm install
# PostgreSQL 16: refund / refund_test 데이터베이스
npm run migrate      # DATABASE_URL (기본 postgres://refund:refund@localhost:5432/refund)
npm test             # TEST_DATABASE_URL (기본 .../refund_test). DB 가 없으면 DB 테스트는 건너뛴다
npm run typecheck
```

## 진행 상황

| 주차 | 범위 | 상태 |
|---|---|---|
| 1 | DB 스키마(회원 · 설정 · 지갑 · 통화), 지갑, 초 단위 차감 엔진, 정산, 통화 음성 권한 | 완료 |
| 1~2 | Cloudflare Realtime 실제 연결 시험 (요금 · 동시 세션 한도 확인 포함) | 다음 |
| 2~3 | HTTP/WebSocket 서버, 로그인, 매칭 대기열(Redis) | 예정 |

## 구조

| 파일 | 역할 |
|---|---|
| `db/migrations/001_core.sql` | users, app_config, wallets, wallet_lots, wallet_ledger, wallet_ops, calls, call_participants |
| `src/wallet/wallet.ts` | 지급 · 차감(무료 먼저, 그다음 오래된 유료) · 멱등 키 · 스토어 환불 시 빚 · 영구 제한 환불 계산과 회수 |
| `src/billing/lease.ts` | 통화 시간 엔진. heartbeat 마다 15초 리스, 두 사람 모두 연결된 시간만 누적, 잔액 소진 · 끊김 · 연결 시간 초과 시 서버가 종료, 30초마다 누적 정산 |
| `src/billing/settle.ts` | 엔진의 정산 이벤트를 지갑과 `call_participants.billed_sec` 에 한 트랜잭션으로 반영. 재시작 뒤 고아 통화 정리 |
| `src/voice/realtime-voice.js` | 나솔너솔의 Cloudflare SFU 연동을 그대로 가져옴 |
| `src/voice/call-perms.ts` | 통화 한 건의 음성 권한(참여자 서로 듣기, 공개면 청취자 듣기만). 비공개 전환 시 청취자 구독만 닫힌다 |

## 차감이 정확한 이유

- 시간은 서버 시계로만 잰다. 앱은 5초마다 heartbeat 만 보내고, 서버는 그때마다 15초 리스를 준다.
- 두 사람 모두 리스 안에 있는 시간만 쌓는다. 한쪽 리스가 끝난 시점부터 돌아올 때까지는 차감하지 않는다.
- 리스는 남은 잔액보다 길게 주지 않는다. 먼저 바닥나는 사람 잔액에 닿으면 서버가 끝낸다.
- 정산은 '누적 초'를 멱등 키(`call:{id}:{user}:upto:{초}`)로 쓰므로 같은 이벤트가 여러 번 와도 한 번만 빠진다.
- 서버가 죽으면 마지막 정산(30초 간격) 이후 시간은 차감하지 않는다. 회원에게 유리한 쪽으로만 잃는다.
