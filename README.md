# Flexcourse: график оплаты курсов в Telegram

Кабинет для продавцов курсов. У продавца свой бот и свой магазин ЮKassa, курсов у него много. Оплата идёт через MCP. Бот говорит только в личке.

Пречек для хакатона: [pre-check/tekst.md](pre-check/tekst.md).

## Запуск

```bash
cp .env.example .env
pnpm install
pnpm test
pnpm db:seed
pnpm dev
```

Кабинет: `http://127.0.0.1:3000`. После `pnpm db:seed` токен входа `demo-flexcourse-token`, если не задан `SEED_LOGIN_TOKEN`. Платежи на стенде только тестового магазина, люди и суммы вымышленные.
