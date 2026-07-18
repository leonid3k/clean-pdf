import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { readFileSync } from 'node:fs';
import { Counter, Histogram, Registry, collectDefaultMetrics } from 'prom-client';
import { config as defaultConfig, type Config } from './config';
import { keyHash, makeAuthHook } from './auth';
import { checkBoostySubscription } from './boosty';
import type { Db } from './db';
import { HttpError, TimeoutError, isTimeoutError } from './errors';
import { logger } from './logger';
import { fetchPage, validateUrl } from './pipeline/fetch';
import { extractArticle } from './pipeline/extract';
import { extractComments } from './pipeline/comments';
import { renderPageHtml, renderPdf } from './pipeline/render';
import { compressPdf } from './pipeline/compress';
import { buildHtml, slugify } from './pipeline/template';

export interface BuildServerOptions {
  db: Db;
  cfg?: Partial<Config>;
}

interface PdfQuery {
  url?: string;
  format?: string;
  theme?: string;
  comments?: string;
  comments_limit?: string;
}

export async function buildServer(opts: BuildServerOptions) {
  const cfg: Config = { ...defaultConfig, ...opts.cfg };
  const { db } = opts;

  const app = Fastify({
    loggerInstance: logger,
  });

  // HttpError (валидация параметров и т.п.) → свой статус-код, остальное → 500
  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ error: err.message });
    }
    const e = err as { statusCode?: number; message?: string };
    const status = typeof e.statusCode === 'number' ? e.statusCode : 500;
    req.log.warn({ err, status }, 'request failed');
    return reply.code(status).send({ error: e.message ?? 'internal error' });
  });

  // ---- Метрики ----
  const registry = new Registry();
  collectDefaultMetrics({ register: registry });
  const httpRequests = new Counter({
    name: 'cleanpdf_http_requests_total',
    help: 'HTTP requests by route and status',
    labelNames: ['route', 'status'],
    registers: [registry],
  });
  const pdfErrors = new Counter({
    name: 'cleanpdf_pdf_errors_total',
    help: 'PDF pipeline errors by reason',
    labelNames: ['reason'],
    registers: [registry],
  });
  const pdfDuration = new Histogram({
    name: 'cleanpdf_pdf_duration_seconds',
    help: 'PDF generation time',
    buckets: [1, 5, 10, 20, 40, 60, 90],
    registers: [registry],
  });
  const commentsFound = new Counter({
    name: 'cleanpdf_comments_found_total',
    help: 'Requests where comments were extracted',
    labelNames: ['adapter'],
    registers: [registry],
  });

  app.addHook('onResponse', (req, reply, done) => {
    const route = req.routeOptions?.url ?? req.url.split('?')[0];
    httpRequests.inc({ route, status: reply.statusCode });
    done();
  });

  // ---- Rate limit: 30 запросов/мин на ключ ----
  await app.register(rateLimit, {
    max: cfg.rateLimitPerMin,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.headers.authorization ?? req.ip,
    allowList: (req) =>
      req.url === '/' ||
      req.url.startsWith('/health') ||
      req.url.startsWith('/metrics') ||
      req.url.startsWith('/keys'),
    errorResponseBuilder: (_req, context) => ({
      statusCode: 429,
      error: 'Too Many Requests',
      message: `rate limit exceeded, retry in ${context.after}`,
    }),
  });

  const authHook = makeAuthHook(db);

  // ---- Служебные роуты ----
  const uiHtml = readFileSync(new URL('../templates/ui.html', import.meta.url), 'utf-8');
  app.get('/', async (_req, reply) => {
    reply.header('Content-Type', 'text/html; charset=utf-8');
    return uiHtml;
  });

  app.get('/health', async () => ({ status: 'ok' }));

  app.get('/metrics', async (_req, reply) => {
    reply.header('Content-Type', registry.contentType);
    return registry.metrics();
  });

  // ---- Выдача ключей (защищено секретом админа) ----
  app.post('/keys', async (req, reply) => {
    if (!cfg.adminSecret) {
      return reply.code(503).send({ error: 'ADMIN_SECRET is not configured' });
    }
    if (req.headers['x-admin-secret'] !== cfg.adminSecret) {
      return reply.code(403).send({ error: 'forbidden' });
    }
    const body = (req.body ?? {}) as { email?: string };
    const email = body.email?.trim();
    if (!email || !email.includes('@')) {
      return reply.code(400).send({ error: 'valid email is required' });
    }

    if (cfg.boostyCheck) {
      const check = await checkBoostySubscription({
        email,
        blog: cfg.boostyBlog,
        accessToken: cfg.boostyAccessToken,
      });
      if (check === false) {
        return reply.code(403).send({ error: 'no active subscription' });
      }
      // check === null — Boosty недоступен: деградация, ключ выдаём (лог в boosty.ts)
    }

    const key = db.createKey(email);
    req.log.info({ keyHash: keyHash(key) }, 'api key created');
    return reply.code(201).send({ key, email });
  });

  // ---- Основной эндпоинт ----
  app.get('/pdf', { preHandler: authHook }, async (req, reply) => {
    const startedAt = Date.now();
    const deadline = startedAt + cfg.timeoutMs;
    const remaining = () => {
      const left = deadline - Date.now();
      if (left <= 0) throw new TimeoutError('processing timed out');
      return left;
    };

    const query = req.query as PdfQuery;
    const keyLog = req.apiKey ? keyHash(req.apiKey) : 'none';

    // --- валидация параметров ---
    if (!query.url) throw new HttpError(400, 'url parameter is required');
    const format = query.format ?? 'A4';
    if (format !== 'A4' && format !== 'Letter') throw new HttpError(400, 'format must be A4 or Letter');
    const theme = query.theme ?? 'light';
    if (theme !== 'light' && theme !== 'dark') throw new HttpError(400, 'theme must be light or dark');
    const commentsParam = query.comments ?? 'on';
    if (commentsParam !== 'on' && commentsParam !== 'off') {
      throw new HttpError(400, 'comments must be on or off');
    }
    let commentsLimit = cfg.commentsDefaultLimit;
    if (query.comments_limit !== undefined) {
      const n = Number.parseInt(query.comments_limit, 10);
      if (!Number.isFinite(n) || n < 0 || String(n) !== query.comments_limit.trim()) {
        throw new HttpError(400, 'comments_limit must be a non-negative integer');
      }
      commentsLimit = n;
    }

    try {
      // 1. Валидация URL (SSRF-защита)
      const url = await validateUrl(query.url, cfg.allowPrivateUrls);

      // 2. Скачивание страницы
      const html = await fetchPage(url, Math.min(cfg.fetchTimeoutMs, remaining()), {
        allowPrivate: cfg.allowPrivateUrls,
      });

      // 3. Извлечение контента
      const article = await extractArticle(html, url.toString());

      // 4. Комментарии
      let commentsResult = null;
      if (commentsParam === 'on') {
        commentsResult = await extractComments({
          url,
          html,
          limit: commentsLimit,
          jsBudgetMs: Math.min(cfg.commentsWaitMs + 10_000, remaining()),
          renderPage: (u, sel, ms) => renderPageHtml(u, sel, ms, cfg.allowPrivateUrls),
          logger,
        });
        if (commentsResult) commentsFound.inc({ adapter: commentsResult.adapter });
      }

      // 5. Сборка HTML
      const page = buildHtml({
        ...article,
        url: url.toString(),
        theme,
        comments: commentsResult,
      });

      // 6. Рендер PDF (+ опциональное сжатие через ghostscript)
      const rendered = await renderPdf(page, {
        format,
        sourceUrl: url.toString(),
        budgetMs: remaining(),
        allowPrivateUrls: cfg.allowPrivateUrls,
      });
      const pdf = await compressPdf(rendered, cfg.pdfCompressThresholdMb);

      const ms = Date.now() - startedAt;
      pdfDuration.observe(ms / 1000);
      logger.info(
        {
          url: url.toString(),
          ms,
          keyHash: keyLog,
          words: article.wordCount,
          comments: commentsResult ? commentsResult.total : 'not_found',
          commentsAdapter: commentsResult?.adapter,
          commentsJs: commentsResult?.usedJs,
        },
        'pdf generated',
      );

      const slug = slugify(article.title);
      const encodedTitle = encodeURIComponent(article.title.slice(0, 100));
      reply.header('Content-Type', 'application/pdf');
      reply.header(
        'Content-Disposition',
        `attachment; filename="${slug}.pdf"; filename*=UTF-8''${encodedTitle}.pdf`,
      );
      reply.header('Content-Length', pdf.length);
      return reply.send(pdf);
    } catch (err) {
      const ms = Date.now() - startedAt;
      let status = 500;
      let message = 'internal error';
      let reason = 'internal';

      if (err instanceof HttpError) {
        status = err.statusCode;
        message = err.message;
        reason = status === 400 ? 'bad_request' : 'extraction_failed';
      } else if (isTimeoutError(err)) {
        status = 504;
        message = (err as Error).message || 'processing timed out';
        reason = 'timeout';
      } else {
        logger.error({ err, url: query.url }, 'pdf pipeline failed');
      }

      pdfErrors.inc({ reason });
      logger.warn({ url: query.url, ms, keyHash: keyLog, status, reason }, 'pdf failed');
      return reply.code(status).send({ error: message });
    }
  });

  return app;
}
