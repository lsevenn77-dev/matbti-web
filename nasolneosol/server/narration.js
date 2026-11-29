// 방송 자막: 게임 상황에 맞춰 연애 리얼리티 예능 자막처럼 한 줄씩 띄운다 (방 전원에게 같은 자막)
// - 형식: '윗줄 | 아랫줄' (윗줄은 작게, 아랫줄은 크게), **강조** 는 노란 글씨, 맨 앞 '@이름 ' 은 분홍 이름표
// - 누가 누구를 골랐는지는 데이트 구성이 이미 공개된 뒤에만 말한다 (첫인상 투표 중에는 말하지 않음)

const pickOne = (rng, list) => list[Math.floor(rng() * list.length)];

/** 날짜 그룹 → 가장 많이 받은 사람 { pid, n } (n = 고른 사람 수) */
function topOf(groups = []) {
  let best = null;
  for (const g of groups) {
    const n = g.members.length - 1;
    if (!best || n > best.n) best = { pid: g.focus ?? g.members[0], n };
  }
  return best;
}

/** 지금까지 데이트를 함께한 사이인지 */
function metBefore(room, a, b, rounds) {
  return rounds.some((r) => (room.dates[r] ?? []).some((g) => g.members.includes(a) && g.members.includes(b)));
}

/**
 * @param {import('./room.js').Room} room
 * @param {string} event
 * @param {object} data
 * @returns {string[]} 이번에 띄울 자막들 (순서대로)
 */
export function narrate(room, event, data = {}) {
  const rng = room.rng;
  const A = (pid) => room.participants.get(pid)?.alias ?? '?';
  // 이름 + 을/를 (받침에 맞게)
  const AR = (pid) => {
    const name = A(pid);
    const code = name.charCodeAt(name.length - 1) - 0xac00;
    const batchim = code >= 0 && code <= 11171 && code % 28 !== 0;
    return `${name}${batchim ? '을' : '를'}`;
  };
  const out = [];

  if (event === 'phase') {
    const ph = data.phase;
    if (ph === 'intro') out.push(pickOne(rng, ['오늘, 열두 명의 솔로가 | **인연마을**에 모였다', '설렘 반, 긴장 반… | 열두 명의 솔로, **인연마을** 입성']));
    if (ph === 'firstVote') out.push(pickOne(rng, ['첫인상 선택… | 단 **1분**이면 충분하다?!', '첫인상, | 과연 **누구에게** 마음이 갔을까']));
    if (ph === 'date1' || ph === 'date2') {
      const groups = room.dates[ph] ?? [];
      const top = topOf(groups);
      // 자기소개 때 쓸 "인기 주인공": 첫인상 전체(1차·2차 데이트 구성)에서 가장 많이 받은 사람
      if (ph === 'date1') {
        const b = topOf(room.dates.date2 ?? []);
        room.popular = top && (!b || top.n >= b.n) ? top : b;
      }
      if (top && top.n >= 3) {
        out.push(`아니 이게 뭔가요… | ${A(top.pid)}에게 무려 **${top.n}표**가 몰렸습니다🔥`);
      } else if (top && top.n === 2) {
        out.push(`시작부터 **2:1**?! | ${AR(top.pid)} 둘러싼 **묘한 기류**`);
      } else if (groups.length) {
        out.push(`${ph === 'date1' ? '1차' : '2차'} 데이트는 전부 1:1 | **평화로운 출발**`);
      }
      // 1차·2차가 겹침 = 첫인상에서 서로를 고른 사이
      if (ph === 'date2') {
        const mutual = [];
        for (const g of groups) {
          const target = g.focus ?? g.members[0];
          for (const chooser of g.members) {
            if (chooser === target) continue;
            const d1 = (room.dates.date1 ?? []).find((x) => (x.focus ?? x.members[0]) === chooser);
            if (d1?.members.includes(target)) mutual.push([chooser, target]);
          }
        }
        if (mutual.length === 1) out.push(`첫인상부터 서로였다 | ${A(mutual[0][0])}·${A(mutual[0][1])}, **이 커플 뭐죠!**`);
        else if (mutual.length > 1) out.push(`이 커플들 뭐죠! | 첫인상부터 서로 고른 커플이 **${mutual.length}쌍**이나?!`);
      }
    }
    if (ph === 'selfIntro') out.push('드디어 자기소개… | 이제 **진짜 정보**가 공개된다');
    if (ph === 'minigame') out.push(pickOne(rng, ['데이트권을 찾아라! | 마을 어딘가에 **숨어 있다**', '보물찾기 시작… | 데이트권의 **주인은 누구?**']));
    if (ph === 'date3Pick') out.push('데이트권의 주인공들, | 이제 **직접 고른다**');
    if (ph === 'randomAssign') out.push('이번엔 운명에 맡긴다… | **사다리타기!**');
    if (ph === 'finalChoice') out.push(pickOne(rng, ['이제 남은 건 단 하나, | **최종 선택**', '마지막 선택의 시간… | 마음은 **정해졌을까**']));
    if (ph === 'result') {
      const n = room.matches.length;
      if (n >= 3) out.push(`이게 무슨 일이죠?! | 최종 커플이 무려 **${n}쌍!!**`);
      else if (n > 0) out.push(`최종 커플 **${n}쌍** 탄생!! | 축하합니다`);
      else out.push('오늘 밤 인연마을… | **아무도 웃지 못했다**');
    }
  }

  if (event === 'speaker' && room.popular?.n >= 2 && data.pid === room.popular.pid) {
    out.push(room.popular.n >= 3 ? `@${A(data.pid)} 아 이게 뭔가요… | **너무 강한 분**이 나왔는데요?🔥` : `@${A(data.pid)} 화제의 주인공, | 드디어 **자기소개** 시작`);
  }

  if (event === 'treasure') {
    const p = room.participants.get(data.pid);
    const m = room.minigame;
    const mine = m.found.filter((f) => f.gender === p.gender).length;
    const total = m.total?.[p.gender] ?? m.total ?? 2;
    if (mine === 1) out.push(`${A(data.pid)} 데이트권 | **첫 번째로 확보!!**🔥`);
    else if (mine >= total) out.push(`${A(data.pid)}까지! | ${p.gender === 'male' ? '남자' : '여자'} 데이트권 **마감**`);
    else out.push(`${A(data.pid)}도 | 데이트권 **확보!**`);
  }

  if (event === 'pick' && data.target) {
    if (metBefore(room, data.picker, data.target, ['date1', 'date2'])) out.push(`${A(data.picker)}의 선택은 또 ${A(data.target)}! | 이건 **확신**인가요`);
    else if (room.popular?.n >= 2 && data.target === room.popular.pid) out.push(`${A(data.target)}의 인기, | **식을 줄 모른다**🔥`);
    else out.push(`${A(data.picker)}의 선택은… | **${A(data.target)}!**`);
  }

  if (event === 'date4') {
    const again = (data.pairs ?? []).filter(([a, b]) => metBefore(room, a, b, ['date1', 'date2', 'date3']));
    if (again.length === 1) out.push(`사다리마저 ${A(again[0][0])}·${AR(again[0][1])} | 다시 이어 줬다… **이건 운명?**`);
    else if (again.length > 1) out.push(`사다리가 다시 이어 준 커플만 **${again.length}쌍!** | 운명인가요`);
  }

  return out;
}
