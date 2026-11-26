/**
 * Logique métier portée de maison_bouvet_analyse_v2_5.py (auto_coin, analyze, valid_diameter).
 * Contrôle photographique et calibration indicative uniquement : aucun code de clé n'est calculé.
 */
import { Gray, canny, houghCircles, laplacianVariance, medianBlur5, resizeArea } from './mesure/vision';
import { AnalyzeRequest, AnalyzeResult, DetectCoinResult } from './analysis.types';

export const COIN_MM = 25.75;
export const ALERT_PCT = 2.0;

const round = (v: number, n: number) => Math.round(v * 10 ** n) / 10 ** n;
const fmt = (v: number, n: number) => v.toFixed(n);

export function validDiameter(diameter: number | null | undefined, width: number, height: number): boolean {
  if (diameter == null || !Number.isFinite(diameter)) return false;
  const m = Math.min(width, height);
  // Garde-fou de cohérence, PAS une preuve d'identification de pièce.
  return Math.max(15, 0.025 * m) <= diameter && diameter <= 0.35 * m;
}

export function detectCoin(gray: Gray): DetectCoinResult {
  const { width: w, height: h } = gray;
  const shrink = Math.min(1, 1100 / Math.max(h, w));
  const small = resizeArea(gray, shrink);
  const blurred = medianBlur5(small);
  const minSide = Math.min(small.width, small.height);
  const minr = Math.max(12, Math.trunc(minSide * 0.025));
  const maxr = Math.trunc(minSide * 0.15);
  const circles = houghCircles(blurred, {
    dp: 1.2,
    minDist: minSide * 0.12,
    param1: 110,
    param2: 27,
    minRadius: minr,
    maxRadius: maxr,
  });
  if (!circles.length) {
    return { status: 'none', confidence: null, message: 'Aucun cercle suffisamment visible : utilisez Calibration manuelle.' };
  }
  const edges = canny(blurred, 60, 140);
  const candidates: Array<[number, number, number, number]> = [];
  const angles = Array.from({ length: 72 }, (_, i) => (i * 2 * Math.PI) / 72);
  for (const [cx, cy, r] of circles) {
    if (cx - r < 2 || cy - r < 2 || cx + r >= small.width - 2 || cy + r >= small.height - 2) continue;
    // Mesure du support circulaire sur 72 angles, à plusieurs rayons proches.
    let hits = 0;
    for (const a of angles) {
      for (let d = -3; d <= 3; d++) {
        const rr = r + d;
        const xx = Math.round(cx + rr * Math.cos(a));
        const yy = Math.round(cy + rr * Math.sin(a));
        if (xx >= 0 && xx < small.width && yy >= 0 && yy < small.height && edges[yy * small.width + xx] > 0) {
          hits++;
          break;
        }
      }
    }
    const coverage = hits / angles.length;
    // Exclut les cercles mal supportés, par exemple les lignes du fond.
    if (coverage >= 0.52) candidates.push([coverage, cx, cy, r]);
  }
  if (!candidates.length) {
    return { status: 'none', confidence: null, message: 'Cercle détecté mais contour insuffisant : calibrez manuellement.' };
  }
  const [coverage, cx, cy, r] = candidates.reduce((best, c) =>
    c[0] > best[0] || (c[0] === best[0] && c[3] > best[3]) ? c : best,
  );
  // Confiance indicative sur le contour, pas une reconnaissance certaine de pièce de 2 €.
  const confidence = Math.round(coverage * 100);
  const pct = `${Math.round(coverage * 100)}%`;
  if (coverage < 0.67) {
    return { status: 'none', confidence, message: `Détection incertaine (contour ${pct}) : calibration manuelle recommandée.` };
  }
  const x = cx / shrink;
  const y = cy / shrink;
  const radius = r / shrink;
  if (!validDiameter(2 * radius, w, h)) {
    return { status: 'none', confidence, message: 'Diamètre automatique incohérent : calibration manuelle nécessaire.' };
  }
  return {
    status: 'ok',
    confidence,
    pts: [
      [x - radius, y],
      [x + radius, y],
    ],
    diameter: 2 * radius,
    center: [x, y],
    // Un contour circulaire ne suffit pas pour conclure sur la perspective.
    perspectiveNote: 'Non quantifiable sur cette photo sans référence plane contrôlée',
    message: `Cercle candidat (contour ${pct}). Vérifiez que la ligne verte traverse bien la pièce de 2 €. Sinon : Calibration manuelle.`,
  };
}

export interface GlobalStats {
  sharp: number;
  glare: number;
  dark: number;
}

