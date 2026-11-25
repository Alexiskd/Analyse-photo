import { useEffect, useState } from 'react';
import { Card, CardContent, Chip, InputAdornment, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import type { FaceCompare } from '../lib/compare';
import { mm3 } from '../lib/depth';

interface Props {
  compare: FaceCompare;
  /** Tolérance (mm) au-delà de laquelle un écart recto / verso est signalé. */
  tolMm: number;
  onTol: (mm: number) => void;
}

const sign = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${mm3(Math.abs(v))}`;

/** Carte « Recto / verso » : profondeur du n-ième repère sur chaque face, écart, lignes à vérifier en orange. */
export function FaceCompareCard({ compare, tolMm, onTol }: Props) {
  const [draft, setDraft] = useState(String(tolMm).replace('.', ','));
  useEffect(() => setDraft(String(tolMm).replace('.', ',')), [tolMm]);
  const commit = () => {
    const v = Number(draft.trim().replace(',', '.'));
    if (Number.isFinite(v) && v > 0 && v < 5) onTol(Math.round(v * 1000) / 1000);
    else setDraft(String(tolMm).replace('.', ','));
  };
  const n = compare.rows.length;
  const ok = n > 0 && compare.agree === n;
  return (
    <Card variant="outlined" sx={{ m: 1 }}>
      <CardContent sx={{ pb: '12px !important' }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ flexWrap: 'wrap' }}>
          <Typography variant="subtitle2">Recto / verso</Typography>
          {n > 0 && <Chip size="small" variant="outlined" color={ok ? 'success' : 'warning'} label={`${compare.agree}/${n} concordant${compare.agree > 1 ? 's' : ''}`} />}
          <TextField
            size="small"
            variant="standard"
            label="Tolérance"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            inputProps={{ inputMode: 'decimal', style: { textAlign: 'center', width: 48 } }}
            InputProps={{ startAdornment: <InputAdornment position="start">±</InputAdornment>, endAdornment: <InputAdornment position="end">mm</InputAdornment> }}
          />
        </Stack>
        {n > 0 && (
          <Table size="small" sx={{ mt: 1 }}>
            <TableHead>
              <TableRow>
                <TableCell align="center">Rang</TableCell>
                <TableCell align="center">Recto (mm)</TableCell>
                <TableCell align="center">Verso (mm)</TableCell>
                <TableCell align="center">Écart (mm)</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {compare.rows.map((r) => (
                <TableRow key={r.rank} sx={r.mismatch ? { bgcolor: 'rgba(237,108,2,0.12)' } : undefined}>
                  <TableCell align="center">{r.rank}</TableCell>
                  <TableCell align="center" title={r.rectoIndex ? `Repère ${r.rectoIndex} du recto` : undefined}>{r.recto === null ? '—' : mm3(r.recto)}</TableCell>
                  <TableCell align="center" title={r.versoIndex ? `Repère ${r.versoIndex} du verso` : undefined}>{r.verso === null ? '—' : mm3(r.verso)}</TableCell>
                  <TableCell align="center" sx={{ fontWeight: r.mismatch ? 600 : undefined, color: r.mismatch ? 'warning.main' : 'text.secondary' }}>
                    {r.diff === null ? 'manquant' : sign(r.diff)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <Typography variant="caption" color={ok || !n ? 'text.secondary' : 'warning.main'} sx={{ display: 'block', mt: 1 }}>
          {compare.message}
        </Typography>
      </CardContent>
    </Card>
  );
}
