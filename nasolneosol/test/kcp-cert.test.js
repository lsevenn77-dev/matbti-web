import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../server/index.js';
import { createKcpAdultVerification, loadKcpProvider } from '../server/kcp-cert.js';

const env = {
  DEV_TOOLS: '0', KCP_ENABLE: '1', KCP_CHAT_REQUIRED: '1', KCP_CERT_MODE: 'live',
  KCP_CERT_PUBLIC_ORIGIN: 'https://nasol.example', KCP_CERT_DI_HMAC_KEY: '12'.repeat(32),
};
const birth = '1998-07-18';
const successful = n => ({ res_cd: '0000', birth_day: '19980718', DI: 'fixture-DI-' + n,
  CI: 'fixture-CI', per_cert_no: 'fixture-receipt-' + n, phone_no: '01000000000', user_name: '테스트' });
const profile = { gender: 'female', birthDate: birth, age: 28, photoUrl: '/example.svg' };

function adapter() {
  const tx = [];
  return {
    host: 'cert.kcp.co.kr', mode: 'live', tx, count: 0, answer: null,
    async register(req) {
      const x = { ...req, regKey: 'txn' + tx.length };
      tx.push(x);
      return { url: 'https://cert.kcp.co.kr/cert/mock', regKey: x.regKey };
    },
    async lookup({ order, regKey }) {
      assert.ok(tx.some(x => x.order === order && x.regKey === regKey));
      this.count++;
      return this.answer;
    },
  };
}
const finished = tx => ({ param_opt_1: tx.state, res_cd: '0000', reg_cert_key: tx.regKey, ordr_idxx: tx.order });

test('DM policy preserves matches, blocks both parties until verified, and does not expose raw verification data', async t => {
  const provider = adapter();
  const app = createServer({ dataDir: null, voice: 'mock', env: { ...env, SOCIAL_FEATURES: '1' }, kcpProvider: provider });
  t.after(() => app.close());
  const port = await app.listen(0);
  const host = 'http://127.0.0.1:' + port;
  const a = app.store.createUser({ ...profile });
  const b = app.store.createUser({ ...profile, gender: 'male' });
  const c = app.store.createUser({ ...profile });
  app.rel.recordGame({ roomId: 'fixture', people: [a,b,c].map((u,i)=>({ userId:u.id, alias:'사용자'+i })), couples:[[a.id,b.id]] });
  app.rel.request(a.id, c.id);
  app.rel.respond(c.id, a.id, true);
  app.rel.send(b.id,a.id,'기존 대화');
  const api = async (path, u, body, method) => {
    const r = await fetch(host+path,{ method:method ?? (body ? 'POST' : 'GET'), headers:{Authorization:'Bearer '+u.token,'Content-Type':'application/json'},body:body ? JSON.stringify(body) : undefined });
    return { status:r.status, data:await r.json() };
  };
  const callback = async (params) => fetch(host+'/api/kcp/callback',{ method:'POST', redirect:'manual', body:new URLSearchParams(params) });
  const dm = u => api('/api/messages?with='+ (u === a ? b.id : a.id),u);
  assert.equal((await api('/api/social',a)).data.matches[0].id,b.id);
  assert.equal((await api('/api/social',a)).data.threads.length,0);
  assert.equal((await dm(a)).data.verification.required,true);
  assert.deepEqual((await dm(a)).data.messages,[]);
  assert.equal((await api('/api/messages',{token:'invalid'},{to:b.id,text:'안녕'})).status,401);
  assert.equal((await api('/api/messages',a,{to:b.id,text:'안녕'})).status,403);
  assert.equal((await api('/api/kcp/start',b,{notice:'adult-chat-v1',peer:c.id})).status,403);
  assert.equal((await api('/api/kcp/start',a,{peer:b.id})).status,400);
  const start = async (u,peer,mobile) => api('/api/kcp/start',u,{notice:'adult-chat-v1',peer:peer.id,mobile});
  assert.equal((await start(a,b,true)).data.page,'Y');
  const first = provider.tx[0];
  assert.equal(first.callback,'https://nasol.example/api/kcp/callback');
  provider.answer = successful(1);
  const done = await callback(finished(first));
  assert.equal(done.status,303);
  assert.equal(done.headers.get('location'),'/?adult_check=ok');
  assert.equal((await dm(a)).data.waitingForPeer,true);
  assert.equal((await api('/api/messages',a,{to:b.id,text:'상대 미인증'})).status,403);
  assert.equal((await api('/api/messages',c,{to:a.id,text:'동성 친구도 인증 필요'})).status,403);
  assert.equal((await api('/api/me',a)).data.kcpAdult,undefined);
  const saved = JSON.stringify(a.kcpAdult);
  assert.doesNotMatch(saved,/fixture|01000000000|19980718|테스트/);
  assert.equal((await start(b,a,false)).data.page,'N');
  provider.answer = successful(2);
  const desktop = finished(provider.tx[1]);
  delete desktop.param_opt_1;
  const two = await callback(desktop);
  assert.equal(two.headers.get('location'),'/kcp-return.html?adult_check=ok');
  assert.equal((await api('/api/messages',a,{to:b.id,text:'인증 후 전송'})).status,200);
  assert.equal((await dm(b)).data.messages.at(-1).text,'인증 후 전송');
  const change = await api('/api/me/birthdate',a,{birthDate:'1998-07-17',adultConsent:true});
  assert.equal(change.status,200,JSON.stringify(change.data));
  assert.equal((await dm(a)).data.verification.required,true);
});

