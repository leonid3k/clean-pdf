import { logger } from './logger';

/**
 * Опциональная проверка активной подписки Boosty по email (feature flag BOOSTY_CHECK=1).
 *
 * Boosty не имеет официального публичного API подписок — используется
 * best-effort запрос к api.boosty.to с токеном владельца блога.
 * Возвращает:
 *   true  — активная подписка найдена;
 *   false — подписки нет;
 *   null  — проверить не удалось (нет конфига / ошибка API) → вызывающий код решает сам.
 */
export async function checkBoostySubscription(opts: {
  email: string;
  blog: string;
  accessToken: string;
}): Promise<boolean | null> {
  const { email, blog, accessToken } = opts;
  if (!blog || !accessToken) {
    logger.warn('boosty: BOOSTY_CHECK=1, но не заданы BOOSTY_BLOG/BOOSTY_ACCESS_TOKEN — проверка пропущена');
    return null;
  }
  try {
    const url = new URL(`https://api.boosty.to/v1/blog/${encodeURIComponent(blog)}/subscribers/`);
    url.searchParams.set('query', email);
    url.searchParams.set('limit', '10');
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      logger.warn({ status: res.status }, 'boosty: API вернул ошибку — проверка пропущена');
      return null;
    }
    const data = (await res.json()) as {
      data?: Array<{ email?: string; isActive?: boolean; isBlocked?: boolean }>;
    };
    const sub = (data.data ?? []).find((s) => s.email?.toLowerCase() === email.toLowerCase());
    if (!sub) return false;
    return sub.isActive === true && sub.isBlocked !== true;
  } catch (err) {
    logger.warn({ err }, 'boosty: ошибка запроса — проверка пропущена');
    return null;
  }
}
