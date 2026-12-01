#!/usr/bin/env bash
# 나솔너솔: Cloudflare 프록시 없이 한국 서버에 직접 연결 (nginx + Let's Encrypt)
#   ssh root@서버 "curl -fsSL https://raw.githubusercontent.com/lsevenn77-dev/matbti-web/claude/modest-clarke-uuqbr9/nasolneosol/deploy/direct.sh | bash"
#
# 왜: Cloudflare 무료 요금제에서 한국 접속이 미국(시애틀) 거점을 거쳐, 서버까지 왕복에 수 초~수십 초가 걸렸다.
#     서버에 바로 붙으면 0.01초대.
#
# 하는 일 (https.sh 의 nginx 방식으로 설치된 서버 기준):
#   1) certbot 설치, 인증용 경로(/.well-known/acme-challenge) 열기
#   2) Let's Encrypt 정식 인증서 발급 (자동 갱신, 갱신되면 nginx 다시 읽기)
#   3) nginx 설정 교체: 정식 인증서, http2, gzip, http → https 이동, 접속자 IP 를 nginx 가 직접 기록
# Cloudflare 주황 구름이 켜진 상태에서 먼저 실행해도 된다 (전환 전에도 지금처럼 동작).
# 실행이 끝나면 Cloudflare DNS 에서 nasol 레코드를 'DNS 전용'(회색 구름)으로 바꾼다.
# 다시 실행해도 안전하다. 설정 검사에 실패하면 이전 설정으로 되돌린다.
set -euo pipefail

DOMAIN="${DOMAIN:-nasol.dasi-on.co.kr}"
PORT="${PORT:-8080}"
CONF=/etc/nginx/conf.d/nasolneosol.conf
WEBROOT=/var/www/nasol-acme
SELF_CERT=/etc/nginx/nasol-ssl/cert.pem
SELF_KEY=/etc/nginx/nasol-ssl/key.pem
LE_DIR="/etc/letsencrypt/live/$DOMAIN"

[ "$(id -u)" = "0" ] || { echo "root 로 실행해 줘"; exit 1; }
command -v nginx >/dev/null || { echo "nginx 가 없어. 이 스크립트는 https.sh 의 nginx 방식 서버용이야"; exit 1; }
say() { echo -e "\n\033[1;33m▶ $*\033[0m"; }

# 공통 프록시 설정.
# 직접 연결에서는 브라우저가 CF-Connecting-IP·X-Forwarded-For 를 마음대로 보낼 수 있으니 nginx 가 덮어쓴다.
# 단, 전환 전(아직 Cloudflare 경유)에는 Cloudflare 가 보낸 값을 그대로 넘긴다.
PROXY="
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$nasol_conn;
        proxy_set_header Host \$host;
        proxy_set_header CF-Connecting-IP \$nasol_cf_ip;
        proxy_set_header X-Forwarded-For \$nasol_client_ip;
        proxy_set_header X-Real-IP \$nasol_client_ip;
        proxy_set_header X-Forwarded-Proto https;
        proxy_read_timeout 3600s;"

GZIP="
    gzip on;
    gzip_vary on;
    gzip_proxied any;
    gzip_comp_level 5;
    gzip_min_length 1024;
    gzip_types text/css text/javascript application/javascript application/json application/manifest+json image/svg+xml model/gltf+json;"

