import type { Element } from 'domhandler';
import type { CommentNode, CommentsAdapter, ExtractCommentsContext } from '../types';
import { isDeletedComment, node, sanitizeCommentHtml } from '../utils';

/**
 * dev.to (Forem). Комментарии отдаются в статическом HTML.
 * Разметка (2026): `div.single-comment-node` (id comment-node-*), вложенность —
 * DOM-иерархия (дублируется классом comment--deep-N).
 * Селекторы актуализированы по реальной разметке (tests/fixtures/devto.html).
 */
const COMMENT_SEL = '.single-comment-node';
const AUTHOR_SEL = '.js-comment-username';
const BODY_SEL = '.comment__body';
const DATE_SEL = '.comment-date';

export const devtoAdapter: CommentsAdapter = {
  name: 'devto',
  match: (url) => /(^|\.)dev\.to$/.test(url.hostname),
  waitSelector: '.single-comment-node',
  needsJs: (html) => html.includes('data-commentable-id') && !html.includes('comment-node-'),

  extract(ctx: ExtractCommentsContext): CommentNode[] | null {
    const { $ } = ctx;
    const elements = $(COMMENT_SEL)
      .toArray()
      .filter((el) => $(el).find(BODY_SEL).length > 0);
    if (elements.length === 0) return null;

    const elSet = new Set(elements);
    const roots: CommentNode[] = [];
    const byElement = new Map<Element, CommentNode>();

    for (const el of elements) {
      const $el = $(el);
      const bodyHtml = sanitizeCommentHtml($, $el.find(BODY_SEL).first().html() ?? '');
      const text = $.load(`<div>${bodyHtml}</div>`).root().text().trim();
      if (text.length < 2 || isDeletedComment(text)) continue;

      const comment = node($el.find(AUTHOR_SEL).first().text().trim() || 'anonymous', bodyHtml, {
        date: $el.find(DATE_SEL).first().text().trim() || undefined,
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
