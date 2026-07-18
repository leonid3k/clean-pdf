import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import pLimit from 'p-limit';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { config } from '../config';
import { logger } from '../logger';
import { escapeHtml } from './template';
import { DESKTOP_UA, isPrivateIp } from './fetch';
import { TimeoutError } from '../errors';

/**
 * SSRF-защита для сабресурсов Chromium (картинки, стили в HTML статьи):
 * запросы к приватным/loopback адресам обрываются. Иначе вредоносная страница
 * могла бы вытащить внутренние ресурсы в PDF через <img>.
 */
async function guardSubrequests(context: BrowserContext, allowPrivate: boolean): Promise<void> {
  if (allowPrivate) return;
  await context.route('**/*', async (route) => {
    const reqUrl = route.request().url();
    let u: URL;
    try {
      u = new URL(reqUrl);
    } catch {
      return route.continue();
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return route.continue();
    const host = u.hostname.toLowerCase();
    try {
      if (isIP(host)) {
        if (isPrivateIp(host)) return route.abort();
        return route.continue();
      }
      const addrs = await lookup(host, { all: true, verbatim: true });
      if (addrs.length === 0 || addrs.some((a) => isPrivateIp(a.address))) return route.abort();
      return route.continue();
    } catch {
      return route.abort();
    }
  });
}

let browser: Browser | null = null;
let launching: Promise<Browser> | null = null;

/** Общий headless-Chromium; перезапускается при падении. */
async function getBrowser(): Promise<Browser> {
  if (browser?.isConnected()) return browser;
  launching ??= chromium
    .launch({ args: ['--disable-dev-shm-usage'] })
    .then((b) => {
      browser = b;
      b.on('disconnected', () => {
        browser = null;
        launching = null;
      });
      return b;
    })
    .finally(() => {
      launching = null;
    });
  return launching;
}

/** Очередь: не более MAX_CONCURRENCY параллельных Chromium-контекстов. */
const limit = pLimit(config.maxConcurrency);

export interface RenderPdfOptions {
  format: 'A4' | 'Letter';
  sourceUrl: string;
  /** Остаток общего бюджета запроса, мс. */
  budgetMs: number;
  /** Разрешить приватные адреса для сабресурсов (тесты). */
  allowPrivateUrls?: boolean;
}

/** Прокрутка страницы до конца — триггерит lazy-load картинки. */
async function autoScroll(page: Page, maxSteps = 30): Promise<void> {
  await page.evaluate(async (steps) => {
    await new Promise<void>((resolve) => {
      let i = 0;
      const timer = setInterval(() => {
        window.scrollBy(0, window.innerHeight);
        i += 1;
        if (i >= steps || window.innerHeight + window.scrollY >= document.body.scrollHeight) {
          clearInterval(timer);
          window.scrollTo(0, 0);
          resolve();
        }
      }, 100);
    });
  }, maxSteps);
}

async function waitForImages(page: Page, timeoutMs: number): Promise<void> {
  await page
    .waitForLoadState('networkidle', { timeout: timeoutMs })
    .catch(() => {});
  await page
    .evaluate(async () => {
      const imgs = Array.from(document.images).filter((i) => !i.complete);
      await Promise.all(
        imgs.map((img) =>
          Promise.race([
            new Promise((r) => {
              img.onload = img.onerror = r;
            }),
            new Promise((r) => setTimeout(r, 8000)),
          ]),
        ),
      );
    })
    .catch(() => {});
}

/** Рендер готового HTML в PDF. */
export async function renderPdf(html: string, opts: RenderPdfOptions): Promise<Buffer> {
  return limit(async () => {
    const b = await getBrowser();
    const context = await b.newContext({ viewport: { width: 794, height: 1123 } });
    await guardSubrequests(context, opts.allowPrivateUrls ?? config.allowPrivateUrls);
    try {
      const page = await context.newPage();
      const timeout = Math.max(opts.budgetMs, 5000);
      await page.setContent(html, { waitUntil: 'load', timeout });
      await autoScroll(page);
      await waitForImages(page, Math.min(10_000, timeout));

      const shortUrl = opts.sourceUrl.length > 90 ? `${opts.sourceUrl.slice(0, 90)}…` : opts.sourceUrl;
      return await page.pdf({
        format: opts.format,
        margin: { top: '2cm', bottom: '2cm', left: '2cm', right: '2cm' },
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate: '<div></div>',
        footerTemplate: `<div style="font-size:8px;color:#999;width:100%;padding:0 2cm;display:flex;justify-content:space-between;font-family:Arial,sans-serif;">
          <span>${escapeHtml(shortUrl)}</span>
          <span><span class="pageNumber"></span> / <span class="totalPages"></span></span>
        </div>`,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError') {
        throw new TimeoutError(`PDF render timed out`);
      }
      throw err;
    } finally {
      await context.close().catch(() => {});
    }
  });
}

/** Загрузка страницы через Chromium (для JS-комментариев) → отрендеренный HTML. */
export async function renderPageHtml(
  url: URL,
  waitSelector: string | undefined,
  timeoutMs: number,
  allowPrivateUrls = config.allowPrivateUrls,
): Promise<string> {
  return limit(async () => {
    const b = await getBrowser();
    const context = await b.newContext({ userAgent: DESKTOP_UA });
    await guardSubrequests(context, allowPrivateUrls);
    try {
      const page = await context.newPage();
      await page.goto(url.toString(), { waitUntil: 'domcontentloaded', timeout: timeoutMs });
      // прокрутка первой: многие платформы (Habr) грузят комментарии лениво
      await autoScroll(page, 25);
      // даём ленивым виджетам время инициировать загрузку
      await page.waitForTimeout(700);
      if (waitSelector) {
        await page.waitForSelector(waitSelector, { timeout: timeoutMs }).catch(() => {});
      }
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      return await page.content();
    } catch (err) {
      if (err instanceof Error && err.name === 'TimeoutError') {
        throw new TimeoutError(`JS page load timed out after ${timeoutMs}ms`);
      }
      throw err;
    } finally {
      await context.close().catch(() => {});
    }
  });
}

export async function closeBrowser(): Promise<void> {
  if (browser) {
    await browser.close().catch((err) => logger.warn({ err }, 'browser close failed'));
    browser = null;
  }
}
