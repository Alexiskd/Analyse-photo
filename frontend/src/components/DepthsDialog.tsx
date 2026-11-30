import { type ReactNode, useEffect, useState } from 'react';
import { Button, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, useMediaQuery, useTheme } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import RefreshIcon from '@mui/icons-material/Refresh';
import * as api from '../lib/api';
import { download } from '../lib/files';

const mm = (v: number | null | undefined) => (typeof v === 'number' ? v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—');
const date = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
};

/**
 * Valeurs à afficher pour un scan : celles corrigées par le formulaire rempli quand il y en a (la mesure d'origine
 * reste dans « Tout afficher »), sinon celles mesurées.
 */
function effectif(r: api.ScanDepths) {
  const c = r.corrige;
  return {
    cleType: c?.cleType ?? r.cleType,
    creux: c ? c.creux : (r.creux ?? null),
    nbProfils: c?.nbProfils ?? r.nbProfils ?? null,
    profondeursMm: c?.profondeursMm.length ? c.profondeursMm : r.profondeursMm,
    corrige: !!c && c.corrections.length > 0,
    confirme: !!c && !c.corrections.length,
  };
}

/** CSV pour Excel : séparateur « ; », virgule décimale, une colonne par creux ; valeurs corrigées par le formulaire. */
function toCsv(all: api.ScanDepths[]): string {
  const rows = all.map((r) => ({ ...r, ...effectif(r), corrections: r.corrige?.corrections.join(' | ') ?? '' }));
  const max = rows.reduce((m, r) => Math.max(m, r.profondeursMm.length), 0);
  const cell = (v: string | null) => (v === null ? '' : /[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const num = (v: number | null | undefined) => (typeof v === 'number' ? v.toFixed(2).replace('.', ',') : '');
  const head = ['date', 'fabricant', 'reference', 'fichier', 'type', 'corrections du formulaire', ...Array.from({ length: max }, (_, i) => `creux ${i + 1} (mm)`)].join(';');
  const lines = rows.map((r) => [r.createdAt, cell(r.fabRef?.fabricant || null), cell(r.fabRef?.reference ?? r.reference), cell(r.fichier), cell(r.cleType), cell(r.corrections), ...Array.from({ length: max }, (_, i) => num(r.profondeursMm[i]))].join(';'));
  return '﻿' + [head, ...lines].join('\r\n');
}

/** Erreur d'un perceptron : perte logarithmique (reconnaissance) ou écart type en % (réglage : carré moyen de l'écart en log). */
const erreurModele = (v: number, mesure?: 'log' | 'carre') => (mesure === 'carre' ? `± ${(Math.sqrt(Math.max(0, v)) * 100).toFixed(1)} %` : v.toFixed(3));

/** Profondeur des creux, en millimètres, de toutes les clés scannées (base cleservia) ; export CSV. */
export function DepthsDialog({ onClose }: { onClose: () => void }) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('md'));
  const [rows, setRows] = useState<api.ScanDepths[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [all, setAll] = useState(true);
  const [counts, setCounts] = useState<api.BaseInfo | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  /** Réadaptation du modèle sur les scans corrigés : en cours, détail ouvert, erreur. */
  const [retrain, setRetrain] = useState<{ busy?: boolean; detail?: boolean; error?: string }>({});
  const reentrainer = () => {
    setRetrain((p) => ({ ...p, busy: true, error: undefined }));
    api
      .reentrainer()
      .then((r) => {
        setCounts((c) => (c ? { ...c, reentrainement: r.reentrainement } : c));
        setRetrain((p) => ({ ...p, busy: false, detail: true }));
      })
      .catch((e: Error) => setRetrain((p) => ({ ...p, busy: false, error: e.message })));
  };
  const [details, setDetails] = useState<Record<string, api.ScanDetail | string>>({});
  /** Détail complet d'un scan (photo, placement, questionnaires), chargé à la première ouverture. */
  const toggle = (id: string) => {
    setOpen(open === id ? null : id);
    if (details[id]) return;
    api
      .scanDetail(id)
      .then((d) => setDetails((p) => ({ ...p, [id]: d })))
      .catch((e: Error) => setDetails((p) => ({ ...p, [id]: e.message })));
  };

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .scanDepths('all')
      .then(setRows)
      .then(() => api.baseCounts().then(setCounts).catch(() => setCounts(null)))
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const withMm = rows?.filter((r) => effectif(r).profondeursMm.length) ?? [];
  const shown = all ? (rows ?? []) : withMm;
  // Scans regroupés par fabricant et référence saisis (les plus fournies d'abord), ceux sans référence à la fin.
  const groupes = (() => {
    const m = new Map<string, { cle: string; titre: string; rows: api.ScanDepths[] }>();
    for (const r of shown) {
      const cle = r.fabRef?.cle ?? '';
      const titre = r.fabRef ? [r.fabRef.fabricant, r.fabRef.reference].filter(Boolean).join(' · ') : 'Sans référence saisie';
      if (!m.has(cle)) m.set(cle, { cle, titre, rows: [] });
      m.get(cle)!.rows.push(r);
    }
    return [...m.values()].sort((a, b) => (a.cle === '' ? 1 : 0) - (b.cle === '' ? 1 : 0) || b.rows.length - a.rows.length || a.titre.localeCompare(b.titre));
  })();
  // Compteurs sur les valeurs corrigées par le formulaire quand il y en a.
  const nCut = rows?.filter((r) => effectif(r).cleType === 'taillee').length ?? 0;
  const nBlank = rows?.filter((r) => effectif(r).cleType === 'ebauche').length ?? 0;
  const nDouble = rows?.filter((r) => effectif(r).nbProfils === 2).length ?? 0;
  const nCorr = rows?.filter((r) => r.corrige).length ?? 0;
  const st = counts?.stockage;
  const re = counts?.reentrainement;

  return (
    <Dialog open onClose={onClose} fullScreen={mobile} fullWidth maxWidth="md">
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, pr: 1 }}>
        <span className="flex-1">Rapport des scans</span>
        <IconButton onClick={load} aria-label="Actualiser" disabled={loading}>
          <RefreshIcon />
        </IconButton>
        <IconButton onClick={onClose} aria-label="Fermer">
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      {loading && <LinearProgress />}
      <DialogContent dividers sx={{ p: { xs: 1.5, sm: 2 }, bgcolor: '#f1f5f9' }}>
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">Profondeurs indisponibles : {error}</p>}
        {rows && (
          <div className="mb-3 grid grid-cols-4 gap-2">
            {[
              { label: st?.archives ? `Scans (dont ${st.archives} archivés)` : 'Scans en base', value: st?.scansTotal ?? rows.length, cls: 'bg-white text-slate-900 ring-slate-200' },
              { label: 'Clés taillées', value: nCut, cls: 'bg-emerald-50 text-emerald-900 ring-emerald-200' },
              { label: 'Ébauches', value: nBlank, cls: 'bg-amber-50 text-amber-900 ring-amber-200' },
              { label: 'Doubles profils', value: nDouble, cls: 'bg-sky-50 text-sky-900 ring-sky-200' },
            ].map((k) => (
              <div key={k.label} className={`rounded-2xl p-3 text-center shadow-sm ring-1 ${k.cls}`}>
                <div className="text-2xl font-bold leading-none">{k.value}</div>
                <div className="mt-1 text-[11px] font-medium opacity-80">{k.label}</div>
              </div>
            ))}
          </div>
        )}
        {counts && (
          <div className="mb-3 flex flex-wrap gap-1.5">
            {Object.entries(counts.tables ?? {}).map(([t, n]) => (
              <span key={t} className="rounded-full bg-white px-2.5 py-1 text-[11px] text-slate-600 ring-1 ring-slate-200">
                {TABLES[t] ?? t} : <b className="text-slate-900">{n}</b>
              </span>
            ))}
            {nCorr > 0 && (
              <span className="rounded-full bg-violet-50 px-2.5 py-1 text-[11px] text-violet-900 ring-1 ring-violet-200">
                Scans repris avec le formulaire : <b>{nCorr}</b>
              </span>
            )}
          </div>
        )}
        {counts?.tailleMo !== undefined && (
          <div className="mb-3 rounded-2xl bg-white p-3 text-xs text-slate-600 shadow-sm ring-1 ring-slate-200">
            <div className="mb-1.5 flex items-center gap-2">
              <b className="text-slate-900">Stockage</b>
              <span>
                {counts.tailleMo} Mo sur {counts.maxMo} Mo
              </span>
              <a
                href="/api/learning/reglages/export"
                className="ml-auto rounded-full bg-[#1f3a5f] px-3 py-1 text-[11px] font-semibold text-white no-underline hover:bg-sky-900"
              >
                Sauvegarder les réglages
              </a>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-sky-600" style={{ width: `${Math.min(100, Math.round((counts.tailleMo / (counts.maxMo || 1)) * 100))}%` }} />
            </div>
            {st && (
              <p className="m-0 mt-1.5">
                {st.originaux} photo{st.originaux > 1 ? 's' : ''} complète{st.originaux > 1 ? 's' : ''} ({st.originauxMo} Mo, les {st.gardeOriginaux} derniers scans) · {st.apercus} aperçu
                {st.apercus > 1 ? 's' : ''} compressé{st.apercus > 1 ? 's' : ''} ({st.apercusMo} Mo) · {st.sansImage} sans image. Photo et données d'apprentissage gardées pour les{' '}
                {st.gardeApercus} derniers scans
                {st.scansRestants !== undefined && <> ; place estimée pour encore {st.scansRestants.toLocaleString('fr-FR')} scans</>}. Les scans anciens sont allégés puis
                résumés automatiquement ; les réglages du modèle ne sont jamais effacés.
              </p>
            )}
          </div>
        )}
        {counts?.tailleMo !== undefined && (
          <div className="mb-3 rounded-2xl bg-white p-3 text-xs text-slate-600 shadow-sm ring-1 ring-slate-200">
            <div className="flex flex-wrap items-center gap-2">
              <b className="text-slate-900">Modèle réadapté sur les scans corrigés</b>
              {re && (
                <span>
                  {re.scans} scan{re.scans > 1 ? 's' : ''} utilisé{re.scans > 1 ? 's' : ''}
                  {re.scansCorriges !== undefined && <> sur {re.scansCorriges} corrigé{re.scansCorriges > 1 ? 's' : ''}</>}
                  {re.scansTotal !== undefined && <> ({re.scansTotal} enregistrés)</>} · {re.exemples} exemples
                  {!!re.echelles && <> · {re.echelles} échelle{re.echelles > 1 ? 's' : ''} saisie{re.echelles > 1 ? 's' : ''}</>} · {re.remplaces} perceptron
                  {re.remplaces > 1 ? 's' : ''} amélioré{re.remplaces > 1 ? 's' : ''}
                  {re.etendus > 0 && <> · {re.etendus} en modèle étendu</>}
                </span>
              )}
              <span className="ml-auto flex gap-1.5">
                {re && (
                  <Button size="small" onClick={() => setRetrain((p) => ({ ...p, detail: !p.detail }))} sx={{ textTransform: 'none' }}>
                    {retrain.detail ? 'Masquer' : 'Détail'}
                  </Button>
                )}
                <Button size="small" variant="outlined" disabled={retrain.busy} onClick={reentrainer} sx={{ textTransform: 'none', borderRadius: 5 }}>
                  {retrain.busy ? 'Réadaptation…' : 'Réadapter maintenant'}
                </Button>
              </span>
            </div>
            <p className="m-0 mt-1.5">
              {re
                ? `Dernière réadaptation le ${new Date(re.date).toLocaleString('fr-FR')}. `
                : 'Pas encore de réadaptation enregistrée. '}
              Chaque outil de reconnaissance est réentraîné sur tous les scans corrigés par leur formulaire, et l'échelle estimée sur toutes les échelles saisies ;
              un outil n'est remplacé que s'il se trompe moins sur des scans qu'il n'a pas vus, et son modèle n'est agrandi que si cela le rend nettement plus juste.
              Un scan sans formulaire ni échelle saisie ne donne pas de bonne réponse : il ne peut rien apprendre au modèle. Refait automatiquement tous les 10
              formulaires.
            </p>
            {retrain.error && <p className="m-0 mt-1.5 text-rose-700">Réadaptation impossible : {retrain.error}</p>}
            {re && retrain.detail && (
              <div className="mt-2 overflow-x-auto">
                <table className="w-full border-collapse text-[11px]">
                  <thead>
                    <tr className="text-left text-slate-500">
                      <th className="py-1 pr-2 font-medium">Outil</th>
                      <th className="py-1 pr-2 font-medium">Exemples</th>
                      <th className="py-1 pr-2 font-medium">Erreur avant</th>
                      <th className="py-1 pr-2 font-medium">Erreur après</th>
                      <th className="py-1 pr-2 font-medium">Décision</th>
                    </tr>
                  </thead>
                  <tbody>
                    {re.perceptrons.map((p) => (
                      <tr key={p.cle} className="border-t border-slate-100" title={p.raison}>
                        <td className="py-1 pr-2 font-mono text-slate-800">{p.cle}</td>
                        <td className="py-1 pr-2">{p.exemples}</td>
                        <td className="py-1 pr-2">{erreurModele(p.perteAvant, p.mesure)}</td>
                        <td className="py-1 pr-2">{erreurModele(p.perteApres, p.mesure)}</td>
                        <td className="py-1 pr-2">
                          {p.decision === 'garde' ? (
                            <span className="text-slate-500">gardé ({p.raison})</span>
                          ) : (
                            <span className={p.decision === 'etendu' ? 'font-semibold text-violet-800' : 'font-semibold text-emerald-800'}>
                              {p.decision === 'etendu' ? 'remplacé, modèle étendu' : 'remplacé'}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="m-0 mt-1 text-[11px] text-slate-500">
                  Erreur : perte logarithmique moyenne (0 = toujours juste, 0,69 = au hasard) ; pour l'échelle, écart type en % entre la cote estimée et la cote saisie.
                </p>
              </div>
            )}
          </div>
        )}
        {rows && (
          <div className="mb-2.5 flex flex-wrap items-center gap-2">
            <span className="flex-1 text-xs text-slate-600">
              {withMm.length} scan{withMm.length > 1 ? 's' : ''} en mm sur {rows.length} enregistré{rows.length > 1 ? 's' : ''}.
            </span>
            <Button size="small" onClick={() => setAll(!all)} sx={{ textTransform: 'none' }}>
              {all ? 'Seulement en mm' : 'Tous les scans'}
            </Button>
            <Button
              size="small"
              variant="contained"
              disabled={!withMm.length}
              onClick={() => download(new Blob([toCsv(withMm)], { type: 'text/csv;charset=utf-8' }), 'profondeurs-creux-mm.csv')}
              sx={{ textTransform: 'none', borderRadius: 5 }}
            >
              Exporter (CSV)
            </Button>
          </div>
        )}
        {rows && !shown.length && <p className="p-4 text-center text-sm text-slate-500">Aucun scan avec des profondeurs en mm pour l’instant (échelle posée par la référence de la clé).</p>}
        {groupes.map((g) => (
        <section key={g.cle} className="mb-3">
          <h3 className="m-0 mb-1.5 flex items-baseline gap-2 px-1 text-sm font-bold text-slate-900">
            {g.titre}
            <span className="text-xs font-medium text-slate-500">
              {g.rows.length} scan{g.rows.length > 1 ? 's' : ''}
            </span>
          </h3>
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {g.rows.map((r) => {
            const e = effectif(r);
            return (
            <li key={r.id} className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200">
              <button onClick={() => toggle(r.id)} className="float-right ml-2 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200">
                {open === r.id ? 'Masquer' : 'Tout afficher'}
              </button>
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <b className="text-slate-900">{r.fabRef ? [r.fabRef.fabricant, r.fabRef.reference].filter(Boolean).join(' · ') : (r.reference ?? 'Référence inconnue')}</b>
                {e.cleType && (
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${e.cleType === 'taillee' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>
                    {e.cleType === 'taillee' ? 'Clé taillée' : 'Ébauche'}
                  </span>
                )}
                {e.nbProfils && (
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${e.nbProfils === 2 ? 'bg-sky-100 text-sky-900' : 'bg-slate-100 text-slate-700'}`}>
                    {e.nbProfils === 2 ? '2 profils' : '1 profil'}
                  </span>
                )}
                {typeof e.creux === 'number' && <span className="text-xs text-slate-500">{e.creux} creux</span>}
                {e.corrige && <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-bold text-violet-900">Corrigé par le formulaire</span>}
                {e.confirme && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 ring-1 ring-emerald-200">Confirmé par le formulaire</span>}
                <span className="text-xs text-slate-500">{date(r.createdAt)}</span>
                {r.fichier && <span className="truncate text-xs text-slate-400">{r.fichier}</span>}
              </div>
              {r.corrige && (r.corrige.corrections.length > 0 || r.corrige.placements.length > 0) && (
                // Ce que le formulaire a corrigé (valeurs remplacées) et les placements signalés faux.
                <ul className="m-0 mt-1.5 list-none space-y-0.5 rounded-xl bg-violet-50 p-2 text-xs text-violet-950 ring-1 ring-violet-100">
                  {r.corrige.corrections.map((c) => (
                    <li key={c}>✎ {c}</li>
                  ))}
                  {r.corrige.placements.map((c) => (
                    <li key={c} className="text-violet-800/80">• à corriger : {c}</li>
                  ))}
                </ul>
              )}
              {e.profondeursMm.length ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {e.profondeursMm.map((v, i) => (
                    <span key={i} className="rounded-full bg-slate-100 px-2.5 py-1 text-[13px] font-medium text-slate-800">
                      {i + 1} : {mm(v)} mm
                    </span>
                  ))}
                </div>
              ) : (
                <p className="m-0 mt-1 text-xs text-slate-500">Pas d’échelle en mm pour ce scan.</p>
              )}
              {open === r.id && <ScanDetailView id={r.id} detail={details[r.id]} />}
            </li>
            );
          })}
        </ul>
        </section>
        ))}
      </DialogContent>
    </Dialog>
  );
}

/** Noms lisibles des tables de la base. */
const TABLES: Record<string, string> = {
  photos: 'Scans',
  placements: 'Placements',
  scan_feedback: 'Questionnaires',
  ponderations: 'Pondérations',
  perceptrons: 'Perceptrons',
  references_cles: 'Références',
  reference_profils: 'Profils de référence',
  shadow_model: 'Modèles d’ombre',
};

/** Tout ce qui est enregistré pour un scan : photo, puis chaque table, champ par champ (objets dépliés). */
function ScanDetailView({ id, detail }: { id: string; detail: api.ScanDetail | string | undefined }) {
  if (detail === undefined) return <p className="m-0 mt-2 text-xs text-slate-500">Chargement…</p>;
  if (typeof detail === 'string') return <p className="m-0 mt-2 rounded-xl bg-red-50 p-2 text-xs text-red-800">Détail indisponible : {detail}</p>;
  const hasImage = Number(detail.photo?.image_octets ?? 0) > 0 || Number(detail.photo?.original_octets ?? 0) > 0;
  return (
    <div className="mt-2.5 clear-both space-y-2">
      {hasImage && <img src={`/api/learning/photos/${id}/image`} alt="" className="max-h-40 rounded-xl bg-slate-100 object-contain ring-1 ring-slate-200" />}
      <Section title="Scan (table photos)" value={detail.photo} />
      <Section title="Placement (table placements)" value={detail.placement} />
      {detail.questionnaires.length ? (
        detail.questionnaires.map((q, i) => <Section key={i} title={`Questionnaire ${i + 1} (table scan_feedback)`} value={q} />)
      ) : (
        <p className="m-0 text-xs text-slate-500">Aucun questionnaire enregistré pour ce scan.</p>
      )}
    </div>
  );
}

function Section({ title, value }: { title: string; value: unknown }) {
  return (
    <details open className="rounded-xl bg-slate-50 p-2 ring-1 ring-slate-200">
      <summary className="cursor-pointer text-xs font-bold text-slate-800">{title}</summary>
      <div className="mt-1.5 overflow-x-auto text-[11px]">{value === null || value === undefined ? <span className="text-slate-400">rien d’enregistré</span> : <Value v={value} />}</div>
    </details>
  );
}

/** Valeur enregistrée : nombre, texte, liste ou objet (tableau clé / valeur, récursif). */
function Value({ v }: { v: unknown }): ReactNode {
  if (v === null || v === undefined) return <span className="text-slate-400">—</span>;
  if (typeof v === 'number') return <span className="font-mono text-slate-900">{Number.isInteger(v) ? v : Math.round(v * 1000) / 1000}</span>;
  if (typeof v === 'boolean') return <span className="font-mono">{v ? 'oui' : 'non'}</span>;
  if (typeof v === 'string') return <span className="break-all text-slate-800">{v.length > 300 ? `${v.slice(0, 300)}… (${v.length} caractères)` : v}</span>;
  if (Array.isArray(v)) {
    if (!v.length) return <span className="text-slate-400">[ ]</span>;
    if (v.every((x) => x === null || typeof x !== 'object')) return <span className="font-mono text-slate-800">[{v.map((x) => (typeof x === 'number' ? Math.round(x * 1000) / 1000 : String(x))).join(', ')}]</span>;
    return (
      <ol className="m-0 list-decimal space-y-1 pl-5">
        {v.map((x, i) => (
          <li key={i}>
            <Value v={x} />
          </li>
        ))}
      </ol>
    );
  }
  const entries = Object.entries(v as Record<string, unknown>);
  if (!entries.length) return <span className="text-slate-400">{'{ }'}</span>;
  return (
    <table className="w-full border-collapse">
      <tbody>
        {entries.map(([k, x]) => (
          <tr key={k} className="border-t border-slate-200 first:border-t-0 align-top">
            <td className="whitespace-nowrap py-0.5 pr-3 font-semibold text-slate-600">{k}</td>
            <td className="py-0.5">
              <Value v={x} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
