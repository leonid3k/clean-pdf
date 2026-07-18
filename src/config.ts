import 'dotenv/config';

function int(value: string | undefined, dflt: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : dflt;
}

function bool(value: string | undefined): boolean {
  return value === '1' || value === 'true';
}

export const config = {
  port: int(process.env.PORT, 3000),
  host: process.env.HOST ?? '0.0.0.0',
  /** Секрет админа для POST /keys. Пустая строка = эндпоинт выключен. */
  adminSecret: process.env.ADMIN_SECRET ?? '',
  /** Макс. параллельных Chromium-контекстов. */
  maxConcurrency: int(process.env.MAX_CONCURRENCY, 2),
  /** Общий таймаут обработки одного запроса /pdf, мс. */
  timeoutMs: int(process.env.TIMEOUT_MS, 90_000),
  /** Таймаут скачивания страницы, мс. */
  fetchTimeoutMs: int(process.env.FETCH_TIMEOUT_MS, 20_000),
  /** Таймаут ожидания контейнера комментариев при JS-рендеринге, мс. */
  commentsWaitMs: int(process.env.COMMENTS_WAIT_MS, 15_000),
  /** Лимит корневых комментариев по умолчанию (0 = все). */
  commentsDefaultLimit: int(process.env.COMMENTS_DEFAULT_LIMIT, 50),
  /** Rate limit: запросов в минуту на ключ. */
  rateLimitPerMin: int(process.env.RATE_LIMIT_PER_MIN, 30),
  databasePath: process.env.DATABASE_PATH ?? './data/clean-pdf.db',
  boostyCheck: bool(process.env.BOOSTY_CHECK),
  boostyBlog: process.env.BOOSTY_BLOG ?? '',
  boostyAccessToken: process.env.BOOSTY_ACCESS_TOKEN ?? '',
  /** Разрешить приватные URL (только для тестов). */
  allowPrivateUrls: bool(process.env.ALLOW_PRIVATE_URLS),
  /** Сжимать PDF через ghostscript, если больше N МБ (0 = выкл). */
  pdfCompressThresholdMb: (() => {
    const n = Number.parseInt(process.env.PDF_COMPRESS_MB ?? '', 10);
    return Number.isFinite(n) && n >= 0 ? n : 5;
  })(),
} as const;

export type Config = typeof config;
