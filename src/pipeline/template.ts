import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import type { CommentNode } from './comments/types';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEMPLATE_PATH = join(__dirname, '..', '..', 'templates', 'article.html');

let templateCache: string | null = null;
function loadTemplate(): string {
  templateCache ??= readFileSync(TEMPLATE_PATH, 'utf-8');
  return templateCache;
}

export function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const CYRILLIC: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

/** ASCII-slug из заголовка (с транслитерацией кириллицы) — для имени файла. */
export function slugify(title: string): string {
  const transliterated = title
    .toLowerCase()
    .split('')
    .map((c) => CYRILLIC[c] ?? c)
    .join('');
  const slug = transliterated
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
  return slug || 'article';
}

export interface TemplateInput {
  title: string;
  author?: string;
  published?: string;
  site?: string;
  domain: string;
  url: string;
  contentHtml: string;
  theme: 'light' | 'dark';
  lang?: string;
  comments: { threads: CommentNode[]; total: number } | null;
}

interface TocEntry {
  id: string;
  text: string;
  level: 2 | 3;
}

/** Абсолютные URL для ресурсов + раз-lazy-ивание изображений + вырезание скриптов. */
function normalizeContent(contentHtml: string, baseUrl: string): string {
  const $ = cheerio.load(`<div id="__root">${contentHtml}</div>`, null, false);
  const root = $('#__root');

  root.find('script, iframe, form, button, input, select, textarea, noscript').remove();

  const absolutize = (value: string | undefined): string | undefined => {
    if (!value || value.startsWith('data:') || value.startsWith('#')) return value;
    try {
      return new URL(value, baseUrl).href;
    } catch {
      return value;
    }
  };

  root.find('img').each((_, el) => {
    const $img = $(el);
    const src = $img.attr('src') || $img.attr('data-src') || $img.attr('data-original');
    const abs = absolutize(src);
    if (abs) $img.attr('src', abs);
    // lazy-атрибуты мешают печати без прокрутки
    $img.removeAttr('loading').removeAttr('data-src').removeAttr('data-original');
    const srcset = $img.attr('srcset') ?? $img.attr('data-srcset');
    if (srcset) {
      const absSrcset = srcset
        .split(',')
        .map((part) => {
          const [u, descriptor] = part.trim().split(/\s+/, 2);
          const absU = absolutize(u);
          return absU ? `${absU}${descriptor ? ` ${descriptor}` : ''}` : null;
        })
        .filter(Boolean)
        .join(', ');
      if (absSrcset) $img.attr('srcset', absSrcset);
      $img.removeAttr('data-srcset');
    }
  });

  root.find('a[href]').each((_, el) => {
    const abs = absolutize($(el).attr('href'));
    if (abs) $(el).attr('href', abs);
  });

  return root.html() ?? '';
}

/** Оглавление: при ≥3 заголовках h2/h3 — список со ссылками-якорями. */
function buildToc(contentHtml: string, hasComments: boolean): { html: string; content: string } {
  const $ = cheerio.load(`<div id="__root">${contentHtml}</div>`, null, false);
  const root = $('#__root');
  const entries: TocEntry[] = [];

  root.find('h2, h3').each((i, el) => {
    const $el = $(el);
    const text = $el.text().trim();
    if (!text) return;
    let id = $el.attr('id');
    if (!id) {
      id = `toc-${i}`;
      $el.attr('id', id);
    }
    entries.push({ id, text, level: el.tagName === 'h3' ? 3 : 2 });
  });

  if (entries.length < 3) {
    return { html: '', content: root.html() ?? '' };
  }

  const items = entries
    .map(
      (e) =>
        `<li class="toc-l${e.level}"><a href="#${escapeHtml(e.id)}">${escapeHtml(e.text)}</a></li>`,
    )
    .join('\n');
  const commentsItem = hasComments ? '<li class="toc-l2"><a href="#comments">Комментарии</a></li>' : '';
  const html = `<nav class="toc">\n<h2 class="toc-title">Содержание</h2>\n<ul>\n${items}\n${commentsItem}\n</ul>\n</nav>`;
  return { html, content: root.html() ?? '' };
}

function formatDate(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw.trim() || undefined;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

function renderComment(comment: CommentNode): string {
  const date = formatDate(comment.date);
  const metaParts = [
    `<span class="comment-author">${escapeHtml(comment.author)}</span>`,
    date ? `<span class="comment-date">${escapeHtml(date)}</span>` : '',
    comment.score ? `<span class="comment-score">${escapeHtml(comment.score)}</span>` : '',
  ].filter(Boolean);
  const children =
    comment.children.length > 0
      ? `<div class="comment-children">\n${comment.children.map(renderComment).join('\n')}\n</div>`
      : '';
  return `<div class="comment">
<div class="comment-meta">${metaParts.join('<span class="comment-sep"> · </span>')}</div>
<div class="comment-body">${comment.bodyHtml}</div>
${children}
</div>`;
}

function renderCommentsSection(threads: CommentNode[], total: number): string {
  return `<section class="comments" id="comments">
<h2>Комментарии (${total})</h2>
${threads.map(renderComment).join('\n')}
</section>`;
}

/** Сборка финального HTML: статья + оглавление + секция комментариев. */
export function buildHtml(input: TemplateInput): string {
  const content = normalizeContent(input.contentHtml, input.url);
  const toc = buildToc(content, input.comments !== null);

  const metaParts = [
    input.author ? `<span class="meta-author">${escapeHtml(input.author)}</span>` : '',
    formatDate(input.published)
      ? `<span class="meta-date">${escapeHtml(formatDate(input.published)!)}</span>`
      : '',
    `<span class="meta-source"><a href="${escapeHtml(input.url)}">${escapeHtml(input.site || input.domain)}</a></span>`,
  ].filter(Boolean);

  const replacements: Record<string, string> = {
    lang: escapeHtml(input.lang ?? 'en'),
    themeClass: input.theme === 'dark' ? 'theme-dark' : 'theme-light',
    title: escapeHtml(input.title),
    meta: metaParts.join('<span class="meta-sep"> · </span>'),
    toc: toc.html,
    content: toc.content,
    comments: input.comments ? renderCommentsSection(input.comments.threads, input.comments.total) : '',
  };

  return loadTemplate().replace(/\{\{(\w+)\}\}/g, (m, key: string) => replacements[key] ?? m);
}
