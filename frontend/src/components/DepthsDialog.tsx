import { useEffect, useState } from 'react';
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

/** CSV pour Excel : séparateur « ; », virgule décimale, une colonne par creux. */
function toCsv(rows: api.ScanDepths[]): string {
  const max = rows.reduce((m, r) => Math.max(m, r.profondeursMm.length), 0);
  const cell = (v: string | null) => (v === null ? '' : /[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const num = (v: number | null | undefined) => (typeof v === 'number' ? v.toFixed(2).replace('.', ',') : '');
  const head = ['date', 'reference', 'fichier', 'type', ...Array.from({ length: max }, (_, i) => `creux ${i + 1} (mm)`)].join(';');
  const lines = rows.map((r) => [r.createdAt, cell(r.reference), cell(r.fichier), cell(r.cleType), ...Array.from({ length: max }, (_, i) => num(r.profondeursMm[i]))].join(';'));
  return '﻿' + [head, ...lines].join('\r\n');
}

/** Profondeur des creux, en millimètres, de toutes les clés scannées (base cleservia) ; export CSV. */
export function DepthsDialog({ onClose }: { onClose: () => void }) {
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('md'));
  const [rows, setRows] = useState<api.ScanDepths[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [all, setAll] = useState(false);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .scanDepths(2000)
      .then(setRows)
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const withMm = rows?.filter((r) => r.profondeursMm.length) ?? [];
  const shown = all ? (rows ?? []) : withMm;
  const nCut = rows?.filter((r) => r.cleType === 'taillee').length ?? 0;
  const nBlank = rows?.filter((r) => r.cleType === 'ebauche').length ?? 0;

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
          <div className="mb-3 grid grid-cols-3 gap-2">
            {[
              { label: 'Scans en base', value: rows.length, cls: 'bg-white text-slate-900 ring-slate-200' },
              { label: 'Clés taillées', value: nCut, cls: 'bg-emerald-50 text-emerald-900 ring-emerald-200' },
              { label: 'Ébauches', value: nBlank, cls: 'bg-amber-50 text-amber-900 ring-amber-200' },
            ].map((k) => (
              <div key={k.label} className={`rounded-2xl p-3 text-center shadow-sm ring-1 ${k.cls}`}>
                <div className="text-2xl font-bold leading-none">{k.value}</div>
                <div className="mt-1 text-[11px] font-medium opacity-80">{k.label}</div>
              </div>
            ))}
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
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {shown.map((r) => (
            <li key={r.id} className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-slate-200">
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <b className="text-slate-900">{r.reference ?? 'Référence inconnue'}</b>
                {r.cleType && (
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${r.cleType === 'taillee' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>
                    {r.cleType === 'taillee' ? 'Clé taillée' : 'Ébauche'}
                  </span>
                )}
                <span className="text-xs text-slate-500">{date(r.createdAt)}</span>
                {r.fichier && <span className="truncate text-xs text-slate-400">{r.fichier}</span>}
              </div>
              {r.profondeursMm.length ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {r.profondeursMm.map((v, i) => (
                    <span key={i} className="rounded-full bg-slate-100 px-2.5 py-1 text-[13px] font-medium text-slate-800">
                      {i + 1} : {mm(v)} mm
                    </span>
                  ))}
                </div>
              ) : (
                <p className="m-0 mt-1 text-xs text-slate-500">Pas d’échelle en mm pour ce scan.</p>
              )}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
