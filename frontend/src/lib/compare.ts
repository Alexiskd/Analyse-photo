import type { Annotation, Axes } from '../types';
import { depthMm, positionMm } from './depth';

/** Une ligne de la comparaison recto / verso : le n-ième repère (rang le long de X) de chaque face. */
export interface FaceCompareRow {
  /** Rang le long de X, depuis la butée (1 = repère le plus proche de la butée). */
  rank: number;
  /** Numéro du repère (tel qu'affiché dans le tableau des repères) sur chaque face ; null si absent. */
  rectoIndex: number | null;
  versoIndex: number | null;
  /** Profondeurs (mm) ; null si le repère manque sur cette face. */
  recto: number | null;
  verso: number | null;
  /** Écart verso − recto (mm) ; null si une face manque. */
  diff: number | null;
  /** Écart au-delà de la tolérance, ou repère absent d'une face. */
  mismatch: boolean;
}

export interface FaceCompare {
  rows: FaceCompareRow[];
  /** Lignes dont les deux profondeurs concordent (écart ≤ tolérance). */
  agree: number;
  /** Écart absolu maximal (mm) parmi les lignes complètes ; null s'il n'y en a aucune. */
  maxDiff: number | null;
  message: string;
}

/** Repères d'une face triés le long de X (depuis la butée), avec leur profondeur. */
function ranked(annotations: Annotation[], axes: Axes | null | undefined) {
  return annotations
    .map((a, i) => ({ index: i + 1, x: positionMm(a, axes), depth: depthMm(a, axes) }))
    .filter((r): r is { index: number; x: number; depth: number } => r.x !== null && r.depth !== null)
    .sort((a, b) => a.x - b.x);
}

/**
 * Comparaison des profondeurs recto / verso. Une clé plate a des entailles symétriques : la n-ième coupe
 * (dans l'ordre le long de X, depuis la butée) a la même profondeur sur les deux faces. Les repères sont
 * appariés par rang le long de X (et non par numéro de création) ; un écart supérieur à `tolMm` est signalé.
 * Seules les profondeurs sont utilisées (les positions X servent uniquement au tri, jamais affichées).
 */
export function compareFaces(
  recto: { annotations: Annotation[]; axes: Axes | null | undefined },
  verso: { annotations: Annotation[]; axes: Axes | null | undefined },
  tolMm = 0.1,
): FaceCompare {
  const r = ranked(recto.annotations, recto.axes);
  const v = ranked(verso.annotations, verso.axes);
  const n = Math.max(r.length, v.length);
  const rows: FaceCompareRow[] = [];
  for (let k = 0; k < n; k++) {
    const a = r[k] ?? null;
    const b = v[k] ?? null;
    const diff = a && b ? Math.round((b.depth - a.depth) * 1000) / 1000 : null;
    rows.push({
      rank: k + 1,
      rectoIndex: a?.index ?? null,
      versoIndex: b?.index ?? null,
      recto: a?.depth ?? null,
      verso: b?.depth ?? null,
      diff,
      mismatch: diff === null || Math.abs(diff) > tolMm + 1e-9,
    });
  }
  const full = rows.filter((x) => x.diff !== null);
  const agree = full.filter((x) => !x.mismatch).length;
  const maxDiff = full.length ? Math.max(...full.map((x) => Math.abs(x.diff as number))) : null;
  const tol = tolMm.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  let message: string;
  if (!n) message = 'Posez des repères sur les deux faces (avec une échelle en mm) pour comparer les profondeurs.';
  else if (r.length !== v.length)
    message = `Nombre de repères différent : ${r.length} au recto, ${v.length} au verso. ${agree} profondeur${agree > 1 ? 's' : ''} concordante${agree > 1 ? 's' : ''} (± ${tol} mm).`;
  else if (agree === n) message = `Les ${n} profondeurs concordent entre recto et verso (± ${tol} mm).`;
  else message = `${n - agree} profondeur${n - agree > 1 ? 's' : ''} sur ${n} à vérifier : écart recto / verso au-delà de ± ${tol} mm.`;
  return { rows, agree, maxDiff, message };
}
