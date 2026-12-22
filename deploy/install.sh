#!/usr/bin/env bash
# First installation on a clean Ubuntu 24.04 server. Safe to run again: existing settings and data are kept.
# Usage: bash deploy/install.sh
set -euo pipefail
cd "$(dirname "$0")"
compose() { sudo docker compose "$@"; }
step() { printf '\n==> %s\n' "$*"; }

# ask VAR "question" [secret]: reads one value; quotes and backslashes would break the .env file
ask() {
  local value
  while true; do
    if [[ ${3:-} == secret ]]; then read -rsp "$2: " value; echo; else read -rp "$2: " value; fi
    [[ $value == *[\'\\]* ]] || break
    echo "  Символи ' та \\ не підтримуються, введіть інше значення."
  done
  printf -v "$1" '%s' "$value"
}

step "Docker"
if ! sudo docker compose version >/dev/null 2>&1; then
  sudo apt-get update -q
  sudo apt-get install -yq docker.io docker-compose-v2
fi
sudo systemctl enable --now docker

if [[ -z $(swapon --show) ]]; then
  step "Файл підкачки 2 ГБ (на сервері мало пам'яті)"
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile >/dev/null
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

if [[ ! -f .env ]]; then
  step "Налаштування (паролі й токени на екрані не показуються)"
  while true; do
    ask DOMAIN "Адреса сервера без https:// (наприклад medguard-xyz.polandcentral.cloudapp.azure.com)"
    [[ $DOMAIN =~ ^[a-z0-9-]+(\.[a-z0-9-]+)+$ ]] && break
    echo "  Потрібна лише адреса малими літерами, без https:// і без /"
  done
  while true; do
    ask DEMO_PASSWORD "Новий пароль для демо-акаунтів (від 12 символів)" secret
    [[ ${#DEMO_PASSWORD} -ge 12 && $DEMO_PASSWORD != 'DemoPass-2026!' ]] && break
    echo "  Потрібно щонайменше 12 символів, і не пароль із README."
  done
  ask TELEGRAM_BOT_TOKEN "Токен Telegram-бота (Enter, щоб пропустити)" secret
  ask SMTP_USER "Адреса Gmail для листів (Enter, щоб пропустити)"
  SMTP_PASS=''
  if [[ -n $SMTP_USER ]]; then
    ask SMTP_PASS "Пароль застосунку Gmail (16 символів)" secret
    SMTP_PASS=${SMTP_PASS// /}
  fi

  image=ghcr.io/sofeya2610/medguard:latest
  sudo docker pull -q "$image" || {
    echo "Образ недоступний. Перевірте, що CI на GitHub зелений, а пакет medguard публічний (deploy/README.md, крок 2)."
    exit 1
  }
  read -r VAPID_PUBLIC_KEY VAPID_PRIVATE_KEY < <(sudo docker run --rm "$image" node -e \
    "import('web-push').then((m) => { const k = (m.default ?? m).generateVAPIDKeys(); console.log(k.publicKey, k.privateKey); })")
  [[ -n $VAPID_PRIVATE_KEY ]]

  umask 077
  cat > .env.new <<EOF
DOMAIN=$DOMAIN
JWT_ACCESS_SECRET=$(openssl rand -hex 32)
VAPID_PUBLIC_KEY=$VAPID_PUBLIC_KEY
VAPID_PRIVATE_KEY=$VAPID_PRIVATE_KEY
VAPID_SUBJECT=mailto:${SMTP_USER:-admin@$DOMAIN}
DEMO_PASSWORD='$DEMO_PASSWORD'
TELEGRAM_MODE=$([[ -n $TELEGRAM_BOT_TOKEN ]] && echo polling || echo off)
TELEGRAM_BOT_TOKEN='$TELEGRAM_BOT_TOKEN'
MAIL_DRIVER=$([[ -n $SMTP_USER ]] && echo smtp || echo console)
MAIL_FROM='MedGuard <${SMTP_USER:-no-reply@$DOMAIN}>'
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER='$SMTP_USER'
SMTP_PASS='$SMTP_PASS'
$(grep '^DRLZ_DATASET_URL=' .env.example)
EOF
  mv .env.new .env
fi

step "Запуск"
compose pull -q
compose up -d --wait

step "Демо-акаунти"
compose exec -T app node dist/db/seed-cli.js

step "Реальні ліки з Державного реєстру (кілька хвилин)"
drlz=ok
compose exec -T app node dist/cli/sync.js drlz --replace-demo || drlz=failed

step "База взаємодій DDInter (кілька хвилин)"
ddinter=ok
compose exec -T app node dist/cli/sync.js ddinter --download --replace-demo || ddinter=failed
compose restart app

step "Щоденна резервна копія о 03:00"
echo "0 3 * * * root bash $PWD/backup.sh >/dev/null" | sudo tee /etc/cron.d/medguard-backup >/dev/null

DOMAIN=$(sed -n 's/^DOMAIN=//p' .env)
printf '\nГотово: https://%s\n' "$DOMAIN"
[[ $drlz == ok ]] || echo "Реєстр ліків НЕ завантажився: увійдіть як адміністратор і завантажте CSV-файл на сторінці «Імпорт даних»."
[[ $ddinter == ok ]] || echo "DDInter НЕ завантажився: запустіть bash install.sh ще раз пізніше."
