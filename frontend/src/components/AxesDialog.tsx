import { useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, InputAdornment, TextField } from '@mui/material';

interface Props {
  keyLengthMm: number | null;
  stepMm: number;
  hasAxes: boolean;
  /** Libellé de la longueur saisie (ex. « Longueur de lame : cran de butée → pointe »). */
  lengthLabel?: string;
  /** Distance cran de butée → pointe en pixels (après les deux appuis) : relie la longueur et l'échelle. */
  lengthPx?: number | null;
  onApply: (keyLengthMm: number, stepMm: number) => void;
  onRemove: () => void;
  onClose: () => void;
}

/** Saisie des axes X,Y : longueur cran de butée → pointe (mm) ou échelle (µm/px), liées entre elles, et pas des graduations. */
export function AxesDialog({ keyLengthMm, stepMm, hasAxes, lengthLabel, lengthPx, onApply, onRemove, onClose }: Props) {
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
  const valid = lengthOk && stepOk;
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
            if (valid) onApply(l, st);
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
