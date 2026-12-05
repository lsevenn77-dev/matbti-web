-- 004: 통화 뒤 상대 평가 (연기 점수 · 재미 점수, 1~5). 본인만 자기 평균을 본다. 순위 · 공개 점수는 없다
CREATE TABLE call_ratings (
  call_id     bigint NOT NULL REFERENCES calls(id),
  rater_id    bigint NOT NULL REFERENCES users(id),
  target_id   bigint NOT NULL REFERENCES users(id),
  acting      smallint NOT NULL CHECK (acting BETWEEN 1 AND 5),
  fun         smallint NOT NULL CHECK (fun BETWEEN 1 AND 5),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (call_id, rater_id)
);
CREATE INDEX call_ratings_target ON call_ratings (target_id);
