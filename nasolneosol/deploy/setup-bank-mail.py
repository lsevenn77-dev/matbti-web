#!/usr/bin/env python3
"""나솔너솔 입금 메일 설정. 서버에서 직접 실행한다 (비밀번호를 명령어 인자나 채팅에 넣지 않는다).

    sudo python3 /opt/nasolneosol-src/nasolneosol/deploy/setup-bank-mail.py
    (윈도우: deploy/windows/nasol-mail-setup.bat 더블클릭)

하나의 지메일 + 앱 비밀번호로 두 가지가 켜진다:
  1) 운영자 알림 메일 — 신청 들어오면 '입금 확인 요청', 지급되면 '지급 완료' (앱거래소와 같은 방식)
  2) 입금 메일 자동 확인 — 토스뱅크 입금 알림 메일을 1분마다 읽어 입금자명 코드가 맞으면 자동 지급
"""
import getpass
import imaplib
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import make_msgid
import os
import pathlib
import re
import subprocess
import tempfile

ADDRESS = 'lsevenn88@gmail.com'  # 사이트 고객센터 주소 (보내는 곳·받는 곳 모두)

target = pathlib.Path('/etc/nasolneosol.env')
if not target.is_file():
    raise SystemExit('/etc/nasolneosol.env 가 없어요. deploy/install.sh 를 먼저 실행해 주세요.')
print('나솔너솔 입금 메일 설정')
print('메일 주소: ' + ADDRESS)
print('구글 계정 → 보안 → 2단계 인증 → 앱 비밀번호 에서 만든 16자리를 넣어 주세요 (일반 비밀번호 아님).')
user = ADDRESS
secret = getpass.getpass('앱 비밀번호 (화면에 안 보임): ').replace(' ', '').strip()
if not re.fullmatch(r'[A-Za-z0-9]{16}', secret):
    raise SystemExit('16자리 앱 비밀번호가 아니에요. 설정은 바꾸지 않았어요.')
sender = ''

# 저장하기 전에 실제로 보내 보고 (SMTP), 메일함도 열어 본다 (IMAP)
message = EmailMessage()
message['From'] = user
message['To'] = user
message['Subject'] = '[나솔너솔 알림] 입금 알림 메일 연결 확인 (테스트)'
message['Message-ID'] = make_msgid(domain='notify.nasolneosol')
message.set_content('나솔너솔 입금 알림 메일 연결 확인입니다. 실제 입금은 없습니다.\n'
                    '앞으로 자유이용팩 신청이 들어오면 "입금 확인 요청", 지급되면 "지급 완료" 메일이 이 주소로 옵니다.\n'
                    '관리자: https://nasol.dasi-on.co.kr/admin.html')
try:
    with smtplib.SMTP_SSL('smtp.gmail.com', 465, context=ssl.create_default_context(), timeout=20) as smtp:
        smtp.login(user, secret)
        smtp.send_message(message)
    with imaplib.IMAP4_SSL('imap.gmail.com', 993, ssl_context=ssl.create_default_context()) as imap:
        imap.login(user, secret)
        imap.select('INBOX', readonly=True)
except Exception as error:  # 비밀번호는 출력하지 않는다
    raise SystemExit(f'지메일 연결 실패 ({type(error).__name__}). 앱 비밀번호와 IMAP 사용 설정을 확인해 주세요. 설정은 바꾸지 않았어요.')
print('테스트 메일 보냄 · 메일함 읽기 확인 완료')

text = target.read_text()
updates = {'SMTP_HOST': 'smtp.gmail.com', 'SMTP_PORT': '465', 'SMTP_USER': user, 'SMTP_PASS': secret,
           'BANK_NOTIFY_EMAIL': user, 'BANK_MAIL_USER': user, 'BANK_MAIL_PASS': secret, 'BANK_MAIL_FROM': sender}
for key, value in updates.items():
    line = f'{key}={value}'
    if re.search(rf'^{key}=.*$', text, re.M):
        text = re.sub(rf'^{key}=.*$', lambda _: line, text, flags=re.M)
    else:
        text = text.rstrip() + '\n' + line + '\n'
fd, temporary = tempfile.mkstemp(prefix='.nasol-env-', dir=target.parent)
try:
    with os.fdopen(fd, 'w') as output:
        os.fchmod(output.fileno(), 0o600)
        output.write(text)
    os.replace(temporary, target)
finally:
    if os.path.exists(temporary):
        os.unlink(temporary)
subprocess.run(['systemctl', 'restart', 'nasolneosol'], check=True)
print('설정 완료! lsevenn88@gmail.com 에 테스트 메일이 갔어요. 이제 신청·지급 때마다 메일이 와요.')
print('로그 확인: journalctl -u nasolneosol -n 50 | grep bank')
