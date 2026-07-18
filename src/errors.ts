/** HTTP-ошибка с кодом ответа для маппинга в /pdf. */
export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/** Таймаут любой стадии пайплайна → 504. */
export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
  }
}

export function isTimeoutError(err: unknown): boolean {
  if (err instanceof TimeoutError) return true;
  if (err instanceof Error) {
    // AbortSignal.timeout() бросает DOMException TimeoutError; Playwright — errors.TimeoutError
    return err.name === 'TimeoutError';
  }
  return false;
}
