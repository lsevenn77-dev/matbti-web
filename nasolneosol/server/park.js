// 공원 대기실: 대기열에 있는 사람 모두가 한 공원에 모여 걷고 점프하고 텍스트로 대화한다 (배그 대기 섬처럼).
// 음성 없음. 위치는 0.2초마다 바뀐 것만 묶어서 보낸다 (인원이 많아도 가볍게).

export const PARK = { minX: -48, maxX: 48, minZ: -48, maxZ: 48 };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const num = (v) => (Number.isFinite(v) ? v : 0);

export class Park {
  /** @param {(userId:string, msg:object)=>void} send */
  constructor(send) {
    this.send = send;
    this.members = new Map(); // userId → { id, name, gender, x, z, face, dirty, lastChat, lastMove }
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
    this.broadcast({ t: 'park.join', m: pub(m) }, user.id);
  }

  /** 화면이 켜진 뒤 전체 목록 다시 보내기 (켜지기 전에 온 목록은 놓치므로) */
  sync(userId) {
    if (!this.members.has(userId)) return;
    this.send(userId, { t: 'park.state', me: userId, members: [...this.members.values()].map(pub) });
  }

  leave(userId) {
    if (!this.members.delete(userId)) return;
    this.broadcast({ t: 'park.leave', id: userId });
  }

  move(userId, { x, z, face, y }) {
    const m = this.members.get(userId);
    if (!m) return;
    const t = Date.now();
    if (t - m.lastMove < 150) return; // 초당 약 6회 제한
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
