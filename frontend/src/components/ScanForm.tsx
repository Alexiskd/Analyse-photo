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

export interface ScanAnswers {
  cleTypeReel?: 'taillee' | 'ebauche' | 'inconnu';
  creuxReel?: number | null;
  creuxDetectes?: number | null;
  detourage?: 'ok' | 'mauvais';
  ombre?: 'ok' | 'ombre' | 'rogne' | 'sans';
  butee?: 'ok' | 'trop-tete' | 'trop-pointe';
  pointe?: 'ok' | 'mal';
  reperes?: 'ok' | 'faux' | 'manquants';
  qualite?: 'bonne' | 'floue' | 'sombre' | 'reflets';
  orientation?: 'ok' | 'miroir' | 'retournee';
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
  detected: { kind: 'taillee' | 'ebauche'; creux: number };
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
  ['vitesse', 'Vitesse'],
];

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
  const togglePrio = (v: string) => setA((p) => ({ ...p, priorites: p.priorites?.includes(v) ? p.priorites.filter((x) => x !== v) : [...(p.priorites ?? []), v] }));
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
      await onSubmit({
        ...a,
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
        <div className="flex flex-col gap-2.5">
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
          <Q n={3} title="Référence de la clé" hint="Facultatif. Une référence = des cotes et un nombre de creux fixes ; la clé est ajoutée à la base des ébauches.">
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
                sx={{ bgcolor: 'white', gridColumn: '1 / -1' }}
              />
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
          <Q n={4} title="Détourage de la clé">
            <Choices value={a.detourage} options={[['ok', 'Bon'], ['mauvais', 'Mauvais']]} onChange={set('detourage')} />
          </Q>
          <Q n={5} title="Ombre sous la clé">
            <Choices value={a.ombre} options={[['ok', 'Bien retirée'], ['ombre', 'Ombre restée'], ['rogne', 'Clé rognée'], ['sans', 'Pas d’ombre']]} onChange={set('ombre')} />
          </Q>
          <Q n={6} title="Repère « 0 · Butée »">
            <Choices value={a.butee} options={[['ok', 'Bien placé'], ['trop-tete', 'Trop vers la tête'], ['trop-pointe', 'Trop vers la pointe']]} onChange={set('butee')} />
          </Q>
          <Q n={7} title="Repère de la pointe">
            <Choices value={a.pointe} options={[['ok', 'Bien placé'], ['mal', 'Mal placé']]} onChange={set('pointe')} />
          </Q>
          <Q n={8} title="Repères des creux">
            <Choices value={a.reperes} options={[['ok', 'Bien placés'], ['faux', 'Certains faux'], ['manquants', 'Il en manque']]} onChange={set('reperes')} />
          </Q>
          <Q n={9} title="Orientation de la clé" hint="Attendu : tête à gauche, dents en haut.">
            <Choices value={a.orientation} options={[['ok', 'Bonne'], ['miroir', 'En miroir (tête à droite)'], ['retournee', 'Retournée (dents en bas)']]} onChange={set('orientation')} />
          </Q>
          <Q n={10} title="Axe X (bas de la tête)">
            <Choices value={a.axe} options={[['ok', 'Bien collé'], ['trop-haut', 'Trop haut (dans la clé)'], ['trop-bas', 'Trop bas (sous la clé)']]} onChange={set('axe')} />
          </Q>
          <Q n={11} title="Échelle en mm" hint="Comparez une cote connue (butée → pointe) à la mesure affichée.">
            <Choices value={a.echelle} options={[['ok', 'Juste'], ['trop-grande', 'Mesures trop grandes'], ['trop-petite', 'Mesures trop petites']]} onChange={set('echelle')} />
          </Q>
          <Q n={12} title="Qualité de la photo">
            <Choices value={a.qualite} options={[['bonne', 'Bonne'], ['floue', 'Floue'], ['sombre', 'Sombre'], ['reflets', 'Reflets']]} onChange={set('qualite')} />
          </Q>
          <Q n={13} title="À optimiser en priorité" hint="Plusieurs choix possibles.">
            <Choices value={a.priorites} options={PRIORITES} onChange={togglePrio} />
          </Q>
          <Q n={14} title="Ce que vous observez">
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
