-- 003: 구경하기 · 이용권 상품 · 구독 · 광고 보상 (핸드오프 명세 2 · 3절)

-- 판매 상품. 가격은 Play Console 이 정한다 (앱은 Google Play 가 준 현지 가격을 보여 준다). 서버는 상품 ID → 지급량만 안다
CREATE TABLE products (
  product_id    text PRIMARY KEY,                 -- Play Console 상품 ID
  kind          text NOT NULL CHECK (kind IN ('call_pack', 'watch_sub')),
  grant_sec     integer,                          -- call_pack: 지급 초
  sort_order    integer NOT NULL DEFAULT 0,
  badge         text,                             -- 'default'(기본 상품) 등. '가장 많이 선택'은 통계 전까지 쓰지 않는다
  active        boolean NOT NULL DEFAULT true,
  CHECK (kind <> 'call_pack' OR grant_sec > 0)
);

INSERT INTO products (product_id, kind, grant_sec, sort_order, badge, active) VALUES
  ('call_10min', 'call_pack', 600, 1, NULL, true),
  ('call_30min', 'call_pack', 1800, 2, 'default', true),
  ('call_60min', 'call_pack', 3600, 3, NULL, true),
  ('call_180min', 'call_pack', 10800, 4, NULL, true),
  ('watch_unlimited_monthly', 'watch_sub', NULL, 10, NULL, true);

-- 무제한 구경권 등 구독 (Google Play 구독 확인 · RTDN 으로 갱신)
CREATE TABLE subscriptions (
  id              bigserial PRIMARY KEY,
  user_id         bigint NOT NULL REFERENCES users(id),
  product_id      text NOT NULL REFERENCES products(product_id),
  platform        text NOT NULL CHECK (platform IN ('google', 'apple')),
  purchase_token  text NOT NULL UNIQUE,
  status          text NOT NULL CHECK (status IN ('active', 'grace', 'on_hold', 'canceled', 'expired', 'revoked')),
  expires_at      timestamptz NOT NULL,
  auto_renewing   boolean NOT NULL DEFAULT true,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX subscriptions_user ON subscriptions (user_id, expires_at);

ALTER TABLE spectate_sessions
  ADD COLUMN public_id   text UNIQUE,
  ADD COLUMN unlimited   boolean NOT NULL DEFAULT false,
  ADD COLUMN end_reason  text;
