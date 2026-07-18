import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { HttpError, TimeoutError } from '../errors';

export const DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

/** Приватные/служебные диапазоны IP (SSRF-защита). */
export function isPrivateIp(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast/reserved
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local
    if (lower.startsWith('fe80')) return true; // link-local
    if (lower.startsWith('::ffff:')) return isPrivateIp(lower.slice('::ffff:'.length));
    return false;
  }
  // не IP — считаем подозрительным только localhost-подобные имена (проверяется в validateUrl)
  return false;
}

/**
 * Валидация URL из запроса: только http/https, блокировка localhost и
 * приватных IP (включая DNS-резолв домена).
 */
export async function validateUrl(raw: string, allowPrivate = false): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError(400, 'invalid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, 'only http/https URLs are supported');
  }
  if (allowPrivate) return url;

  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new HttpError(400, 'private URLs are not allowed');
  }
  if (isIP(host)) {
    if (isPrivateIp(host)) throw new HttpError(400, 'private URLs are not allowed');
    return url;
  }
  let addresses: Array<{ address: string }>;
  try {
    addresses = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new HttpError(400, `cannot resolve host: ${host}`);
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address))) {
    throw new HttpError(400, 'private URLs are not allowed');
  }
  return url;
}

/**
 * Скачивание страницы: desktop UA, таймаут, ручная обработка редиректов
 * (каждый редирект проходит validateUrl — защита от SSRF через 302).
 */
export async function fetchPage(
  url: URL,
  timeoutMs: number,
  opts: { allowPrivate?: boolean; maxRedirects?: number } = {},
): Promise<string> {
  const { allowPrivate = false, maxRedirects = 5 } = opts;
  let current = url;

  for (let redirects = 0; ; redirects++) {
    let res: Response;
    try {
      res = await fetch(current, {
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'manual',
        headers: {
          'User-Agent': DESKTOP_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9,ru;q=0.8',
        },
      });
    } catch (err) {
      if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
        throw new TimeoutError(`page load timed out after ${timeoutMs}ms`);
      }
      throw new HttpError(422, `failed to fetch page: ${(err as Error).message}`);
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location || redirects >= maxRedirects) {
        throw new HttpError(422, `too many redirects from ${current.host}`);
      }
      // consume body, чтобы не течь по сокетам
      await res.arrayBuffer().catch(() => {});
      current = await validateUrl(new URL(location, current).toString(), allowPrivate);
      continue;
    }

    if (!res.ok) {
      throw new HttpError(422, `upstream returned HTTP ${res.status}`);
    }
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      throw new HttpError(422, `URL returned non-HTML content (${contentType || 'unknown'})`);
    }
    return await res.text();
  }
}
