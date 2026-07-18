import type { CheerioAPI } from 'cheerio';

/** Узел дерева комментариев. */
export interface CommentNode {
  author: string;
  date?: string;
  /** Рейтинг, если платформа его показывает (число или строка вида "+12"). */
  score?: string;
  bodyHtml: string;
  children: CommentNode[];
}

export interface ExtractCommentsContext {
  $: CheerioAPI;
  url: URL;
  /** Сырой HTML страницы (для needsJs-эвристик). */
  html: string;
}

/**
 * Адаптер извлечения комментариев для конкретной платформы.
 * Возвращает корневые комментарии (без лимита — лимит применяется централизованно),
 * либо null, если комментарии не найдены.
 */
export interface CommentsAdapter {
  name: string;
  /** Подходит ли адаптер для этого URL (по домену). */
  match(url: URL): boolean;
  /** Распознаёт платформу по сигнатуре HTML (для платформ без своего домена, напр. WordPress). */
  detect?(html: string): boolean;
  /** Селектор контейнера комментариев для ожидания при JS-рендеринге. */
  waitSelector?: string;
  /** true, если комментарии на странице подгружаются через JS. */
  needsJs?(html: string): boolean;
  extract(ctx: ExtractCommentsContext): Promise<CommentNode[] | null> | CommentNode[] | null;
}

export interface CommentsResult {
  threads: CommentNode[];
  /** Число комментариев, включённых в PDF (с учётом ответов). */
  total: number;
  adapter: string;
  /** true, если пришлось рендерить страницу через Playwright. */
  usedJs: boolean;
}

export function countNodes(nodes: CommentNode[]): number {
  let n = 0;
  for (const node of nodes) {
    n += 1 + countNodes(node.children);
  }
  return n;
}
