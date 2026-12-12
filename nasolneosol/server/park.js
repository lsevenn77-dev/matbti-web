// 공원 대기실: 대기열에 있는 사람 모두가 한 공원에 모여 걷고 점프하고 텍스트로 대화한다 (배그 대기 섬처럼).
// 음성 없음. 위치는 0.2초마다 바뀐 것만 묶어서 보낸다 (인원이 많아도 가볍게).

export const PARK = { minX: -48, maxX: 48, minZ: -48, maxZ: 48 };

// 장난감 무기 (놀이용: 체력 없음). 맞으면 잠깐 헤롱헤롱(못 움직임, 머리 위 별이 빙글빙글)
//  range: 닿는 거리, arc: 앞쪽 각도(반쪽, 라디안), push: 살짝 밀림, dizzy: 헤롱헤롱 시간(ms), cd: 다시 칠 때까지(ms)
export const WEAPONS = {
  fist: { range: 1.3, arc: 0.9, push: 0.6, dizzy: 0, cd: 500 },
  hammer: { range: 1.9, arc: 1.0, push: 0.5, dizzy: 1300, cd: 450 }, // 뿅망치: 가까이서 내려치기
  pepero: { range: 2.6, arc: 0.45, push: 0.3, dizzy: 900, cd: 350 }, // 빼빼로: 길게 콕 찌르기
  balloon: { range: 14, arc: 0, push: 0.4, dizzy: 1600, cd: 1000, thrown: true, splash: 1.8 }, // 물풍선: 던지면 터진 자리 주변 모두
};
const ITEM_KINDS = ['hammer', 'pepero', 'balloon'];
const ITEM_SPOTS = [[-9, 9], [9, 9], [-9, -9], [9, -9], [0, 12], [12, 0], [-12, 0], [0, -12], [-15, 15], [15, 15], [-15, -15], [15, -15], [24, 24], [-24, 24], [24, -24], [-24, -24], [30, 0], [-30, 0], [0, 30], [0, -30]];
const angDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const num = (v) => (Number.isFinite(v) ? v : 0);

export class Park {
  /** @param {(userId:string, msg:object)=>void} send */
  constructor(send) {
    this.send = send;
    this.members = new Map(); // userId → { id, name, gender, x, z, face, dirty, lastChat, lastMove, downUntil, lastAtk }
    // 바닥에 떨어진 무기·방패
    this.items = ITEM_SPOTS.map(([x, z], i) => ({ id: `i${i}`, kind: ITEM_KINDS[i % ITEM_KINDS.length], x, z, holder: null }));
  }

  itemsMsg() {
    return { t: 'park.items', items: this.items.map((i) => ({ id: i.id, kind: i.kind, x: i.x, z: i.z, holder: i.holder })) };
  }

  /** 가까운 무기 줍기 (칼·창·활은 오른손, 방패는 왼손. 이미 들고 있으면 바꿔 듦) */
  pick(userId) {
    const m = this.members.get(userId);
    if (!m || m.downUntil > Date.now()) return;
    let best = null;
    let bd = 1.8;
    for (const it of this.items) {
      if (it.holder) continue;
      const d = Math.hypot(it.x - m.x, it.z - m.z);
      if (d < bd) {
        bd = d;
        best = it;
      }
    }
    if (!best) return;
    // 같은 손의 것은 바꿔 들고, 활·창(양손)과 방패는 같이 못 든다
    const twoHand = (k) => k === 'bow' || k === 'spear';
    const shield = best.kind === 'shield';
    const conflicts = this.items.filter((i) => i.holder === userId && ((i.kind === 'shield') === shield || (shield && twoHand(i.kind)) || (twoHand(best.kind) && i.kind === 'shield')));
    conflicts.forEach((old, n) => {
      old.holder = null;
      old.x = clamp(m.x + 0.7 + n * 0.5, PARK.minX, PARK.maxX);
      old.z = m.z;
    });
    best.holder = userId;
    this.broadcast(this.itemsMsg());
  }

