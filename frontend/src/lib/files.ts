import JSZip from 'jszip';
import type { Annotation, Axes, Calibration, KeyFrame, Point } from '../types';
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
  axes: Axes | null;
  /** Repères « dent la plus haute » / « côté plat » posés à la main (hauteurs px le long de Y). */
  guidesY?: { dent: number | null; plat: number | null };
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
    // Clé supplémentaire, ignorée par la v2.5 Python.
    axes_xy: s.axes ? { frame: s.axes.frame, key_length_mm: s.axes.keyLengthMm, step_mm: s.axes.stepMm, butee_height_px: s.axes.buteeHeightPx ?? null } : null,
    guides_y: s.guidesY ?? null,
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
      axes: parseAxes(data.axes_xy),
      guidesY: parseGuides(data.guides_y),
    },
  };
}

/** Repères « dent la plus haute » / « côté plat » sauvegardés dans la session (hauteurs px le long de Y). */
function parseGuides(v: unknown): { dent: number | null; plat: number | null } | undefined {
  const g = v as { dent?: unknown; plat?: unknown } | null;
  if (!g || typeof g !== 'object') return undefined;
  return { dent: numOrNull(g.dent), plat: numOrNull(g.plat) };
}

function parseAxes(v: unknown): Axes | null {
  const a = v as { frame?: KeyFrame; key_length_mm?: unknown; step_mm?: unknown } | null;
  const f = a?.frame;
  const nums = f && [f.xMin, f.xMax, f.yMin, f.yMax, f.lengthPx].every((x) => typeof x === 'number' && Number.isFinite(x));
  if (!f || !nums || !isPoint(f.origin) || !isPoint(f.u) || !isPoint(f.n) || f.lengthPx <= 0) return null;
  const l = numOrNull(a?.key_length_mm);
  const st = numOrNull(a?.step_mm);
  if (!l || !st || l <= 0 || st <= 0) return null;
  return { frame: f, keyLengthMm: l, stepMm: st, mmPerPx: l / f.lengthPx, buteeHeightPx: numOrNull((a as { butee_height_px?: unknown }).butee_height_px) ?? undefined };
}

/** Photo originale (sans réglages) + repères jaunes numérotés avec leur profondeur en mm (en clair), en PNG pleine résolution. */
export function renderAnnotated(
  img: CanvasImageSource,
  width: number,
  height: number,
  annotations: Annotation[],
  depths?: Array<number | null> | null,
  /** Échelle donnée par l'utilisateur : conversion px (image) → mm, sur Y (profondeur) et X. */
  scale?: { mmPerPx: number; mmPerPxY?: number | null } | null,
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  ctx.strokeStyle = ctx.fillStyle = '#ffd700';
  ctx.lineWidth = 2;
  ctx.font = 'bold 20px Arial';
  // Variable de conversion enregistrée : mm par px selon l'échelle de l'image donnée par l'utilisateur (Y = profondeur).
  const mmPerPxY = scale ? (scale.mmPerPxY ?? scale.mmPerPx) : null;
  annotations.forEach(([a, b], i) => {
    const p1 = a.map(Math.round);
    const p2 = b.map(Math.round);
    ctx.beginPath();
    ctx.moveTo(p1[0], p1[1]);
    ctx.lineTo(p2[0], p2[1]);
    ctx.stroke();
    // Conversion px → mm selon l'échelle donnée par l'utilisateur, enregistrée une fois pour tous les repères.
    // Profondeur du repère de creux (hauteur du plat jusqu'au plus bas du creux) ; sinon longueur du repère : px × mm/px
    // (en clair, jamais chiffrée). Nombre arrondi au dixième de mm.
    const d = depths ? (depths[i] ?? null) : mmPerPxY !== null ? Math.round(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) * mmPerPxY * 10) / 10 : null;
    const label = d === null ? String(i + 1) : `${i + 1} · ${d.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} mm`;
    ctx.fillText(label, p2[0] + 7, p2[1] - 7);
  });
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Enregistrement impossible.'))), 'image/png'),
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
const localIso = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const round2 = (v: number) => Math.round(v * 100) / 100;

export function buildReport(metrics: Record<string, unknown>, annotations: Annotation[], axes: Axes | null = null): Blob {
  const report = {
    date: localIso(new Date()),
    ...metrics,
    reperes_visuels: annotations.map(([a, b], i) => ({
      numero: i + 1,
      debut_px: a,
      fin_px: b,
      longueur_image_px: round2(dist(a, b)),
    })),
    axes_xy: axes
      ? {
          longueur_cle_mm: axes.keyLengthMm,
          pas_graduation_mm: axes.stepMm,
          mm_par_px: +axes.mmPerPx.toFixed(6),
          origine_px: axes.frame.origin.map((v) => +v.toFixed(2)),
          axe_x: axes.frame.u.map((v) => +v.toFixed(6)),
          axe_y: axes.frame.n.map((v) => +v.toFixed(6)),
        }
      : null,
    note: 'Repères: longueurs en pixels uniquement. Aucune conversion en profondeurs ou dimensions de taillage. Calibration de référence indicative.',
  };
  return new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
}
