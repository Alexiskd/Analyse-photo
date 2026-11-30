/**
 * OCR d'une capture d'écran d'une fiche catalogue (screen scraping visuel), en local (tesseract.js) :
 * la capture est agrandie, passée en niveaux de gris, puis lue ligne par ligne ; les cotes sont
 * extraites des lignes avec le même analyseur que le DOM.
 */
import { exigerEnLigne } from '../../hors-ligne';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { createWorker, PSM, type Worker } from 'tesseract.js';
import { CatalogDimensions, parseDimensions } from './catalog-lookup';

let workerPromise: Promise<Worker> | null = null;
let idle: NodeJS.Timeout | null = null;

async function getWorker(): Promise<Worker> {
  if (idle) clearTimeout(idle);
  exigerEnLigne('Lecture OCR des catalogues');
  workerPromise ??= (async () => {
    const w = await createWorker(['eng', 'fra', 'ita'], 1, { cachePath: tmpdir() });
    await w.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: '1' });
    return w;
  })().catch((e) => {
    workerPromise = null;
    throw e;
  });
  const w = await workerPromise;
  idle = setTimeout(() => {
    const p = workerPromise;
    workerPromise = null;
    void p?.then((x) => x.terminate()).catch(() => undefined);
  }, 120_000);
  return w;
}

/** Data URL / base64 → image ; lignes de texte lues. */
export async function ocrLines(image: Buffer): Promise<string[]> {
  const meta = await sharp(image).metadata();
  const width = meta.width ?? 1000;
  const png = await sharp(image)
    .grayscale()
    .resize({ width: Math.min(4000, Math.round(width * (width < 1600 ? 2 : 1.2))) })
    .normalise()
    .sharpen()
    .png()
    .toBuffer();
  const worker = await getWorker();
  const { data } = await worker.recognize(png);
  return data.text
    .split('\n')
    .map((l: string) => l.replace(/\s{2,}/g, '\t').trim())
    .filter(Boolean);
}

export interface OcrCatalogResult {
  dimensions: CatalogDimensions;
  lines: string[];
  /** La capture cite la référence cherchée. */
  mentionsReference: boolean;
}

export async function ocrCatalog(image: Buffer, reference: string): Promise<OcrCatalogResult> {
  const lines = await ocrLines(image);
  const ref = reference.replace(/[\s-]/g, '').toLowerCase();
  return {
    dimensions: parseDimensions(lines),
    lines: lines.slice(0, 200),
    mentionsReference: lines.some((l) => l.replace(/[\s-]/g, '').toLowerCase().includes(ref)),
  };
}
