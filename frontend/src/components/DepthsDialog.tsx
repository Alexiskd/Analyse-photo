import { type ReactNode, useEffect, useState } from 'react';
import { Button, Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, useMediaQuery, useTheme } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import RefreshIcon from '@mui/icons-material/Refresh';
import * as api from '../lib/api';
import { download } from '../lib/files';

const mm = (v: number | null | undefined) => (typeof v === 'number' ? v.toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) : '—');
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
  const num = (v: number | null | undefined) => (typeof v === 'number' ? v.toFixed(3).replace('.', ',') : '');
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
  /** Scans fictifs du catalogue : lot en cours ou dernier lot, erreur de lancement. */
  const [lot, setLot] = useState<api.LotFictif | null>(null);
  const [lotErr, setLotErr] = useState<string | null>(null);
  useEffect(() => {
    void api.etatScansFictifs().then(setLot);
  }, []);
  useEffect(() => {
    if (!lot?.enCours) return;
    const t = window.setInterval(() => {
      void api.etatScansFictifs().then((l) => {
        setLot(l);
        if (l && !l.enCours) load();
      });
    }, 3000);
    return () => window.clearInterval(t);
  }, [lot?.enCours]); // eslint-disable-line react-hooks/exhaustive-deps
  const lancerFictifs = () => {
    const r = window.prompt('Scans fictifs à créer par ébauche du catalogue (1 à 5) — chaque gabarit en taille réelle, creux et prise de vue tirés au hasard, vérité connue :', '2');
    const n = Math.round(Number(r));
    if (!r || !(n >= 1 && n <= 5)) return;
    setLotErr(null);
    api
      .lancerScansFictifs(n, true)
      .then(setLot)
      .catch((e: Error) => setLotErr(e.message));
  };
  const [details, setDetails] = useState<Record<string, api.ScanDetail | string>>({});
  /** Scan en cours de modification, et message d'erreur d'une suppression ou d'une modification. */
  const [edition, setEdition] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const supprimer = (r: api.ScanDepths) => {
    if (!window.confirm('Supprimer ce scan et toutes ses données en base (photo, placement, placements manuels, saisies, échelle, référence) ? Cette action est définitive.')) return;
    setActionErr(null);
    api
      .supprimerScan(r.id)
      .then(() => {
        setRows((p) => (p ? p.filter((x) => x.id !== r.id) : p));
        if (open === r.id) setOpen(null);
        api.baseCounts().then(setCounts).catch(() => null);
      })
      .catch((e: Error) => setActionErr(`Suppression impossible : ${e.message}`));
  };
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
              <b className="text-slate-900">{rows.length}</b> scan{rows.length > 1 ? 's' : ''} en base, du plus récent au plus ancien · {withMm.length} avec profondeurs en mm.
            </span>
            <Button
              size="small"
              variant="contained"
              disabled={!rows.length}
              onClick={() => download(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }), 'scans-cleservia.csv')}
              sx={{ textTransform: 'none', borderRadius: 5 }}
            >
              Exporter (CSV)
            </Button>
            <Button size="small" variant="outlined" component="a" href={api.EXPORT_COMPLET} download sx={{ textTransform: 'none', borderRadius: 5 }}>
              Tout télécharger (JSON)
            </Button>
            <Button size="small" variant="outlined" disabled={!!lot?.enCours} onClick={lancerFictifs} sx={{ textTransform: 'none', borderRadius: 5 }}>
              Scans fictifs (catalogue)
            </Button>
          </div>
        )}
        {lotErr && <p className="mb-2 rounded-xl bg-red-50 p-2 text-xs text-red-800">Scans fictifs : {lotErr}</p>}
        {lot && (
          <div className="mb-2.5 rounded-2xl bg-white p-3 text-xs text-slate-700 shadow-sm ring-1 ring-slate-200">
            <b className="text-slate-900">Scans fictifs du catalogue</b> — {lot.faits} / {lot.total}
            {lot.erreurs ? ` (${lot.erreurs} en erreur)` : ''}
            {lot.faits > 0 &&
              ` · outils justes : butée ${Math.round((100 * lot.buteeOk) / lot.faits)} %, pointe ${Math.round((100 * lot.pointeOk) / lot.faits)} %, nombre de creux ${Math.round((100 * lot.creuxOk) / lot.faits)} %`}
            {lot.enCours ? ' · en cours…' : lot.reentrainement ? ' · modèle réentraîné' : ''}
            {lot.enCours && <LinearProgress variant="determinate" value={lot.total ? (100 * lot.faits) / lot.total : 0} sx={{ mt: 1, borderRadius: 2 }} />}
            {lot.derniere && <div className="mt-1 text-red-700">Dernière erreur : {lot.derniere}</div>}
          </div>
        )}
        {actionErr && <p className="mb-2 rounded-xl bg-red-50 p-2 text-xs text-red-800">{actionErr}</p>}
        {rows && !rows.length && <p className="p-4 text-center text-sm text-slate-500">Aucun scan enregistré en base pour l’instant.</p>}
        {rows && rows.length > 0 && (
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {rows.map((r, n) => {
              const e = effectif(r);
              const titre = r.fabRef ? [r.fabRef.fabricant, r.fabRef.reference].filter(Boolean).join(' · ') : (r.reference ?? null);
              return (
                <li key={r.id} className="rounded-xl bg-white p-2.5 shadow-sm ring-1 ring-slate-200">
                  <div className="flex items-center gap-2.5">
                    <span className="w-8 shrink-0 text-right text-[11px] font-semibold tabular-nums text-slate-400">{rows.length - n}</span>
                    <img src={`/api/learning/photos/${r.id}/image`} alt="" loading="lazy" className="h-10 w-16 shrink-0 rounded-md bg-slate-100 object-contain ring-1 ring-slate-200" onError={(ev) => ((ev.target as HTMLImageElement).style.visibility = 'hidden')} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-1.5 text-[13px]">
                        <b className="truncate text-slate-900">{titre ?? 'Sans référence'}</b>
                        {e.cleType && (
                          <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${e.cleType === 'taillee' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>
                            {e.cleType === 'taillee' ? 'Taillée' : 'Ébauche'}
                          </span>
                        )}
                        {e.nbProfils === 2 && <span className="rounded-full bg-sky-100 px-1.5 py-px text-[10px] font-bold text-sky-900">2 profils</span>}
                        {typeof e.creux === 'number' && <span className="text-[11px] text-slate-500">{e.creux} creux</span>}
                        {e.corrige && <span className="rounded-full bg-violet-100 px-1.5 py-px text-[10px] font-bold text-violet-900">Corrigé</span>}
                      </div>
                      <div className="truncate text-[11px] text-slate-500">
                        {date(r.createdAt)}
                        {r.fichier && <> · {r.fichier}</>}
                      </div>
                    </div>
                    <button onClick={() => toggle(r.id)} className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200">
                      {open === r.id ? 'Masquer' : 'Détail'}
                    </button>
                    <button onClick={() => setEdition(edition === r.id ? null : r.id)} className="shrink-0 rounded-full bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-sky-800 hover:bg-sky-100">
                      {edition === r.id ? 'Annuler' : 'Modifier'}
                    </button>
                    <button onClick={() => supprimer(r)} className="shrink-0 rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100">
                      Supprimer
                    </button>
                  </div>
                  {e.profondeursMm.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1 pl-[106px]">
                      {e.profondeursMm.map((v, i) => (
                        <span key={i} className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[12px] font-medium tabular-nums text-slate-800">
                          {i + 1} : {mm(v)}
                        </span>
                      ))}
                      <span className="self-center text-[11px] text-slate-400">mm</span>
                    </div>
                  )}
                  {edition === r.id && (
                    <ScanEditor
                      scan={r}
                      onDone={() => {
                        setEdition(null);
                        load();
                      }}
                      onError={setActionErr}
                    />
                  )}
                  {open === r.id && <ScanDetailView id={r.id} detail={details[r.id]} />}
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Modification d'un scan : type, nombre de creux, profils, profondeur de chaque creux (mm, au millième), fabricant et
 * référence. Enregistré avec les placements manuels du scan (élément « valeurs-reelles », table placements_manuels) ;
 * les données corrigées du scan sont recalculées dessus.
 */
function ScanEditor({ scan, onDone, onError }: { scan: api.ScanDepths; onDone: () => void; onError: (m: string | null) => void }) {
  const e = effectif(scan);
  const [type, setType] = useState<'taillee' | 'ebauche' | ''>(e.cleType === 'taillee' || e.cleType === 'ebauche' ? e.cleType : '');
  const [creux, setCreux] = useState(typeof e.creux === 'number' ? String(e.creux) : String(e.profondeursMm.length || ''));
  const [profils, setProfils] = useState<'1' | '2'>(e.nbProfils === 2 ? '2' : '1');
  const [prof, setProf] = useState<string[]>(e.profondeursMm.map((v) => (typeof v === 'number' ? v.toFixed(3).replace('.', ',') : '')));
  const [fab, setFab] = useState(scan.fabRef?.fabricant ?? '');
  const [ref, setRef] = useState(scan.fabRef?.reference ?? scan.reference ?? '');
  const [busy, setBusy] = useState(false);
  const n = Math.max(0, Math.min(20, Math.round(Number(creux) || 0)));
  const valeurs = Array.from({ length: n }, (_, i) => prof[i] ?? '');
  const num = (t: string) => {
    const v = Number(t.trim().replace(',', '.'));
    return t.trim() && Number.isFinite(v) && v > 0 && v <= 20 ? Math.round(v * 1000) / 1000 : null;
  };
  const enregistrer = async () => {
    setBusy(true);
    onError(null);
    try {
      await api.modifierScan(scan.id, {
        ...(type ? { cleTypeReel: type } : {}),
        ...(creux !== '' ? { creuxReel: n } : {}),
        doubleProfil: profils === '2' ? 'oui' : 'non',
        profondeursReelles: valeurs.map(num),
      });
      if (ref.trim()) await api.associerFabRef(scan.id, fab.trim(), ref.trim());
      api.noterAction(scan.id, 'modification-rapport', {
        type: type || null,
        creux: creux !== '' ? n : null,
        profils: Number(profils),
        profondeursMm: valeurs.map(num),
        fabricant: fab.trim() || null,
        reference: ref.trim() || null,
      });
      onDone();
    } catch (err) {
      onError(`Modification impossible : ${(err as Error).message}`);
    } finally {
      setBusy(false);
    }
  };
  const champ = 'rounded-md border border-slate-300 bg-white px-1.5 py-1 text-[12px]';
  return (
    <div className="mt-2 space-y-2 rounded-xl bg-sky-50/60 p-2 text-[12px] ring-1 ring-sky-200">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">
          Type
          <select className={champ} value={type} onChange={(ev) => setType(ev.target.value as 'taillee' | 'ebauche' | '')}>
            <option value="">—</option>
            <option value="taillee">Taillée</option>
            <option value="ebauche">Ébauche</option>
          </select>
        </label>
        <label className="flex items-center gap-1">
          Creux
          <input className={`${champ} w-14`} type="number" min={0} max={20} value={creux} onChange={(ev) => setCreux(ev.target.value)} />
        </label>
        <label className="flex items-center gap-1">
          Profils
          <select className={champ} value={profils} onChange={(ev) => setProfils(ev.target.value as '1' | '2')}>
            <option value="1">1</option>
            <option value="2">2 (double)</option>
          </select>
        </label>
        <input className={`${champ} w-28`} placeholder="Fabricant" value={fab} onChange={(ev) => setFab(ev.target.value)} />
        <input className={`${champ} w-28`} placeholder="Référence" value={ref} onChange={(ev) => setRef(ev.target.value)} />
      </div>
      {n > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {valeurs.map((v, i) => (
            <label key={i} className="flex items-center gap-1">
              {i + 1}
              <input
                className={`${champ} w-20 tabular-nums`}
                inputMode="decimal"
                value={v}
                placeholder="mm"
                onChange={(ev) => setProf((p) => Object.assign([...p], { [i]: ev.target.value }))}
              />
            </label>
          ))}
          <span className="text-[11px] text-slate-500">mm (au millième)</span>
        </div>
      )}
      <Button size="small" variant="contained" disabled={busy} onClick={() => void enregistrer()} sx={{ textTransform: 'none', borderRadius: 5 }}>
        Enregistrer
      </Button>
    </div>
  );
}

/** Libellés des saisies et modifications de l'utilisateur (journal actions_utilisateur). */
const ACTIONS: Record<string, string> = {
  'echelle-saisie': 'Échelle saisie',
  'echelle-deplacee': 'Échelle déplacée',
  'echelle-tracee': 'Échelle tracée (butée → pointe)',
  'nombre-creux': 'Nombre de creux saisi',
  'repere-ajoute': 'Repère ajouté',
  'repere-deplace': 'Repère déplacé',
  'repere-retire': 'Repère retiré',
  'barre-deplacee': 'Barre de la lame déplacée',
  'double-profil': 'Double profil',
  'butee-ajustee': 'Repère Butée ajusté',
  validation: 'Placement validé',
  deverrouillage: 'Placement déverrouillé',
  'fabricant-reference': 'Fabricant / référence',
  'modification-rapport': 'Modifié depuis le rapport',
  'cle-retournee': 'Clé retournée (dents de l’autre côté)',
  orientation: 'Orientation (boussole)',
};

/** Noms lisibles des éléments placés à la main (table placements_manuels). */
const ELEMENTS: Record<string, string> = {
  orientation: 'Orientation',
  axes: 'Axes X / Y',
  butee: 'Butée',
  pointe: 'Pointe',
  'barre-haut': 'Côté haut lame',
  'barre-bas': 'Côté bas lame',
  reperes: 'Repères de creux',
  echelle: 'Échelle saisie',
  'nombre-creux': 'Nombre de creux',
  'double-profil': 'Double profil',
  avis: 'Avis repérage / ombre',
  corrections: 'Déplacements cumulés (px)',
  validation: 'Validation',
  'valeurs-reelles': 'Valeurs réelles (rapport)',
};

/** Noms lisibles des tables de la base. */
const TABLES: Record<string, string> = {
  photos: 'Scans',
  placements: 'Placements',
  placements_manuels: 'Placements manuels',
  actions_utilisateur: 'Saisies utilisateur',
  scan_feedback: 'Anciens questionnaires (gardés)',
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
      <Section title="Échelle saisie (table echelles_saisies)" value={detail.echelle ?? null} />
      {detail.actions?.length ? (
        <details open className="rounded-xl bg-slate-50 p-2 ring-1 ring-slate-200">
          <summary className="cursor-pointer text-xs font-bold text-slate-800">Saisies et modifications de l’utilisateur ({detail.actions.length}, table actions_utilisateur)</summary>
          <ol className="m-0 mt-1.5 list-decimal space-y-1 pl-5 text-[11px]">
            {detail.actions.map((a, i) => (
              <li key={i}>
                <b className="text-slate-800">{ACTIONS[String(a.type)] ?? String(a.type)}</b> <span className="text-slate-500">· {date(String(a.created_at))}</span>
                {a.details !== null && a.details !== undefined && (
                  <div className="mt-0.5">
                    <Value v={a.details} />
                  </div>
                )}
              </li>
            ))}
          </ol>
        </details>
      ) : (
        <p className="m-0 text-xs text-slate-500">Aucune saisie ni modification de l’utilisateur enregistrée pour ce scan.</p>
      )}
      {detail.placementsManuels?.length ? (
        <details open className="rounded-xl bg-slate-50 p-2 ring-1 ring-slate-200">
          <summary className="cursor-pointer text-xs font-bold text-slate-800">Placé à la main ({detail.placementsManuels.length}, table placements_manuels)</summary>
          <ul className="m-0 mt-1.5 list-none space-y-1 p-0 text-[11px]">
            {detail.placementsManuels.map((e, i) => (
              <li key={i}>
                <b className="text-slate-800">{ELEMENTS[e.element] ?? e.element}</b>
                {e.idx ? ` ${e.idx}` : ''} {e.updated_at && <span className="text-slate-500">· {date(String(e.updated_at))}</span>}
                <div className="mt-0.5">
                  <Value v={e.donnees} />
                </div>
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <p className="m-0 text-xs text-slate-500">Rien de placé à la main pour ce scan.</p>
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
