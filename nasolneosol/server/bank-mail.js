// 입금 알림 메일 읽기 (IMAP). 1분마다 최근 메일을 읽어 본문을 onMail(text, id) 로 넘긴다.
// 설정 (/etc/nasolneosol.env, 비밀이라 저장소에 두지 않는다):
//   BANK_MAIL_USER=받는 메일 주소 (예: 지메일)
//   BANK_MAIL_PASS=앱 비밀번호 (지메일: 구글 계정 → 보안 → 2단계 인증 → 앱 비밀번호)
//   BANK_MAIL_HOST=imap.gmail.com (기본값)
//   BANK_MAIL_FROM=보낸 사람에 들어가는 글자 (선택, 예: toss) — 넣으면 그 메일만 읽는다
// 메일은 읽음 표시를 바꾸지 않는다 (사장님이 메일함에서 그대로 볼 수 있게).

import { NOTIFY_DOMAIN } from './bank-notify.js';

const DAY = 24 * 60 * 60 * 1000;

export function bankMailConfig(env) {
  // 알림 메일(SMTP_USER/PASS)과 같은 지메일이면 한 번만 적어도 된다
  const user = env.BANK_MAIL_USER || env.SMTP_USER;
  const pass = String(env.BANK_MAIL_PASS || env.SMTP_PASS || '').replace(/\s+/g, '');
  if (!user || !pass) return null;
  return {
    host: env.BANK_MAIL_HOST || 'imap.gmail.com',
    port: Number(env.BANK_MAIL_PORT || 993),
    user,
    pass,
    from: (env.BANK_MAIL_FROM || '').toLowerCase(),
  };
}

/** 메일 읽기를 시작한다. stop() 을 돌려준다 */
export function startBankMail(cfg, onMail, { intervalMs = 60_000, log = console } = {}) {
  if (!cfg) return () => {};
  const seen = new Set(); // 이미 넘긴 메일 (Message-ID)
  let timer = null;
  let stopped = false;
  let running = false;
  async function poll() {
    if (running || stopped) return;
    running = true;
    let client;
    try {
      const { ImapFlow } = await import('imapflow');
      const { simpleParser } = await import('mailparser');
      client = new ImapFlow({ host: cfg.host, port: cfg.port, secure: true, auth: { user: cfg.user, pass: cfg.pass }, logger: false });
      await client.connect();
      const lock = await client.getMailboxLock('INBOX');
      try {
        const query = { since: new Date(Date.now() - DAY) };
        if (cfg.from) query.from = cfg.from;
        for await (const msg of client.fetch(query, { source: true, envelope: true })) {
          const id = msg.envelope?.messageId || `${msg.uid}`;
          if (seen.has(id)) continue;
          seen.add(id);
          if (String(id).includes(`@${NOTIFY_DOMAIN}`)) continue; // 우리가 보낸 알림 메일
          const mail = await simpleParser(msg.source);
          const body = mail.text || String(mail.html || '').replace(/<[^>]+>/g, ' ');
          await onMail(`${mail.subject ?? ''}\n${body}`, id);
        }
      } finally {
        lock.release();
      }
      if (seen.size > 5000) seen.clear();
    } catch (e) {
      log.error?.('[bank-mail] 메일 확인 실패:', e.message);
    } finally {
      try { await client?.logout(); } catch {}
      running = false;
    }
  }
  poll();
  timer = setInterval(poll, intervalMs);
  timer.unref?.();
  return () => { stopped = true; clearInterval(timer); };
}
