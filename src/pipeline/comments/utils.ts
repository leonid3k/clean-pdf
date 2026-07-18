import type { Element } from 'domhandler';
import type { CheerioAPI } from 'cheerio';
import type { CommentNode } from './types';

/** Текст «удалённого» комментария на популярных платформах. */
const DELETED_RE = /^\[(deleted|removed|удалён|удалено)\]$|^comment (deleted|removed)/i;

/** Селекторы служебного UI внутри тела комментария — вырезаем. */
const UI_SELECTORS = [
  'script', 'style', 'iframe', 'form', 'button', 'input', 'select', 'textarea', 'noscript',
  '[class*="reply-form"]', '[class*="comment-form"]', '[id*="respond"]',
  '[class*="vote"]', '[class*="rating"]', '[class*="share"]', '[class*="subscribe"]',
  '[class*="report"]', '[class*="bookmark"]', '[class*="advert"]', '[id*="advert"]',
].join(',');

/**
 * Чистка HTML тела комментария: убирает скрипты, формы, кнопки и прочий UI,
 * оставляет текст, ссылки, изображения, код.
 */
export function sanitizeCommentHtml($: CheerioAPI, html: string): string {
  const $doc = $.load(`<div>${html}</div>`, null, false);
  $doc(UI_SELECTORS).remove();
  return ($doc.root().children().first().html() ?? '').trim();
}

export function isDeletedComment(text: string): boolean {
  return DELETED_RE.test(text.trim());
}

/** Нормализация текста рейтинга: "12", "+12", "1.2k" → как есть, trimmed. */
export function normScore(raw: string | undefined): string | undefined {
  const s = raw?.trim().replace(/\s+/g, ' ');
  return s || undefined;
}

/**
 * HTML первого подходящего элемента по списку селекторов В ПОРЯДКЕ ПРИОРИТЕТА
 * (объединённый селектор + .first() вернул бы внешнюю обёртку с метаданными).
 */
export function pickHtml($: CheerioAPI, el: Element, selectors: string[]): string {
  for (const sel of selectors) {
    const found = $(el).find(sel).first();
    if (found.length > 0) {
      const html = found.html() ?? '';
      if (html.trim()) return html;
    }
  }
  return '';
}

/**
 * Текст первого подходящего элемента по списку селекторов В ПОРЯДКЕ ПРИОРИТЕТА
 * (объединённый селектор + .first() дал бы первый в DOM-порядке — обёртку с мусором).
 */
export function pickText($: CheerioAPI, el: Element, selectors: string[]): string {
  for (const sel of selectors) {
    const found = $(el).find(sel).first();
    if (found.length > 0) {
      const text = found.text().trim();
      if (text) return text;
    }
  }
  return '';
}

/** Сортировка по дате ISO не нужна — порядок «как на сайте» сохраняется DOM-обходом. */
export function node(author: string, bodyHtml: string, extra?: Partial<CommentNode>): CommentNode {
  return { author: author.trim() || 'anonymous', bodyHtml, children: [], ...extra };
}
