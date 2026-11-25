import { useEffect, useState } from 'react';
import { Box, Button, Card, CardContent, Chip, InputAdornment, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import type { Bitting } from '../types';
import { AntiOcrText } from './AntiOcr';

interface Props {
  bitting: Bitting | null;
  loading: boolean;
  error: string | null;
  /** Pas de profondeur en cours (mm) et son origine. */
  stepMm: number | null;
  stepFromCatalog: boolean;
  /** Nouveau pas saisi (mm) ; null = pas estimé. */
  onStep: (mm: number | null) => void;
  onRead: () => void;
}

/** Valeur en µm (API) affichée en mm, 3 décimales. */
const fmt = (v: number | null) => (v === null ? '—' : (v / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 }));

/** Carte « Code de taille » : code, puis profondeur de chaque coupe ; une coupe douteuse est en orange. */
export function BittingCard({ bitting, loading, error, stepMm, stepFromCatalog, onStep, onRead }: Props) {
  const [draft, setDraft] = useState(stepMm ? String(stepMm) : '');
  // Pas reçu du catalogue (nouvelle identification) : le champ suit.
  useEffect(() => setDraft(stepMm ? String(stepMm) : ''), [stepMm]);
  const apply = () => {
    const v = Number(draft.replace(',', '.'));
    onStep(draft.trim() && Number.isFinite(v) && v > 0 ? v : null);
  };
  const um = bitting?.unit === 'um';
  return (
    <Card variant="outlined" sx={{ m: 1 }}>
      <CardContent sx={{ pb: '12px !important' }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
          <Typography variant="subtitle2">Code de taille</Typography>
          <Button size="small" onClick={onRead} disabled={loading}>
            {loading ? 'Lecture…' : bitting ? 'Relire' : 'Lire'}
          </Button>
        </Stack>
        {error && (
          <Typography variant="body2" color="error" sx={{ mt: 1 }}>
            {error}
          </Typography>
        )}
        {bitting && (
          <>
            <Stack direction="row" alignItems="baseline" spacing={1} sx={{ mt: 0.5, flexWrap: 'wrap' }}>
              <Typography variant="h5" sx={{ fontFamily: 'Consolas, "Roboto Mono", monospace', letterSpacing: 3 }}>
                {bitting.code ? <AntiOcrText text={bitting.code} size={24} mono letterSpacing={3} /> : '—'}
              </Typography>
              <Chip size="small" label={`confiance ${Math.round(bitting.confidence * 100)} %`} color={bitting.confidence >= 0.7 ? 'success' : 'warning'} variant="outlined" />
              <Chip size="small" label={bitting.levels === 'absolus' ? 'niveaux fabricant' : 'niveaux relatifs'} variant="outlined" />
            </Stack>
            {bitting.cuts.length > 0 && (
              <Table size="small" sx={{ mt: 1 }}>
                <TableHead>
                  <TableRow>
                    <TableCell align="center">Coupe</TableCell>
                    <TableCell align="center">X ({um ? 'mm' : 'px'})</TableCell>
                    <TableCell align="center">Profondeur ({um ? 'mm' : 'px'})</TableCell>
                    <TableCell align="center">Niveau</TableCell>
                    <TableCell align="center">Écart ({um ? 'mm' : 'px'})</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {bitting.cuts.map((c) => (
                    <TableRow key={c.index} sx={c.doubtful ? { bgcolor: 'rgba(237,108,2,0.12)' } : undefined}>
                      <TableCell align="center">{c.index}</TableCell>
                      <TableCell align="center">{um ? fmt(c.xUm) : c.xPx}</TableCell>
                      <TableCell align="center">{um ? fmt(c.depthUm) : c.depthPx}</TableCell>
                      <TableCell align="center" sx={{ fontWeight: 600, color: c.doubtful ? 'warning.main' : undefined }}>
                        {c.level}
                      </TableCell>
                      <TableCell align="center" sx={{ color: c.doubtful ? 'warning.main' : 'text.secondary' }}>
                        {c.deviation > 0 ? '+' : ''}
                        {um ? fmt(c.deviation) : c.deviation.toLocaleString('fr-FR')}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
              {bitting.message}
              {bitting.bladeHeightUm !== null && ` Hauteur de lame : ${fmt(bitting.bladeHeightUm)} mm.`}
            </Typography>
          </>
        )}
        <Box component="form" onSubmit={(e) => { e.preventDefault(); apply(); }} sx={{ display: 'flex', gap: 1, mt: 1.5, alignItems: 'center' }}>
          <TextField
            size="small"
            label={stepFromCatalog ? 'Pas de profondeur (catalogue)' : 'Pas de profondeur'}
            placeholder="estimé"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            inputProps={{ inputMode: 'decimal' }}
            InputProps={{ endAdornment: <InputAdornment position="end">mm</InputAdornment> }}
            sx={{ flex: 1 }}
          />
          <Button type="submit" size="small" variant="outlined" disabled={loading}>
            Appliquer
          </Button>
        </Box>
      </CardContent>
    </Card>
  );
}