test('request input, age result, provider receipts, expiration and single completion are enforced', async () => {
  const provider = adapter();
  let now = Date.parse('2026-12-08T11:00:00Z');
  const u={id:'one',token:'session-one',profile:{birthDate:birth}};
  const other={id:'two',token:'session-two',profile:{birthDate:birth}};
  const users=new Map([[u.id,u],[other.id,other]]);
  const store={users,get:id=>users.get(id),persist(){}};
  const svc=createKcpAdultVerification({env,store,minAge:19,provider,now:()=>now});
  const start = async (user=u) => { await svc.start(user,false); return finished(provider.tx.at(-1)); };
  provider.answer={...successful(1),birth_day:'20120718'};
  assert.equal((await svc.finish(await start(),()=>true)).outcome,'age');
  provider.answer={...successful(1),birth_day:'19980717'};
  assert.equal((await svc.finish(await start(),()=>true)).outcome,'mismatch');
  const canceled=await start();
  assert.equal((await svc.finish({...canceled,res_cd:'9999'},()=>true)).outcome,'retry');
  provider.answer=successful(1);
  const params=await start();
  const results = await Promise.all([svc.finish(params,()=>true),svc.finish(params,()=>true)]);
  assert.deepEqual(results.map(x=>x.outcome).sort(),['ok','retry']);
  assert.ok(svc.verified(u));
  provider.answer={...successful(2),DI:successful(1).DI};
  assert.equal((await svc.finish(await start(other),()=>true)).outcome,'linked');
  assert.equal(svc.verified(other),false);
  const expired=await start(other);
  now+=10*60_000;
  assert.equal((await svc.finish(expired,()=>true)).outcome,'retry');
  const testEnv={...env,KCP_CERT_MODE:'test',KCP_CERT_TEST_USERS:u.id};
  provider.mode='test';
  const sandbox=createKcpAdultVerification({env:testEnv,store,minAge:19,provider});
  assert.equal(sandbox.verified(u),false);
  assert.equal(sandbox.status(other).available,false);
});

test('unconfigured provider never enables verification, even when the DM gate is requested', () => {
  assert.equal(loadKcpProvider(env),null);
  const svc=createKcpAdultVerification({env,store:{},minAge:19,provider:null});
  assert.equal(svc.enforce,true);
  assert.equal(svc.status({profile:{birthDate:birth}}).available,false);
});

