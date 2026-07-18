import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { genericAdapter } from '../../src/pipeline/comments/generic';
import { selectAdapter } from '../../src/pipeline/comments';
import { countNodes } from '../../src/pipeline/comments/types';

const SCHEMA_ORG_HTML = `<!DOCTYPE html><html><body>
<article><p>Article body text.</p></article>
<div id="comments">
  <div itemscope itemtype="https://schema.org/Comment">
    <span itemprop="author">User One</span>
    <time itemprop="dateCreated" datetime="2026-01-02">Jan 2</time>
    <div itemprop="text"><p>First comment text</p></div>
    <div itemscope itemtype="https://schema.org/Comment">
      <span itemprop="author">User Two</span>
      <div itemprop="text"><p>Nested reply text</p></div>
    </div>
  </div>
  <div itemscope itemtype="https://schema.org/Comment">
    <span itemprop="author">User Three</span>
    <div itemprop="text"><p>Second top comment</p></div>
  </div>
</div>
</body></html>`;

const CLASSIC_HTML = `<!DOCTYPE html><html><body>
<section id="comments">
  <div class="comment" id="c1">
    <span class="comment-author">Alice</span>
    <span class="comment-date">2026-03-01</span>
    <div class="comment-body"><p>Alice says hi</p></div>
    <div class="comment" id="c2">
      <span class="comment-author">Bob</span>
      <div class="comment-body"><p>Bob replies to Alice <a href="https://x.test/">link</a></p></div>
    </div>
  </div>
  <div class="comment" id="c3">
    <span class="comment-author">Eve</span>
    <div class="comment-body"><p>[deleted]</p></div>
  </div>
</section>
<form id="commentform"><textarea></textarea><button>Post</button></form>
</body></html>`;

const url = new URL('https://blog.example.com/post/1');

describe('genericAdapter', () => {
  it('schema.org Comment: авторы, текст, вложенность', async () => {
    const $ = cheerio.load(SCHEMA_ORG_HTML);
    const threads = await genericAdapter.extract({ $, url, html: SCHEMA_ORG_HTML });
    expect(threads).not.toBeNull();
    expect(threads!.length).toBe(2);
    expect(countNodes(threads!)).toBe(3);
    expect(threads![0].author).toBe('User One');
    expect(threads![0].date).toBe('2026-01-02');
    expect(threads![0].children[0].author).toBe('User Two');
    expect(threads![1].author).toBe('User Three');
  });

  it('классическая разметка: вложенность по предкам, фильтр удалённых', async () => {
    const $ = cheerio.load(CLASSIC_HTML);
    const threads = await genericAdapter.extract({ $, url, html: CLASSIC_HTML });
    expect(threads).not.toBeNull();
    expect(threads!.length).toBe(1); // Eve ([deleted]) отфильтрована
    expect(threads![0].author).toBe('Alice');
    expect(threads![0].children[0].author).toBe('Bob');
    expect(threads![0].children[0].bodyHtml).toContain('href="https://x.test/"');
  });

  it('возвращает null, если комментариев нет', async () => {
    const $ = cheerio.load('<html><body><p>nothing</p></body></html>');
    expect(await genericAdapter.extract({ $, url, html: '' })).toBeNull();
  });

  it('определяет Disqus как JS-комментарии', () => {
    expect(genericAdapter.needsJs!('<div id="disqus_thread"></div>')).toBe(true);
    expect(genericAdapter.needsJs!('<div id="comments"></div>')).toBe(false);
  });
});

describe('selectAdapter', () => {
  it('по домену', () => {
    expect(selectAdapter(new URL('https://habr.com/ru/articles/1/'), '').name).toBe('habr');
    expect(selectAdapter(new URL('https://www.reddit.com/r/x/comments/y/z/'), '').name).toBe('reddit');
    expect(selectAdapter(new URL('https://dev.to/u/p'), '').name).toBe('devto');
    expect(selectAdapter(new URL('https://medium.com/@u/p'), '').name).toBe('medium');
  });

  it('по сигнатуре HTML (wordpress) и fallback на generic', () => {
    expect(selectAdapter(url, '<ol class="comment-list"><li class="comment">x</li></ol>').name).toBe('wordpress');
    expect(selectAdapter(url, '<html><body>nothing</body></html>').name).toBe('generic');
  });
});
