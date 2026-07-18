/**
 * Clean PDF — скрипт для плагина Zotero «Actions & Tags».
 *
 * Берёт URL выделенной записи, запрашивает PDF у сервиса Clean PDF
 * и прикрепляет его к записи как attachment.
 *
 * Настройка: заполните API_KEY и SERVICE_URL ниже. Подробнее — в README.md.
 */

// ======================== НАСТРОЙКИ ========================
const API_KEY = "ВСТАВЬТЕ_ВАШ_API_КЛЮЧ";
const SERVICE_URL = "http://localhost:3000/pdf";
const COMMENTS = "on";        // on | off — включать комментарии
const COMMENTS_LIMIT = 50;    // макс. корневых комментариев (0 = все)
const FORMAT = "A4";          // A4 | Letter
const THEME = "light";        // light | dark
// ===========================================================

const targets = typeof items !== "undefined" ? items : (typeof item !== "undefined" ? [item] : []);

if (targets.length === 0) {
  Zotero.alert(null, "Clean PDF", "Нет выделенных записей.");
} else {
  for (const it of targets) {
    try {
      const url = it.getField("url");
      if (!url) {
        Zotero.alert(null, "Clean PDF", `У записи «${it.getField("title")}» нет URL — пропущена.`);
        continue;
      }

      const endpoint = `${SERVICE_URL}?url=${encodeURIComponent(url)}`
        + `&comments=${COMMENTS}&comments_limit=${COMMENTS_LIMIT}`
        + `&format=${FORMAT}&theme=${THEME}`;

      const xhr = await Zotero.HTTP.request("GET", endpoint, {
        headers: { Authorization: `Bearer ${API_KEY}` },
        responseType: "blob",
        timeout: 95000,
      });

      if (xhr.status !== 200) {
        let message = `HTTP ${xhr.status}`;
        try {
          const parsed = JSON.parse(await xhr.response.text());
          if (parsed && parsed.error) message += `: ${parsed.error}`;
        } catch (e) { /* не JSON — оставляем как есть */ }
        Zotero.alert(null, "Clean PDF", `Не удалось получить PDF (${message})`);
        continue;
      }

      const buffer = await xhr.response.arrayBuffer();
      const safeTitle = String(it.getField("title") || "article")
        .replace(/[\\/:*?"<>|]/g, "_")
        .slice(0, 80);
      const tmpFile = Zotero.getTempDirectory();
      tmpFile.append(`${safeTitle}.pdf`);
      await Zotero.File.putContentsAsync(tmpFile.path, new Uint8Array(buffer));

      await Zotero.Attachments.importFromFile({
        file: tmpFile,
        parentItemID: it.id,
      });

      Zotero.debug(`Clean PDF: PDF прикреплён к «${it.getField("title")}»`);
    } catch (e) {
      Zotero.alert(null, "Clean PDF", `Ошибка: ${e}`);
    }
  }
}
