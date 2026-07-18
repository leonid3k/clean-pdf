import type { Element } from 'domhandler';
import type { CheerioAPI } from 'cheerio';
import type { CommentNode, CommentsAdapter, ExtractCommentsContext } from './types';
import { isDeletedComment, node, normScore, pickHtml, pickText, sanitizeCommentHtml } from './utils';

/** Контейнеры, где обычно живут комментарии. */
const CONTAINER_SELECTORS = [
  '#comments',
  '#comment-list',
  '.comments',
  '.comment-list',
  'ol.commentlist',
  'section[id*="comment"]',
  'div[id*="comments"]',
  '[class*="comments-section"]',
  '[class*="comments-wrapper"]',
].join(',');

/** Элементы, представляющие один комментарий целиком. */
const COMMENT_SELECTORS = [
  '[itemtype*="schema.org/Comment"]',
  '.comment',
  '.comment-item',
  'li[id^="comment-"]',
  'div[id^="comment-"]',
  'article[id^="comment-"]',
].join(',');

const AUTHOR_SELECTORS = [
  '[itemprop="author"]',
  '.fn',
  '.comment-author',
  '.author',
  '.username',
  '[class*="user-name"]',
  '[class*="userinfo"] a',
  'cite',
].join(',');

/** В порядке приоритета (обёртки после конкретных элементов). */
const AUTHOR_PRIORITY = [
  '[itemprop="author"]',
  '.fn',
  '.username',
  '[class*="user-name"]',
  '.comment-author',
  '.author',
  '[class*="userinfo"] a',
  'cite',
];

const BODY_SELECTORS = [
  '[itemprop="text"]',
  '.comment-body',
  '.comment-content',
  '.comment-text',
  '[class*="comment__body"]',
  '[class*="comment__content"]',
].join(',');

/** В порядке приоритета: сначала «чистый» контент, обёртки — в конце. */
const BODY_PRIORITY = [
  '[itemprop="text"]',
  '.comment-content',
  '.comment-text',
  '[class*="comment__body"]',
  '[class*="comment__content"]',
  '.comment-body',
];

function firstText($: CheerioAPI, el: Element, selectors: string): string {
  const found = $(el).find(selectors).first();
  return found.text().trim();
}

function findDate($: CheerioAPI, el: Element): string | undefined {
  const time = $(el).find('time[datetime]').first();
  const dt = time.attr('datetime')?.trim();
  if (dt) return dt;
  const meta = $(el).find('[itemprop="dateCreated"]').first();
  return meta.attr('content')?.trim() || meta.text().trim() || undefined;
}

function findScore($: CheerioAPI, el: Element): string | undefined {
  const el2 = $(el)
    .find('[class*="score"], [itemprop="upvoteCount"], [class*="comment"] [class*="count"]')
    .first();
  return normScore(el2.text());
}

function findBody($: CheerioAPI, el: Element): string {
  const picked = pickHtml($, el, BODY_PRIORITY);
  if (picked) {
    return sanitizeCommentHtml($, picked);
  }
  // fallback: клонируем элемент и вырезаем шапку/подвал
  const clone = $.load('<div></div>', null, false);
  clone('div').append(clone.html($.html(el)));
  const root = clone('div').children().first();
  root.find(`${AUTHOR_SELECTORS}, time, [class*="meta"], [class*="header"], [class*="footer"]`).remove();
  return sanitizeCommentHtml($, root.html() ?? '');
}

/** Элемент-контейнер комментариев, который сам не является одним комментарием. */
function findContainer($: CheerioAPI): Element | null {
  // schema.org — берём общего родителя
  const schemaItems = $('[itemtype*="schema.org/Comment"]');
  if (schemaItems.length > 0) {
    const parent = schemaItems.first().parent().get(0);
    return parent && parent.type === 'tag' ? (parent as Element) : null;
  }
  const containers = $(CONTAINER_SELECTORS).toArray();
  // выбираем контейнер с наибольшим числом кандидатов
  let best: Element | null = null;
  let bestCount = 0;
  for (const c of containers) {
    const count = $(c).find(COMMENT_SELECTORS).length;
    if (count > bestCount) {
      best = c as Element;
      bestCount = count;
    }
  }
  return best;
}

/**
 * GenericAdapter: эвристики по распространённым разметкам
 * (schema.org Comment, #comments/.comments, WP-стиль и т.п.).
 * Вложенность: родитель = ближайший предок, тоже являющийся комментарием.
 */
export const genericAdapter: CommentsAdapter = {
  name: 'generic',
  match: () => true,
  waitSelector: '#comments, .comments, #disqus_thread, [itemtype*="schema.org/Comment"]',

  needsJs(html: string): boolean {
    return html.includes('disqus.com/embed') || html.includes('id="disqus_thread"');
  },

  extract(ctx: ExtractCommentsContext): CommentNode[] | null {
    const { $ } = ctx;
    const container = findContainer($);
    if (!container) return null;

    const elements = $(container)
      .find(COMMENT_SELECTORS)
      .toArray()
      // отсекаем формы ответа и прочие не-комментарии
      .filter((el) => $(el).find('form').length === 0 || $(el).find(BODY_SELECTORS).length > 0);
    if (elements.length === 0) return null;

    const elSet = new Set(elements);
    const roots: CommentNode[] = [];
    const byElement = new Map<Element, CommentNode>();

    for (const el of elements) {
      const author = pickText($, el, AUTHOR_PRIORITY) || 'anonymous';
      const bodyHtml = findBody($, el);
      const text = $.load(`<div>${bodyHtml}</div>`).root().text().trim();
      if (text.length < 2 || isDeletedComment(text)) continue;

      const comment = node(author, bodyHtml, {
        date: findDate($, el),
        score: findScore($, el),
      });
      byElement.set(el, comment);

      // родитель — ближайший предок-комментарий
      let parentNode: CommentNode | null = null;
      let p = el.parent as Element | null;
      while (p && p !== container) {
        const candidate = byElement.get(p) ?? (elSet.has(p) ? byElement.get(p) : undefined);
        if (candidate) {
          parentNode = candidate;
          break;
        }
        p = (p.parent as Element | null) ?? null;
      }
      if (parentNode) {
        parentNode.children.push(comment);
      } else {
        roots.push(comment);
      }
    }

    return roots.length > 0 ? roots : null;
  },
};
