import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { habrAdapter } from '../../src/pipeline/comments/adapters/habr';
import { countNodes } from '../../src/pipeline/comments/types';

const html = readFileSync(join(__dirname, '..', 'fixtures', 'habr.html'), 'utf8');
const url = new URL('https://habr.com/ru/articles/1057344/');

describe('habrAdapter', () => {
  it('распознаёт домен habr.com', () => {
    expect(habrAdapter.match(new URL('https://habr.com/ru/articles/1/'))).toBe(true);
    expect(habrAdapter.match(new URL('https://example.com/'))).toBe(false);
  });

  it('требует JS (в статическом HTML комментариев нет)', () => {
    expect(habrAdapter.needsJs?.('')).toBe(true);
  });

  it('извлекает комментарии с авторами, датами и вложенностью', async () => {
    const $ = cheerio.load(html);
    const threads = await habrAdapter.extract({ $, url, html });
    expect(threads).not.toBeNull();
    // 6 корневых, 46 всего, глубина до 11 — по реальной разметке
    expect(threads!.length).toBe(6);
    expect(countNodes(threads!)).toBe(46);

    const depth = (n: { children: unknown[] }): number =>
      1 + (n.children.length ? Math.max(...n.children.map((c) => depth(c as never))) : 0);
    expect(Math.max(...threads!.map(depth))).toBe(11);

    const first = threads![0];
    expect(first.author).toBe('michael_v89');
    expect(first.date).toContain('2026-07-09');
    expect(first.bodyHtml).toContain('формируют');
    expect(first.children.length).toBe(2);
    expect(first.children[0].author).toBe('Kamil_GR');
  });

  it('не содержит UI-элементов в теле комментария', async () => {
    const $ = cheerio.load(html);
    const threads = await habrAdapter.extract({ $, url, html });
    const allHtml = JSON.stringify(threads);
    expect(allHtml).not.toContain('<button');
    expect(allHtml).not.toContain('<form');
    expect(allHtml).not.toContain('tm-comment__button');
  });
});
