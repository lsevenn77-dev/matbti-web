// 폰용 입금 지급 화면: 메일 보고 → 통장에서 입금 확인 → 여기서 '지급'
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SLOT = 'nsns_admin_key';
const won = (n) => `${Number(n).toLocaleString('ko-KR')}원`;
const when = (t) => (t ? new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '');
const G = { male: '남', female: '여' };
const STATUS = { pending: '입금 대기', expired: '기간 지남', paid: '지급 완료', canceled: '취소', orphan: '탈퇴 회원' };

function getKey() {
  try { return sessionStorage.getItem(SLOT) || localStorage.getItem(SLOT) || ''; } catch { return ''; }
}
function setKey(k, remember) {
  try { sessionStorage.setItem(SLOT, k); if (remember) localStorage.setItem(SLOT, k); } catch {}
}
function clearKey() {
  try { sessionStorage.removeItem(SLOT); localStorage.removeItem(SLOT); } catch {}
}
function toast(t) {
  const el = $('#toast');
  el.textContent = t;
  el.hidden = false;
  clearTimeout(el._t);
  el._t = setTimeout(() => (el.hidden = true), 2600);
}
async function api(path, body) {
  const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'x-admin-key': getKey() }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 503 || r.status === 429) {
    clearKey();
    showLogin(j.error || '키를 다시 넣어 줘');
    throw new Error(j.error);
  }
  if (!r.ok) throw new Error(j.error || '실패했어');
  return j;
}

function showLogin(err = '') {
  $('#login').hidden = false;
  $('#panel').hidden = true;
  $('#btn-refresh').hidden = $('#count').hidden = true;
  $('#login-err').textContent = err;
}
$('#btn-login').addEventListener('click', async () => {
  const k = $('#key').value.trim();
  if (!k) return;
  setKey(k, $('#remember').checked);
  $('#key').value = '';
  load();
});
$('#key').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btn-login').click(); });
$('#btn-logout').addEventListener('click', () => { clearKey(); if (linkToken()) history.replaceState(null, '', location.pathname); $('#btn-logout').textContent = '이 폰에서 로그아웃'; showLogin(); });
$('#btn-refresh').addEventListener('click', () => load());

const hashParam = (k) => new URLSearchParams(location.hash.slice(1)).get(k);
// 메일 링크: #a=주문번호.토큰 (예전 형식 #o=..&t=.. 도 받는다)
const linkPair = () => { const a = hashParam('a'); const i = a ? a.lastIndexOf('.') : -1; return i > 0 ? [a.slice(0, i), a.slice(i + 1)] : [hashParam('o'), hashParam('t')]; };
const focusId = () => linkPair()[0];
const linkToken = () => linkPair()[1];

// 메일 링크로 들어오면 관리자 키 없이 그 신청 하나만 보인다
async function loadLink() {
  const r = await fetch('/api/approve/view', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ o: focusId(), t: linkToken() }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { showLogin(j.error || '링크가 맞지 않아'); return; }
  $('#login').hidden = true;
  $('#panel').hidden = false;
  $('#btn-refresh').hidden = false;
  const open = j.order.status === 'pending' || j.order.status === 'expired';
  $('#count').hidden = !open;
  $('#count').textContent = 1;
  $('#pending').innerHTML = card(j.order, true);
  $('#done').innerHTML = '<div class="empty">전체 목록은 관리자 키로 들어가면 보여</div>';
  $('#mail-state').textContent = '📧 메일 링크로 들어왔어. 이 링크는 이 신청 하나만 지급·취소할 수 있어 (7일 유효).';
  $('#btn-logout').textContent = '관리자 키로 전체 보기';
}
const linkMode = () => !!(focusId() && linkToken() && !getKey());

