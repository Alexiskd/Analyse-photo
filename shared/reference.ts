/**
 * Fabricant et référence saisis par l'utilisateur dans l'échelle de la clé : mise en forme comparable (majuscules,
 * accents, espaces, tirets, points, suffixes de société) et rapprochement avec les références déjà enregistrées, pour
 * que « Silca CA 2 », « SILCA-ca2 » ou « silca s.p.a. ca2 » regroupent leurs scans au même endroit.
 */

/** Référence enregistrée (clé normalisée « FABRICANT|REFERENCE »). */
export interface FabRefEntree {
  cle: string;
  fabricant: string;
  reference: string;
  fabricantNorm: string;
  referenceNorm: string;
}

/** Suffixes de forme juridique retirés du nom du fabricant (« Silca S.p.A. » = « Silca »). */
const SUFFIXES = ['SPA', 'SRL', 'SAS', 'SARL', 'SA', 'GMBH', 'AG', 'KG', 'LTD', 'LIMITED', 'INC', 'CORP', 'CO', 'BV', 'NV', 'SL'];

/** Lettres sans accents, en majuscules, sans rien d'autre que lettres et chiffres. */
const base = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/Œ/g, 'OE')
    .replace(/Æ/g, 'AE');

/** Fabricant comparable : « Silca S.p.A. » → « SILCA », « Jma » → « JMA », « Keyline - Bianchi » → « KEYLINEBIANCHI ». */
export function normFabricant(s: string | null | undefined): string {
  if (!s) return '';
  const mots = base(s)
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  // Suffixe juridique en fin de nom, d'un seul mot (« SpA ») ou en lettres séparées (« S.p.A. » → « S P A »).
  for (const n of [3, 2, 1]) {
    if (mots.length <= n) continue;
    const queue = mots.slice(-n);
    if ((n === 1 || queue.every((m) => m.length <= 2)) && SUFFIXES.includes(queue.join(''))) return mots.slice(0, -n).join('');
  }
  return mots.join('');
}

/** Référence comparable : « ca 2 », « CA-2 », « Ca.2 » → « CA2 ». */
export function normReference(s: string | null | undefined): string {
  if (!s) return '';
  return base(s).replace(/[^A-Z0-9]+/g, '');
}

/** Distance de frappe : lettres ajoutées, retirées, remplacées ou inversées (« Slica » / « Silca » = 1). */
export function distanceFrappe(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i ? (j ? 0 : i) : j)));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  return d[a.length][b.length];
}

/** Forme « frappe » : confusions de saisie courantes ramenées au même caractère (O/0, I/L/1). */
const frappe = (s: string) => s.replace(/O/g, '0').replace(/[IL]/g, '1');

export const cleFabRef = (fabNorm: string, refNorm: string) => `${fabNorm}|${refNorm}`;

/** Libellé affiché d'une saisie : espaces superflus retirés, référence en majuscules. */
export function propre(fabricant: string | null | undefined, reference: string): { fabricant: string; reference: string } {
  const f = (fabricant ?? '').replace(/\s+/g, ' ').trim();
  return { fabricant: f ? f.charAt(0).toUpperCase() + f.slice(1) : '', reference: reference.replace(/\s+/g, ' ').trim().toUpperCase() };
}

export interface Resolution {
  /** Référence existante retrouvée (null : nouvelle référence). */
  entree: FabRefEntree | null;
  fabricantNorm: string;
  referenceNorm: string;
  /** Comment la saisie a été reconnue. */
  maniere: 'exacte' | 'sans-fabricant' | 'faute-de-frappe' | 'nouvelle';
}

/**
 * Retrouve la référence enregistrée qui correspond à une saisie :
 * 1. même fabricant et même référence une fois mis en forme ;
 * 2. fabricant laissé vide : la seule référence enregistrée de ce nom ;
 * 3. faute de frappe : O/0 ou I/L/1 confondus, ou une lettre de différence (références de 4 caractères et plus),
 *    chez le même fabricant (ou un fabricant à une lettre près) ; retenue seulement si elle est la seule candidate.
 */
export function resoudre(fabricant: string | null | undefined, reference: string, existantes: FabRefEntree[]): Resolution {
  const fabricantNorm = normFabricant(fabricant);
  const referenceNorm = normReference(reference);
  const res = (entree: FabRefEntree | null, maniere: Resolution['maniere']): Resolution => ({ entree, fabricantNorm, referenceNorm, maniere });
  if (!referenceNorm) return res(null, 'nouvelle');
  const exacte = existantes.find((e) => e.fabricantNorm === fabricantNorm && e.referenceNorm === referenceNorm);
  if (exacte) return res(exacte, 'exacte');
  if (!fabricantNorm) {
    const memeRef = existantes.filter((e) => e.referenceNorm === referenceNorm);
    if (memeRef.length === 1) return res(memeRef[0], 'sans-fabricant');
  }
  const fabProche = (e: FabRefEntree) =>
    !fabricantNorm || !e.fabricantNorm || e.fabricantNorm === fabricantNorm || (Math.min(e.fabricantNorm.length, fabricantNorm.length) >= 4 && distanceFrappe(e.fabricantNorm, fabricantNorm) <= 1);
  const refProche = (e: FabRefEntree) =>
    e.referenceNorm === referenceNorm ||
    frappe(e.referenceNorm) === frappe(referenceNorm) ||
    (Math.min(e.referenceNorm.length, referenceNorm.length) >= 4 && distanceFrappe(e.referenceNorm, referenceNorm) <= 1);
  const proches = existantes.filter((e) => fabProche(e) && refProche(e));
  if (proches.length === 1) return res(proches[0], 'faute-de-frappe');
  return res(null, 'nouvelle');
}