  /** 들고 있는 것 모두 내려놓기 */
  drop(userId) {
    const m = this.members.get(userId);
    if (m?.blocking) this.block(userId, false);
    let changed = false;
    for (const it of this.items) {
      if (it.holder !== userId) continue;
      it.holder = null;
      it.x = clamp((m?.x ?? it.x) + (Math.random() - 0.5) * 1.4, PARK.minX, PARK.maxX);
      it.z = clamp((m?.z ?? it.z) + (Math.random() - 0.5) * 1.4, PARK.minZ, PARK.maxZ);
      changed = true;
    }
    if (changed) this.broadcast(this.itemsMsg());
  }

  weaponOf(userId) {
    return this.items.find((i) => i.holder === userId && i.kind !== 'shield')?.kind ?? 'fist';
  }

  hasShield(userId) {
    return this.items.some((i) => i.holder === userId && i.kind === 'shield');
  }

  /** 막기: 방패를 든 사람이 버튼을 누르고 있는 동안만 (그동안은 공격 못 함) */
  block(userId, on) {
    const m = this.members.get(userId);
    if (!m) return;
    const v = !!on && this.hasShield(userId);
    if (!!m.blocking === v) return;
    m.blocking = v;
    this.broadcast({ t: 'park.block', id: userId, on: v });
  }

  /** 공격: 앞쪽 범위 안의 사람을 밀어낸다 (활은 화살이 날아가 처음 맞는 사람) */
  attack(userId, { face, x, z }) {
    const a = this.members.get(userId);
    if (!a) return;
    const t = Date.now();
    if (a.downUntil > t || a.blocking) return; // 넘어졌거나 막는 중에는 공격 못 함
    const kind = this.weaponOf(userId);
    const w = WEAPONS[kind];
    if (t - (a.lastAtk ?? 0) < w.cd) return;
    a.lastAtk = t;
    if (Number.isFinite(face)) a.face = face;
    // 공격 순간 위치 (이동 메시지 간격 사이의 오차 줄이기, 너무 멀면 무시)
    if (Number.isFinite(x) && Number.isFinite(z) && Math.hypot(x - a.x, z - a.z) < 3) {
      a.x = clamp(x, PARK.minX, PARK.maxX);
      a.z = clamp(z, PARK.minZ, PARK.maxZ);
    }
    this.broadcast({ t: 'park.swing', id: userId, kind, face: a.face, x: a.x, z: a.z });
    const fx = Math.sin(a.face);
    const fz = Math.cos(a.face);
    if (w.thrown) {
      // 물풍선: 앞으로 던져 처음 만나는 사람 자리(없으면 최대 거리)에서 터짐. 터진 자리 주변 모두 맞음
      let land = w.range;
      for (const b of this.members.values()) {
        if (b.id === userId) continue;
        const rx = b.x - a.x;
        const rz = b.z - a.z;
        const along = rx * fx + rz * fz;
        const side = Math.abs(rx * fz - rz * fx);
        if (along > 0.5 && along < land && side < 1.0) land = along;
      }
      const tx = clamp(a.x + fx * land, PARK.minX, PARK.maxX);
      const tz = clamp(a.z + fz * land, PARK.minZ, PARK.maxZ);
      const ms = Math.round(250 + land * 45); // 포물선 비행 시간
      this.broadcast({ t: 'park.throw', id: userId, x: a.x, z: a.z, tx, tz, ms });
      const tm = setTimeout(() => {
        this.broadcast({ t: 'park.splash', x: tx, z: tz });
        for (const b of this.members.values()) {
          if (b.id === userId) continue;
          const d = Math.hypot(b.x - tx, b.z - tz);
          if (d > w.splash) continue;
          const dx = d > 1e-3 ? (b.x - tx) / d : fx;
          const dz = d > 1e-3 ? (b.z - tz) / d : fz;
          this.hit(a, b, w, dx, dz, 'balloon');
        }
      }, ms);
      tm.unref?.();
      return;
    }
    for (const b of this.members.values()) {
      if (b.id === userId) continue;
      const rx = b.x - a.x;
      const rz = b.z - a.z;
      const d = Math.hypot(rx, rz);
      if (d > w.range || d < 1e-3) continue;
      if (angDiff(Math.atan2(rx, rz), a.face) > w.arc) continue;
      this.hit(a, b, w, rx / d, rz / d, kind);
    }
  }

