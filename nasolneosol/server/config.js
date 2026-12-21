// 나솔너솔 게임 설정
//
// 표기 규칙
//   [확정]  사용자가 정한 규칙 (기획서 01장)
//   [임시]  시제품 진행용 임시값. 사용자 승인값이 아니다. 실제 플레이 후 결정한다.
//
// 시간 단위는 모두 "초". 개발 중에는 TIME_SCALE 환경변수로 전체 시간을 빠르게 돌릴 수 있다.

export const ALIASES = {
  // [확정] 성별별 입장 순서에 따른 회차 가명
  male: ['태양', '우주', '강산', '하늘', '바다', '노을'],
  female: ['이슬', '장미', '보라', '나래', '미소', '여름'],
};

// [확정] 고정 캐릭터 12개를 반복 사용. 색·헤어·소품은 [임시] 디자인 (최종 디자인 미확정)
export const CHARACTERS = [
  { id: 'c01', body: '#f4a259', hair: '#3b2a20', hairStyle: 'short', acc: 'none' },
  { id: 'c02', body: '#5b8e7d', hair: '#1f1b18', hairStyle: 'spiky', acc: 'glasses' },
  { id: 'c03', body: '#7c9cc4', hair: '#6b4226', hairStyle: 'short', acc: 'cap' },
  { id: 'c04', body: '#c97b63', hair: '#2b2b2b', hairStyle: 'side', acc: 'none' },
  { id: 'c05', body: '#8fb996', hair: '#4a3222', hairStyle: 'spiky', acc: 'headphones' },
  { id: 'c06', body: '#d6a2ad', hair: '#1a1a1a', hairStyle: 'side', acc: 'glasses' },
  { id: 'c07', body: '#f2c57c', hair: '#5a3825', hairStyle: 'long', acc: 'ribbon' },
  { id: 'c08', body: '#e98a8a', hair: '#2a1d16', hairStyle: 'bob', acc: 'none' },
  { id: 'c09', body: '#a99bd6', hair: '#3e2b22', hairStyle: 'long', acc: 'flower' },
  { id: 'c10', body: '#7fc8a9', hair: '#8a5a3b', hairStyle: 'bun', acc: 'none' },
  { id: 'c11', body: '#f6b48f', hair: '#1d1d1d', hairStyle: 'bob', acc: 'ribbon' },
  { id: 'c12', body: '#9fc5e8', hair: '#5b3b2a', hairStyle: 'bun', acc: 'flower' },
];

