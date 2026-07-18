import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as cheerio from 'cheerio';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { redditAdapter } from '../../src/pipeline/comments/adapters/reddit';
import { countNodes } from '../../src/pipeline/comments/types';

const fixture = readFileSync(join(__dirname, '..', 'fixtures', 'reddit-thread.json'), 'utf8');
const url = new URL('https://www.reddit.com/r/commandline/comments/xyz123/show_me/');

function stubFetch(status = 200, body = fixture) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body, { status })),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('redditAdapter', () => {
  it('распознаёт домены reddit', () => {
    expect(redditAdapter.match(url)).toBe(true);
    expect(redditAdapter.match(new URL('https://old.reddit.com/r/x'))).toBe(true);
    expect(redditAdapter.match(new URL('https://example.com/'))).toBe(false);
  });

  it('строит дерево из JSON API, декодирует body_html', async () => {
    stubFetch();
    const threads = await redditAdapter.extract({ $: cheerio.load(''), url, html: '' });
    expect(threads).not.toBeNull();
    // 2 корня: удалённый и заминусованный (-42) отфильтрованы
    expect(threads!.length).toBe(2);
    expect(countNodes(threads!)).toBe(4);

    const [r1, r2] = threads!;
    expect(r1.author).toBe('alice_dev');
    expect(r1.score).toBe('128');
    expect(r1.children.length).toBe(1);
    expect(r1.children[0].author).toBe('bob_coder');
    expect(r1.children[0].children[0].author).toBe('alice_dev');
    // body_html декодирован, ссылка кликабельна
    expect(r1.children[0].bodyHtml).toContain('<a href="https://example.com/x">');
    // score_hidden → рейтинг не показываем
    expect(r2.score).toBeUndefined();
  });

  it('возвращает null при ошибке API', async () => {
    stubFetch(403, 'Forbidden');
    const threads = await redditAdapter.extract({ $: cheerio.load(''), url, html: '' });
    expect(threads).toBeNull();
  });
});
