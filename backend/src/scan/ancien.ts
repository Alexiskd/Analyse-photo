/**
 * Reprise des scans de l'ancienne app : leurs profondeurs en mm (table « placements », champ « mesures ») sont
 * recopiées une fois dans « scan_mesures », pour que le rapport montre tous les scans de la base et que rien ne se
 * perde si les anciennes tables sont un jour supprimées. Les anciennes tables ne sont ni modifiées ni vidées.
 * Fonction pure.
 */
import { millieme } from '../../../shared/mesure/echelle';
import type { CreuxMesure } from '../../../shared/types';

export interface AncienScan {
  doubleProfil: boolean;
  creux: CreuxMesure[];
}

const nombre = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Profondeurs d'un ancien scan : celles des repères affichés sur la photo si elles ont été enregistrées
 * (« profondeursReperesMm »), sinon celles des creux (« creux[].profondeurMm »). Reprises telles quelles, en mm.
 */
export function reprendreAncienScan(rendu: unknown, mesures: unknown): AncienScan {
  const m = (mesures && typeof mesures === 'object' ? mesures : {}) as Record<string, unknown>;
  const r = (rendu && typeof rendu === 'object' ? rendu : {}) as Record<string, unknown>;
  const reperes = Array.isArray(m.profondeursReperesMm) ? m.profondeursReperesMm.map(nombre) : [];
  const creux = Array.isArray(m.creux) ? m.creux.map((c) => nombre((c as Record<string, unknown> | null)?.profondeurMm)) : [];
  const mm = reperes.some((v) => v !== null) ? reperes : creux;
  const profil = (r.profil && typeof r.profil === 'object' ? r.profil : {}) as Record<string, unknown>;
  return {
    doubleProfil: profil.nbProfils === 2,
    creux: mm
      .filter((v): v is number => v !== null)
      .map((v, i) => ({ profil: 'haut' as const, rang: i + 1, xMm: null, profondeurPx: 0, profondeurMm: millieme(v) })),
  };
}
