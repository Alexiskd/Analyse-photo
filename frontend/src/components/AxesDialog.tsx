import { useState } from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, InputAdornment, TextField } from '@mui/material';

interface Props {
  keyLengthMm: number | null;
  stepMm: number;
  hasAxes: boolean;
  onApply: (keyLengthMm: number, stepMm: number) => void;
  onRemove: () => void;
  onClose: () => void;
}

/** Saisie de la dimension de la clé et de l'échelle (pas des graduations) pour les axes X,Y. */
export function AxesDialog({ keyLengthMm, stepMm, hasAxes, onApply, onRemove, onClose }: Props) {
  const [length, setLength] = useState(keyLengthMm ? String(keyLengthMm) : '');
  // Pas des graduations saisi en micromètres (stocké en mm).
  const [step, setStep] = useState(String(Math.round(stepMm * 1000)));
  const l = Number(length.replace(',', '.'));
  const st = Number(step.replace(',', '.').replace(/\s/g, '')) / 1000;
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
      <DialogTitle>Axes X,Y — échelle de la clé</DialogTitle>
      <DialogContent>
        <TextField
          autoFocus
          fullWidth
          margin="dense"
          label="Dimension de la clé (tête → pointe)"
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
          helperText="1 000 µm = 1 mm"
          slotProps={{ input: { endAdornment: <InputAdornment position="end">µm</InputAdornment> }, htmlInput: { inputMode: 'numeric' } }}
        />
        <DialogContentText variant="body2" sx={{ mt: 1 }}>
          X suit la lame vers la pointe (dos rectiligne, ou axe central pour une clé réversible) ; Y la croise à
          l’épaulement (croix latine). Toute clé plate, toute orientation.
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
