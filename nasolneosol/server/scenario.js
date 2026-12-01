// 개발용 상황극 진행기: 정해진 대본(누가 누구에게 투표·지목·최종 선택할지, 보물을 누가 먼저 찾을지,
// 사다리에서 누구끼리 만날지)대로 방을 진행한다. 홍보 영상 녹화용. DEV_TOOLS + SCENARIO 일 때만 쓴다.
// 대본은 가명(이슬·태양…)으로 쓴다. 사람 참가자도 대본에 있으면 서버가 대신 행동한다.
//
// 대본 형식 (JSON)
// {
//   "votes":  { "태양": "이슬", ... },          첫인상 투표
//   "treasure": { "male": ["태양", "우주"], "female": ["미소", "장미"] },  보물을 찾을 사람과 순서 (사람 참가자는 직접 걸어가 찾아야 한다)
//   "picks":  { "태양": "이슬", ... },          3차 데이트 지목 (데이트권 가진 사람)
//   "ladder": [["태양", "이슬"], ...],          4차 사다리 결과 짝
//   "final":  { "이슬": "강산", "바다": null },  최종 선택 (null = 기권)
//   "profiles": { "태양": { "age": 32, "region": "경기 성남시", "job": "연구원" } },  봇 프로필 고정 (자기소개 대사와 맞추기)
//   "introSec": { "default": 1.5, "이슬": 7 },   자기소개 길이(실제 초)
//   "qnaSec": { "여름": 9 },                     질문 시간 길이(실제 초). 없으면 0.5초. 대사에 qna: true 를 붙이면 그 사람 질문 시간에 나온다
//   "voteEverySec": 0.35, "finalEverySec": 0.4,  첫인상·최종 선택을 한 명씩 고르는 간격(초). 다 고르면 단계가 바로 끝나므로 길게 두면 그 단계가 그만큼 이어진다
//   "hold": { "intro": 6, ... },                 단계를 넘기기 전 머무는 실제 초 (없으면 원래 시간)
//   "speed": { "selfIntro": 10 },                단계별 배속
//   "revealCouples": true,                       결과에서 성사 커플 전체 공개 (자막에 커플 이름)
//   "chaos": { "phase": "minigame", "everySec": 0.5, "radius": 10 },  연출: 봇들이 사람 주변으로 점프하며 순간이동
//   "lines": [{ "phase": "date1", "at": 5, "who": "이슬", "text": "…", "channel": "dorm" }],  대사 (단계 시작 후 at 초, 말풍선+채팅)
//            channel 생략 시: 데이트 중이면 데이트 채널 → 공용 거실 → 숙소 순. 'lounge' | 'dorm' | 'couple' 로 정할 수 있다
//            after: 'found:가명' | 'picked:가명' | 'ladder' 면 그 사건이 일어난 뒤 at 초. speaker: '가명' 이면 그 사람 자기소개 시작 뒤 at 초
//            대사가 있으면 봇의 무작위 잡담은 끈다
//   "pickWaitSec": 2.5,                          3차 지목 차례가 온 뒤 고르기까지 기다리는 초
//   "log": "path.json"                           단계·자막 시각 기록 파일 (편집용)
// }

import { writeFileSync } from 'node:fs';

export class ScenarioDriver {
  constructor(room, script) {
    this.room = room;
    this.s = script;
    // 결과 화면·자막에서 커플 이름까지 보이게 (이 방만. 공용 설정은 건드리지 않는다)
    if (script.revealCouples) room.cfg = { ...room.cfg, finalChoice: { ...room.cfg.finalChoice, revealScope: 'couples' } };
    // 봇 프로필(나이·사는 곳·직업)을 대본의 자기소개 대사와 맞춘다. 사람 참가자는 가입 정보 그대로
    for (const p of room.participants.values()) {
      const pf = script.profiles?.[p.alias];
      if (pf && p.isBot) p.profile = { ...p.profile, ...pf };
    }
    this.phase = null;
    this.phaseAt = 0;
    this.done = new Set();
    this.timeline = { phases: [], captions: [] };
    this.seenCaption = 0;
  }

  pid(alias) {
    if (alias == null) return null;
    for (const p of this.room.participants.values()) if (p.alias === alias) return p.id;
    throw new Error(`대본의 가명을 찾을 수 없다: ${alias}`);
  }

  once(key, fn) {
    if (this.done.has(key)) return;
    this.done.add(key);
    fn();
  }

  /** 단계 시작 후 sec 초(실제)가 지났는지 */
  after(sec) {
    return Date.now() - this.phaseAt >= sec * 1000;
  }

  act(alias, action) {
    const r = this.room.handle(this.pid(alias), action);
    if (r && !r.ok) console.warn(`[scenario] ${alias} ${action.type} 실패: ${r.error}`);
  }

