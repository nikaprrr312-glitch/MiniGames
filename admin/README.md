# Админ-панель Game Mini App

Статическое приложение (HTML/CSS/JS, без сборки и фреймворков). Данные — Supabase
PostgREST с **anon key + JWT админа**; доступ решают RLS-политики `is_admin()`.
Привилегированные операции выполняются через `SECURITY DEFINER` RPC, которые
внутри себя проверяют `is_admin()`. Токен бота и service-ключ в браузер не попадают.

## 1. Первый админ

Админ обязан иметь профиль (FK `admin_users.telegram_id → profiles.telegram_id`):

1. Откройте Mini App в Telegram и создайте профиль (придумайте ник).
2. Узнайте свой `telegram_id` (например, у @userinfobot).
3. В Supabase → SQL Editor:

```sql
insert into public.admin_users (telegram_id) values (123456789)
on conflict (telegram_id) do nothing;
```

## 2. Бэкенд

```bash
supabase db push                       # миграция админки (RPC + рассылки + cron)

supabase secrets set \
  ADMIN_ACCESS_CODE="$(openssl rand -hex 24)"   # код для входа без виджета

# BOT_TOKEN и SUPABASE_JWT_SECRET уже заданы на этапах 2/6.
# SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY инжектятся платформой.

supabase functions deploy admin-login admin-broadcast --no-verify-jwt
```

Для cron-продолжения рассылок — секреты в Vault:

```sql
select vault.create_secret('https://<project>.supabase.co', 'project_url');
select vault.create_secret('<service_role_key>', 'service_role_key');
```

Включите расширения `pg_cron` и `pg_net` в Dashboard → Database → Extensions.

## 3. Telegram Login Widget

1. @BotFather → `/setdomain` → укажите домен админки (например `game-admin.vercel.app`).
   Без этого виджет не покажется.
2. Впишите username бота в `admin/src/config.js` → `BOT_USERNAME`.

Виджет — основной способ входа: подпись проверяется сервером (`SHA256(bot_token)`),
подделать `telegram_id` нельзя. Вход по коду — запасной вариант для старта;
код хранится только в секретах Edge Function.

## 4. Конфигурация фронтенда

Отредактируйте `admin/src/config.js`:

```js
export const SUPABASE_URL = "https://xxxx.supabase.co";
export const ANON_KEY = "eyJ...";      // публичный ключ, защищён RLS
export const BOT_USERNAME = "your_bot";
```

Anon key не является секретом: без валидного админ-JWT политики `is_admin()`
не вернут ни одной строки.

## 5. Деплой на Vercel

1. New Project → импортируйте репозиторий.
2. **Root Directory = `admin`** (важно: это отдельное приложение).
3. Framework Preset = **Other**, Build Command — пусто, Output Directory — пусто/`.`.
   `package.json` нет — Vercel отдаёт файлы как статику.
4. Deploy. Домен из шага 3 должен совпадать с тем, что вы указали в `/setdomain`.

Проверка: откройте URL → виджет Telegram → вход → если аккаунт не в `admin_users`,
произойдёт редирект на `denied.html`.

## 6. Разделы

| Раздел | Что делает | Механизм |
|---|---|---|
| Статистика | игроки, оборот, активные сессии, профит | RPC `admin_stats` |
| Пользователи | пагинация по 25, поиск по нику/telegram_id | PostgREST + RLS |
| Баланс | ± сумма с причиной | RPC `admin_adjust_balance` → transaction `admin_adjust` |
| Выводы | подтвердить (нужен `tx_hash`) / отклонить (возврат резерва) | RPC `admin_review_withdrawal` |
| Игры | чекбокс `is_enabled` | PATCH `games` (политика `games_admin_write`) |
| Ставки | фильтры: telegram_id, игра, даты | PostgREST embed + RLS |
| Рассылка | текст + сегмент, батчи по 50, прогресс | RPC `admin_create_broadcast` + Edge `admin-broadcast` |

## 7. Безопасность

- JWT админа — в `sessionStorage`, живёт 4 часа; при 401 клиент возвращает на логин.
- Все пользовательские строки экранируются (`esc`) — никнеймы не могут внедрить скрипт.
- Рассылка идёт с паузой 40 мс (~25 сообщений/с), обрабатывает `429 retry_after`
  и `403` (бот заблокирован). Незавершённую рассылку дозавершает cron.
- Подтверждение вывода требует `tx_hash` — доказательство фактической отправки USDT.
- Отклонение вывода возвращает зарезервированную сумму на баланс пользователя.
- Stars не выводятся (политика Telegram); USDT-баланс не участвует в играх.

## 8. Порядок запуска

```bash
supabase db push
supabase secrets set ADMIN_ACCESS_CODE=... BOT_TOKEN=... SUPABASE_JWT_SECRET=...
supabase functions deploy admin-login admin-broadcast --no-verify-jwt
# заполнить admin/src/config.js → задеплоить папку admin на Vercel
```

Нюанс: `admin_users` ссылается на `profiles`, поэтому первый админ должен один раз зайти в Mini App и создать профиль — иначе `admin-login` вернёт `not_admin` даже при верном коде.
