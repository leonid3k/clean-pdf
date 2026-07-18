import type { Element } from 'domhandler';
import type { CommentNode, CommentsAdapter, ExtractCommentsContext } from '../types';
import { isDeletedComment, node, pickHtml, pickText, sanitizeCommentHtml } from '../utils';

/**
 * WordPress: классическая разметка (ol.commentlist > li.comment с ul.children)
 * и блочные темы (.wp-block-comment). Платформа определяется по сигнатуре HTML
 * (detect), т.к. домены произвольные.
 */
const LI_SEL = 'li.comment, li[id^="comment-"], li[id^="div-comment-"]';
/** .comment-content — только текст; .comment-body включает мету и кнопку Reply. */
const BODY_SEL = ['.comment-content', '.wp-block-comment-content', '.comment-body'];
const AUTHOR_SEL = ['.fn', '.comment-author', '[class*="author"]'];
const DATE_SEL = '.comment-metadata time, time[datetime], .comment-date';
/** Пингбэки/трекбэки — не человеческие комментарии. */
const PINGBACK_RE = /pingback|trackback/;

export const wordpressAdapter: CommentsAdapter = {
  name: 'wordpress',
  match: () => false, // выбирается только через detect()
  waitSelector: 'ol.commentlist, .comment-list, .wp-block-comments',

  detect(html: string): boolean {
    return (
      html.includes('commentlist') ||
      html.includes('comment-list') ||
      html.includes('wp-block-comment') ||
      (html.includes('wp-content/') && html.includes('id="comments"'))
    );
  },

  extract(ctx: ExtractCommentsContext): CommentNode[] | null {
    const { $ } = ctx;

    // Блочные темы: каждый комментарий — .wp-block-comment с вложенными внутри
    const blockComments = $('.wp-block-comment').toArray();
    const elements = (blockComments.length > 0 ? blockComments : $(LI_SEL).toArray()).filter(
      (el) =>
        !PINGBACK_RE.test($(el).attr('class') ?? '') &&
        ($(el).find(BODY_SEL.join(',')).length > 0 || $(el).find('p').length > 0),
    );
    if (elements.length === 0) return null;

    const elSet = new Set(elements);
    const roots: CommentNode[] = [];
    const byElement = new Map<Element, CommentNode>();

    for (const el of elements) {
      const $el = $(el);
      const bodyHtml = sanitizeCommentHtml($, pickHtml($, el, BODY_SEL) || ($el.html() ?? ''));
      const text = $.load(`<div>${bodyHtml}</div>`).root().text().trim();
      if (text.length < 2 || isDeletedComment(text)) continue;

      const time = $el.find(DATE_SEL).first();
      const comment = node(pickText($, el, AUTHOR_SEL) || 'anonymous', bodyHtml, {
        date: time.attr('datetime')?.trim() || time.text().trim() || undefined,
      });
      byElement.set(el, comment);

      // вложенность: ближайший предок-комментарий (через ul.children / .wp-block-comment)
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