  hit(a, b, w, dx, dz, kind = 'fist') {
    const t = Date.now();
    if (b.downUntil > t) return; // 이미 헤롱헤롱이면 더 안 맞음
    b.x = clamp(b.x + dx * w.push, PARK.minX, PARK.maxX);
    b.z = clamp(b.z + dz * w.push, PARK.minZ, PARK.maxZ);
    if (w.dizzy) b.downUntil = t + w.dizzy; // 헤롱헤롱: 그동안 못 움직이고 공격도 못 함
    this.broadcast({ t: 'park.hit', id: b.id, by: a.id, x: b.x, z: b.z, dizzy: w.dizzy, kind });
  }


  has(userId) {
    return this.members.has(userId);
  }

  join(user) {
    if (this.members.has(user.id)) return;
    const m = {
      id: user.id,
      name: user.handle ? `@${user.handle}` : '익명',
      gender: user.profile?.gender ?? 'male',
      x: (Math.random() - 0.5) * 16,
      z: 10 + (Math.random() - 0.5) * 8,
      face: Math.PI,
      dirty: false,
      lastChat: 0,
      lastMove: 0,
    };
    this.members.set(user.id, m);
    // 새로 온 사람: 전체 목록 / 다른 사람: 한 명 추가
    this.send(user.id, { t: 'park.state', me: m.id, members: [...this.members.values()].map(pub) });
    this.send(user.id, this.itemsMsg());
    this.broadcast({ t: 'park.join', m: pub(m) }, user.id);
  }

  /** 화면이 켜진 뒤 전체 목록 다시 보내기 (켜지기 전에 온 목록은 놓치므로) */
  sync(userId) {
    if (!this.members.has(userId)) return;
    this.send(userId, { t: 'park.state', me: userId, members: [...this.members.values()].map(pub) });
    this.send(userId, this.itemsMsg());
  }

  leave(userId) {
    if (!this.members.has(userId)) return;
    this.drop(userId); // 들고 있던 무기는 그 자리에 떨어뜨림
    this.members.delete(userId);
    this.broadcast({ t: 'park.leave', id: userId });
  }

  move(userId, { x, z, face, y }) {
    const m = this.members.get(userId);
    if (!m) return;
    const t = Date.now();
    if (t - m.lastMove < 150) return; // 초당 약 6회 제한
    if (m.downUntil > t) return; // 넘어져 있는 동안은 못 움직임
    m.lastMove = t;
    m.x = clamp(num(x), PARK.minX, PARK.maxX);
    m.z = clamp(num(z), PARK.minZ, PARK.maxZ);
    m.face = num(face);
    m.y = clamp(num(y), 0, 4); // 벤치·돌 위에 서 있는 높이
    m.dirty = true;
  }

  jump(userId) {
    if (!this.members.has(userId)) return;
    this.broadcast({ t: 'park.jump', id: userId }, userId);
  }

  chat(userId, text) {
    const m = this.members.get(userId);
    if (!m) return;
    const t = Date.now();
    text = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!text || t - m.lastChat < 1000) return; // 1초에 1번
    m.lastChat = t;
    this.broadcast({ t: 'park.chat', id: userId, name: m.name, text });
  }

  /** 0.2초마다: 움직인 사람 위치만 모아서 */
  tick() {
    const p = [];
    for (const m of this.members.values()) {
      if (!m.dirty) continue;
      m.dirty = false;
      p.push([m.id, Math.round(m.x * 100) / 100, Math.round(m.z * 100) / 100, Math.round(m.face * 100) / 100, Math.round((m.y ?? 0) * 100) / 100]);
    }
    if (p.length) this.broadcast({ t: 'park.tick', p });
  }

  broadcast(msg, exceptId = null) {
    for (const id of this.members.keys()) if (id !== exceptId) this.send(id, msg);
  }
}

function pub(m) {
  return { id: m.id, name: m.name, gender: m.gender, x: m.x, z: m.z, face: m.face, y: m.y ?? 0 };
}
