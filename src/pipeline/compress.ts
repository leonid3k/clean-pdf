import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logger } from '../logger';

const execFileAsync = promisify(execFile);

let gsAvailable: boolean | null = null;

async function detectGs(): Promise<boolean> {
  if (gsAvailable !== null) return gsAvailable;
  try {
    await execFileAsync('gs', ['--version'], { timeout: 5000 });
    gsAvailable = true;
  } catch {
    gsAvailable = false;
    logger.info('ghostscript не найден — сжатие PDF отключено');
  }
  return gsAvailable;
}

/**
 * Сжатие PDF через ghostscript (настройка /ebook ≈ 150 dpi для изображений).
 * Срабатывает только если PDF больше thresholdMb и gs установлен;
 * при любой ошибке возвращает исходный буфер.
 */
export async function compressPdf(pdf: Buffer, thresholdMb: number): Promise<Buffer> {
  if (thresholdMb <= 0 || pdf.length <= thresholdMb * 1024 * 1024) return pdf;
  if (!(await detectGs())) return pdf;

  const dir = await mkdtemp(join(tmpdir(), 'cleanpdf-'));
  const input = join(dir, 'in.pdf');
  const output = join(dir, 'out.pdf');
  try {
    await writeFile(input, pdf);
    await execFileAsync(
      'gs',
      [
        '-sDEVICE=pdfwrite',
        '-dCompatibilityLevel=1.5',
        '-dPDFSETTINGS=/ebook',
        '-dNOPAUSE',
        '-dQUIET',
        '-dBATCH',
        `-sOutputFile=${output}`,
        input,
      ],
      { timeout: 60_000 },
    );
    const compressed = await readFile(output);
    if (compressed.length > 0 && compressed.length < pdf.length) {
      logger.info({ before: pdf.length, after: compressed.length }, 'pdf compressed');
      return compressed;
    }
    return pdf;
  } catch (err) {
    logger.warn({ err }, 'ghostscript compression failed — отдаём оригинал');
    return pdf;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
