# Clean PDF

Веб-сервис, который по URL статьи возвращает **чистый PDF** без рекламы, меню и
прочего мусора — с нормальной типографикой и **комментариями** к статье.
Предназначен для сохранения статей в [Zotero](https://www.zotero.org/) через
плагин [Actions & Tags](https://github.com/windingwind/zotero-actions-tags),
но работает и как обычный HTTP API.

## Как это работает

1. Валидация URL (только http/https, блокировка localhost и приватных IP — защита от SSRF, включая сабресурсы Chromium).
2. Скачивание страницы (desktop User-Agent, таймаут 20 с).
3. Извлечение контента через [Defuddle](https://github.com/kepano/defuddle): заголовок, автор, дата, текст.
4. Извлечение комментариев собственным слоем адаптеров (cheerio; при JS-подгрузке — рендер страницы через Playwright с ожиданием контейнера до 15 с).
5. Сборка чистого HTML: заголовок, метаданные, оглавление (при ≥3 заголовках), тело, секция комментариев.
6. Печать в PDF через Playwright (Chromium): A4/Letter, поля 2 см, колонтитулы с номером страницы и URL источника, догрузка lazy-изображений.
7. Опционально — сжатие через ghostscript, если PDF больше `PDF_COMPRESS_MB` мегабайт.

Поддерживаемые платформы комментариев (адаптеры + fallback на generic-эвристики):
**Habr** (JS-рендер, древовидная вложенность), **Reddit** (официальный JSON API,
полное дерево), **dev.to**, **WordPress** (классические и блочные темы, пингбэки
отфильтровываются), **Medium** (JS-рендер), generic — schema.org `Comment`,
`#comments`/`.comments`, Disqus (через JS). Если комментарии не найдены — PDF
генерируется без секции комментариев (это не ошибка).

## Быстрый старт (Docker)

```bash
git clone <repo> && cd clean-pdf
cp .env.example .env   # задайте ADMIN_SECRET
docker compose up --build -d
```

**Веб-UI:** откройте http://localhost:3000/ — форма «URL + API-ключ → скачать PDF»
(ключ сохраняется в localStorage браузера).

Создать API-ключ:

```bash
docker compose exec clean-pdf npx tsx scripts/create-key.ts create --email you@example.com
# или через API:
curl -X POST http://localhost:3000/keys \
  -H 'X-Admin-Secret: <ADMIN_SECRET>' -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com"}'
```

Получить PDF:

```bash
curl -H "Authorization: Bearer <KEY>" \
  "http://localhost:3000/pdf?url=https://habr.com/ru/articles/1057344/" -o out.pdf
```

## API

### `GET /pdf`

| Параметр | Значения | По умолчанию | Описание |
|---|---|---|---|
| `url` | http/https URL | — (обязателен) | Адрес статьи |
| `format` | `A4`, `Letter` | `A4` | Формат страницы |
| `theme` | `light`, `dark` | `light` | Тема оформления |
| `comments` | `on`, `off` | `on` | Включать ли комментарии |
| `comments_limit` | число, 0 = все | `50` | Максимум **корневых** комментариев (ответы включаются полностью) |

Заголовок: `Authorization: Bearer <API_KEY>`

- **200** — `application/pdf`, `Content-Disposition: attachment` (имя файла из заголовка статьи).
- **400** — невалидный URL/параметры, приватный адрес (SSRF).
- **401** — нет или неверный API-ключ.
- **422** — не удалось извлечь контент (paywall, anti-bot, не HTML).
- **429** — превышен rate limit (30 запросов/мин на ключ).
- **504** — таймаут (общий бюджет 90 с на запрос).

### Прочие эндпоинты

- `POST /keys` — выдача ключа по email (заголовок `X-Admin-Secret`). С `BOOSTY_CHECK=1` дополнительно проверяет активную подписку Boosty (экспериментально; при недоступности API Boosty ключ выдаётся, в лог пишется предупреждение).
- `GET /metrics` — метрики Prometheus (`cleanpdf_http_requests_total`, `cleanpdf_pdf_errors_total`, `cleanpdf_pdf_duration_seconds`, `cleanpdf_comments_found_total`).
- `GET /health` — healthcheck.

### Управление ключами (CLI)

```bash
npm run key:create -- --email you@example.com
npm run key:revoke -- --key <uuid>
npm run key:list
# в Docker: docker compose exec clean-pdf npx tsx scripts/create-key.ts list
```

## Zotero: пошаговая настройка

1. Установите плагин **Actions & Tags** (`zotero-actions-tags`): скачайте `.xpi`
   со [страницы релизов](https://github.com/windingwind/zotero-actions-tags/releases),
   в Zotero: Tools → Plugins → шестерёнка → Install Plugin From File.
2. Откройте `zotero-script.js` из этого репозитория и заполните переменные в начале:
   `API_KEY`, `SERVICE_URL` (адрес вашего сервиса), при желании `COMMENTS`,
   `COMMENTS_LIMIT`, `FORMAT`, `THEME`.
3. В Zotero: Tools → Actions & Tags → Manage Actions → New Action:
   - **Name**: `_add PDF` (подчёркивание выносит команду в начало меню);
   - **Event**: None (запуск вручную);
   - **Operation**: Script — вставьте содержимое `zotero-script.js`;
   - включите галочку **In Item Menu**.
4. Выделите запись с заполненным полем URL, ПКМ → **_add PDF** — через
   несколько секунд к записи прикрепится PDF со статьёй и комментариями.

Скрипт работает и с несколькими выделенными записями (обрабатывает по очереди).

## Конфигурация (.env)

| Переменная | По умолчанию | Описание |
|---|---|---|
| `PORT` | `3000` | Порт HTTP-сервера |
| `ADMIN_SECRET` | — | Секрет для `POST /keys` (обязательно задать) |
| `MAX_CONCURRENCY` | `2` | Макс. параллельных Chromium-контекстов (остальные ждут в очереди) |
| `TIMEOUT_MS` | `90000` | Общий таймаут обработки одного URL |
| `FETCH_TIMEOUT_MS` | `20000` | Таймаут скачивания страницы |
| `COMMENTS_WAIT_MS` | `15000` | Ожидание контейнера комментариев при JS-рендере |
| `COMMENTS_DEFAULT_LIMIT` | `50` | Лимит корневых комментариев по умолчанию |
| `RATE_LIMIT_PER_MIN` | `30` | Rate limit на один API-ключ |
| `DATABASE_PATH` | `./data/clean-pdf.db` | Путь к SQLite |
| `PDF_COMPRESS_MB` | `5` | Сжимать PDF больше N МБ через ghostscript (0 = выкл) |
| `BOOSTY_CHECK` | `0` | `1` — проверять подписку Boosty при выдаче ключа |
| `BOOSTY_BLOG`, `BOOSTY_ACCESS_TOKEN` | — | Параметры для проверки Boosty |
| `ALLOW_PRIVATE_URLS` | `0` | `1` — разрешить приватные URL (**только для тестов!**) |

## Разработка

```bash
npm install
npx playwright install chromium   # один раз, для e2e и JS-рендера
cp .env.example .env
npm run dev                        # tsx watch

npm test                           # unit + e2e
npm run test:unit                  # только unit (адаптеры, шаблон, SSRF, БД)
npm run test:e2e                   # только e2e (запрос → PDF, парсинг текста)
npm run typecheck
```

Тесты адаптеров комментариев работают на сохранённых HTML реальных сайтов
(`tests/fixtures/`) — Habr, dev.to, WordPress, Reddit (JSON API).

## Ограничения

- **Paywall/anti-bot** сайты: честная ошибка `422`, без зависаний.
- **Reddit** агрессивно блокирует датацентровые IP: с заблокированного адреса
  комментарии не извлекутся (`comments: not_found` в логе), PDF будет без них.
  С residential-IP JSON API работает.
- **Medium** грузит комментарии через JS и может показывать капчу headless-браузеру —
  тогда комментарии пропускаются по той же схеме.
- Комментарии — вторая по ценности часть, но не гарантированная: платформы меняют
  разметку. Адаптеры изолированы в `src/pipeline/comments/adapters/` и покрыты
  фикстурами — обновление селекторов локально и безопасно.

## Структура

```
src/
  index.ts            # запуск сервера
  server.ts           # Fastify: /pdf, /keys, /metrics, /health
  config.ts, logger.ts, db.ts, auth.ts, boosty.ts, errors.ts
  pipeline/
    fetch.ts          # валидация URL + SSRF-защита, скачивание
    extract.ts        # Defuddle (JSDOM)
    comments/         # адаптеры комментариев (generic + habr/reddit/medium/devto/wordpress)
    template.ts       # сборка HTML, оглавление, типографика
    render.ts         # Playwright → PDF (+ SSRF-защита сабресурсов)
    compress.ts       # ghostscript (опционально)
scripts/create-key.ts # CLI ключей
templates/article.html
tests/ (unit + e2e), tests/fixtures/
zotero-script.js
Dockerfile, docker-compose.yml
```
