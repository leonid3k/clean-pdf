import type { Element } from 'domhandler';
import type { CommentNode, CommentsAdapter, ExtractCommentsContext } from '../types';
import { isDeletedComment, node, sanitizeCommentHtml } from '../utils';

/**
 * Medium: комментарии («responses») грузятся через JS — адаптер работает
 * по отрендеренному DOM (needsJs). Селекторы — эвристики по Apollo-разметке,
 * уточнены по fixtures при наличии.
 */
const CONTAINER_SEL = '[data-testid="responses"], section[class*="responses"], #responses';
const COMMENT_SEL = '[data-testid="response"], div[class*="response-"], li[class*="response"]';
const AUTHOR_SEL = '[data-testid="authorName"], h2 a, [class*="author"] a, a[rel="author"]';
const BODY_SEL = '[data-testid="responseContent"], section > div, [class*="responseContent"]';
const DATE_SEL = 'time, [datetime]';

export const mediumAdapter: CommentsAdapter = {
  name: 'medium',
  match: (url) => /(^|\.)medium\.com$/.test(url.hostname),
  waitSelector: '[data-testid="responses"], #responses, section[class*="responses"]',
  needsJs: () => true,

  extract(ctx: ExtractCommentsContext): CommentNode[] | null {
    const { $ } = ctx;
    const container = $(CONTAINER_SEL).first();
    if (container.length === 0) return null;

    const elements = container
      .find(COMMENT_SEL)
      .toArray()
      .filter((el) => $(el).find('p').length > 0);
    if (elements.length === 0) return null;

    const elSet = new Set(elements);
    const roots: CommentNode[] = [];
    const byElement = new Map<Element, CommentNode>();

    for (const el of elements) {
      const $el = $(el);
      let bodyEl = $el.find(BODY_SEL).first();
      if (bodyEl.find('p').length === 0) bodyEl = $el;
      const bodyHtml = sanitizeCommentHtml($, bodyEl.html() ?? '');
      const text = $.load(`<div>${bodyHtml}</div>`).root().text().trim();
      if (text.length < 2 || isDeletedComment(text)) continue;

      const time = $el.find(DATE_SEL).first();
      const comment = node($el.find(AUTHOR_SEL).first().text().trim() || 'anonymous', bodyHtml, {
        date: time.attr('datetime')?.trim() || time.text().trim() || undefined,
      });
      byElement.set(el, comment);

      let parentNode: CommentNode | null = null;
      let p = el.parent as Element | null;
      while (p) {
        if (elSet.has(p)) {
          parentNode = byElement.get(p) ?? null;
          break;
        }
        p = (p.parent as Element | null) ?? null;
      }
      if (parentNode) parentNode.children.push(comment);
      else roots.push(comment);
    }

    return roots.length > 0 ? roots : null;
  },
};