test('signup requires verified adult proof bound to the OAuth ticket and date before account creation', async t => {
  const provider = adapter();
  const app = createServer({ dataDir: null, voice: 'mock', env:{...env,KCP_CHAT_REQUIRED:'0',KCP_SIGNUP_REQUIRED:'1'}, kcpProvider:provider });
  t.after(() => app.close());
  const host = 'http://127.0.0.1:' + await app.listen(0);
  const post = async (path, body) => {
    const r=await fetch(host+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    return [r.status,await r.json()];
  };
  const ticket = sub => app.fixtureResolveIdentity({provider:'google',sub}).body.signupTicket;
  const a=ticket('new-a'), b=ticket('new-b');
  const old=app.store.createUser({...profile});
  const existing=await fetch(host+'/api/me',{headers:{Authorization:'Bearer '+old.token}});
  assert.equal(existing.status,200);
  const row={signupTicket:a,birthDate:birth,adultConsent:true,gender:'female',job:'QA',region:'QA',handle:'reviewtest',
    ageUp:5,ageDown:5,photo:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAMAAAUAAeen0lUAAAAASUVORK5CYII='};
  const start = (signupTicket, birthDate=birth, mobile=true) => post('/api/kcp/signup/start',{signupTicket,birthDate,mobile,notice:'adult-signup-v1'});
  const status = (signupTicket,birthDate=birth) => post('/api/kcp/signup/status',{signupTicket,birthDate});
  const callback = params => fetch(host+'/api/kcp/callback',{method:'POST',redirect:'manual',body:new URLSearchParams(params)});
  assert.equal((await post('/api/signup',{...row,signupTicket:undefined}))[0],401);
  assert.equal((await post('/api/signup',row))[0],403);
  assert.equal((await start(a,'2015-01-01'))[0],400);
  assert.equal((await start('not-a-ticket'))[0],401);
  assert.equal((await start(a))[1].page,'Y');
  provider.answer={...successful(1),birth_day:'20150101'};
  assert.equal((await callback(finished(provider.tx.at(-1)))).headers.get('location'),'/?signup_check=age');
  assert.equal((await status(a))[1].verified,false);
  assert.equal((await start(a,birth,false))[1].page,'N');
  provider.answer=successful(1);
  const result=await callback(finished(provider.tx.at(-1)));
  assert.equal(result.headers.get('location'),'/kcp-return.html?signup_check=ok');
  assert.equal((await status(a))[1].verified,true);
  assert.equal((await status(a,'1998-07-17'))[1].verified,false);
  assert.equal((await status(b))[1].verified,false);
  assert.equal((await post('/api/signup',{...row,signupTicket:b}))[0],403);
  assert.equal(app.store.users.size,1);
  const finishedSignups=await Promise.all([post('/api/signup',row),post('/api/signup',row)]);
  const [response,account]=finishedSignups.find(([code])=>code===200) ?? finishedSignups[0];
  assert.equal(response,200,JSON.stringify(finishedSignups));
  assert.equal(finishedSignups.filter(([code])=>code===200).length,1);
  const saved=app.store.byToken(account.token);
  assert.equal(app.store.byHandle('reviewtest'),saved);
  assert.equal(app.store.byIdentity('google','new-a'),saved);
  assert.doesNotMatch(JSON.stringify(saved.kcpAdult),/fixture|01000000000|19980718/);
  assert.equal(account.me.kcpAdult,undefined);
  assert.equal((await post('/api/signup',row))[0],401);
  assert.equal((await start(b))[0],200);
  provider.answer={...successful(2),DI:successful(1).DI};
  assert.equal((await callback(finished(provider.tx.at(-1)))).headers.get('location'),'/?signup_check=linked');
  assert.equal((await status(b))[1].verified,false);
});
test('required signup remains blocked when the live provider is unavailable', async t => {
  const app=createServer({dataDir:null,voice:'mock',env:{...env,KCP_SIGNUP_REQUIRED:'1'}});
  t.after(()=>app.close());
  const host='http://127.0.0.1:'+await app.listen(0);
  const info=await fetch(host+'/api/info').then(r=>r.json());
  assert.deepEqual(info.signupKcp,{required:true,available:false});
});
test('adult gate: unverified members cannot pay until phone verification; verified birth date replaces the profile one', async t => {
  const provider = adapter();
  const app = createServer({ dataDir: null, voice: 'mock', env: { ...env, KCP_CHAT_REQUIRED: '0', KCP_SIGNUP_REQUIRED: '1' }, kcpProvider: provider });
  t.after(() => app.close());
  const host = 'http://127.0.0.1:' + await app.listen(0);
  const u = app.store.createUser({ ...profile, gender: 'male', birthDate: '1990-01-01', age: 36 });
  const api = async (path, body) => {
    const r = await fetch(host + path, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + u.token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json() };
  };
  assert.deepEqual((await api('/api/me')).data.adult, { required: true, verified: false });
  const order = await api('/api/pay/order', { product: 'premium30' });
  assert.equal(order.status, 403);
  assert.equal(order.data.needAdult, true);
  assert.equal((await api('/api/kcp/adult/start', { mobile: true })).status, 400);
  const s = await api('/api/kcp/adult/start', { mobile: true, notice: 'adult-gate-v1' });
  assert.equal(s.status, 200);
  assert.equal(s.data.page, 'Y');
  provider.answer = successful(7); // 1998-07-18: 프로필(1990-01-01)과 다르다
  const r = await fetch(host + '/api/kcp/callback', { method: 'POST', redirect: 'manual', body: new URLSearchParams(finished(provider.tx.at(-1))) });
  assert.equal(r.headers.get('location'), '/?adult_check=ok');
  const me = (await api('/api/me')).data;
  assert.deepEqual(me.adult, { required: true, verified: true });
  assert.equal(me.profile.birthDate, birth);
  assert.equal((await api('/api/kcp/adult/start', { notice: 'adult-gate-v1' })).data.verified, true);
  assert.notEqual((await api('/api/pay/order', { product: 'premium30' })).status, 403);
});
test('adult gate: the payment review account counts as verified', async t => {
  const app = createServer({ dataDir: null, voice: 'mock', env: { ...env, KCP_CHAT_REQUIRED: '0', KCP_SIGNUP_REQUIRED: '1' }, kcpProvider: adapter(), reviewAccounts: true });
  t.after(() => app.close());
  const host = 'http://127.0.0.1:' + await app.listen(0);
  const u = [...app.store.users.values()].find(x => x.reviewAccount);
  const me = await fetch(host + '/api/me', { headers: { Authorization: 'Bearer ' + u.token } }).then(r => r.json());
  assert.deepEqual(me.adult, { required: true, verified: true });
  const other = app.store.createUser({ ...profile });
  const me2 = await fetch(host + '/api/me', { headers: { Authorization: 'Bearer ' + other.token } }).then(r => r.json());
  assert.equal(me2.adult.verified, false);
});
