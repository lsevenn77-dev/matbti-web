-- 005: 통화 모드. public = 공개(구경 허용, 기본 매너 규칙) / private_intense = 비공개(서로 합의한 격한 감정 표현)
-- 신고 검토 때 운영자가 모드를 보고 판단한다 (격한 표현은 합의한 비공개 방에서만 허용, 성희롱 · 협박 · 차별 · 개인정보는 모드와 상관없이 금지)
ALTER TABLE calls ADD COLUMN mode text NOT NULL DEFAULT 'public' CHECK (mode IN ('public', 'private_intense'));
