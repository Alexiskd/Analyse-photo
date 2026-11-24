/**
 * Mesure automatique en un appel : échelle (mm/px) puis dimensions et ébauche de la clé plate.
 * Ordre de priorité de l'échelle : mm/px fourni → pièce de 2 € détectée → longueur de clé fournie.
 */
import { Gray } from './vision';
import { COIN_MM, detectCoin } from './analysis.logic';
import { Segmentation, keyFrame } from './segmentation';
import { Blank, extractBlank } from './blank';
import { Point } from './analysis.types';

export type ScaleSource = 'client' | 'piece' | 'longueur' | null;

export interface AutoScale {
  mmPerPx: number | null;
  /** client = mm/px fourni ; piece = pièce de 2 € détectée ; longueur = longueur de clé fournie ; null = aucune. */
  source: ScaleSource;
  coin: { diameterPx: number; center: Point; confidence: number | null } | null;
  /** Message lisible (français) sur l'origine de l'échelle. */
  message: string;
}

export interface MeasureOptions {
  /** Échelle imposée (mm par pixel). */
  mmPerPx?: number;
  /** Longueur réelle de la clé (tête → pointe), utilisée si aucune pièce n'est détectée. */
  keyLengthMm?: number;
}

const valid = (v: number | undefined, max: number): v is number => v !== undefined && Number.isFinite(v) && v > 0 && v < max;

export function autoScale(gray: Gray, seg: Segmentation, opts: MeasureOptions = {}): AutoScale {
  if (valid(opts.mmPerPx, 10)) {
    return { mmPerPx: opts.mmPerPx, source: 'client', coin: null, message: `Échelle fournie : ${(opts.mmPerPx * 1000).toFixed(1)} µm/px.` };
  }
  const coin = detectCoin(gray);
  if (coin.status === 'ok' && coin.diameter && coin.center) {
    const mmPerPx = COIN_MM / coin.diameter;
    return {
      mmPerPx,
      source: 'piece',
      coin: { diameterPx: coin.diameter, center: coin.center, confidence: coin.confidence },
      message: `Pièce de 2 € détectée (contour ${coin.confidence} %) : ${(mmPerPx * 1000).toFixed(1)} µm/px.`,
    };
  }
  if (valid(opts.keyLengthMm, 500)) {
    const frame = keyFrame(seg);
    if (frame && frame.lengthPx > 0) {
      const mmPerPx = opts.keyLengthMm / frame.lengthPx;
      return {
        mmPerPx,
        source: 'longueur',
        coin: null,
        message: `Pièce non détectée ; échelle tirée de la longueur fournie (${opts.keyLengthMm} mm) : ${(mmPerPx * 1000).toFixed(1)} µm/px.`,
      };
    }
  }
  return {
    mmPerPx: null,
    source: null,
    coin: null,
    message: `Aucune échelle : pièce de 2 € non détectée${opts.keyLengthMm ? ' et clé introuvable' : ' ; fournissez keyLengthMm ou mmPerPx'}.`,
  };
}

export interface Measurement {
  scale: AutoScale;
  blank: Blank | null;
}

export function measure(gray: Gray, seg: Segmentation, opts: MeasureOptions = {}): Measurement {
  const scale = autoScale(gray, seg, opts);
  const blank = extractBlank(seg, {
    mmPerPx: scale.mmPerPx,
    source: scale.source === 'piece' ? 'piece' : scale.source ? 'client' : null,
    coinDiameterPx: scale.coin?.diameterPx ?? null,
  });
  return { scale, blank };
}

export interface CatalogScale {
  mmPerPx: number;
  /** Cote du catalogue utilisée : longueur de lame, longueur totale ou largeur de lame. */
  basis: 'lame' | 'longueur' | 'largeur';
  catalogMm: number;
  measuredPx: number;
}

/**
 * Échelle à partir des cotes catalogue de l'ébauche, rapportées à la même cote mesurée sur la photo.
 * Priorité : longueur de lame (épaulement → pointe), longueur totale, largeur de lame.
 */
export function catalogScale(
  measured: { bladeLengthPx: number; lengthPx: number; bladeWidthPx: number },
  catalog: { bladeLengthMm?: number; keyLengthMm?: number; bladeWidthMm?: number },
): CatalogScale | null {
  const pick: Array<[CatalogScale['basis'], number | undefined, number]> = [
    ['lame', catalog.bladeLengthMm, measured.bladeLengthPx],
    ['longueur', catalog.keyLengthMm, measured.lengthPx],
    ['largeur', catalog.bladeWidthMm, measured.bladeWidthPx],
  ];
  for (const [basis, mm, px] of pick) {
    if (mm && mm > 0 && px > 10) return { mmPerPx: mm / px, basis, catalogMm: mm, measuredPx: px };
  }
  return null;
}
