import { type ReactNode, useEffect, useState } from 'react';
import { Button, TextField } from '@mui/material';
import type { RefMatch } from '../lib/api';

/** Référence de la clé et cotes de la référence (saisies, en mm), enregistrées dans la table references_cles. */
export interface ScanReference {
  libelle: string;
  longueurMm: number | null;
  largeurMm: number | null;
  creux: number | null;
}

type Ecart = 'petit' | 'moyen' | 'grand';

export interface ScanAnswers {
  cleTypeReel?: 'taillee' | 'ebauche' | 'inconnu';
  creuxReel?: number | null;
  creuxDetectes?: number | null;
  marque?: string;
  reversible?: 'oui' | 'non';
  detourage?: 'ok' | 'fond' | 'rogne' | 'flou';
  detourageZones?: string[];
  ombre?: 'ok' | 'ombre' | 'rogne' | 'sans';
  ombreIntensite?: Ecart;
  butee?: 'ok' | 'trop-tete' | 'trop-pointe';
  buteeEcart?: Ecart;
  pointe?: 'ok' | 'courte' | 'longue';
  pointeEcart?: Ecart;
  pointeForme?: 'pointue' | 'arrondie' | 'coupee';
  axeEcart?: Ecart;
  axeIncline?: 'oui' | 'non';
  reperes?: 'ok' | 'faux' | 'manquants' | 'trop';
  profondeurs?: 'justes' | 'trop-profondes' | 'pas-assez';
  positionCreux?: 'ok' | 'vers-tete' | 'vers-pointe';
  echelleEcart?: '1' | '3' | '5';
  nettete?: 'nette' | 'legere' | 'floue';
  eclairage?: 'bon' | 'sombre' | 'surexpose' | 'reflets';
  fond?: 'clair' | 'fonce' | 'motif' | 'encombre';
  prise?: 'face' | 'inclinee';
  note?: number | null;
  /** Profondeurs réelles des creux (mm, du fond au bas de la clé), dans l'ordre butée → pointe. */
  profondeursReelles?: Array<number | null>;
  /** Déduite de netteté + éclairage à l'envoi (colonne « qualite » de cleservia). */
  qualite?: 'bonne' | 'floue' | 'sombre' | 'reflets';
  orientation?: 'ok' | 'miroir' | 'retournee' | 'pointe-haute' | 'pointe-basse';
  orientationEcart?: Ecart;
  axe?: 'ok' | 'trop-haut' | 'trop-bas';
  echelle?: 'ok' | 'trop-grande' | 'trop-petite';
  /** Corrections d'orientation appliquées par les perceptrons (ajoutées par l'app à l'envoi). */
  miroirApplique?: boolean;
  retourneeApplique?: boolean;
  priorites?: string[];
  commentaire?: string;
  reference?: ScanReference;
}

interface Props {
  /** Ce que l'app a trouvé (pré-remplit le type et le nombre de creux). */
  detected: { kind: 'taillee' | 'ebauche'; creux: number; profondeurs?: Array<number | null> };
  onSubmit: (a: ScanAnswers) => Promise<void> | void;
  onClose: () => void;
  /** Smartphone : panneau dans la page, SOUS le rendu (qui reste visible et se recentre) ; ordinateur : panneau à droite. */
  mobile: boolean;
  /** Appelé quand le panneau change de taille (ouverture, réduction) : la vue de la photo se recentre. */
  onLayout?: () => void;
  /** Références les plus ressemblantes (modèle de reconnaissance) : la première pré-remplit la fiche si elle est reconnue. */
  references?: { matches: RefMatch[]; recognized: RefMatch | null } | null;
  /** Cotes saisies (mm) : l'échelle de la photo est calibrée dessus en direct (X = butée → pointe, Y = plat → dent). */
  onDims?: (d: { libelle: string; longueurMm: number | null; largeurMm: number | null }) => void;
}

type Opt<T extends string> = Array<[T, string]>;

const PRIORITES: Opt<string> = [
  ['detourage', 'Détourage'],
  ['ombre', 'Ombre'],
  ['butee', 'Butée'],
  ['pointe', 'Pointe'],
  ['creux', 'Creux'],
  ['type', 'Taillée / ébauche'],
  ['orientation', 'Orientation'],
  ['axe', 'Axe X'],
  ['echelle', 'Échelle mm'],
  ['reperes', 'Repères'],
  ['photo', 'Qualité photo'],
  ['vitesse', 'Vitesse'],
];

