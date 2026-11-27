/**
 * Moteur de lecture des caractères gravés sur la clé, en local (tesseract.js, sans API externe) :
 * la clé détourée est recadrée, redressée selon son axe (X horizontal), améliorée, puis lue sous
 * 4 orientations (0°, 90°, 180°, 270°) ; chaque mot est replacé dans le repère de la clé.
 */
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { createWorker, PSM, type Worker } from 'tesseract.js';
import { Point } from '../analysis.types';
import { Segmentation, keyFrame } from '../mesure/segmentation';
import { extractBlank } from '../references/blank';
import { OcrWord, levelAngle, rotatedSize, unrotate } from './ocr-text';

let workerPromise: Promise<Worker> | null = null;
let idle: NodeJS.Timeout | null = null;

/** Moteur OCR partagé, libéré après 2 minutes d'inactivité (mémoire limitée sur Render). */
async function getWorker(): Promise<Worker> {
  if (idle) clearTimeout(idle);
  workerPromise ??= (async () => {
    const w = await createWorker('eng', 1, { cachePath: tmpdir() });
    await w.setParameters({
      tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-',
      tessedit_pageseg_mode: PSM.SPARSE_TEXT,
    });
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

export interface FaceInput {
  face: 'recto' | 'verso';
  rgb: Uint8Array;
  width: number;
  height: number;
  seg: Segmentation;
}

const UPSCALE = 2;

/** Cadre de la clé dans la photo (marge de 5 %), repère et cotes de la clé ; null si la clé n'est pas détourée. */
export function cropBox(input: FaceInput) {
  const frame = keyFrame(input.seg);
  const blank = extractBlank(input.seg, { mmPerPx: null, source: null, coinDiameterPx: null });
  if (!frame || !blank) return null;
  const [bx, by, bw, bh] = blank.bbox;
  const m = Math.round(Math.max(bw, bh) * 0.05);
  const left = Math.max(0, bx - m);
  const top = Math.max(0, by - m);
  return { frame, blank, left, top, cw: Math.min(input.width - left, bw + 2 * m), ch: Math.min(input.height - top, bh + 2 * m) };
}

/** Lit les mots d'une face : recadrage sur la clé, redressement, 4 orientations, repère de la clé. */
export async function readFace(input: FaceInput): Promise<OcrWord[]> {
  const box = cropBox(input);
  if (!box) return [];
  const { frame, left, top, cw, ch } = box;
  const crop = await sharp(Buffer.from(input.rgb.buffer, input.rgb.byteOffset, input.rgb.length), {
    raw: { width: input.width, height: input.height, channels: 3 },
  })
    .extract({ left, top, width: cw, height: ch })
    .grayscale()
    .normalise() // étirement du contraste (gravure peu contrastée sur le métal)
    .sharpen({ sigma: 1.2 })
    .raw()
    .toBuffer();
  const worker = await getWorker();
  const base = levelAngle(frame.u);
  const words: OcrWord[] = [];
  for (const extra of [0, 180, 90, 270]) {
    const deg = base + extra;
    const png = await sharp(crop, { raw: { width: cw, height: ch, channels: 1 } })
      .rotate(deg, { background: '#808080' })
      .resize({ width: Math.round(Math.max(cw, ch) * UPSCALE * 1.2), withoutEnlargement: false })
      .png()
      .toBuffer();
    const meta = await sharp(png).metadata();
    const { data } = await worker.recognize(png);
    // Facteur entre l'image lue (agrandie) et l'image tournée.
    const k = rotatedSize(cw, ch, deg)[0] / meta.width!;
    for (const wd of data.words ?? []) {
      const cx = ((wd.bbox.x0 + wd.bbox.x1) / 2) * k;
      const cy = ((wd.bbox.y0 + wd.bbox.y1) / 2) * k;
      const inCrop = unrotate([cx, cy], cw, ch, deg);
      const p: Point = [inCrop[0] + left, inCrop[1] + top];
      const dx = p[0] - frame.origin[0];
      const dy = p[1] - frame.origin[1];
      words.push({
        text: wd.text,
        confidence: wd.confidence,
        face: input.face,
        x: dx * frame.u[0] + dy * frame.u[1],
        y: dx * frame.n[0] + dy * frame.n[1],
      });
    }
  }
  return words;
}
