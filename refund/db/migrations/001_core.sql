-- 001: 회원 · 설정 · 지갑 · 통화 (설계서 8절 중 1~2주차 범위)
-- 시간 단위는 모두 초, 금액은 통화별 최소 단위의 100만분의 1(micros)로 저장한다.

CREATE TABLE users (
  id            bigserial PRIMARY KEY,
  public_id     text NOT NULL UNIQUE,              -- 앱에 노출하는 ID
  nickname      text NOT NULL,
  country       text NOT NULL,                     -- ISO 3166-1 alpha-2
  language      text NOT NULL,                     -- 매칭 언어 (ko, en, ja, es, pt)
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'banned', 'deleted')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  deleted_at    timestamptz
);

CREATE TABLE app_config (
  key           text PRIMARY KEY,
  value         jsonb NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now(),
  updated_by    bigint
);

-- 지갑: CALL(직접 싸우기)과 WATCH(구경하기)는 따로 둔다
CREATE TABLE wallets (
  user_id       bigint NOT NULL REFERENCES users(id),
  kind          text NOT NULL CHECK (kind IN ('CALL', 'WATCH')),
  debt_sec      integer NOT NULL DEFAULT 0 CHECK (debt_sec >= 0), -- 이미 쓴 통화권이 스토어 환불되면 생기는 빚. 잔액 = lot 합계 - 빚
  PRIMARY KEY (user_id, kind)
);

-- 지급 단위. 차감은 무료 먼저, 그다음 오래된 유료 순
CREATE TABLE wallet_lots (
  id              bigserial PRIMARY KEY,
  user_id         bigint NOT NULL REFERENCES users(id),
  kind            text NOT NULL CHECK (kind IN ('CALL', 'WATCH')),
  source          text NOT NULL CHECK (source IN ('free', 'ad', 'purchase', 'subscription', 'admin')),
  paid            boolean NOT NULL,
  granted_sec     integer NOT NULL CHECK (granted_sec > 0),
  remaining_sec   integer NOT NULL CHECK (remaining_sec >= 0),
  price_micros    bigint,                           -- 유료 지급의 결제 금액 (제재 환불 계산용)
  currency        text,
  purchase_id     bigint,
  expires_at      timestamptz,
  revoked_at      timestamptz,                      -- 스토어 환불 · 제재 환불로 회수
  created_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (remaining_sec <= granted_sec),
  CHECK (NOT paid OR (price_micros IS NOT NULL AND currency IS NOT NULL))
);
CREATE INDEX wallet_lots_spend ON wallet_lots (user_id, kind, paid, created_at) WHERE remaining_sec > 0 AND revoked_at IS NULL;

-- 추가만 하는 원장. idem_key 가 같으면 두 번 기록되지 않는다
CREATE TABLE wallet_ledger (
  id            bigserial PRIMARY KEY,
  user_id       bigint NOT NULL REFERENCES users(id),
  kind          text NOT NULL CHECK (kind IN ('CALL', 'WATCH')),
  delta_sec     integer NOT NULL,
  reason        text NOT NULL,                     -- grant, call, spectate, store_refund, sanction_refund, admin
  ref_type      text,
  ref_id        text,
  lot_id        bigint REFERENCES wallet_lots(id),
  idem_key      text NOT NULL,
  balance_after integer NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (idem_key, lot_id)
);
CREATE UNIQUE INDEX wallet_ledger_idem ON wallet_ledger (idem_key) WHERE lot_id IS NULL;
CREATE INDEX wallet_ledger_user ON wallet_ledger (user_id, created_at);

-- 한 번의 차감 요청 (lot 여러 개에 걸칠 수 있어 요청 단위 멱등을 따로 둔다)
CREATE TABLE wallet_ops (
  idem_key      text PRIMARY KEY,
  user_id       bigint NOT NULL REFERENCES users(id),
  kind          text NOT NULL,
  delta_sec     integer NOT NULL,
  applied_sec   integer NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE calls (
  id              bigserial PRIMARY KEY,
  public_id       text NOT NULL UNIQUE,
  scene_id        bigint,
  language        text NOT NULL,
  status          text NOT NULL DEFAULT 'confirming' CHECK (status IN ('confirming', 'live', 'ended')),
  is_public       boolean NOT NULL DEFAULT false,
  started_at      timestamptz,                     -- 둘 다 연결된 첫 시각
  ended_at        timestamptz,
  end_reason      text,                            -- hangup, balance, disconnect, report, admin, confirm_timeout
  moderation_policy_ids bigint[] NOT NULL DEFAULT '{}',
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE call_participants (
  call_id         bigint NOT NULL REFERENCES calls(id),
  user_id         bigint NOT NULL REFERENCES users(id),
  role            text NOT NULL,                   -- 장면의 역할 customer(진상) · staff(응대)
  billed_sec      integer NOT NULL DEFAULT 0,      -- 지금까지 지갑에서 실제로 뺀 초
  settled         boolean NOT NULL DEFAULT false,
  PRIMARY KEY (call_id, user_id)
);

CREATE TABLE IF NOT EXISTS schema_migrations (
  name        text PRIMARY KEY,
  applied_at  timestamptz NOT NULL DEFAULT now()
);
