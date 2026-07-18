import * as cheerio from 'cheerio';
import type { Logger } from '../../logger';
import type { CommentNode, CommentsAdapter, CommentsResult } from './types';
import { countNodes } from './types';
import { genericAdapter } from './generic';
import { habrAdapter } from './adapters/habr';
import { redditAdapter } from './adapters/reddit';
import { mediumAdapter } from './adapters/medium';
import { devtoAdapter } from './adapters/devto';
import { wordpressAdapter } from './adapters/wordpress';

/** Специализированные адаптеры; порядок важен (первый подошедший). */
const adapters: CommentsAdapter[] = [
  habrAdapter,
  redditAdapter,
  mediumAdapter,
  devtoAdapter,
  wordpressAdapter,
];

/** Функция JS-рендеринга страницы (предоставляет pipeline/render). */
export type RenderPageFn = (
  url: URL,
  waitSelector: string | undefined,
  timeoutMs: number,
) => Promise<string>;

export function selectAdapter(url: URL, html: string): CommentsAdapter {
  for (const adapter of adapters) {
    if (adapter.match(url)) return adapter;
  }
  for (const adapter of adapters) {
    if (adapter.detect?.(html)) return adapter;
  }
  return genericAdapter;
}

/**
 * Извлечение комментариев:
 * 1. выбор адаптера по домену / сигнатуре HTML (fallback — generic);
 * 2. попытка по статическому HTML;
 * 3. если не вышло и платформа грузит комментарии через JS — рендер через
 *    Playwright (ожидание контейнера до timeoutMs) и повторная попытка;
 * 4. лимит применяется к корневым комментариям, ответы включаются целиком.
 *
 * Комментарии не найдены — это НЕ ошибка: возвращается null, PDF собирается
 * без секции комментариев (в лог пишется comments: not_found).
 */
export async function extractComments(opts: {
  url: URL;
  html: string;
  /** Лимит корневых комментариев; 0 = без лимита. */
  limit: number;
  /** Бюджет времени на JS-рендер, мс. */
  jsBudgetMs: number;
  renderPage: RenderPageFn;
  logger: Logger;
}): Promise<CommentsResult | null> {
  const { url, html, limit, jsBudgetMs, renderPage, logger } = opts;
  const adapter = selectAdapter(url, html);

  let threads = await runExtract(adapter, html, url, logger);
  let usedJs = false;

  const wantJs = adapter.needsJs?.(html) ?? false;
  if ((!threads || threads.length === 0) && (wantJs || adapter.waitSelector) && jsBudgetMs > 1000) {
    try {
      const rendered = await renderPage(url, adapter.waitSelector, jsBudgetMs);
      const retry = await runExtract(adapter, rendered, url, logger);
      if (retry && retry.length > 0) {
        threads = retry;
        usedJs = true;
      }
    } catch (err) {
      logger.warn({ err, adapter: adapter.name }, 'comments: JS-render failed');
    }
  }

  if (!threads || threads.length === 0) return null;

  const limited = limit > 0 ? threads.slice(0, limit) : threads;
  return {
    threads: limited,
    total: countNodes(limited),
    adapter: adapter.name,
    usedJs,
  };
}

async function runExtract(
  adapter: CommentsAdapter,
  html: string,
  url: URL,
  logger: Logger,
): Promise<CommentNode[] | null> {
  try {
    const $ = cheerio.load(html);
    return await adapter.extract({ $, url, html });
  } catch (err) {
    logger.warn({ err, adapter: adapter.name }, 'comments: adapter failed');
    return null;
  }
}
