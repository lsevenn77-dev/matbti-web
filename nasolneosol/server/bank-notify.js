// 운영자에게 보내는 입금 알림 메일 (SMTP). 앱거래소 결제 알림과 같은 방식.
//  - 손님이 자유이용팩을 신청하면 "입금 확인 요청" 메일 (입금자명 코드·금액·관리자 링크)
//  - 입금이 확인돼 지급되면 "지급 완료" 메일 (자동 확인인지 관리자 버튼인지)
// 설정 (/etc/nasolneosol.env, 비밀이라 저장소에 두지 않는다):
//   SMTP_USER=보내는 지메일 주소       (없으면 BANK_MAIL_USER 를 같이 쓴다)
//   SMTP_PASS=지메일 앱 비밀번호 16자리 (없으면 BANK_MAIL_PASS 를 같이 쓴다)
//   BANK_NOTIFY_EMAIL=받을 주소 (기본: SMTP_USER 자기 자신)
//   SMTP_HOST=smtp.gmail.com, SMTP_PORT=465 (기본값)
// 메일 자동 확인(IMAP)이 같은 메일함을 읽어도 이 알림은 입금 메일로 보지 않는다 (NOTIFY_DOMAIN 으로 거른다).

export const NOTIFY_DOMAIN = 'notify.nasolneosol';
export const NOTIFY_TAG = '[나솔너솔 알림]';

export function notifyMailConfig(env) {
  const user = env.SMTP_USER || env.BANK_MAIL_USER;
  const pass = String(env.SMTP_PASS || env.BANK_MAIL_PASS || '').replace(/\s+/g, '');
  if (!user || !pass) return null;
  const port = Number(env.SMTP_PORT || 465);
  if (![465, 587].includes(port)) return null;
  return { host: env.SMTP_HOST || 'smtp.gmail.com', port, user, pass, from: env.SMTP_FROM || user, to: env.BANK_NOTIFY_EMAIL || user };
}

/** 메일 보내는 함수를 만든다. cfg 가 없으면 아무것도 안 한다. 실패하면 1분·5분·15분 뒤 다시 보낸다 */
export function makeNotifier(cfg, { log = console, createTransport, retryMs = [60_000, 300_000, 900_000] } = {}) {
  if (!cfg) return Object.assign(async () => false, { stop() {} });
  const timers = new Set();
  let stopped = false;
  async function transport() {
    const make = createTransport ?? (await import('nodemailer')).default.createTransport;
    return make({
      host: cfg.host, port: cfg.port, secure: cfg.port === 465, requireTLS: cfg.port === 587,
      auth: { user: cfg.user, pass: cfg.pass }, connectionTimeout: 15_000, greetingTimeout: 15_000, socketTimeout: 30_000,
    });
  }
  async function attempt(mail, n) {
    if (stopped) return false;
    let t;
    try {
      t = await transport();
      await t.sendMail({
        from: { name: '나솔너솔 입금 알림', address: cfg.from }, to: cfg.to,
        subject: `${NOTIFY_TAG} ${mail.subject}`, text: mail.text,
        messageId: `<${mail.key}-${Date.now().toString(36)}@${NOTIFY_DOMAIN}>`,
      });
      return true;
    } catch (e) {
      log.error?.('[bank-notify] 메일 발송 실패:', e.code || e.message);
      if (n < retryMs.length && !stopped) {
        const timer = setTimeout(() => { timers.delete(timer); attempt(mail, n + 1); }, retryMs[n]);
        timer.unref?.();
        timers.add(timer);
      }
      return false;
    } finally {
      try { t?.close?.(); } catch {}
    }
  }
  const notify = (mail) => attempt(mail, 0);
  notify.stop = () => { stopped = true; for (const t of timers) clearTimeout(t); timers.clear(); };
  return notify;
}

const won = (n) => `${Number(n).toLocaleString('ko-KR')}원`;
const kst = (t) => new Date(t).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });

/** 알림 메일 내용 */
export function bankMail(event, o, { handle, adminUrl, approveUrl, account }) {
  if (event === 'requested') {
    return {
      key: `req-${o.orderId}`,
      subject: `입금 확인 요청 · ${o.depositor} · ${won(o.amount)}`,
      text: [
        '자유이용팩 입금 신청이 들어왔습니다. 아직 실제 입금은 확인되지 않았습니다.',
        `입금자명 코드: ${o.depositor}`, `금액: ${won(o.amount)}`, `상품: ${o.goodsName}`,
        `신청자: @${handle ?? '-'}`, `신청 시각: ${kst(o.createdAt)} (24시간 유효)`,
        `받는 계좌: ${account.bank} ${account.number} (${account.holder})`, '',
        '입금 메일 자동 확인이 켜져 있으면 입금 후 자동 지급됩니다.',
        '자동 지급이 안 되면 통장에서 위 입금자명·금액을 확인하고 아래 링크에서 [입금 확인 · 지급]을 눌러 주세요.',
        `📱 폰에서 바로 지급: ${approveUrl ?? adminUrl}`,
        `관리자 화면: ${adminUrl}`,
      ].join('\n'),
    };
  }
  return {
    key: `paid-${o.orderId}`,
    subject: `지급 완료 · ${o.depositor} · ${won(o.amount)} (${o.paidBy === 'mail' ? '자동 확인' : '관리자'})`,
    text: [
      '입금이 확인돼 자유이용팩을 지급했습니다.',
      `입금자명 코드: ${o.depositor}`, `금액: ${won(o.amount)}`, `신청자: @${handle ?? '-'}`,
      `지급 시각: ${kst(o.paidAt)}`, `확인 방법: ${o.paidBy === 'mail' ? '입금 메일 자동 확인' : '관리자 버튼'}`,
      `관리자: ${adminUrl}`,
    ].join('\n'),
  };
}