export const DEFAULT_CONFIG = {
  configVersion: 'proto-0.1',

  // [확정] 기본 방 12명 (남 6 · 여 6). 3:3 미니 모드는 GAME_MODES 에서 남 3 · 여 3
  slots: { male: 6, female: 6 },

  // [임시] 성인 기준. 가입 연령 정책은 미정 (결정 대기 11번)
  minAge: 19,

  // 무단 이탈: 게임 중(최종 선택이 끝나기 전) 한 번에 absentSec 넘게 나가 있으면 이탈 1회.
  // windowDays 안의 이탈 횟수에 따라 입장 제한 시간(시간). 1회는 경고만, 그다음부터 24시간 → 3일 → 7일
  leavePenalty: { absentSec: 180, windowDays: 30, blockHours: [0, 24, 72, 168] },

  // 각 단계 길이 (초). 기획서 05장 70분 비교안을 기본값으로 사용 — 전부 [임시]
  durations: {
    intro: 30, //               [확정] 30초. 입장 안내 + 1차를 먼저 할 성별 추첨 발표
    firstVote: 30, //           [확정] 첫인상 투표 30초 (남녀 전원이 이성 1명씩)
    date1: 240, //              [확정] 1차 데이트 4분 (먼저 뽑힌 성별의 첫인상 선택)
    freeRoam: 120, //           [확정] 숙소 자유 구경 2분
    introPerSpeaker: 90, //     [확정] 자기소개 1인 1분 30초
    introQnA: 90, //            [확정] 소개 뒤 질문 받는 시간 1분 30초 (발표자는 음성으로 답, 질문은 채팅)
    introGap: 10, //            발표자 교대 (12명 × 10초 = 2분, 3:3 미니는 1분)
    date2: 240, //              2차 데이트 4분 (반대 성별의 첫인상 선택)
    minigame: 150, //           데이트권 보물찾기 (남녀 전원)
    date3Pick: 150, //          3차 데이트 상대 지목 (데이트권 가진 사람이 차례로)
    date3: 240, //              3차 데이트 4분
    randomAssign: 60, //        [확정] 4차 사다리타기 1분: 출발점 고르기 + 결과 공개 (끝 20초가 공개)
    date4: 240, //              [확정] 4차 데이트 4분
    finalChoice: 60, //         [확정] 최종 선택 1분
    result: 60, //              결과 확인
    contact: 180, //            연락처 교환 타임 (커플끼리 따로 대화 + 연락처 교환 동의)
  },

  // 자기소개
  selfIntro: {
    allowEarlyFinish: true, // [임시] 발표자가 일찍 끝낼 수 있음
    order: 'alternate', //    [임시] 'alternate'(남녀 교대) | 'entry'(입장순)
    skipIfAbsentSec: 15, //   [임시] 차례가 됐는데 발표자 접속이 없으면 n초 뒤 넘김
  },

  // 프로필 공개 시점 (결정 대기 5번) — 'afterEach' | 'afterAll'
  profileReveal: 'afterEach', // [임시]

  // 첫인상 투표 (결정 대기 6번)
  firstVote: {
    voterGender: 'random', // 1차 데이트를 먼저 할 성별(그 성별의 첫인상 선택으로 1차, 반대 성별 선택으로 2차). 랜덤 추첨. 테스트용 'male' | 'female'
    allowAbstain: true, //    [임시]
    groupCap: null, //        [임시] null = 상한 없음 (6:1 가능)
    revealVoteCounts: false, // [임시] 득표 수 전체 공개 안 함 — 내 데이트 그룹 구성만 보임
  },

  // 3차 데이트: 보물찾기로 데이트권을 얻은 사람이 찾은 순서대로 이성 1명을 1:1 지목
  pick: {
    ticketsPerGender: 2, //       남녀 각 데이트권 수 (→ 최대 4쌍)
    pickTimeoutSec: 25, //        [임시] 지목 1인 제한시간
    onPickTimeout: 'random', //   [임시] 'random'(남은 상대 중 랜덤) | 'forfeit'(권리 소멸)
  },

  // 미니게임 (데이트권)
  minigame: {
    type: 'treasure', // 'treasure' 보물찾기 | 'reaction' 반응 속도 3라운드 (예전 방식)
    // 보물찾기: 마을 어딘가에 희미하게 반짝이는 보물이 하나씩 나타나고, 그 위에 서면 데이트권 획득 (1인 1장)
    touchRadius: 0.7, //      보물 중심에서 이 거리(m) 안에 서면 발견
    firstSpawnSec: 3, //      시작 후 첫 보물
    nextSpawnSec: [2, 5], //  발견 후 다음 보물이 나타나기까지 (최소, 최대)
    relocateSec: 40, //       아무도 못 찾으면 다른 곳으로 옮겨감
    minSpawnDist: 4, //       참가자에게서 이만큼 떨어진 곳에만 생김 (바로 밟는 일 방지)
    maxSpeed: 9, //           이동 속도 상한(m/s). 이보다 빠른 이동(순간이동)으로는 발견 인정 안 함 [임시·간단 검증]
    // 반응 속도 (type: 'reaction')
    rounds: 3,
    minDelaySec: 2,
    maxDelaySec: 5,
    windowSec: 3, //       신호 후 입력 대기
    missPenaltyMs: 3000, // 미입력·부정출발 벌점
  },

  // 3차 랜덤 데이트 (결정 대기 1번) — 원안 유지, 삭제는 검토 중
  randomDate: {
    enabled: true, //               4차 랜덤 데이트 (끄면 데이트 3회)
    mode: 'ladder', //             [임시] 'ladder' 각자 사다리 출발점을 골라 짝 결정 | 'auto' 서버가 무작위 배정
    ladderRevealSec: 20, //        사다리 결과 공개(애니메이션) 시간
    avoidPreviousPartners: true, // [임시] auto 모드: 이전에 만난 상대 회피 우선
  },

  // 최종 선택 (결정 대기 8번)
  finalChoice: {
    allowAbstain: true, //     [임시]
    revealScope: 'couples', // 'couples'(성사 커플 전체 공개: 엔딩 스포트라이트·박수) | 'self'(본인 결과만). 누가 누구를 골랐는지(짝사랑)는 어느 쪽이든 본인만 안다
  },

  // 연락처 교환 (결정 대기 9번) — 미채택. 켜면 양쪽 별도 동의 시에만 공개하는 추천안으로 동작
  contactExchange: { enabled: true }, // 연락처 교환 타임: 매칭된 두 사람만 따로 떨어진 장소에서 대화하고, 둘 다 동의하면 연락처를 보여 준다

  // 음성 [확정] 자기소개(발표자 1명 송출) · 데이트(같은 그룹끼리)만. 그 외 단계는 텍스트.
  // 이 값을 바꿔 숙소 음성을 켜는 설정은 일부러 두지 않는다.
};

