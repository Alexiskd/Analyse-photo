import { Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, LinearProgress, Stack, Switch, Typography } from '@mui/material';
import type { Palette, Swatch } from '../types';

interface Props {
  palette: Palette | null;
  loading: boolean;
  error: string | null;
  /** Retrait de l'ombre demandé (booléen). */
  removeShadow: boolean;
  onRemoveShadow: (remove: boolean) => void;
  onClose: () => void;
}

function Row({ title, items }: { title: string; items: Swatch[] }) {
  if (!items.length) return null;
  return (
    <Box sx={{ mb: 2 }}>
      <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
        {title}
      </Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: 1 }}>
        {items.map((s) => (
          <Box key={s.hex + s.part} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}>
            <Box sx={{ height: 40, bgcolor: s.hex }} />
            <Box sx={{ px: 0.75, py: 0.5, fontSize: 11, lineHeight: 1.4 }}>
              <Box component="span" sx={{ fontFamily: 'Consolas, "Roboto Mono", monospace', fontWeight: 600 }}>
                {s.hex}
              </Box>
              <br />
              {s.part.toLocaleString('fr-FR')} % · ×{s.ratio.toFixed(2)}
            </Box>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

/** Palette couleur de la photo (clé, ombre, fond) et suppression de l'ombre (booléen). */
export function PaletteDialog({ palette, loading, error, removeShadow, onRemoveShadow, onClose }: Props) {
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Palette couleur — clé, ombre, fond</DialogTitle>
      {loading && <LinearProgress />}
      <DialogContent>
        {error && (
          <Typography color="error" variant="body2" sx={{ mb: 1 }}>
            {error}
          </Typography>
        )}
        {palette && (
          <>
            <Stack direction="row" spacing={1} sx={{ mb: 1.5, flexWrap: 'wrap', rowGap: 1 }}>
              <Chip size="small" color={palette.ombrePresente ? 'warning' : 'success'} label={`Ombre présente : ${palette.ombrePresente ? 'oui' : 'non'}`} />
              {palette.ombrePresente && (
                <Chip size="small" variant="outlined" label={palette.ombreSupprimee ? 'Retirée du détourage' : 'Hors détourage ou conservée'} />
              )}
              <Chip size="small" variant="outlined" label={`Fond ${palette.fondMoyen}`} />
            </Stack>
            <Row title="Clé" items={palette.cle} />
            <Row title={`Ombre (${palette.ombrePart.toLocaleString('fr-FR')} % de la bande autour de la clé)`} items={palette.ombre} />
            <Row title="Fond" items={palette.fond} />
            {palette.filtres && (
              <Typography variant="body2" sx={{ mb: 1 }}>
                Découpage par filtres : {palette.filtres.used.map((f) => `${f === 'ia' ? 'IA' : f} (${palette.filtres!.agreement[f] ?? 0} %)`).join(' · ')}
                {palette.filtres.rejectedObjects > 0 && ` — ${palette.filtres.rejectedObjects} autre(s) objet(s) écarté(s)`}
              </Typography>
            )}
            <Typography variant="caption" color="text.secondary">
              {palette.message} Part de chaque teinte dans sa zone ; ×1,00 = luminosité du fond.
            </Typography>
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ justifyContent: 'space-between', px: 3 }}>
        <FormControlLabel
          control={<Switch checked={removeShadow} disabled={loading} onChange={(e) => onRemoveShadow(e.target.checked)} />}
          label="Supprimer l'ombre si présente"
        />
        <Button onClick={onClose}>Fermer</Button>
      </DialogActions>
    </Dialog>
  );
}
