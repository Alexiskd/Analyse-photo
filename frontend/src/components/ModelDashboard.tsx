import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, useMediaQuery, useTheme } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import RefreshIcon from '@mui/icons-material/Refresh';
import * as api from '../lib/api';

type Point = { t: string; v: number; source?: string };

/** Mini-courbe SVG d'une série (valeur la plus récente à droite). */
function Spark({ data, color }: { data: Point[]; color: string }) {
  if (data.length < 2) return <div className="h-10 text-[11px] text-slate-400">{data.length ? 'une seule valeur' : 'pas encore de données'}</div>;
  const vs = data.map((d) => d.v);
  const lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1;
  const pts = vs.map((v, i) => `${(i / (vs.length - 1)) * 100},${36 - ((v - lo) / span) * 32}`).join(' ');
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-10 w-full">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Rate({ label, ok, n }: { label: string; ok?: number; n?: number }) {
  const pct = n ? Math.round(((ok ?? 0) / n) * 100) : null;
  const tone = pct === null ? 'bg-slate-300' : pct >= 80 ? 'bg-emerald-500' : pct >= 50 ? 'bg-amber-400' : 'bg-red-500';
  return (
    <div className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-0.5 text-2xl font-bold text-slate-900">{pct === null ? '—' : `${pct} %`}</div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
        <div className={`h-full ${tone}`} style={{ width: `${pct ?? 0}%` }} />
      </div>
      <div className="mt-1 text-[11px] text-slate-400">{n ? `${ok ?? 0} / ${n} avis` : 'aucun avis'}</div>
    </div>
  );
}

function Curve({ title, data, color, fmt }: { title: string; data: Point[]; color: string; fmt: (v: number) => string }) {
  const last = data[data.length - 1];
  return (
    <div className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-slate-500">{title}</span>
        <span className="text-sm font-semibold text-slate-900">{last ? fmt(last.v) : '—'}</span>
      </div>
      <Spark data={data} color={color} />
      <div className="text-[11px] text-slate-400">{data.length} mise{data.length > 1 ? 's' : ''} à jour</div>
    </div>
  );
}

/**
 * Tableau de bord de cleservia : précision mesurée par les questionnaires et évolution des réglages
 * (sensibilité des creux, couverture d'ombre, décalage de butée), taille de la base.
 */
export function ModelDashboard({ onClose }: { onClose: () => void }) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('md'));
  const [s, setS] = useState<api.ModelStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = () => {
    setLoading(true);
    setError(null);
    api
      .modelStats()
      .then(setS)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);
  const q = s?.questionnaires;
  const pctCreux = q?.n_creux ? Math.round((q.creux_exacts / q.n_creux) * 100) : null;
  const series = s?.series;

  return (
    <Dialog open onClose={onClose} fullScreen={mobile} fullWidth maxWidth="md">
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, pr: 1 }}>
        <span className="flex-1">Modèle cleservia · tableau de bord</span>
        <IconButton onClick={load} aria-label="Actualiser" disabled={loading}>
          <RefreshIcon />
        </IconButton>
        <IconButton onClick={onClose} aria-label="Fermer">
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      {loading && <LinearProgress />}
      <DialogContent dividers sx={{ bgcolor: '#f1f5f9', p: { xs: 1.5, sm: 2 } }}>
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">Tableau de bord indisponible : {error}</p>}
        {s && (
          <div className="flex flex-col gap-4">
            <section>
              <h3 className="m-0 mb-2 text-sm font-semibold text-slate-700">
                Précision mesurée par vos questionnaires {q ? `(${q.n})` : ''}
              </h3>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <div className="rounded-2xl bg-gradient-to-br from-sky-500 to-blue-700 p-3 text-white shadow">
                  <div className="text-xs opacity-80">Creux exacts</div>
                  <div className="mt-0.5 text-2xl font-bold">{pctCreux === null ? '—' : `${pctCreux} %`}</div>
                  <div className="mt-1 text-[11px] opacity-80">
                    {q?.n_creux ? `écart moyen ${(q.ecart_creux ?? 0).toFixed(1)} creux` : 'aucun avis'}
                  </div>
                </div>
                <Rate label="Ombre bien gérée" ok={q?.ombre_ok} n={q?.n_ombre} />
                <Rate label="Butée bien placée" ok={q?.butee_ok} n={q?.n_butee} />
                <Rate label="Pointe bien placée" ok={q?.pointe_ok} n={q?.n_pointe} />
                <Rate label="Repères des creux" ok={q?.reperes_ok} n={q?.n_reperes} />
                <Rate label="Repérage" ok={q?.reperage_ok} n={q?.n_reperage} />
                <Rate label="Tête" ok={q?.tete_ok} n={q?.n_tete} />
              </div>
            </section>
            {series && (
              <section>
                <h3 className="m-0 mb-2 text-sm font-semibold text-slate-700">Évolution des réglages (historique des pondérations)</h3>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <Curve title="Sensibilité des creux" data={series.sensibiliteCreux} color="#0ea5e9" fmt={(v) => v.toFixed(3)} />
                  <Curve title="Couverture minimale d’une ombre" data={series.couvertureOmbre} color="#14b8a6" fmt={(v) => `${Math.round(v * 100)} %`} />
                  <Curve title="Décalage du cran de butée" data={series.decalageButee} color="#f59e0b" fmt={(v) => `${(v * 100).toFixed(1)} %`} />
                </div>
              </section>
            )}
            {!!s.perceptrons?.length && (
              <section>
                <h3 className="m-0 mb-2 text-sm font-semibold text-slate-700">
                  Perceptrons des outils ({s.perceptrons.length} neurones · {s.perceptrons.reduce((a, p) => a + p.updates, 0)} apprentissages)
                </h3>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {s.perceptrons.map((p) => (
                    <div key={`${p.outil}/${p.nom}`} className="rounded-2xl bg-white p-3 ring-1 ring-slate-200">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {p.outil} · {p.nom}
                          {p.taille === 'etendu' && <span className="ml-1.5 rounded-full bg-violet-100 px-1.5 py-0.5 text-[10px] font-medium text-violet-800">modèle étendu</span>}
                        </span>
                        <span className={`rounded-full px-2 py-0.5 text-[11px] ${p.updates ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'}`}>
                          {p.updates ? `${p.updates} appris` : 'neutre'}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">{p.description}</div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {p.poids.map((w, i) => (
                          <span key={i} title={p.entrees[i]} className={`rounded px-1 font-mono text-[10px] ${w > 0 ? 'bg-sky-50 text-sky-800' : w < 0 ? 'bg-rose-50 text-rose-800' : 'bg-slate-50 text-slate-400'}`}>
                            {w.toFixed(2)}
                          </span>
                        ))}
                        <span title="biais" className="rounded bg-amber-50 px-1 font-mono text-[10px] text-amber-800">b {p.biais.toFixed(2)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
            {s.usage?.tailleMo !== undefined && (
              <p className="m-0 text-xs text-slate-500">
                Base : {s.usage.tailleMo} Mo / {s.usage.maxMo} Mo · {Object.entries(s.usage.lignes ?? {}).map(([k, v]) => `${k} ${v}`).join(' · ')}
              </p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
