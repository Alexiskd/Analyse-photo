import { useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, InputAdornment, TextField } from '@mui/material';

interface Props {
  keyLengthMm: number | null;
  stepMm: number;
  hasAxes: boolean;
  /** Libellé de la longueur saisie (ex. « Longueur de lame : cran de butée → pointe »). */
  lengthLabel?: string;
  onApply: (keyLengthMm: number, stepMm: number) => void;
  onRemove: () => void;
  onClose: () => void;
}

/** Saisie de la dimension de la clé et de l'échelle (pas des graduations) pour les axes X,Y. */
export function AxesDialog({ keyLengthMm, stepMm, hasAxes, lengthLabel, onApply, onRemove, onClose }: Props) {
  const [length, setLength] = useState(keyLengthMm ? String(keyLengthMm) : '');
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
          onChange={(e) => setLength(e.target.value)}
          error={length !== '' && !lengthOk}
          slotProps={{ input: { endAdornment: <InputAdornment position="end">mm</InputAdornment> }, htmlInput: { inputMode: 'decimal' } }}
        />
        <TextField
          fullWidth
          margin="dense"
          label="Échelle : pas des graduations"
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
