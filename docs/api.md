# API кабинета Flexcourse

Все ответы JSON. Ошибка: `{ "error": { "code", "message" } }`. Сессия в cookie `sid` (HttpOnly). Любой запрос, кроме GET, обязан нести заголовок `X-Requested-With: flexcourse`, иначе 403. Без сессии 401, чужой объект 404. Суммы в копейках (`*Kop`), даты платежей `ГГГГ-ММ-ДД`.

## Вход

- `POST /api/auth/login` `{ token }` → `{ id, name, timezone }`, ставит cookie. Неверный токен: 401 `BAD_TOKEN`. Лимит 10 попыток в минуту.
- `POST /api/auth/logout` → `{ ok }`
- `GET /api/me` → `{ id, name, timezone, ownerTgId }`

## Приглашение клиента в свой кабинет

- `GET /api/invites` → `[{ id, name, status ("active" | "used" | "expired"), createdAt, expiresAt, usedAt }]` — приглашения этого аккаунта
- `POST /api/invites` `{ name }` → `{ link, expiresAt }`: одноразовая ссылка `${PUBLIC_BASE_URL}/join/<код>` на 7 дней, в базе только HMAC кода
- `GET /api/join/:code` (без входа) → `{ name, expiresAt }`; использованная или просроченная ссылка — 410 `INVITE_GONE`
- `POST /api/join/:code` (без входа) `{ name }` → `{ account, token }`: создаёт отдельный аккаунт, ставит cookie сессии и один раз возвращает токен входа нового клиента. Лимит 10 запросов в минуту

## Продавцы

- `GET /api/sellers` → `Seller[]`
- `POST /api/sellers` `{ name }` → `Seller`
- `GET /api/sellers/:sellerId` → `Seller`
- `PATCH /api/sellers/:sellerId` `{ name?, tone?, taxSystemCode? }` → `Seller`
- `PUT /api/sellers/:sellerId/secrets` `{ botToken?, mcpToken?, openRouterKey? }` → `{ seller: Seller, checks: { bot?, mcp?, llm? } }`; каждая проверка `{ ok, status, detail }`
- `POST /api/sellers/:sellerId/check` → `{ seller, checks: { bot, mcp, llm } }`
- `GET /api/sellers/:sellerId/removal` → `{ courses, clients, paidPayments, scheduledPayments, inFlight }` — что пропадёт при удалении, для окна подтверждения
- `DELETE /api/sellers/:sellerId` → `{ ok }`: продавец с курсами, клиентами, перепиской, платежами и журналами; вебхук бота снимается, если тот же бот не подключён у другого продавца. Пока есть платёж в обработке — 409 `PAYMENT_IN_FLIGHT`

`Seller`: `{ id, name, tone, isDemo, botUsername, botToken, mcpToken, openRouterKey (маски «••••1234»), botStatus, mcpStatus, llmStatus ("missing" | "unchecked" | "ok" | "error"), chargeMode ("auto" | "link"), capabilities: { tools[], savePaymentMethod, paymentMethodId, receipt, refund, receipts, checkedAt } | null, taxSystemCode, courseCount }`

## Курсы

- `GET /api/sellers/:sellerId/courses` → `Course[]`
- `POST /api/sellers/:sellerId/courses/parse` `{ phrase }` → `{ draft: CourseDraft, elapsedMs }`; отказ 422 с `code` `UNSUPPORTED_TERM` (штраф, проценты), `NO_LLM_KEY`, `BAD_DRAFT`, `SUM_MISMATCH`
- `POST /api/sellers/:sellerId/courses` `{ phrase, draft: CourseDraft, vatCode }` → `Course` (кнопка «Проверил, сохранить»)
- `GET /api/courses/:courseId` → `Course & { sellerName, botUsername, deepLink, modules[], lessons[], chat }`
- `PATCH /api/courses/:courseId` `{ title?, description?, story?, vatCode?, receiptItemName?, refundMethod?, durationWeeks? }`
- `PUT /api/courses/:courseId/cover` — тело запроса сам JPEG (`Content-Type: image/jpeg`), до 1 МБ, от 640×360 до 1280×720; кабинет обрезает картинку в браузере. Ответ `{ width, height, url }`; 422 `COVER_TYPE` (не JPEG) или `COVER_SIZE`
- `GET /api/courses/:courseId/cover` → JPEG; в `GET /api/courses/:courseId` поле `cover: { url, width, height } | null`
- `DELETE /api/courses/:courseId/cover` → `{ ok }`. Бот присылает обложку фото перед описанием курса и дальше отправляет её по `file_id`
- `GET /api/courses/:courseId/removal` → `{ courses, clients, paidPayments, scheduledPayments, inFlight }`
- `DELETE /api/courses/:courseId` → `{ ok, sellerId }`: курс с записями, графиками, платежами и журналами; 409 `PAYMENT_IN_FLIGHT`, пока есть платёж в обработке. Платежи и чеки в ЮKassa не трогаются
- `PUT /api/courses/:courseId/modules` `{ priceRub, modules: [{ title, priceRub, units }] }` (сумма частей = цене, иначе 422 `SUM_MISMATCH`; при записях 422 `HAS_ENROLLMENTS`)
- `PUT /api/courses/:courseId/lessons` `{ lessons: [{ title, body, materialUrl, modulePosition }] }`
- `PUT /api/courses/:courseId/policy` `{ pace: PacePolicy, paceText? }`
- `PUT /api/courses/:courseId/chat` `{ chatId | null }` → `{ chat, warning }`

