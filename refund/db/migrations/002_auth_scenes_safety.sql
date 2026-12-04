-- 002: 로그인 · 성인 확인 · 장면 · 신고 · 차단 (설계서 8절, 장면은 UI 시나리오 지시서 기준)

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

-- 장면 (어드민에서 추가 · 수정 · 비활성화). 이미지 없이 아이콘과 글자로만 보여 준다
-- group_code: common = 모든 언어 공통(5개 언어 번역), ko · en · ja · es · pt = 그 언어권 특화(그 언어로만)
CREATE TABLE scenes (
  id            bigserial PRIMARY KEY,
  code          text NOT NULL UNIQUE,             -- common_01, ko_01 …
  group_code    text NOT NULL CHECK (group_code IN ('common', 'ko', 'en', 'ja', 'es', 'pt')),
  icon          text NOT NULL,                    -- Material Symbols 이름 (예: local_cafe)
  sort_order    integer NOT NULL DEFAULT 0,
  active        boolean NOT NULL DEFAULT true,
  ref_ko        jsonb,                            -- 특화 장면의 한국어 참고 번역 (운영자용, 앱에 내보내지 않음)
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- 역할: customer = 진상 역할(힌트를 받음), staff = 응대 역할(첫 대사를 받음)
CREATE TABLE scene_translations (
  scene_id      bigint NOT NULL REFERENCES scenes(id),
  locale        text NOT NULL,
  place_name    text NOT NULL,
  role_customer text NOT NULL,
  role_staff    text NOT NULL,
  opening_line  text NOT NULL,                    -- 응대 역할이 참고할 평범한 첫마디
  hints         jsonb NOT NULL,                   -- 진상 역할 힌트 배열. 4개 이상이면 통화마다 3개를 무작위로
  PRIMARY KEY (scene_id, locale),
  CHECK (jsonb_typeof(hints) = 'array' AND jsonb_array_length(hints) >= 1)
);

ALTER TABLE calls ADD CONSTRAINT calls_scene_fk FOREIGN KEY (scene_id) REFERENCES scenes(id);
ALTER TABLE call_participants ADD CONSTRAINT call_participants_role CHECK (role IN ('customer', 'staff'));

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
