import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogTitle, IconButton, LinearProgress, useMediaQuery, useTheme } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import RefreshIcon from '@mui/icons-material/Refresh';
import * as api from '../lib/api';

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === 'string' ? v : null);
const date = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
};
const VERDICT: Record<string, string> = { ok: 'Ombre OK', ombre: 'Ombre restée', rogne: 'Clé rognée' };

/** Journal des derniers scans enregistrés dans cleservia : vignette du détourage, origine, type de clé, cotes, ombre, avis. */
export function ScanLog({ onClose }: { onClose: () => void }) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('md'));
  const [rows, setRows] = useState<api.ScanRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .recentScans(30)
      .then(setRows)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  return (
    <Dialog open onClose={onClose} fullScreen={mobile} fullWidth maxWidth="md">
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1, pr: 1 }}>
        <span className="flex-1">Derniers scans · cleservia</span>
        <IconButton onClick={load} aria-label="Actualiser" disabled={loading}>
          <RefreshIcon />
        </IconButton>
        <IconButton onClick={onClose} aria-label="Fermer">
          <CloseIcon />
        </IconButton>
      </DialogTitle>
      {loading && <LinearProgress />}
      <DialogContent dividers sx={{ p: { xs: 1.5, sm: 2 }, bgcolor: '#f1f5f9' }}>
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">Journal indisponible : {error}</p>}
        {rows && !rows.length && <p className="p-4 text-center text-sm text-slate-500">Aucun scan enregistré pour l’instant.</p>}
        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
          {rows?.map((r) => {
            const x = r.rendu;
            const kind = str(x.cleType);
            const creux = num(x.creux);
            const unit = str(x.unite) ?? '';
            const sides = Array.isArray(x.sides) ? (x.sides as Array<{ cut?: boolean; thicknessPx?: number }>) : [];
            const shadow = sides.filter((sd) => sd.cut);
            const fmt = (v: unknown) => (num(v) === null ? '—' : `${num(v)}${unit ? ` ${unit}` : ''}`);
            return (
              <li key={r.id} className="flex gap-3 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200">
                <div className="grid h-16 w-24 shrink-0 place-items-center overflow-hidden rounded-xl bg-slate-900">
                  {r.thumbnail ? <img src={r.thumbnail} alt="" className="max-h-full max-w-full object-contain" /> : <span className="text-[10px] text-slate-400">sans vignette</span>}
                </div>
                <div className="min-w-0 flex-1 text-xs text-slate-600">
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-slate-900">{date(r.createdAt)}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${str(x.source) === 'scan' ? 'bg-sky-100 text-sky-800' : 'bg-slate-100 text-slate-600'}`}>
                      {str(x.source) ?? 'photo'}
                    </span>
                    {kind && (
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${kind === 'taillee' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>
                        {kind === 'taillee' ? `Taillée · ${creux ?? '?'} creux` : 'Ébauche'}
                      </span>
                    )}
                    {r.feedback && <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold text-violet-800">{VERDICT[r.feedback]}</span>}
                  </div>
                  <div className="truncate">{str(x.fileName) ?? r.id}</div>
                  <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 sm:grid-cols-4">
                    <span>Photo : {r.width && r.height ? `${r.width}×${r.height}` : '—'}</span>
                    <span>Lame : {fmt(x.hauteurLame)}</span>
                    <span>Prof. moy. : {fmt(x.profondeurMoyenne)}</span>
                    <span>Prof. max : {fmt(x.profondeurMax)}</span>
                    <span>Espacement : {fmt(x.espacementMoyen)}</span>
                    <span>Retiré : {num(x.surfaceRetireePct) ?? '—'} %</span>
                    <span>Ombre : {shadow.length ? shadow.map((sd) => `${sd.thicknessPx ?? '?'} px`).join(' + ') : 'aucune'}</span>
                    <span>{x.miroir ? 'Miroir' : 'Normal'} · {num(x.angleDeg) ?? 0}°</span>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
