import { JSDOM, VirtualConsole } from 'jsdom';
import { Defuddle } from 'defuddle/node';
import { HttpError } from '../errors';

export interface ExtractedArticle {
  title: string;
  author?: string;
  published?: string;
  site?: string;
  domain: string;
  /** Код языка (BCP 47) — нужен для переносов в PDF. */
  language?: string;
  /** Основной контент статьи (очищенный HTML). */
  contentHtml: string;
  wordCount: number;
}

/** Минимальное число слов, ниже которого считаем извлечение неудачным. */
const MIN_WORDS = 30;

/**
 * Извлечение основного контента через Defuddle (поверх JSDOM).
 * NB: Defuddle удаляет комментарии как мусор — они извлекаются отдельно
 * из сырого HTML (pipeline/comments).
 */
export async function extractArticle(html: string, url: string): Promise<ExtractedArticle> {
  // подавляем CSS-ошибки jsdom в консоли
  const virtualConsole = new VirtualConsole();
  const dom = new JSDOM(html, { url, virtualConsole });

  let result;
  try {
    result = await Defuddle(dom.window.document, url, { useAsync: false });
  } catch (err) {
    throw new HttpError(422, `content extraction failed: ${(err as Error).message}`);
  }

  if (!result || !result.content || (result.wordCount ?? 0) < MIN_WORDS) {
    throw new HttpError(422, 'could not extract article content (paywall, anti-bot or empty page)');
  }

  return {
    title: result.title?.trim() || new URL(url).hostname,
    author: result.author?.trim() || undefined,
    published: result.published?.trim() || undefined,
    site: result.site?.trim() || undefined,
    domain: result.domain || new URL(url).hostname,
    language: result.language || undefined,
    contentHtml: result.content,
    wordCount: result.wordCount ?? 0,
  };
}
