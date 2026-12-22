# Деплой MedGuard в Azure

```
push у main → GitHub Actions: перевірки й тести → Docker-образ у ghcr.io → сервер в Azure: Caddy (HTTPS) → MedGuard → SQLite
```

| Файл | Навіщо |
|---|---|
| `../.github/workflows/ci.yml` | лінтер, типи, тести, збірка, перевірка та публікація образу |
| `../Dockerfile` | один образ: API, вебзастосунок, інструменти бази |
| `compose.yaml`, `Caddyfile` | запуск на сервері та HTTPS |
| `install.sh` | перше встановлення на сервер |
| `update.sh` | оновлення до нової версії |
| `backup.sh` | резервна копія бази (щодня о 03:00, зберігається 7 днів) |
| `.env.example` | які налаштування створює `install.sh`; справжній `.env` є лише на сервері |

## 1. GitHub

Закомітьте файли та зробіть push у `main`. На вкладці **Actions** дочекайтеся зеленого **CI**.

## 2. Доступ до образу

У профілі GitHub: **Packages → medguard → Package settings → Change visibility → Public**.
Секретів в образі немає. Якщо пакет уже публічний, нічого не міняйте.

## 3. Сервер в Azure

Портал Azure → **Free services** → **Linux virtual machine** → Create.

| Поле | Значення |
|---|---|
| Resource group | нова, `medguard` |
| Name | `medguard` |
| Region | будь-який дозволений; якщо розміру немає, спробуйте інший |
| Image | Ubuntu Server 24.04 LTS, x64 |
| Size | `B1s` або `B2ats_v2` з позначкою free. Не `B2pts_v2`: це ARM, образ для нього не зібрано |
| Authentication | SSH public key, користувач `azureuser`, новий ключ |
| Inbound ports | SSH (22), HTTP (80), HTTPS (443) |
| Disk | Premium SSD, 64 GiB (P6): саме він входить у безкоштовний ліміт |
| Auto-shutdown | **вимкнено** |

Перед Create перегляньте ціну. Збережіть файл ключа `.pem`: повторно його не завантажити.

Після створення: сторінка сервера → **DNS name → Not configured** → вкажіть ім'я, наприклад `medguard-sofiia`, IP має бути **Static** → Save.
Адреса матиме вигляд `medguard-sofiia.<регіон>.cloudapp.azure.com`.

## 4. Встановлення

PowerShell на своєму комп'ютері:

```powershell
ssh -i "$HOME\Downloads\medguard_key.pem" azureuser@АДРЕСА
```

Якщо з'явиться `UNPROTECTED PRIVATE KEY FILE`:

```powershell
icacls "$HOME\Downloads\medguard_key.pem" /inheritance:r /grant:r "$($env:USERNAME):R"
```

На сервері:

```bash
git clone https://github.com/Sofeya2610/MedGuard.git
cd MedGuard
bash deploy/install.sh
```

Скрипт запитає:

1. адресу сервера без `https://`;
2. новий пароль для демо-акаунтів (не той, що в README);
3. токен Telegram-бота; перед цим на ноутбуці поставте `TELEGRAM_MODE=off` і перезапустіть сервер;
4. Gmail і [пароль застосунку](https://myaccount.google.com/apppasswords) (потрібна двоетапна перевірка). Без пошти листи для підтвердження реєстрації не надходитимуть, працюватимуть лише демо-акаунти.

## 5. Перевірка

- `https://АДРЕСА` відкривається із замком;
- вхід як `demo@medguard.local` з новим паролем;
- **Налаштування → Нагадування → Підключити Telegram**, потім тестовий прийом;
- реєстрація нового користувача: лист приходить на пошту;
- ноутбук вимкнено, а нагадування все одно надходять.

## Подальша робота

| Дія | Команда на сервері (у папці `MedGuard`) |
|---|---|
| Оновити після зеленого CI | `bash deploy/update.sh` |
| Стан | `sudo docker compose -f deploy/compose.yaml ps` |
| Логи | `sudo docker compose -f deploy/compose.yaml logs --tail 100 app` |
| Змінити налаштування | `nano deploy/.env`, потім `sudo docker compose -f deploy/compose.yaml up -d` |
| Резервна копія зараз | `bash deploy/backup.sh` |

Зміна `DEMO_PASSWORD` в `.env` не змінює пароль уже створених акаунтів.

Копії бази лежать на тому самому сервері. Щоб мати копію в себе, перед захистом скачайте її з ноутбука:

```powershell
scp -i "$HOME\Downloads\medguard_key.pem" "azureuser@АДРЕСА:MedGuard/deploy/backups/*.sqlite" .
```

Не натискайте на сервері **Delete** і не переходьте на Pay-As-You-Go. Витрати видно в **Cost Management → Cost analysis**.
