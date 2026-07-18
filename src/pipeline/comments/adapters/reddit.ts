import * as cheerio from 'cheerio';
import type { CommentNode, CommentsAdapter, ExtractCommentsContext } from '../types';
import { isDeletedComment, node } from '../utils';
import { DESKTOP_UA } from '../../fetch';

/** Комментарии с рейтингом ниже порога Reddit скрывает — мы тоже. */
const MIN_SCORE = -5;
const FETCH_TIMEOUT_MS = 15_000;

interface RedditChild {
  kind: string;
  data?: {
    author?: string;
    body?: string;
    body_html?: string;
    created_utc?: number;
    score?: number;
    score_hidden?: boolean;
    replies?: { data?: { children?: RedditChild[] } } | '';
    children?: RedditChild[];
  };
}

/** body_html приходит HTML-escaped — декодируем через двойной прогон cheerio. */
function decodeRedditHtml(escaped: string): string {
  const decoded = cheerio.load(`<div>${escaped}</div>`, null, false).root().text();
  return decoded.trim();
}

function toNode(child: RedditChild): CommentNode | null {
  const d = child.data;
  if (!d || !d.author || d.author === '[deleted]') return null;
  const bodyHtml = decodeRedditHtml(d.body_html ?? '');
  if (isDeletedComment(bodyHtml) || bodyHtml.length < 2) return null;
  if (!d.score_hidden && (d.score ?? 0) < MIN_SCORE) return null;

  const comment = node(d.author, bodyHtml, {
    date: d.created_utc ? new Date(d.created_utc * 1000).toISOString() : undefined,
    score: d.score_hidden ? undefined : String(d.score ?? 0),
  });

  const replies = d.replies;
  if (replies && typeof replies === 'object') {
    for (const reply of replies.data?.children ?? []) {
      if (reply.kind !== 't1') continue;
      const childNode = toNode(reply);
      if (childNode) comment.children.push(childNode);
    }
  }
  return comment;
}

/**
 * Reddit: извлечение через официальный JSON API (<url>.json) —
 * надёжнее парсинга HTML и даёт полное дерево ответов.
 */
export const redditAdapter: CommentsAdapter = {
  name: 'reddit',
  match: (url) => /(^|\.)(reddit\.com|redd\.it)$/.test(url.hostname),

  async extract(ctx: ExtractCommentsContext): Promise<CommentNode[] | null> {
    const { url } = ctx;
    const apiUrl = new URL(url.toString());
    if (!apiUrl.pathname.endsWith('/')) apiUrl.pathname += '/';
    apiUrl.pathname += '.json';
    apiUrl.search = '?raw_json=1&limit=500&depth=10';

    let listing: unknown;
    try {
      const res = await fetch(apiUrl, {
        headers: { 'User-Agent': DESKTOP_UA, Accept: 'application/json' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) return null;
      listing = await res.json();
    } catch {
      return null;
    }

    if (!Array.isArray(listing) || listing.length < 2) return null;
    const commentsListing = listing[1] as { data?: { children?: RedditChild[] } };
    const roots: CommentNode[] = [];
    for (const child of commentsListing.data?.children ?? []) {
      if (child.kind !== 't1') continue; // пропускаем "more"
      const comment = toNode(child);
      if (comment) roots.push(comment);
    }
    return roots.length > 0 ? roots : null;
  },
};
