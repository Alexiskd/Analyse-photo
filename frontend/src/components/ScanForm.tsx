import { type ReactNode, useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, useMediaQuery, useTheme } from '@mui/material';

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
  priorites?: string[];
  commentaire?: string;
}

interface Props {
  /** Ce que l'app a trouvé (pré-remplit le type et le nombre de creux). */
  detected: { kind: 'taillee' | 'ebauche'; creux: number };
  onSubmit: (a: ScanAnswers) => Promise<void> | void;
  onClose: () => void;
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
 * table scan_feedback de cleservia et règlent le modèle (type réel → perceptron « taille », creux réels → sensibilité
 * des creux, ombre → perceptron d'ombre).
 */
export function ScanForm({ detected, onSubmit, onClose }: Props) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('md'));
  const [a, setA] = useState<ScanAnswers>({ cleTypeReel: detected.kind, creuxReel: detected.creux, creuxDetectes: detected.creux, priorites: [] });
  const [sending, setSending] = useState(false);
  const set = <K extends keyof ScanAnswers>(k: K) => (v: ScanAnswers[K]) => setA((p) => ({ ...p, [k]: p[k] === v ? undefined : v }));
  const togglePrio = (v: string) => setA((p) => ({ ...p, priorites: p.priorites?.includes(v) ? p.priorites.filter((x) => x !== v) : [...(p.priorites ?? []), v] }));
  const creux = a.creuxReel ?? 0;

  const send = async () => {
    setSending(true);
    try {
      await onSubmit(a);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open onClose={onClose} fullScreen={mobile} fullWidth maxWidth="sm">
      <DialogTitle sx={{ pb: 0.5 }}>
        Votre avis sur ce scan
        <p className="m-0 mt-0.5 text-xs font-normal text-slate-500">
          L’app a trouvé : {detected.kind === 'taillee' ? 'clé taillée' : 'ébauche'}, {detected.creux} creux. Chaque réponse règle le modèle cleservia.
        </p>
      </DialogTitle>
      <DialogContent sx={{ bgcolor: '#f1f5f9', p: 1.5 }}>
        <div className="flex flex-col gap-2.5 pt-1.5">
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
          <Q n={3} title="Détourage de la clé">
            <Choices value={a.detourage} options={[['ok', 'Bon'], ['mauvais', 'Mauvais']]} onChange={set('detourage')} />
          </Q>
          <Q n={4} title="Ombre sous la clé">
            <Choices value={a.ombre} options={[['ok', 'Bien retirée'], ['ombre', 'Ombre restée'], ['rogne', 'Clé rognée'], ['sans', 'Pas d’ombre']]} onChange={set('ombre')} />
          </Q>
          <Q n={5} title="Repère « 0 · Butée »">
            <Choices value={a.butee} options={[['ok', 'Bien placé'], ['trop-tete', 'Trop vers la tête'], ['trop-pointe', 'Trop vers la pointe']]} onChange={set('butee')} />
          </Q>
          <Q n={6} title="Repère de la pointe">
            <Choices value={a.pointe} options={[['ok', 'Bien placé'], ['mal', 'Mal placé']]} onChange={set('pointe')} />
          </Q>
          <Q n={7} title="Repères des creux">
            <Choices value={a.reperes} options={[['ok', 'Bien placés'], ['faux', 'Certains faux'], ['manquants', 'Il en manque']]} onChange={set('reperes')} />
          </Q>
          <Q n={8} title="Qualité de la photo">
            <Choices value={a.qualite} options={[['bonne', 'Bonne'], ['floue', 'Floue'], ['sombre', 'Sombre'], ['reflets', 'Reflets']]} onChange={set('qualite')} />
          </Q>
          <Q n={9} title="À optimiser en priorité" hint="Plusieurs choix possibles.">
            <Choices value={a.priorites} options={PRIORITES} onChange={togglePrio} />
          </Q>
          <Q n={10} title="Ce que vous observez">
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
      </DialogContent>
      <DialogActions sx={{ px: 2, pb: 'max(12px, env(safe-area-inset-bottom))' }}>
        <Button onClick={onClose} disabled={sending} sx={{ textTransform: 'none' }}>
          Plus tard
        </Button>
        <Button variant="contained" onClick={() => void send()} disabled={sending} sx={{ textTransform: 'none', borderRadius: 5, px: 3 }}>
          Envoyer
        </Button>
      </DialogActions>
    </Dialog>
  );
}
