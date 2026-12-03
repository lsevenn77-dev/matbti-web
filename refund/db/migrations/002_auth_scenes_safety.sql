-- 002: 로그인 · 성인 확인 · 장면 · 신고 · 차단 (설계서 8절)

ALTER TABLE users
  ADD COLUMN adult_verified_at timestamptz,
  ADD COLUMN adult_method      text CHECK (adult_method IN ('kr_identity', 'self_declared')),
  ADD COLUMN rules_version     integer,
  ADD COLUMN rules_agreed_at   timestamptz;

-- 소셜 로그인 계정 (Apple · Google · Kakao). 한 회원에 여러 개 연결 가능
CREATE TABLE auth_identities (
  provider      text NOT NULL CHECK (provider IN ('apple', 'google', 'kakao', 'dev')),
  subject       text NOT NULL,                    -- 제공자가 준 고유 ID
  user_id       bigint NOT NULL REFERENCES users(id),
  email         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, subject)
);
CREATE INDEX auth_identities_user ON auth_identities (user_id);

CREATE TABLE refresh_tokens (
  token_hash    text PRIMARY KEY,                 -- SHA-256 (원문은 저장하지 않는다)
  user_id       bigint NOT NULL REFERENCES users(id),
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user ON refresh_tokens (user_id);

-- 본인인증 CI 해시 · 기기 식별값. 탈퇴 후에도 남겨 무료 통화권 중복 수령과 제재 회피를 막는다
CREATE TABLE identity_marks (
  kind          text NOT NULL CHECK (kind IN ('ci', 'device')),
  mark_hash     text NOT NULL,                    -- HMAC-SHA256(서버 키, 원래 값)
  user_id       bigint NOT NULL REFERENCES users(id),
  free_granted  boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, mark_hash)
);
CREATE INDEX identity_marks_user ON identity_marks (user_id);

-- 장면 (어드민에서 추가 · 수정 · 비활성화)
CREATE TABLE scenes (
  id            bigserial PRIMARY KEY,
  code          text NOT NULL UNIQUE,             -- scene_01 … (이미지 파일 이름)
  sort_order    integer NOT NULL DEFAULT 0,
  active        boolean NOT NULL DEFAULT true,
  image_version integer NOT NULL DEFAULT 1,       -- 이미지를 바꾸면 올려 캐시를 깬다
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE scene_translations (
  scene_id      bigint NOT NULL REFERENCES scenes(id),
  locale        text NOT NULL,
  place_name    text NOT NULL,
  role_a        text NOT NULL,
  role_b        text NOT NULL,
  situation     text NOT NULL,
  PRIMARY KEY (scene_id, locale)
);

ALTER TABLE calls ADD CONSTRAINT calls_scene_fk FOREIGN KEY (scene_id) REFERENCES scenes(id);
ALTER TABLE call_participants ADD CONSTRAINT call_participants_role CHECK (role IN ('A', 'B'));

-- 청취자 (공개 방송 구경). 구경 시간 차감은 5차에서
CREATE TABLE spectate_sessions (
  id            bigserial PRIMARY KEY,
  call_id       bigint NOT NULL REFERENCES calls(id),
  user_id       bigint NOT NULL REFERENCES users(id),
  started_at    timestamptz NOT NULL DEFAULT now(),
  ended_at      timestamptz,
  billed_sec    integer NOT NULL DEFAULT 0
);

CREATE TABLE reports (
  id              bigserial PRIMARY KEY,
  call_id         bigint NOT NULL REFERENCES calls(id),
  reporter_id     bigint NOT NULL REFERENCES users(id),
  target_id       bigint NOT NULL REFERENCES users(id),
  reporter_role   text NOT NULL CHECK (reporter_role IN ('participant', 'listener')),
  reason          text NOT NULL,                  -- abuse, sexual, threat, discrimination, personal_info, spam, minor, other
  detail          text,
  reporter_weight numeric(3,2) NOT NULL DEFAULT 1.0,
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'triaged', 'closed')),
  verdict         text CHECK (verdict IN ('violation', 'dismissed', 'false')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (call_id, reporter_id, target_id)
);
CREATE INDEX reports_open ON reports (status, created_at);
CREATE INDEX reports_target ON reports (target_id, created_at);

CREATE TABLE blocks (
  blocker_id    bigint NOT NULL REFERENCES users(id),
  blocked_id    bigint NOT NULL REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
