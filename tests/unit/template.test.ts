import { describe, expect, it } from 'vitest';
import { buildHtml, escapeHtml, slugify } from '../../src/pipeline/template';
import type { CommentNode } from '../../src/pipeline/comments/types';

const baseInput = {
  title: 'Test Article',
  author: 'John Doe',
  published: '2026-01-15T10:30:00Z',
  site: 'Example',
  domain: 'example.com',
  url: 'https://example.com/post/1',
  theme: 'light' as const,
  comments: null,
};

function headings(n: number): string {
  return Array.from({ length: n }, (_, i) => `<h2>Section ${i + 1}</h2><p>Text ${i + 1}</p>`).join('');
}

describe('slugify', () => {
  it('транслитерирует кириллицу', () => {
    expect(slugify('Привет, мир! Это тест')).toBe('privet-mir-eto-test');
  });
  it('латиница и спецсимволы', () => {
    expect(slugify('Hello World: A/B Test (v2)')).toBe('hello-world-a-b-test-v2');
  });
  it('пустой заголовок → article', () => {
    expect(slugify('!!!')).toBe('article');
  });
});

describe('escapeHtml', () => {
  it('экранирует опасные символы', () => {
    expect(escapeHtml('<a href="x">&\'')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  });
});

describe('buildHtml', () => {
  it('оглавление при ≥3 заголовках h2/h3', () => {
    const html = buildHtml({ ...baseInput, contentHtml: headings(3) });
    expect(html).toContain('class="toc"');
    expect(html).toContain('Содержание');
    expect(html).toContain('href="#toc-0"');
  });

  it('без оглавления при <3 заголовках', () => {
    const html = buildHtml({ ...baseInput, contentHtml: headings(2) });
    expect(html).not.toContain('class="toc"');
  });

  it('оглавление включает пункт «Комментарии», если секция есть', () => {
    const comments = {
      total: 1,
      threads: [{ author: 'A', bodyHtml: '<p>hi</p>', children: [] } satisfies CommentNode],
    };
    const html = buildHtml({ ...baseInput, contentHtml: headings(3), comments });
    expect(html).toContain('href="#comments"');
  });

  it('секция комментариев: заголовок со счётчиком, вложенность, метаданные', () => {
    const comments = {
      total: 2,
      threads: [
        {
          author: 'Alice',
          date: '2026-01-02T00:00:00Z',
          score: '+5',
          bodyHtml: '<p>root</p>',
          children: [{ author: 'Bob', bodyHtml: '<p>child</p>', children: [] }],
        } satisfies CommentNode,
      ],
    };
    const html = buildHtml({ ...baseInput, contentHtml: '<p>x</p>', comments });
    expect(html).toContain('Комментарии (2)');
    expect(html).toContain('class="comment-children"');
    expect(html).toContain('comment-author">Alice');
    expect(html).toContain('+5');
    expect(html).toContain('2026-01-02');
  });

  it('без секции комментариев, если comments=null', () => {
    const html = buildHtml({ ...baseInput, contentHtml: '<p>x</p>' });
    expect(html).not.toContain('id="comments"');
  });

  it('тема оформления', () => {
    const dark = buildHtml({ ...baseInput, contentHtml: '<p>x</p>', theme: 'dark' });
    expect(dark).toContain('theme-dark');
    const light = buildHtml({ ...baseInput, contentHtml: '<p>x</p>', theme: 'light' });
    expect(light).toContain('theme-light');
  });

  it('абсолютизация относительных URL картинок и ссылок, удаление скриптов и lazy-атрибутов', () => {
    const content = `<p><img src="/img/a.png" loading="lazy" srcset="/img/a@2x.png 2x">
      <img data-src="img/b.png" src="">
      <a href="/other">link</a><script>alert(1)</script></p>`;
    const html = buildHtml({ ...baseInput, contentHtml: content });
    expect(html).toContain('src="https://example.com/img/a.png"');
    expect(html).toContain('https://example.com/img/a@2x.png 2x');
    expect(html).toContain('src="https://example.com/post/img/b.png"');
    expect(html).toContain('href="https://example.com/other"');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('loading="lazy"');
  });

  it('экранирует заголовок и автора', () => {
    const html = buildHtml({ ...baseInput, title: '<b>X</b>', author: '<i>Y</i>', contentHtml: '<p>x</p>' });
    expect(html).toContain('&lt;b&gt;X&lt;/b&gt;');
    expect(html).toContain('&lt;i&gt;Y&lt;/i&gt;');
  });
});