export function analyze(gray: Gray, stats: GlobalStats, req: AnalyzeRequest): AnalyzeResult {
  const { width: w, height: h } = gray;
  const { sharp, glare, dark } = stats;
  const valid = (d: number | null | undefined) => validDiameter(d, w, h);

  // Mesure locale autour de la pièce, sans déduire de géométrie de taillage.
  let localSharp: number | null = null;
  if (req.pts.length && req.diameter && valid(req.diameter)) {
    const cx = req.pts.reduce((s, p) => s + p[0], 0) / req.pts.length;
    const cy = req.pts.reduce((s, p) => s + p[1], 0) / req.pts.length;
    const radius = Math.max(10, Math.trunc(req.diameter * 0.7));
    const x0 = Math.max(0, Math.trunc(cx - radius));
    const x1 = Math.min(w, Math.trunc(cx + radius));
    const y0 = Math.max(0, Math.trunc(cy - radius));
    const y1 = Math.min(h, Math.trunc(cy + radius));
    if (Math.min(x1 - x0, y1 - y0) >= 30) localSharp = laplacianVariance(gray, x0, y0, x1, y1);
  }

  let diffPct: number | null = null;
  if (req.autoDiameter && req.manualDiameter && valid(req.autoDiameter) && valid(req.manualDiameter)) {
    diffPct = (Math.abs(req.autoDiameter - req.manualDiameter) / req.manualDiameter) * 100;
  }

  const qualityMetric =
    sharp < 90 || (localSharp !== null && localSharp < 90)
      ? 'Insuffisante'
      : sharp < 220 || (localSharp !== null && localSharp < 220)
        ? 'Moyenne'
        : 'Bonne (indicative)';
  const calibrated = req.diameter != null && valid(req.diameter);
  const diagnostic = diffPct !== null ? (diffPct > ALERT_PCT ? 'À VÉRIFIER' : 'CONCORDANCE INDICATIVE') : 'NON ÉVALUÉE';

  const metrics: Record<string, unknown> = {
    qualite_photo: qualityMetric,
    'netteté_locale_reference': localSharp !== null ? round(localSharp, 1) : null,
    diametre_auto_px: req.autoDiameter ? round(req.autoDiameter, 2) : null,
    diametre_manuel_px: req.manualDiameter ? round(req.manualDiameter, 2) : null,
    ecart_auto_manuel_pct: diffPct !== null ? round(diffPct, 2) : null,
    seuil_alerte_pct: ALERT_PCT,
    diagnostic_calibration: diagnostic,
    confiance_contour_auto_pct: req.coinConfidence,
    perspective: req.perspectiveNote,
    fichier: req.fileName,
    largeur_px: w,
    hauteur_px: h,
    'netteté_laplacien': round(sharp, 1),
    reflets_potentiels_pct: round(glare, 2),
    zones_sombres_pct: round(dark, 2),
    calibration: req.method,
    diametre_piece_px: calibrated ? round(req.diameter!, 2) : null,
    echelle_indicative_mm_par_px: calibrated ? round(COIN_MM / req.diameter!, 6) : null,
  };

  const quality = sharp < 90 ? 'Netteté potentiellement faible' : sharp < 220 ? 'Netteté à vérifier visuellement' : 'Netteté globale plutôt bonne';
  const hasCalibration = !!(req.diameter || req.autoDiameter || req.manualDiameter);
  const lines = [
    `Qualité photographique : ${quality} (indication, pas validation métrologique)`,
    `Image : ${w} × ${h} px`,
    `${quality} (score Laplacien : ${fmt(sharp, 1)}, indicatif)`,
    `Reflets possibles : ${fmt(glare, 2)}% | Zones sombres : ${fmt(dark, 2)}%`,
  ];
  if (localSharp !== null) lines.push(`Netteté locale (zone de référence) : ${fmt(localSharp, 1)} — score indicatif`);
  if (!hasCalibration) {
    // Plus de pièce de référence : l'échelle vient des axes X,Y (catalogue de l'ébauche ou saisie).
  } else if (diffPct !== null) {
    lines.push(`Comparaison auto / manuel : ${fmt(req.autoDiameter!, 1)} / ${fmt(req.manualDiameter!, 1)} px ; écart ${fmt(diffPct, 2)}%`);
    lines.push(
      diffPct > ALERT_PCT
        ? 'ALERTE CALIBRATION : écart supérieur à 2 % ; vérifiez les bords de la pièce et recommencez la mesure.'
        : 'Concordance des calibrations : écart inférieur ou égal à 2 % (précision réelle non garantie).',
    );
  } else lines.push('Comparaison auto / manuel : effectuer les deux calibrations sur la même photo.');
  const calibrationAlert =
    diffPct !== null
      ? diffPct > ALERT_PCT
        ? 'À VÉRIFIER — écart supérieur à 2 %'
        : 'CONCORDANCE INDICATIVE — écart ≤ 2 %'
      : 'NON ÉVALUÉE — deux calibrations nécessaires';
  if (hasCalibration) {
    lines.push('Diagnostic calibration : ' + calibrationAlert);
    lines.push(
      calibrated
        ? `Calibration ${req.method} : ${fmt(req.diameter!, 1)} px pour 25,75 mm → ${fmt(COIN_MM / req.diameter!, 5)} mm/px (indicatif)`
        : 'Calibration absente ou incohérente : refaire la sélection sur la pièce.',
    );
    lines.push(`Perspective : ${req.perspectiveNote}.`);
  }
  lines.push('Les coordonnées et longueurs des repères sont calculées dans la photo originale, sans facteur de zoom.');
  lines.push(
    'Qualité : ' +
      (sharp < 90
        ? 'PHOTO À REPRENDRE (flou global)'
        : sharp < 220
          ? 'À CONTRÔLER VISUELLEMENT (netteté moyenne)'
          : 'NETTETÉ GLOBALE SATISFAISANTE (indicatif)'),
  );
  if (hasCalibration && req.coinConfidence !== null) lines.push(`Support du contour circulaire : ${req.coinConfidence}% ; identification de la pièce NON garantie.`);
  lines.push(`Repères visuels numérotés : ${req.annotationsCount} (longueurs image en pixels uniquement).`);
  lines.push('Coplanarité et précision métrologique NON garanties. Aucun code de clé extrait.');

  const auto = req.autoDiameter ? `${fmt(req.autoDiameter, 1)} px` : '—';
  const manual = req.manualDiameter ? `${fmt(req.manualDiameter, 1)} px` : '—';
  const ecart = diffPct !== null ? `${fmt(diffPct, 2)} %` : '—';

  return {
    metrics,
    lines,
    diffPct,
    calibrationAlert,
    summary: `Auto : ${auto} | Manuel : ${manual} | Écart : ${ecart} | ${calibrationAlert}`,
    summaryLevel: diffPct === null ? 'none' : diffPct > ALERT_PCT ? 'alert' : 'ok',
  };
}