// 비교용 프리셋 — 승인된 규칙이 아니다
/**
 * 보물찾기 보물이 생길 수 있는 바깥 지점 (길·마당 가장자리·정원·데이트 장소 주변).
 * 건물 안·벽·물 위가 아닌 곳만. 실제 위치는 여기서 ±0.6m 흔든다.
 */
export const TREASURE_SPOTS = [
  [-4, 3], [4, 3], [-8, 1], [8, 1], [-4.7, -3], [4.7, -3], /* 광고 간판(±9.2, -5.8) 앞 */ [-14, 3.5], [14, 3.5], [-10, -9], [10, -9],
  [0, -14], [-12, -13], [12, -13], [-16, -12.8], [16, -12.8], [0, 6], [-19, -6], [19, -6],
  [-3.5, 4.5], [3.5, 4.5], [-11, 2], [11, 2], [0, -16.5], [-8, -19.5], [8, -17.5], [-5, 6.5], [5, 6.5],
  // 넓어진 마을 바깥쪽 (캠프파이어·벚꽃 벤치 가는 길, 숙소 옆)
  [-22, -4], [22, -4], [-20.5, 5.5], [20.5, 5.5], [-17, -24], [17, -24],
].map(([x, z]) => [x * 1.5, z * 1.5]); // 마을이 1.5배로 넓어져 지점도 1.5배

export const PRESETS = {
  // 기본: 데이트 4회 (1차 한 성별의 첫인상 / 2차 반대 성별의 첫인상 / 3차 보물찾기 데이트권 / 4차 사다리 랜덤)
  fourDates: {},
  // 검토안: 4차 랜덤 데이트 없이 3회
  threeDates: { randomDate: { enabled: false } },
};

/**
 * 게임 모드 (대기실에서 고른다). 진행 방식과 단계 시간은 같고 인원만 다르다.
 * 자기소개는 두 모드 모두 1인 3분 (말하기 1분 30초 + 질문 1분 30초). 모드별로 더 주려면 introExtraSec
 */
export const GAME_MODES = {
  full: { label: '6:6 오리지널', slots: { male: 6, female: 6 } },
  mini: { label: '3:3 미니', slots: { male: 3, female: 3 } },
};
export const modeOf = (m) => (Object.hasOwn(GAME_MODES, String(m)) ? m : 'full');
/** 서버 기본 설정 + 모드 → 그 모드 방의 설정 */
export function modeConfig(base, mode) {
  const m = GAME_MODES[modeOf(mode)];
  return makeConfig(base, {
    mode: modeOf(mode),
    slots: m.slots,
    durations: { introPerSpeaker: base.durations.introPerSpeaker + (m.introExtraSec ?? 0) },
  });
}

function deepMerge(base, over) {
  if (!over || typeof over !== 'object') return base;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object'
      ? deepMerge(base[k], v)
      : v;
  }
  return out;
}

export function makeConfig(...overrides) {
  return overrides.reduce((acc, o) => deepMerge(acc, o), DEFAULT_CONFIG);
}

/** 예상 진행 시간(분) — 설정 비교용 */
export function estimateMinutes(cfg) {
  const d = cfg.durations;
  const n = cfg.slots.male + cfg.slots.female;
  let s = d.intro + d.firstVote + d.date1 + d.freeRoam + n * (d.introPerSpeaker + (d.introQnA ?? 0) + d.introGap)
    + d.date2 + d.minigame + d.date3Pick + d.date3 + d.finalChoice + d.result;
  if (cfg.randomDate.enabled) s += d.randomAssign + d.date4;
  if (cfg.contactExchange.enabled) s += d.contact;
  return Math.round((s / 60) * 10) / 10;
}
