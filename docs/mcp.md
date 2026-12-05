# MCP ЮKassa для Flexcourse

Проверено 5.12.2026.

Живой `GET https://pii-guard.simbyos.ru/health` вернул `status: ok`, `ner_enabled: true`.

Токена тестового магазина в окружении нет, поэтому `tools/list` на `https://mcp.yookassa.ru/hackathon` в этом прогоне не вызывался. Набор ниже взят из `doc-sources/documentation.html` (документ бота хакатона). Как только токен появится в `.env` как `MCP_TOKEN`, команда `pnpm mcp:check` запишет фактическую схему.

По документу хакатона на тестовом сервере доступны параметры, которых нет у боевого MCP:

- `create_payment`: `receipt`, `save_payment_method` (`required` | `optional` | `none`), `payment_method_id`
- `get_payment`, `get_payments_list`: в ответе `payment_method_id`, если карта сохранена
- `create_refund` с `receipt`
- `get_receipts`
- `create_invoice` и `get_invoice` с чеком, без сохранения карты

Расписание списаний MCP не строит. Если пробный вызов не примет `save_payment_method` или `payment_method_id`, Flexcourse переключает продавца в режим ссылки: каждый модуль оплачивается через `confirmation_url`, разговор и доступ те же.

Прямой API магазина не используем.
