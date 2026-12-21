#!/usr/bin/env python3
"""나솔너솔 입금 메일 설정. 서버에서 직접 실행한다 (비밀번호를 명령어 인자나 채팅에 넣지 않는다).

    sudo python3 /opt/nasolneosol-src/nasolneosol/deploy/setup-bank-mail.py

하나의 지메일 + 앱 비밀번호로 두 가지가 켜진다:
  1) 운영자 알림 메일 — 신청 들어오면 '입금 확인 요청', 지급되면 '지급 완료' (앱거래소와 같은 방식)
  2) 입금 메일 자동 확인 — 토스뱅크 입금 알림 메일을 1분마다 읽어 입금자명 코드가 맞으면 자동 지급
"""
import getpass
import os
import pathlib
import re
import subprocess
import tempfile

target = pathlib.Path('/etc/nasolneosol.env')
if not target.is_file():
    raise SystemExit('/etc/nasolneosol.env 가 없어요. deploy/install.sh 를 먼저 실행해 주세요.')
user = input('알림 받을 지메일 주소: ').strip()
if not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', user):
    raise SystemExit('메일 주소를 확인해 주세요.')
secret = getpass.getpass('지메일 앱 비밀번호 16자리 (화면에 안 보임): ').replace(' ', '')
if not re.fullmatch(r'[A-Za-z]{16}', secret):
    raise SystemExit('16자리 지메일 앱 비밀번호를 넣어 주세요. 일반 로그인 비밀번호가 아니에요.')
sender = input('입금 알림 보내는 곳 거르기 (예: tossbank, 비우면 모든 메일 확인): ').strip()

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
print('설정 완료. 상점에서 자유이용팩 신청을 한 번 눌러 보면 "입금 확인 요청" 메일이 와요.')
print('로그 확인: journalctl -u nasolneosol -n 50 | grep bank')
