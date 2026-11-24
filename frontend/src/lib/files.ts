import JSZip from 'jszip';
import type { Annotation, Calibration, Point } from '../types';
import { dist } from './geometry';

export function download(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Session .mbsession : ZIP { photo.png, session.json }, mêmes clés que la v2.5 (compatible). */
export interface SessionData {
  calib: Calibration;
  annotations: Annotation[];
  brightness: number;
  contrast: number;
}

export async function buildSession(photoPng: Blob, s: SessionData): Promise<Blob> {
  const data = {
    pts: s.calib.pts,
    diameter: s.calib.diameter,
    method: s.calib.method,
    auto_diameter: s.calib.autoDiameter,
    manual_diameter: s.calib.manualDiameter,
    auto_center: s.calib.autoCenter,
    coin_confidence: s.calib.coinConfidence,
    perspective_note: s.calib.perspectiveNote,
    annotations: s.annotations,
    brightness: s.brightness,
    contrast: s.contrast,
  };
  const zip = new JSZip();
  zip.file('photo.png', photoPng);
  zip.file('session.json', JSON.stringify(data));
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

const isPoint = (p: unknown): p is Point =>
  Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === 'number' && Number.isFinite(v));
const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export async function readSession(file: Blob): Promise<{ photo: Blob; session: SessionData }> {
  const zip = await JSZip.loadAsync(file);
  const json = zip.file('session.json');
  const photo = zip.file('photo.png');
  if (!json || !photo) throw new Error('Session incomplète (photo.png ou session.json manquant)');
  const data = JSON.parse(await json.async('string'));
  const required = ['pts', 'diameter', 'method', 'auto_diameter', 'manual_diameter', 'auto_center', 'coin_confidence', 'perspective_note', 'annotations'];
  const missing = required.filter((k) => !(k in data));
  if (missing.length) throw new Error(`Champs manquants : ${missing.join(', ')}`);
  if (!Array.isArray(data.pts) || !data.pts.every(isPoint)) throw new Error('pts invalide');
  if (!Array.isArray(data.annotations) || !data.annotations.every((a: unknown) => Array.isArray(a) && a.length === 2 && a.every(isPoint)))
    throw new Error('annotations invalides');
  return {
    photo: new Blob([await photo.async('arraybuffer')], { type: 'image/png' }),
    session: {
      calib: {
        pts: data.pts,
        diameter: numOrNull(data.diameter),
        method: String(data.method),
        autoDiameter: numOrNull(data.auto_diameter),
        manualDiameter: numOrNull(data.manual_diameter),
        autoCenter: isPoint(data.auto_center) ? data.auto_center : null,
        coinConfidence: numOrNull(data.coin_confidence),
        perspectiveNote: String(data.perspective_note),
      },
      annotations: data.annotations,
      brightness: numOrNull(data.brightness) ?? 0,
      contrast: numOrNull(data.contrast) ?? 1,
    },
  };
}

/** Photo originale (sans réglages) + repères jaunes numérotés, en PNG pleine résolution. */
export function renderAnnotated(img: CanvasImageSource, width: number, height: number, annotations: Annotation[]): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  ctx.strokeStyle = ctx.fillStyle = '#ffd700';
  ctx.lineWidth = 2;
  ctx.font = 'bold 20px Arial';
  annotations.forEach(([a, b], i) => {
    const p1 = a.map(Math.round);
    const p2 = b.map(Math.round);
    ctx.beginPath();
    ctx.moveTo(p1[0], p1[1]);
    ctx.lineTo(p2[0], p2[1]);
    ctx.stroke();
    ctx.fillText(String(i + 1), p2[0] + 7, p2[1] - 7);
  });
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Enregistrement impossible.'))), 'image/png'),
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
const localIso = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const round2 = (v: number) => Math.round(v * 100) / 100;

export function buildReport(metrics: Record<string, unknown>, annotations: Annotation[]): Blob {
  const report = {
    date: localIso(new Date()),
    ...metrics,
    reperes_visuels: annotations.map(([a, b], i) => ({
      numero: i + 1,
      debut_px: a,
      fin_px: b,
      longueur_image_px: round2(dist(a, b)),
    })),
    note: 'Repères: longueurs en pixels uniquement. Aucune conversion en profondeurs ou dimensions de taillage. Calibration de référence indicative.',
  };
  return new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
}