`CourseDraft`: `{ title, description, price_rub, duration_weeks, modules: [{ position, title, price_rub, units }], pace: PacePolicy, refund_method, access: { kind }, receipt: { item_name, payment_subject, payment_mode }, must_ask: string[] }`

`PacePolicy`: `{ min_gap_days, max_gap_days, max_total_span_days, first_payment_max_delay_days, allow_merge_modules, max_modules_per_payment, pause: { max_pause_days, max_pauses_per_enrollment, second_pause_max_days }, rescue: { retry_hours[], rescue_days, warnings_before_pause }, owner_limits: { max_pause_days, max_total_span_days, max_pauses } }`

## Экраны курса

- `GET /api/courses/:courseId/today` → `{ today, now, demoClock, isDemoCourse, upcoming: [{ itemId, clientId, clientName, enrollmentNumber, dueDate, amountKop, modules, status }], pendingApprovals, savedKop, atRiskKop, pausedAccess }`
- `GET /api/courses/:courseId/clients` → `[{ clientId, enrollmentId, number, name, username, status, paidKop, refundedKop, priceKop, accessPaused, nextDue: { date, amountKop, status } | null }]`
- `GET /api/courses/:courseId/approvals?status=pending|all` → `[{ id, kind ("refund" | "plan"), status, amountKop, summary, clientName, clientId, number, before: { items } | null, after: { items, violations } | null, createdAt }]`
- `POST /api/approvals/:approvalId/approve` → `{ ok, summary }`; повторный клик 409 `ALREADY_DECIDED`
- `POST /api/approvals/:approvalId/reject` → `{ ok }`
- `GET /api/courses/:courseId/payments?type=payments|refunds|receipts`
- `GET /api/courses/:courseId/logs?kind=mcp|llm&after=<id>` (последние 200, новые сверху)

## Карточка клиента

- `GET /api/clients/:clientId?courseId=` → `{ client: { id, name, username, isBlocked, hasPhone, handoff }, seller, enrollment, messages: [{ id, direction ("in"|"out"), author ("client"|"bot"|"owner"|"system"), body, createdAt }], tokens: { in, out, costUsd, calls }, plans: [{ id, version, kind, status, items: [{ seq, dueDate, modules, amountKop }] }], scheduleItems, payments, refunds, approvals }`
- `GET /api/clients/:clientId/log?after=<id>` → `[{ id, stepId, refStepId, phase ("model_request" | "code_decision" | "mcp_response"), actor ("model" | "code" | "scheduler" | "owner"), tool, status, summary, via ("mcp" | "fake"), durationMs, createdAt }]` по возрастанию id; опрашивать раз в секунду с `after` = последний id
- `POST /api/clients/:clientId/reply` `{ text }` → `{ ok, delivered }` (уходит в личку бота этого продавца)
- `POST /api/clients/:clientId/handoff` `{ handoff }`

## Машина времени (только демо-курс)

- `GET /api/courses/:courseId/demo` → `{ chargeMode, clock, virtualNow, fixtures: { pmOk, pmDecline, pending: [{ kind, paymentId, url }] } | null, run, steps: [{ key, label, at, on, done }], feed: [{ at, virtual, text }], planVersions, expected, note }`
- `POST /api/courses/:courseId/demo/prepare` → `{ pending }` (две ссылки по 100 ₽: оплатить картами 4444 и 4642)
- `POST /api/courses/:courseId/demo/refresh`
- `POST /api/courses/:courseId/demo/start` `{ speed? }` → `{ ok, runId }`
- `POST /api/courses/:courseId/demo/clock` `{ action: "pause" | "resume" | "speed" | "stop", speed? }`

## Telegram

- `POST /tg/:sellerId` — вебхук бота продавца. Заголовок `X-Telegram-Bot-Api-Secret-Token` обязателен, иначе 401. Повтор `update_id` не обрабатывается.
