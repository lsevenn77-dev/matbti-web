// 통화 한 건의 음성 권한 (설계서 6절)
//
// 참여자 두 명은 서로를 듣고 송출한다. 공개 방송이면 청취자는 두 사람을 듣기만 한다.
// 비공개로 바뀌면 청취자 구독을 서버가 SFU 에서 실제로 닫는다 (다시 연결할 필요 없음, 청취자에게 IP 노출 없음).
// realtime-voice.js 의 perm 형식 { roomId, pid, publish, subscribe } 를 그대로 쓴다

export type CallPhase = 'confirming' | 'live' | 'ended';

export interface VoicePerm {
  roomId: string;
  pid: string;
  publish: boolean;
  subscribe: string[];
}

export interface CallVoiceState {
  callId: string;
  phase: CallPhase;
  isPublic: boolean;
  /** 참여자 userId 두 명 (순서대로 pid 'a', 'b') */
  participants: [string, string];
  listeners: Iterable<string>;
}

/** userId → 권한. 이 통화와 관계없는 사람은 없다 */
export function callVoicePerms(s: CallVoiceState): Map<string, VoicePerm> {
  const out = new Map<string, VoicePerm>();
  const live = s.phase === 'live';
  const [a, b] = s.participants;
  out.set(a, { roomId: s.callId, pid: 'a', publish: live, subscribe: live ? ['b'] : [] });
  out.set(b, { roomId: s.callId, pid: 'b', publish: live, subscribe: live ? ['a'] : [] });
  for (const l of s.listeners) {
    if (l === a || l === b) continue;
    out.set(l, { roomId: s.callId, pid: `l:${l}`, publish: false, subscribe: live && s.isPublic ? ['a', 'b'] : [] });
  }
  return out;
}
