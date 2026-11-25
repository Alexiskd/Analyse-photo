import { useState } from 'react';
import { Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, InputAdornment, TextField, Typography } from '@mui/material';

interface Props {
  keyLengthMm: number | null;
  stepMm: number;
  hasAxes: boolean;
  /** Libellé de la longueur saisie (ex. « Longueur de lame : cran de butée → pointe »). */
  lengthLabel?: string;
  /** Distance cran de butée → pointe en pixels (après les deux appuis) : relie la longueur et l'échelle. */
  lengthPx?: number | null;
  /** Écarts entre repères (mm) déjà saisis : butée → repère 1, puis repère 1 → 2, etc. */
  gaps?: number[];
  onApply: (keyLengthMm: number, stepMm: number, gapsMm: number[]) => void;
  onRemove: () => void;
  onClose: () => void;
}

/** Saisie des axes X,Y : longueur cran de butée → pointe (mm) ou échelle (µm/px), liées entre elles, et pas des graduations. */
export function AxesDialog({ keyLengthMm, stepMm, hasAxes, lengthLabel, lengthPx, gaps: initialGaps = [], onApply, onRemove, onClose }: Props) {
  const px = lengthPx && lengthPx > 0 ? lengthPx : null;
  const fmt = (v: number, d: number) => String(+v.toFixed(d)).replace('.', ',');
  const [length, setLength] = useState(keyLengthMm ? String(keyLengthMm) : '');
  // Échelle saisie en µm/px : longueur (mm) = échelle × distance en px ÷ 1000. Les deux champs se suivent.
  const [scale, setScale] = useState(keyLengthMm && px ? fmt((keyLengthMm * 1000) / px, 2) : '');
  const changeLength = (v: string) => {
    setLength(v);
    const n = Number(v.replace(',', '.'));
    if (px) setScale(Number.isFinite(n) && n > 0 ? fmt((n * 1000) / px, 2) : '');
  };
  const changeScale = (v: string) => {
    setScale(v);
    const n = Number(v.replace(',', '.'));
    if (px) setLength(Number.isFinite(n) && n > 0 ? fmt((n * px) / 1000, 3) : '');
  };
  // Pas des graduations saisi en mm.
  const [step, setStep] = useState(String(stepMm));
  const l = Number(length.replace(',', '.'));
  const st = Number(step.replace(',', '.').replace(/\s/g, ''));
  const lengthOk = Number.isFinite(l) && l > 0 && l <= 500;
  const stepOk = Number.isFinite(st) && st > 0 && (!lengthOk || st <= l);
  // Écarts entre repères : la première ligne part du cran de butée.
  const [gaps, setGaps] = useState<string[]>(initialGaps.map((g) => fmt(g, 3)));
  const gapVals = gaps.map((g) => Number(g.replace(',', '.')));
  const gapOk = (i: number) => gaps[i].trim() === '' || (Number.isFinite(gapVals[i]) && gapVals[i] > 0);
  const gapsOk = gaps.every((_, i) => gapOk(i)) && (!lengthOk || gapVals.filter((v) => v > 0).reduce((a, b) => a + b, 0) <= l);
  const valid = lengthOk && stepOk && gapsOk;
  return (
    <Dialog
      open
      onClose={onClose}
      fullWidth
      maxWidth="xs"
      slotProps={{
        paper: {
          component: 'form',
          onSubmit: (e: React.FormEvent) => {
            e.preventDefault();
            if (valid) onApply(l, st, gapVals.filter((v, i) => gaps[i].trim() !== '' && v > 0));
          },
        },
      }}
    >
      <DialogTitle>Axes X,Y — cran de butée → pointe</DialogTitle>
      <DialogContent>
        <TextField
          autoFocus
          fullWidth
          margin="dense"
          label={lengthLabel ?? 'Longueur : cran de butée → pointe'}
          value={length}
          onChange={(e) => changeLength(e.target.value)}
          error={length !== '' && !lengthOk}
          slotProps={{ input: { endAdornment: <InputAdornment position="end">mm</InputAdornment> }, htmlInput: { inputMode: 'decimal' } }}
        />
        {px && (
          <TextField
            fullWidth
            margin="dense"
            label="Échelle"
            value={scale}
            onChange={(e) => changeScale(e.target.value)}
            error={scale !== '' && !lengthOk}
            helperText={`Cran → pointe mesuré : ${fmt(px, 1)} px`}
            slotProps={{ input: { endAdornment: <InputAdornment position="end">µm/px</InputAdornment> }, htmlInput: { inputMode: 'decimal' } }}
          />
        )}
        <TextField
          fullWidth
          margin="dense"
          label="Pas des graduations"
          value={step}
          onChange={(e) => setStep(e.target.value)}
          error={!stepOk}
          slotProps={{ input: { endAdornment: <InputAdornment position="end">mm</InputAdornment> }, htmlInput: { inputMode: 'decimal' } }}
        />
        <Typography variant="subtitle2" sx={{ mt: 2 }}>
          Écarts entre repères (mm)
        </Typography>
        <Typography variant="caption" color="text.secondary">
          Un repère « Butée » est posé au cran de butée ; chaque écart crée le repère suivant, parallèle à Y.
        </Typography>
        {gaps.map((g, i) => (
          <TextField
            key={i}
            fullWidth
            size="small"
            margin="dense"
            label={i === 0 ? 'Butée → repère 1' : `Repère ${i} → repère ${i + 1}`}
            value={g}
            onChange={(e) => setGaps(gaps.map((v, k) => (k === i ? e.target.value : v)))}
            error={!gapOk(i)}
            slotProps={{ input: { endAdornment: <InputAdornment position="end">mm</InputAdornment> }, htmlInput: { inputMode: 'decimal' } }}
          />
        ))}
        {!gapsOk && gaps.every((_, i) => gapOk(i)) && (
          <Typography variant="caption" color="error">
            La somme des écarts dépasse la longueur cran de butée → pointe.
          </Typography>
        )}
        <Box sx={{ display: 'flex', gap: 1, mt: 0.5 }}>
          <Button size="small" onClick={() => setGaps([...gaps, ''])}>
            + Ajouter un repère
          </Button>
          {gaps.length > 0 && (
            <Button size="small" color="inherit" onClick={() => setGaps(gaps.slice(0, -1))}>
              − Retirer le dernier
            </Button>
          )}
        </Box>
        <DialogContentText variant="body2" sx={{ mt: 1 }}>
          X suit la lame du cran de butée jusqu’à la pointe (dos rectiligne, ou axe central pour une clé réversible) ;
          Y la croise au cran de butée. Toute clé plate, toute orientation.
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        {hasAxes && (
          <Button color="error" onClick={onRemove}>
            Retirer
          </Button>
        )}
        <Button onClick={onClose}>Annuler</Button>
        <Button type="submit" variant="contained" disabled={!valid}>
          Appliquer
        </Button>
      </DialogActions>
    </Dialog>
  );
}
