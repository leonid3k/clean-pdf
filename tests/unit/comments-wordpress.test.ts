import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { wordpressAdapter } from '../../src/pipeline/comments/adapters/wordpress';
import { countNodes } from '../../src/pipeline/comments/types';

const html = readFileSync(join(__dirname, '..', 'fixtures', 'wordpress.html'), 'utf8');
const url = new URL('https://ma.tt/2009/04/visiting-shindo-labs/');

describe('wordpressAdapter', () => {
  it('распознаёт WP по сигнатуре HTML', () => {
    expect(wordpressAdapter.detect!(html)).toBe(true);
    expect(wordpressAdapter.detect!('<html><body>no comments</body></html>')).toBe(false);
  });

  it('извлекает комментарии, отфильтровывает пингбэки', async () => {
    const $ = cheerio.load(html);
    const threads = await wordpressAdapter.extract({ $, url, html });
    expect(threads).not.toBeNull();
    // 14 li, из них 6 pingback → 8 настоящих
    expect(countNodes(threads!)).toBe(8);
    const allHtml = JSON.stringify(threads);
    expect(allHtml).not.toContain('Pingback');

    const first = threads![0];
    expect(first.author).toBe('Noel Jackson');
    expect(first.date).toContain('2009-04-21');
    expect(first.bodyHtml).toContain('So jealous');
    // тело — без меты и кнопки Reply
    expect(first.bodyHtml).not.toContain('Reply');
    expect(first.bodyHtml).not.toContain('comment-meta');
  });
});
