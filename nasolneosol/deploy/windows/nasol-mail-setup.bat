@echo off
chcp 65001 >nul
echo ==============================================
echo  나솔너솔 입금 메일 설정 (lsevenn88@gmail.com)
echo.
echo  1) 먼저 서버 root 비밀번호를 물어봐 - 입력하고 Enter
echo  2) 다음에 지메일 "앱 비밀번호" 16자리를 물어봐 - 입력하고 Enter
echo     (구글 계정 - 보안 - 2단계 인증 - 앱 비밀번호 에서 만들기)
echo  둘 다 입력해도 화면에 글자가 안 보이는 게 정상이야
echo ==============================================
ssh -t -F NUL -o StrictHostKeyChecking=accept-new root@1.234.63.187 "cd /opt/nasolneosol-src && git pull -q --ff-only 2>/dev/null; python3 /opt/nasolneosol-src/nasolneosol/deploy/setup-bank-mail.py"
echo.
echo 끝났어. lsevenn88@gmail.com 메일함에 테스트 메일이 왔는지 봐 줘. 아무 키나 누르면 창이 닫혀.
pause >nul