const ECARTS: Opt<Ecart> = [['petit', 'Petit écart'], ['moyen', 'Moyen'], ['grand', 'Grand écart']];
const ZONES: Opt<string> = [['tete', 'Tête'], ['lame', 'Lame'], ['pointe', 'Pointe'], ['dents', 'Dents']];

/** Bloc thématique du questionnaire (titre + questions). */
function Bloc({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="px-1 pt-1">
        <div className="text-[11px] font-bold uppercase tracking-wide text-sky-700">{title}</div>
        {sub && <div className="text-[11px] text-slate-500">{sub}</div>}
      </div>
      {children}
    </div>
  );
}

/** Précision affichée sous une réponse « erreur » (ampleur, zones…). */
function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mt-2 rounded-xl bg-slate-50 p-2 ring-1 ring-slate-200">
      <div className="mb-1 text-[11px] font-medium text-slate-500">{label}</div>
      {children}
    </div>
  );
}

/** Pastilles à choix unique (ou multiple) façon mobile. */
function Choices<T extends string>({ value, options, onChange }: { value?: T | T[]; options: Opt<T>; onChange: (v: T) => void }) {
  const on = (v: T) => (Array.isArray(value) ? value.includes(v) : value === v);
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          className={`rounded-full px-3 py-1.5 text-[13px] font-medium ring-1 transition active:scale-95 ${
            on(v) ? 'bg-blue-700 text-white ring-blue-700' : 'bg-white text-slate-700 ring-slate-300'
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Q({ n, title, hint, children }: { n: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
      <h3 className="m-0 mb-0.5 text-sm font-semibold text-slate-900">
        <span className="mr-1.5 text-sky-600">{n}.</span>
        {title}
      </h3>
      {hint && <p className="m-0 mb-2 text-xs text-slate-500">{hint}</p>}
      <div className={hint ? '' : 'mt-2'}>{children}</div>
    </section>
  );
}

/**
 * Questionnaire après chaque scan : ce que l'utilisateur observe et ce qu'il faut optimiser. Les réponses vont dans la
 * table scan_feedback de cleservia et règlent les seuils (creux réels → sensibilité
 * des creux, ombre → seuils du retrait d'ombre).
 */
const mmText = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(v).replace('.', ','));
const toNum = (v: string) => {
  const n = Number(v.trim().replace(',', '.'));
  return v.trim() && Number.isFinite(n) && n > 0 ? n : null;
};

export function ScanForm({ detected, onSubmit, onClose, mobile, onLayout, references, onDims }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => onLayout?.(), 80);
    return () => window.clearTimeout(t);
  }, [collapsed]); // eslint-disable-line react-hooks/exhaustive-deps
  const [a, setA] = useState<ScanAnswers>({ cleTypeReel: detected.kind, creuxReel: detected.creux, creuxDetectes: detected.creux, priorites: [] });
  const [sending, setSending] = useState(false);
  const set = <K extends keyof ScanAnswers>(k: K) => (v: ScanAnswers[K]) => setA((p) => ({ ...p, [k]: p[k] === v ? undefined : v }));
  const toggle = (k: 'priorites' | 'detourageZones') => (v: string) =>
    setA((p) => ({ ...p, [k]: p[k]?.includes(v) ? p[k]!.filter((x) => x !== v) : [...(p[k] ?? []), v] }));
  const togglePrio = toggle('priorites');
  // Avancement : questions principales renseignées.
  const MAIN: Array<keyof ScanAnswers> = ['cleTypeReel', 'detourage', 'ombre', 'orientation', 'butee', 'pointe', 'axe', 'reperes', 'profondeurs', 'echelle', 'nettete', 'eclairage', 'note'];
  const done = MAIN.filter((k) => a[k] !== undefined && a[k] !== null).length;
  const creux = a.creuxReel ?? 0;
  // Fiche de la référence (texte saisi) ; pré-remplie par l'ébauche reconnue tant que l'utilisateur n'a rien tapé.
  const [ref, setRef] = useState({ libelle: '', longueurMm: '', largeurMm: '', creux: '' });
  const [refTouched, setRefTouched] = useState(false);
  const pick = (m: RefMatch) =>
    setRef({ libelle: m.libelle, longueurMm: mmText(m.longueurMm), largeurMm: mmText(m.largeurMm), creux: m.creux === null ? '' : String(m.creux) });
  useEffect(() => {
    if (!refTouched && references?.recognized) pick(references.recognized);
  }, [references]); // eslint-disable-line react-hooks/exhaustive-deps
  // Calibrage en direct : dès qu'une cote est saisie (ou une référence choisie), l'échelle suit (0,5 s après la frappe).
  useEffect(() => {
    if (!refTouched || !onDims) return;
    const l = toNum(ref.longueurMm), w = toNum(ref.largeurMm);
    if (l === null && w === null) return;
    const t = window.setTimeout(() => onDims({ libelle: ref.libelle.trim(), longueurMm: l, largeurMm: w }), 500);
    return () => window.clearTimeout(t);
  }, [ref.longueurMm, ref.largeurMm, refTouched]); // eslint-disable-line react-hooks/exhaustive-deps
  const editRef = (k: keyof typeof ref) => (v: string) => {
    setRefTouched(true);
    setRef((p) => ({ ...p, [k]: v }));
  };

  const send = async () => {
    setSending(true);
    try {
      const libelle = ref.libelle.trim();
      const c = Number(ref.creux);
      // Colonne « qualite » (tableau de bord) déduite de la netteté et de l'éclairage.
      const qualite: ScanAnswers['qualite'] =
        a.nettete === 'floue' || a.nettete === 'legere' ? 'floue' : a.eclairage === 'sombre' ? 'sombre' : a.eclairage === 'reflets' || a.eclairage === 'surexpose' ? 'reflets' : a.nettete || a.eclairage ? 'bonne' : undefined;
      await onSubmit({
        ...a,
        qualite,
        reference: libelle
          ? { libelle, longueurMm: toNum(ref.longueurMm), largeurMm: toNum(ref.largeurMm), creux: ref.creux.trim() && Number.isInteger(c) && c >= 0 ? c : null }
          : undefined,
      });
    } finally {
      setSending(false);
    }
  };

  return (
    // Panneau NON modal : le rendu de la clé reste visible et manipulable pendant qu'on répond.
    <section
      className={
        mobile
          ? `flex shrink-0 flex-col overflow-hidden rounded-t-3xl border-t border-slate-200 bg-slate-100 shadow-[0_-6px_24px_rgba(15,34,56,0.15)] ${collapsed ? '' : 'h-[46dvh]'}`
          : `fixed right-3 top-[64px] z-[1200] flex w-[380px] flex-col overflow-hidden rounded-2xl bg-slate-100 shadow-2xl ring-1 ring-slate-300 ${collapsed ? '' : 'bottom-3'}`
      }
      aria-label="Questionnaire du scan"
    >
      <header className="flex items-start gap-2 bg-white px-4 pb-2 pt-3">
        <div className="min-w-0 flex-1">
          <h2 className="m-0 text-[15px] font-semibold text-slate-900">Votre avis sur ce scan</h2>
          {!collapsed && (
            <p className="m-0 mt-0.5 text-xs text-slate-500">
              L’app a trouvé : {detected.kind === 'taillee' ? 'clé taillée' : 'ébauche'}, {detected.creux} creux. Observez le rendu {mobile ? 'au-dessus' : 'à gauche'} puis répondez.
            </p>
          )}
        </div>
        <button type="button" onClick={() => setCollapsed(!collapsed)} className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 active:scale-95">
          {collapsed ? 'Ouvrir' : 'Réduire'}
        </button>
        <button type="button" onClick={onClose} aria-label="Fermer" className="grid h-8 w-8 place-items-center rounded-full bg-slate-100 text-lg text-slate-600 active:scale-95">
          ×
        </button>
      </header>
      {!collapsed && (
      <div className="flex-1 overflow-y-auto overscroll-contain p-3">
        <div className="flex flex-col gap-3">
          <div className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span>Avancement</span>
              <span className="font-semibold">{done} / {MAIN.length}</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full bg-sky-500 transition-all" style={{ width: `${(done / MAIN.length) * 100}%` }} />
            </div>
            <p className="m-0 mt-1.5 text-[11px] text-slate-500">Chaque réponse entraîne les perceptrons de l’outil concerné dans cleservia.</p>
          </div>

          <Bloc title="1 · La clé" sub="Type, creux et référence">
            <Q n={1} title="Type réel de la clé">
              <Choices value={a.cleTypeReel} options={[['taillee', 'Clé taillée'], ['ebauche', 'Ébauche'], ['inconnu', 'Je ne sais pas']]} onChange={set('cleTypeReel')} />
            </Q>
            <Q n={2} title="Nombre réel de creux" hint="Sans compter le cran de butée.">
              <div className="flex items-center gap-3">
                <button type="button" onClick={() => setA((p) => ({ ...p, creuxReel: Math.max(0, creux - 1) }))} className="h-10 w-10 rounded-full bg-slate-100 text-xl font-bold text-slate-700 active:scale-95">
                  −
                </button>
                <span className="min-w-8 text-center text-2xl font-bold text-slate-900">{creux}</span>
                <button type="button" onClick={() => setA((p) => ({ ...p, creuxReel: Math.min(20, creux + 1) }))} className="h-10 w-10 rounded-full bg-slate-100 text-xl font-bold text-slate-700 active:scale-95">
                  +
                </button>
                <span className="text-xs text-slate-500">détectés : {detected.creux}</span>
              </div>
            </Q>
            <Q n={3} title="Clé réversible (dents des deux côtés) ?">
              <Choices value={a.reversible} options={[['non', 'Non'], ['oui', 'Oui']]} onChange={set('reversible')} />
            </Q>
            <Q n={4} title="Référence et marque" hint="Facultatif. Une référence = des cotes et un nombre de creux fixes ; la clé est ajoutée à la base des ébauches.">
              {!!references?.matches.length && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {references.matches.slice(0, 3).map((m) => (
                    <button
                      key={m.reference}
                      type="button"
                      onClick={() => {
                        setRefTouched(true);
                        pick(m);
                      }}
                      className={`rounded-full px-3 py-1 text-[12px] font-medium ring-1 active:scale-95 ${
                        ref.libelle === m.libelle ? 'bg-blue-700 text-white ring-blue-700' : 'bg-white text-slate-700 ring-slate-300'
                      }`}
                    >
                      {m.libelle} · {m.score} %
                    </button>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-2">
                <TextField
                  size="small"
                  label="Référence"
                  placeholder="Ex. AB12"
                  value={ref.libelle}
                  onChange={(e) => editRef('libelle')(e.target.value)}
                  inputProps={{ maxLength: 40, autoCapitalize: 'characters' }}
                  sx={{ bgcolor: 'white' }}
                />
                <TextField size="small" label="Marque" placeholder="Ex. Silca" value={a.marque ?? ''} onChange={(e) => setA((p) => ({ ...p, marque: e.target.value }))} inputProps={{ maxLength: 60 }} sx={{ bgcolor: 'white' }} />
                <TextField size="small" label="Butée → pointe (mm)" inputMode="decimal" value={ref.longueurMm} onChange={(e) => editRef('longueurMm')(e.target.value)} sx={{ bgcolor: 'white' }} />
                <TextField size="small" label="Plat → dent (mm)" inputMode="decimal" value={ref.largeurMm} onChange={(e) => editRef('largeurMm')(e.target.value)} sx={{ bgcolor: 'white' }} />
                <TextField
                  size="small"
                  label="Creux de la référence"
                  inputMode="numeric"
                  value={ref.creux}
                  onChange={(e) => editRef('creux')(e.target.value.replace(/\D/g, '').slice(0, 2))}
                  sx={{ bgcolor: 'white', gridColumn: '1 / -1' }}
                />
              </div>
            </Q>
          </Bloc>

          <Bloc title="2 · Détourage et ombre" sub="Perceptrons « détourage »">
            <Q n={5} title="Détourage de la clé">
              <Choices value={a.detourage} options={[['ok', 'Bon'], ['fond', 'Fond restant'], ['rogne', 'Clé rognée'], ['flou', 'Contour flou']]} onChange={set('detourage')} />
              {a.detourage && a.detourage !== 'ok' && (
                <Detail label="Zones concernées (plusieurs choix)">
                  <Choices value={a.detourageZones} options={ZONES} onChange={toggle('detourageZones')} />
                </Detail>
              )}
            </Q>
            <Q n={6} title="Ombre sous la clé">
              <Choices value={a.ombre} options={[['ok', 'Bien retirée'], ['ombre', 'Ombre restée'], ['rogne', 'Clé rognée'], ['sans', 'Pas d’ombre']]} onChange={set('ombre')} />
              {(a.ombre === 'ombre' || a.ombre === 'ok') && (
                <Detail label="Intensité de l’ombre sur la photo">
                  <Choices value={a.ombreIntensite} options={[['petit', 'Faible'], ['moyen', 'Moyenne'], ['grand', 'Forte']]} onChange={set('ombreIntensite')} />
                </Detail>
              )}
            </Q>
          </Bloc>

          <Bloc title="3 · Placement" sub="Perceptrons « orientation », « butée », « pointe », « axe »">
            <Q n={7} title="Orientation de la clé" hint="Attendu : dos de la lame horizontal, pointe à droite, dents en haut.">
              <Choices
                value={a.orientation}
                options={[
                  ['ok', 'Bonne (horizontale)'],
                  ['pointe-haute', 'Penchée : pointe trop haute'],
                  ['pointe-basse', 'Penchée : pointe trop basse'],
                  ['miroir', 'En miroir (pointe à gauche)'],
                  ['retournee', 'Retournée (dents en bas)'],
                ]}
                onChange={set('orientation')}
              />
              {(a.orientation === 'pointe-haute' || a.orientation === 'pointe-basse') && (
                <Detail label="Inclinaison (petit < 1°, grand > 3°)">
                  <Choices value={a.orientationEcart} options={ECARTS} onChange={set('orientationEcart')} />
                </Detail>
              )}
            </Q>
            <Q n={8} title="Repère « 0 · Butée »">
              <Choices value={a.butee} options={[['ok', 'Bien placé'], ['trop-tete', 'Trop vers la tête'], ['trop-pointe', 'Trop vers la pointe']]} onChange={set('butee')} />
              {a.butee && a.butee !== 'ok' && (
                <Detail label="Écart (petit < 1 mm, grand > 3 mm)">
                  <Choices value={a.buteeEcart} options={ECARTS} onChange={set('buteeEcart')} />
                </Detail>
              )}
            </Q>
            <Q n={9} title="Repère de la pointe">
              <Choices value={a.pointe} options={[['ok', 'Bien placé'], ['courte', 'Trop court (avant la pointe)'], ['longue', 'Trop long (au-delà)']]} onChange={set('pointe')} />
              {a.pointe && a.pointe !== 'ok' && (
                <Detail label="Écart">
                  <Choices value={a.pointeEcart} options={ECARTS} onChange={set('pointeEcart')} />
                </Detail>
              )}
              <Detail label="Forme du bout de la clé">
                <Choices value={a.pointeForme} options={[['pointue', 'Pointue'], ['arrondie', 'Arrondie'], ['coupee', 'Coupée droite']]} onChange={set('pointeForme')} />
              </Detail>
            </Q>
            <Q n={10} title="Axe X (bas de la tête)">
              <Choices value={a.axe} options={[['ok', 'Bien collé'], ['trop-haut', 'Trop haut (dans la clé)'], ['trop-bas', 'Trop bas (sous la clé)']]} onChange={set('axe')} />
              {a.axe && a.axe !== 'ok' && (
                <Detail label="Écart">
                  <Choices value={a.axeEcart} options={ECARTS} onChange={set('axeEcart')} />
                </Detail>
              )}
              <Detail label="L’axe est-il incliné par rapport à la clé ?">
                <Choices value={a.axeIncline} options={[['non', 'Non, parallèle'], ['oui', 'Oui, incliné']]} onChange={set('axeIncline')} />
              </Detail>
            </Q>
          </Bloc>

          <Bloc title="4 · Creux et mesures" sub="Perceptrons « creux », « repères », « échelle »">
            <Q n={11} title="Repères des creux">
              <Choices value={a.reperes} options={[['ok', 'Bien placés'], ['faux', 'Certains faux'], ['manquants', 'Il en manque'], ['trop', 'Il y en a en trop']]} onChange={set('reperes')} />
            </Q>
            <Q n={12} title="Position des creux le long de la clé">
              <Choices value={a.positionCreux} options={[['ok', 'Justes'], ['vers-tete', 'Décalés vers la tête'], ['vers-pointe', 'Décalés vers la pointe']]} onChange={set('positionCreux')} />
            </Q>
            <Q n={13} title="Profondeur des creux">
              <Choices value={a.profondeurs} options={[['justes', 'Justes'], ['trop-profondes', 'Trop profondes'], ['pas-assez', 'Pas assez profondes']]} onChange={set('profondeurs')} />
            </Q>
            <Q n={14} title="Profondeurs réelles des creux (mm)" hint="Facultatif. Distance du fond de chaque creux au bas de la clé, mesurée (pied à coulisse, fiche). Elle calibre les 13 perceptrons de profondeur.">
              <div className="grid grid-cols-3 gap-2">
                {Array.from({ length: Math.max(detected.creux, a.creuxReel ?? 0) }, (_, i) => (
                  <TextField
                    key={i}
                    size="small"
                    label={`Creux ${i + 1}`}
                    inputMode="decimal"
                    placeholder={detected.profondeurs?.[i] != null ? String(detected.profondeurs[i]).replace('.', ',') : ''}
                    value={mmText(a.profondeursReelles?.[i] ?? null)}
                    onChange={(e) => {
                      const v = toNum(e.target.value);
                      setA((p) => {
                        const list = [...(p.profondeursReelles ?? [])];
                        list[i] = v;
                        return { ...p, profondeursReelles: list };
                      });
                    }}
                    sx={{ bgcolor: 'white' }}
                  />
                ))}
              </div>
            </Q>
            <Q n={15} title="Échelle en mm" hint="Comparez une cote connue (butée → pointe) à la mesure affichée.">
              <Choices value={a.echelle} options={[['ok', 'Juste'], ['trop-grande', 'Mesures trop grandes'], ['trop-petite', 'Mesures trop petites']]} onChange={set('echelle')} />
              {a.echelle && a.echelle !== 'ok' && (
                <Detail label="Écart estimé">
                  <Choices value={a.echelleEcart} options={[['1', '≈ 1 %'], ['3', '≈ 3 %'], ['5', '5 % et plus']]} onChange={set('echelleEcart')} />
                </Detail>
              )}
            </Q>
          </Bloc>

          <Bloc title="5 · La photo" sub="Perceptrons « photo »">
            <Q n={16} title="Netteté">
              <Choices value={a.nettete} options={[['nette', 'Nette'], ['legere', 'Légèrement floue'], ['floue', 'Floue']]} onChange={set('nettete')} />
            </Q>
            <Q n={17} title="Éclairage">
              <Choices value={a.eclairage} options={[['bon', 'Bon'], ['sombre', 'Sombre'], ['surexpose', 'Surexposé'], ['reflets', 'Reflets']]} onChange={set('eclairage')} />
            </Q>
            <Q n={18} title="Fond de la photo">
              <Choices value={a.fond} options={[['clair', 'Uni clair'], ['fonce', 'Uni foncé'], ['motif', 'À motif'], ['encombre', 'Encombré']]} onChange={set('fond')} />
            </Q>
            <Q n={19} title="Prise de vue">
              <Choices value={a.prise} options={[['face', 'De face (à plat)'], ['inclinee', 'Inclinée']]} onChange={set('prise')} />
            </Q>
          </Bloc>

          <Bloc title="6 · Bilan">
            <Q n={20} title="Note globale du scan">
              <div className="flex gap-1.5">
                {[1, 2, 3, 4, 5].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setA((p) => ({ ...p, note: p.note === v ? null : v }))}
                    className={`h-10 w-10 rounded-full text-base font-bold ring-1 active:scale-95 ${(a.note ?? 0) >= v ? 'bg-amber-400 text-white ring-amber-400' : 'bg-white text-slate-400 ring-slate-300'}`}
                    aria-label={`${v} sur 5`}
                  >
                    ★
                  </button>
                ))}
              </div>
            </Q>
            <Q n={21} title="À optimiser en priorité" hint="Plusieurs choix possibles.">
              <Choices value={a.priorites} options={PRIORITES} onChange={togglePrio} />
            </Q>
            <Q n={22} title="Ce que vous observez">
              <TextField
                fullWidth
                multiline
                minRows={2}
                size="small"
                placeholder="Ex. : la butée est sur l’épaulement de la tête…"
                value={a.commentaire ?? ''}
                onChange={(e) => setA((p) => ({ ...p, commentaire: e.target.value }))}
                sx={{ bgcolor: 'white' }}
              />
            </Q>
          </Bloc>
        </div>
      </div>
      )}
      {!collapsed && (
      <footer className="flex justify-end gap-2 border-t border-slate-200 bg-white px-3 py-2">
        <Button onClick={onClose} disabled={sending} sx={{ textTransform: 'none' }}>
          Plus tard
        </Button>
        <Button variant="contained" onClick={() => void send()} disabled={sending} sx={{ textTransform: 'none', borderRadius: 5, px: 3 }}>
          Envoyer
        </Button>
      </footer>
      )}
    </section>
  );
}
