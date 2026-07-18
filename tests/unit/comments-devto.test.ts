import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as cheerio from 'cheerio';
import { describe, expect, it } from 'vitest';
import { devtoAdapter } from '../../src/pipeline/comments/adapters/devto';
import { countNodes } from '../../src/pipeline/comments/types';

const html = readFileSync(join(__dirname, '..', 'fixtures', 'devto.html'), 'utf8');
const url = new URL('https://dev.to/codeswithroh/article-4f6d');

describe('devtoAdapter', () => {
  it('извлекает комментарии со вложенностью из статического HTML', async () => {
    const $ = cheerio.load(html);
    const threads = await devtoAdapter.extract({ $, url, html });
    expect(threads).not.toBeNull();
    expect(countNodes(threads!)).toBe(14);

    const first = threads![0];
    expect(first.author).toBe('FromZeroToShip');
    expect(first.date).toBe('Jul 18');
    expect(first.bodyHtml).toContain("design direction");
    // вложенность: у первого корня есть ответы
    expect(first.children.length).toBeGreaterThan(0);
  });

  it('не включает служебный UI (копировать ссылку, формы)', async () => {
    const $ = cheerio.load(html);
    const threads = await devtoAdapter.extract({ $, url, html });
    const allHtml = JSON.stringify(threads);
    expect(allHtml).not.toContain('Copy link');
    expect(allHtml).not.toContain('<button');
    expect(allHtml).not.toContain('profile-preview-card');
  });
});