write_conf() {
  local cert="$1" key="$2"
  cat > "$CONF" <<EOF
# 나솔너솔 (직접 연결, Let's Encrypt). 자동 생성: deploy/direct.sh
map \$http_upgrade \$nasol_conn { default upgrade; '' close; }
# Cloudflare 를 거쳐 왔는지: 거쳐 왔으면 Cloudflare 가 알려 준 접속자 IP, 아니면 실제 접속 주소
geo \$nasol_from_cf {
    default 0;
    173.245.48.0/20 1; 103.21.244.0/22 1; 103.22.200.0/22 1; 103.31.4.0/22 1;
    141.101.64.0/18 1; 108.162.192.0/18 1; 190.93.240.0/20 1; 188.114.96.0/20 1;
    197.234.240.0/22 1; 198.41.128.0/17 1; 162.158.0.0/15 1; 104.16.0.0/13 1;
    104.24.0.0/14 1; 172.64.0.0/13 1; 131.0.72.0/22 1;
}
map "\$nasol_from_cf:\$http_cf_connecting_ip" \$nasol_cf_ip { "~^1:(?<ip>.+)\$" \$ip; default ""; }
map \$nasol_cf_ip \$nasol_client_ip { "" \$remote_addr; default \$nasol_cf_ip; }

server {
    listen 80;
    server_name $DOMAIN;
    location ^~ /.well-known/acme-challenge/ { root $WEBROOT; default_type text/plain; }
    location / {
        # 직접 들어온 http 는 https 로. Cloudflare 경유(Flexible 모드)일 때는 이동시키면 무한 반복되니 그대로 처리
        if (\$nasol_from_cf = 0) { return 301 https://\$host\$request_uri; }$PROXY
    }$GZIP
}

server {
    listen 443 ssl http2;
    server_name $DOMAIN;
    ssl_certificate     $cert;
    ssl_certificate_key $key;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:nasol_ssl:10m;
    ssl_session_timeout 1d;
    client_max_body_size 10m;$GZIP
    location ^~ /.well-known/acme-challenge/ { root $WEBROOT; default_type text/plain; }
    location / {$PROXY
    }
}
EOF
}

apply_conf() {
  if nginx -t >/dev/null 2>&1; then
    systemctl reload nginx
  else
    nginx -t 2>&1 | tail -3
    echo "  nginx 설정 검사 실패 → 이전 설정으로 되돌릴게"
    cp "$BACKUP" "$CONF"; nginx -t >/dev/null 2>&1 && systemctl reload nginx
    exit 1
  fi
}

BACKUP="$CONF.bak-$(date +%Y%m%d-%H%M%S)"
[ -f "$CONF" ] && cp "$CONF" "$BACKUP" || : > "$BACKUP"

say "certbot 설치"
if ! command -v certbot >/dev/null; then
  if command -v apt-get >/dev/null; then apt-get update -y >/dev/null && apt-get install -y certbot >/dev/null
  elif command -v dnf >/dev/null; then dnf install -y certbot >/dev/null
  else echo "certbot 을 설치할 수 없어 (apt/dnf 없음)"; exit 1; fi
fi
certbot --version

mkdir -p "$WEBROOT"
if [ -f "$LE_DIR/fullchain.pem" ]; then
  say "이미 정식 인증서가 있어 → 설정만 갱신"
else
  say "인증용 경로 열기 (지금 인증서 그대로)"
  [ -f "$SELF_CERT" ] || { mkdir -p /etc/nginx/nasol-ssl; openssl req -x509 -nodes -newkey rsa:2048 -days 3650 -subj "/CN=$DOMAIN" -keyout "$SELF_KEY" -out "$SELF_CERT" >/dev/null 2>&1; }
  write_conf "$SELF_CERT" "$SELF_KEY"
  apply_conf

  say "Let's Encrypt 인증서 발급: $DOMAIN"
  certbot certonly --webroot -w "$WEBROOT" -d "$DOMAIN" \
    --non-interactive --agree-tos --register-unsafely-without-email --keep-until-expiring
fi

# 갱신되면 nginx 가 새 인증서를 읽도록
mkdir -p /etc/letsencrypt/renewal-hooks/deploy
cat > /etc/letsencrypt/renewal-hooks/deploy/nasol-nginx-reload.sh <<'EOF'
#!/bin/sh
systemctl reload nginx
EOF
chmod +x /etc/letsencrypt/renewal-hooks/deploy/nasol-nginx-reload.sh

say "nginx 에 정식 인증서 적용"
write_conf "$LE_DIR/fullchain.pem" "$LE_DIR/privkey.pem"
apply_conf

systemctl list-timers --all 2>/dev/null | grep -q certbot && echo "  자동 갱신 타이머: 켜짐" || echo "  자동 갱신 타이머를 못 찾았어 (cron 확인 필요)"

say "확인"
issuer=$(echo | openssl s_client -connect 127.0.0.1:443 -servername "$DOMAIN" 2>/dev/null | openssl x509 -noout -issuer 2>/dev/null || true)
echo "  인증서 발급자: ${issuer:-확인 못 함}"
case "$issuer" in
  *"Let's Encrypt"*) say "완료! 바깥에서 인증서를 한 번 더 확인한 뒤, Cloudflare DNS 에서 nasol 레코드를 'DNS 전용'(회색 구름)으로 바꿔 줘" ;;
  *) echo "  정식 인증서가 보이지 않아. 회색 구름으로 바꾸지 마"; exit 1 ;;
esac
