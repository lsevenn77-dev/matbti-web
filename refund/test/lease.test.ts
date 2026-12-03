import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CallBilling, type BillingEvent } from '../src/billing/lease.ts';

const A = 1;
const B = 2;
const settles = (ev: BillingEvent[]) => ev.filter((e) => e.type === 'settle');
const ended = (ev: BillingEvent[]) => ev.find((e) => e.type === 'end');

/** 두 사람이 5초마다 heartbeat 를 보내며 ms 동안 통화한다. 모든 이벤트를 돌려준다 */
function talk(b: CallBilling, from: number, ms: number, who: number[] = [A, B]): BillingEvent[] {
  const ev: BillingEvent[] = [];
  for (let t = from; t <= from + ms; t += 1000) {
    if ((t - from) % 5000 === 0) for (const u of who) ev.push(...(b.heartbeat('c1', u, t)?.events ?? []));
    ev.push(...b.tick(t));
  }
  return ev;
}

test('두 사람이 모두 연결된 뒤부터만 쌓인다', () => {
  const b = new CallBilling();
  b.open('c1', { userId: A, budgetSec: 600 }, { userId: B, budgetSec: 600 }, 0);
  b.heartbeat('c1', A, 0);
  b.tick(4000);
  const r = b.heartbeat('c1', B, 4000)!;
  assert.ok(r.events.some((e) => e.type === 'live' && e.at === 4000));
  talk(b, 5000, 55_000);
  const ev = b.end('c1', 'hangup', 60_000);
  assert.deepEqual(settles(ev).map((e) => e.totalSec), [56, 56]); // 4초 ~ 60초
  assert.equal(ended(ev)?.type === 'end' && ended(ev)!.reason, 'hangup');
});

test('한쪽이 끊긴 동안은 둘 다 차감하지 않는다', () => {
  const b = new CallBilling({ disconnectGraceMs: 60_000 });
  b.open('c1', { userId: A, budgetSec: 600 }, { userId: B, budgetSec: 600 }, 0);
  talk(b, 0, 20_000); // 0~20초 정상
  // B 가 20초 heartbeat 뒤로 30초 동안 사라진다 (리스 15초 → 35초까지 인정)
  talk(b, 21_000, 29_000, [A]);
  talk(b, 50_000, 10_000); // 50초에 B 복귀
  const ev = b.end('c1', 'hangup', 60_000);
  // 0~35 + 50~60 = 45초
  assert.deepEqual(settles(ev).map((e) => e.totalSec), [45, 45]);
});

test('먼저 바닥나는 사람의 잔액에서 서버가 끊는다', () => {
  const b = new CallBilling();
  b.open('c1', { userId: A, budgetSec: 600 }, { userId: B, budgetSec: 42 }, 0);
  const ev = talk(b, 0, 120_000);
  const end = ended(ev);
  assert.ok(end && end.type === 'end');
  assert.equal(end.reason, 'balance');
  assert.equal(end.at, 42_000);
  const last = settles(ev).filter((e) => e.final);
  assert.deepEqual(last.map((e) => e.totalSec), [42, 42]);
  assert.equal(b.heartbeat('c1', A, 43_000), null);
});

test('리스는 남은 잔액을 넘겨 주지 않는다', () => {
  const b = new CallBilling();
  b.open('c1', { userId: A, budgetSec: 10 }, { userId: B, budgetSec: 600 }, 0);
  b.heartbeat('c1', A, 0);
  const r = b.heartbeat('c1', B, 0)!;
  assert.equal(r.leaseUntil, 10_000);
  assert.equal(r.remainingSec, 10);
});

test('heartbeat 가 멈추면 리스 + 유예 뒤 끊김으로 끝내고, 리스 끝까지만 차감한다', () => {
  const b = new CallBilling({ disconnectGraceMs: 30_000 });
  b.open('c1', { userId: A, budgetSec: 600 }, { userId: B, budgetSec: 600 }, 0);
  talk(b, 0, 10_000); // 마지막 heartbeat 10초
  let ev: BillingEvent[] = [];
  for (let t = 11_000; t <= 60_000; t += 1000) ev.push(...b.tick(t));
  const end = ended(ev);
  assert.ok(end && end.type === 'end');
  assert.equal(end.reason, 'disconnect');
  assert.equal(end.at, 55_000); // 리스 끝 25초 + 유예 30초
  assert.deepEqual(settles(ev).filter((e) => e.final).map((e) => e.totalSec), [25, 25]);
});

test('연결 시간 안에 둘 다 붙지 않으면 차감 없이 끝난다', () => {
  const b = new CallBilling({ connectTimeoutMs: 20_000 });
  b.open('c1', { userId: A, budgetSec: 600 }, { userId: B, budgetSec: 600 }, 0);
  b.heartbeat('c1', A, 0);
  let ev: BillingEvent[] = [];
  for (let t = 1000; t <= 20_000; t += 1000) ev.push(...b.tick(t));
  const end = ended(ev);
  assert.ok(end && end.type === 'end' && end.reason === 'connect_timeout');
  assert.deepEqual(settles(ev).map((e) => e.totalSec), [0, 0]);
});

test('checkpoint 마다 누적 초로 정산하고 숫자는 줄지 않는다', () => {
  const b = new CallBilling({ checkpointMs: 30_000 });
  b.open('c1', { userId: A, budgetSec: 600 }, { userId: B, budgetSec: 600 }, 0);
  const ev = talk(b, 0, 95_000);
  const a = settles(ev).filter((e) => e.type === 'settle' && e.userId === A).map((e) => e.totalSec);
  assert.deepEqual(a, [30, 60, 90]);
});

test('통화 중 충전하면 그만큼 더 통화할 수 있다', () => {
  const b = new CallBilling();
  b.open('c1', { userId: A, budgetSec: 20 }, { userId: B, budgetSec: 600 }, 0);
  talk(b, 0, 10_000);
  b.addBudget('c1', A, 600);
  const ev = talk(b, 11_000, 30_000);
  assert.equal(ended(ev), undefined);
});

test('마지막 1초 미만은 설정에 따라 버리거나 올린다 (잔액은 넘지 않음)', () => {
  for (const [rounding, want] of [['floor', 12], ['ceil', 13]] as const) {
    const b = new CallBilling({ finalRounding: rounding });
    b.open('c1', { userId: A, budgetSec: 600 }, { userId: B, budgetSec: 600 }, 0);
    b.heartbeat('c1', A, 0);
    b.heartbeat('c1', B, 0);
    const ev = b.end('c1', 'hangup', 12_400);
    assert.deepEqual(settles(ev).map((e) => e.totalSec), [want, want]);
  }
});

test('통화에 없는 사람의 heartbeat 는 무시한다', () => {
  const b = new CallBilling();
  b.open('c1', { userId: A, budgetSec: 60 }, { userId: B, budgetSec: 60 }, 0);
  assert.equal(b.heartbeat('c1', 99, 0), null);
  assert.equal(b.heartbeat('nope', A, 0), null);
});

test('heartbeat 처리 중에 잔액이 바닥나도 마지막 정산을 잃지 않는다', () => {
  const b = new CallBilling();
  b.open('c1', { userId: A, budgetSec: 600 }, { userId: B, budgetSec: 10 }, 0);
  b.heartbeat('c1', A, 0);
  b.heartbeat('c1', B, 0);
  const r = b.heartbeat('c1', A, 10_000)!; // tick 없이 바로 10초에 heartbeat
  assert.equal(r.ended, true);
  assert.deepEqual(settles(r.events).map((e) => e.totalSec), [10, 10]);
  assert.equal(ended(r.events)?.type, 'end');
});
