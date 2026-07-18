import type { CheerioAPI } from 'cheerio';
import type { Element } from 'domhandler';
import type { CommentNode, CommentsAdapter, ExtractCommentsContext } from '../types';
import { isDeletedComment, node, sanitizeCommentHtml } from '../utils';

/**
 * Habr (habr.com). Комментарии подгружаются JS (в статическом HTML их нет) —
 * адаптер работает по отрендеренному DOM.
 *
 * Разметка (2026): плоский список обёрток `div[data-comment-body]`,
 * глубина вложенности — в классе `tm-comment-thread__indent_l-N`.
 * Рейтинг комментариев Habr скрывает («Рейтинг скрыт») — не извлекаем.
 * Селекторы актуализированы по реальной разметке (tests/fixtures/habr.html).
 */
const WRAPPER_SEL = '[data-comment-body]';
const AUTHOR_SEL = '.tm-user-info__username';
const BODY_SEL = '.tm-comment__body-content';
const LEVEL_RE = /_l-(\d+)/;
/** Схлопнутые из-за низкого рейтинга. */
const COLLAPSED_SEL = '[class*="collapsed"]';

function levelOf($: CheerioAPI, el: Element): number {
  const m = ($(el).attr('class') ?? '').match(LEVEL_RE);
  return m ? Number(m[1]) : 0;
}

export const habrAdapter: CommentsAdapter = {
  name: 'habr',
  match: (url) => /(^|\.)habr\.com$/.test(url.hostname),
  waitSelector: '[data-comment-body]',
  needsJs: () => true,

  extract(ctx: ExtractCommentsContext): CommentNode[] | null {
    const { $ } = ctx;
    const wrappers = $(WRAPPER_SEL).toArray();
    if (wrappers.length === 0) return null;

    const roots: CommentNode[] = [];
    // стек (уровень, узел) для построения дерева по плоскому списку
    const stack: Array<{ level: number; node: CommentNode }> = [];

    for (const el of wrappers) {
      const $el = $(el);
      if ($el.is(COLLAPSED_SEL)) continue;

      const bodyHtml = sanitizeCommentHtml($, $el.find(BODY_SEL).first().html() ?? '');
      const text = $.load(`<div>${bodyHtml}</div>`).root().text().trim();
      if (text.length < 2 || isDeletedComment(text)) continue;

      const time = $el.find('time[datetime]').first();
      const comment = node($el.find(AUTHOR_SEL).first().text().trim() || 'anonymous', bodyHtml, {
        date: time.attr('datetime')?.trim() || undefined,
      });

      const level = levelOf($, el);
      while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop();
      if (stack.length > 0) {
        stack[stack.length - 1].node.children.push(comment);
      } else {
        roots.push(comment);
      }
      stack.push({ level, node: comment });
    }

    return roots.length > 0 ? roots : null;
  },
};