function card(o, focus) {
  const who = o.user ? `@${esc(o.user.handle ?? o.user.id)} · ${G[o.user.gender] ?? ''} ${o.user.age ?? ''}` : '탈퇴 회원';
  const open = o.status === 'pending' || o.status === 'expired';
  return `<article class="card${focus ? ' focus' : ''}${open ? '' : ' done'}" data-id="${esc(o.orderId)}">
    <div class="row"><span class="code">${esc(o.depositor)}</span>${open ? '<button type="button" class="copy" data-copy>코드 복사</button>' : `<span class="tag ${o.status === 'paid' ? 'paid' : ''}">${STATUS[o.status] ?? esc(o.status)}${o.paidBy ? (o.paidBy === 'mail' ? ' · 자동' : ' · 직접') : ''}</span>`}</div>
    <div class="row"><span class="amt">${won(o.amount)}</span><span class="meta">${who}</span></div>
    <div class="meta">신청 ${when(o.createdAt)}${o.paidAt ? ` · 지급 ${when(o.paidAt)}` : ''}${o.status === 'expired' ? ' · 24시간 지남 (입금됐으면 지급해도 돼)' : ''}</div>
    ${open ? `<div class="acts"><button type="button" class="go" data-grant>입금 확인 · 지급</button><button type="button" class="no" data-cancel>취소</button></div>` : ''}
  </article>`;
}

async function load() {
  if (linkMode()) return loadLink();
  if (!getKey()) return showLogin(focusId() ? '이 메일은 업데이트 전에 온 거라 지급 링크가 없어. 손님이 신청하기를 다시 누르면 링크 든 메일이 새로 와. 아니면 관리자 키를 넣어 줘.' : '');
  let data;
  try { data = await api('/api/admin/bank-orders'); } catch (e) { if (!$('#login').hidden) return; toast(e.message); return; }
  $('#login').hidden = true;
  $('#panel').hidden = false;
  $('#btn-refresh').hidden = false;
  const f = focusId();
  const open = data.orders.filter((o) => o.status === 'pending' || o.status === 'expired');
  const done = data.orders.filter((o) => !open.includes(o)).slice(0, 15);
  open.sort((a, b) => (a.orderId === f ? -1 : b.orderId === f ? 1 : b.createdAt - a.createdAt));
  $('#count').hidden = !open.length;
  $('#count').textContent = open.length;
  document.title = open.length ? `(${open.length}) 나솔 입금 지급` : '나솔 입금 지급';
  $('#pending').innerHTML = open.length ? open.map((o) => card(o, o.orderId === f)).join('') : '<div class="card empty">지급 기다리는 신청이 없어 🙌</div>';
  $('#done').innerHTML = done.length ? done.map((o) => card(o, o.orderId === f)).join('') : '<div class="empty">아직 없어</div>';
  $('#mail-state').textContent = data.mail
    ? '📬 입금 메일 자동 확인 켜짐: 입금 메일에 코드와 금액이 있으면 자동 지급돼. 안 되면 통장 확인 후 여기서 지급.'
    : '📭 입금 메일 자동 확인 꺼짐: 통장에서 입금 확인 후 여기서 지급해 줘.';
  if (f) document.querySelector(`[data-id="${CSS.escape(f)}"]`)?.scrollIntoView({ block: 'center' });
}

document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-grant],[data-cancel],[data-copy]');
  if (!el) return;
  const box = el.closest('[data-id]');
  const id = box.dataset.id;
  const code = box.querySelector('.code').textContent;
  const amt = box.querySelector('.amt').textContent;
  if (el.hasAttribute('data-copy')) {
    try { await navigator.clipboard.writeText(code); toast('복사했어'); } catch { toast(code); }
    return;
  }
  const grant = el.hasAttribute('data-grant');
  if (!confirm(grant ? `통장에 '${code}' 이름으로 ${amt} 들어온 거 확인했어?\n누르면 바로 자유이용팩 30일이 지급돼.` : `'${code}' 신청을 취소할까?`)) return;
  el.disabled = true;
  try {
    if (linkMode()) {
      const r = await fetch(grant ? '/api/approve/grant' : '/api/approve/cancel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ o: id, t: linkToken() }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || '실패했어');
    } else {
      await api(grant ? '/api/admin/bank-grant' : '/api/admin/bank-cancel', { orderId: id });
    }
    toast(grant ? `✅ ${code} 지급 완료` : '취소했어');
    if (focusId() === id && !linkMode()) history.replaceState(null, '', location.pathname);
  } catch (err) {
    toast(err.message);
  }
  load();
});

window.addEventListener('hashchange', load);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
setInterval(() => { if (!document.hidden && !$('#panel').hidden) load(); }, 20_000);
load();