  tick() {
    const r = this.room;
    const s = this.s;
    if (r.phase !== this.phase) {
      this.phase = r.phase;
      this.trig = {};
      this.phaseAt = Date.now();
      this.timeline.phases.push({ phase: r.phase, at: this.phaseAt });
      if (s.speed?.[r.phase]) r.devSetSpeed(s.speed[r.phase]);
      else if (r.timeScale !== 1) r.devSetSpeed(1);
      this.save(); // 단계가 바뀔 때마다 기록 (중간에 녹화를 멈춰도 편집할 수 있게)
    }
    for (const c of r.captions) {
      if (c.id > this.seenCaption) {
        this.seenCaption = c.id;
        this.timeline.captions.push({ text: c.text, at: c.at });
      }
    }
    if (r.phase === 'waiting' || r.phase === 'ended') return;

    // 첫인상 투표: 1초 뒤부터 한 명씩
    if (r.phase === 'firstVote' && s.votes) {
      Object.entries(s.votes).forEach(([who, target], i) => {
        if (this.after(1 + i * (s.voteEverySec ?? 0.35))) this.once(`vote:${who}`, () => this.act(who, { type: 'vote', target: this.pid(target) }));
      });
    }

    // 자기소개: 발표자가 정해진 시간 뒤 끝낸다 (질문 시간은 짧게)
    if (r.phase === 'selfIntro' && r.intro?.speakerId) {
      const sp = r.participants.get(r.intro.speakerId);
      const sec = r.intro.qna ? (s.qnaSec?.[sp.alias] ?? 0.5) : (s.introSec?.[sp.alias] ?? s.introSec?.default ?? 1.5);
      const start = r.intro.qna ? r.intro.qnaStartedAt : r.intro.speakerStartedAt;
      if (Date.now() - start >= sec * 1000) this.once(`intro:${start}:${r.intro.qna}`, () => r.handle(sp.id, { type: 'introDone' }));
    }

    // 보물찾기: 대본 순서대로 한 명씩 보물까지 걸어간다 (초속 6m, 속도 검사 안쪽)
    if (r.phase === 'minigame' && r.minigame?.type === 'treasure' && !r.minigame.ranking && s.treasure) {
      for (const g of ['male', 'female']) {
        const m = r.minigame;
        const order = s.treasure[g] ?? [];
        const who = order.find((a) => !m.found.some((f) => f.pid === this.pid(a)));
        const tr = m.active[g];
        if (!who || !tr) continue;
        // 성별끼리 발견이 겹치지 않게 남자 먼저, 여자는 남자가 다 찾은 뒤
        if (g === 'female' && (s.treasure.male ?? []).some((a) => !m.found.some((f) => f.pid === this.pid(a)))) continue;
        const id = this.pid(who);
        // 사람 참가자는 화면에서 직접 걸어가 찾는다 (녹화 스크립트가 걷게 함). 그동안 다음 차례는 기다린다
        if (!r.participants.get(id).isBot) continue;
        const last = this.walkAt?.get(id) ?? 0;
        if (Date.now() - last < 250) continue;
        (this.walkAt ??= new Map()).set(id, Date.now());
        const pos = r.hunterPos(id);
        const dx = tr.x - pos.x;
        const dz = tr.z - pos.z;
        const d = Math.hypot(dx, dz);
        const step = Math.min(d, 1.5);
        r.handle(id, { type: 'move', x: pos.x + (d ? (dx / d) * step : 0), z: pos.z + (d ? (dz / d) * step : 0) });
      }
    }

    // 연출 "다들 순간이동 버그를 쓴다면?": 지정 단계에서 봇들이 사람 참가자 주변 먼 곳으로 점프하며 순간이동한다
    if (s.chaos && r.phase === s.chaos.phase && this.after(s.chaos.startSec ?? 1)) {
      const every = (s.chaos.everySec ?? 0.5) * 1000;
      const R = s.chaos.radius ?? 10;
      const human = [...r.participants.values()].find((p) => !p.isBot);
      const c = human ? r.hunterPos(human.id) : { x: 0, z: 0 };
      for (const b of r.participants.values()) {
        if (!b.isBot) continue;
        const last = (this.chaosAt ??= new Map()).get(b.id) ?? 0;
        if (Date.now() - last < every * (0.7 + Math.random() * 0.6)) continue;
        this.chaosAt.set(b.id, Date.now());
        const a = Math.random() * Math.PI * 2;
        const d = R * (0.4 + Math.random() * 0.6);
        r.handle(b.id, { type: 'emote', kind: 'jump' });
        r.handle(b.id, { type: 'move', x: c.x + Math.cos(a) * d, z: c.z + Math.sin(a) * d });
      }
    }

    // 3차 지목: 차례가 오면 pickWaitSec(기본 2.5초) 뒤 대본대로
    if (r.phase === 'date3Pick' && r.pick && r.pick.index < r.pick.pickers.length && s.picks) {
      const cur = r.pick.pickers[r.pick.index];
      const alias = r.participants.get(cur).alias;
      const key = `pickTurn:${r.pick.index}`;
      if (!this.turnAt || this.turnKey !== key) {
        this.turnKey = key;
        this.turnAt = Date.now();
      }
      if (alias in s.picks && Date.now() - this.turnAt >= (s.pickWaitSec ?? 2.5) * 1000) {
        this.once(key, () => this.act(alias, { type: 'pick', target: this.pid(s.picks[alias]) }));
      }
    }

    // 사다리: 원하는 짝이 나오도록 출발점·도착점을 고른다
    if (r.phase === 'randomAssign' && r.ladder && !r.ladder.revealed && s.ladder && this.after(3)) {
      this.once('ladder', () => {
        const L = r.ladder;
        s.ladder.forEach(([m, f], col) => {
          this.act(m, { type: 'ladder', slot: col });
          this.act(f, { type: 'ladder', slot: r.ladderPath(col) });
        });
        void L;
      });
    }

    // 최종 선택: 2초 뒤부터 한 명씩
    if (r.phase === 'finalChoice' && s.final) {
      Object.entries(s.final).forEach(([who, target], i) => {
        if (this.after(2 + i * (s.finalEverySec ?? 0.4))) this.once(`final:${who}`, () => this.act(who, { type: 'final', target: target == null ? null : this.pid(target) }));
      });
    }

    // 대사: 단계 시작 후 at 초에 who 가 말한다 (사람 참가자 대사도 서버가 대신 보낸다)
    // 사건 기준 대사: after = 'found:가명'(보물 발견) | 'picked:가명'(데이트권 지목) | 'ladder'(사다리 공개), speaker = 자기소개 발표자
    const trig = (this.trig ??= {});
    const mark = (k, cond) => { if (cond && !trig[k]) trig[k] = Date.now(); };
    for (const ln of s.lines ?? []) {
      if (!ln.after || ln.phase !== r.phase) continue;
      const [kind, who] = ln.after.split(':');
      if (kind === 'found') mark(ln.after, r.minigame?.found?.some((f) => f.pid === this.pid(who)));
      if (kind === 'picked') mark(ln.after, r.pick?.picks && this.pid(who) in r.pick.picks);
      if (kind === 'ladder') mark(ln.after, r.ladder?.revealed);
    }
    (s.lines ?? []).forEach((ln, i) => {
      if (ln.phase !== r.phase) return;
      let ready;
      if (ln.speaker) {
        const sp = r.intro?.speakerId && r.participants.get(r.intro.speakerId);
        const qna = !!ln.qna; // qna: true 면 그 사람의 질문 시간에
        ready = sp?.alias === ln.speaker && !!r.intro.qna === qna && Date.now() - (qna ? r.intro.qnaStartedAt : r.intro.speakerStartedAt) >= (ln.at ?? 0) * 1000;
      } else if (ln.after) ready = trig[ln.after] && Date.now() - trig[ln.after] >= (ln.at ?? 0) * 1000;
      else ready = this.after(ln.at ?? 0);
      if (!ready) return;
      this.once(`line:${i}:${this.phaseAt}`, () => {
        const chs = r.channelsFor(this.pid(ln.who));
        const pick = {
          lounge: chs.find((c) => c === 'lounge'),
          dorm: chs.find((c) => c.startsWith('dorm_')),
          couple: chs.find((c) => c.startsWith('couple:')),
        }[ln.channel];
        const channel = pick ?? chs.find((c) => c.startsWith('date:')) ?? chs.find((c) => c === 'lounge') ?? chs.find((c) => c.startsWith('dorm_')) ?? chs[0];
        if (!channel) return console.warn(`[scenario] ${ln.who} 대사를 보낼 채널이 없다 (${r.phase})`);
        this.act(ln.who, { type: 'chat', channel, text: ln.text });
        this.timeline.lines = [...(this.timeline.lines ?? []), { who: ln.who, text: ln.text, channel, at: Date.now() }];
      });
    });

    // 정해진 시간만큼 머문 뒤 다음 단계로
    const hold = s.hold?.[r.phase];
    if (hold != null && this.after(hold)) this.once(`hold:${r.phase}:${this.phaseAt}`, () => r.devSkip());
  }

  save() {
    const file = this.s.log ?? process.env.SCENARIO_LOG;
    if (!file) return;
    writeFileSync(file, JSON.stringify(this.timeline, null, 2));
  }
}

/** 대본이 있을 때 봇이 스스로 하지 말아야 할 일 (투표·지목·사다리·최종 선택·보물찾기·자기소개 끝내기) */
export const SCRIPTED_PHASES = new Set(['firstVote', 'selfIntro', 'minigame', 'date3Pick', 'randomAssign', 'finalChoice']);
