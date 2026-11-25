import { useState } from 'react';
import {
  Box,
  Button,
  Chip,
  Fab,
  FormControlLabel,
  IconButton,
  Paper,
  Slider,
  Stack,
  Switch,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material';
import ColorizeIcon from '@mui/icons-material/Colorize';
import FormatColorResetIcon from '@mui/icons-material/FormatColorReset';
import UndoIcon from '@mui/icons-material/Undo';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import CloseIcon from '@mui/icons-material/Close';
import type { ColorRemovalSettings, ColorSample, Point } from '../types';

interface Props {
  /** Pipette active : le prochain appui sur la photo choisit la couleur. */
  picking: boolean;
  /** Couleur choisie (et point) ; null tant qu'aucune n'est prise. */
  sample: { point: Point; color: ColorSample } | null;
  /** Nombre de couleurs déjà retirées. */
  count: number;
  busy: boolean;
  onPick: () => void;
  onApply: (settings: ColorRemovalSettings) => void;
  onUndo: () => void;
  onReset: () => void;
  compact?: boolean;
}

const DEFAULTS: ColorRemovalSettings = { tolerance: 12, feather: 4, mode: 'global', chromaOnly: false };

/**
 * Bouton « Supprimer une couleur », à part de l'envoi de photo (posé sur la visionneuse, affiché seulement
 * quand une photo est ouverte). Il ouvre le panneau du moteur : pipette, tolérance ΔE00, bord adouci,
 * zone (partout / zone touchée), teinte seule ; annuler la dernière, tout rétablir.
 */
export function ColorRemoval({ picking, sample, count, busy, onPick, onApply, onUndo, onReset, compact }: Props) {
  const [open, setOpen] = useState(false);
  const [s, setS] = useState<ColorRemovalSettings>(DEFAULTS);
  const set = (patch: Partial<ColorRemovalSettings>) => setS((prev) => ({ ...prev, ...patch }));

  if (!open) {
    return (
      <Tooltip title="Supprimer une couleur du détourage" placement="right">
        <Fab
          size={compact ? 'small' : 'medium'}
          color="secondary"
          aria-label="Supprimer une couleur"
          onClick={() => setOpen(true)}
          sx={{ position: 'absolute', left: 12, bottom: 12, zIndex: 5 }}
        >
          <FormatColorResetIcon />
          {count > 0 && (
            <Box component="span" sx={{ position: 'absolute', top: -4, right: -4, bgcolor: 'error.main', color: '#fff', borderRadius: 5, px: 0.6, fontSize: 11, fontWeight: 700 }}>
              {count}
            </Box>
          )}
        </Fab>
      </Tooltip>
    );
  }

  return (
    <Paper
      elevation={6}
      sx={{ position: 'absolute', left: 8, bottom: 8, zIndex: 5, p: 1.5, width: compact ? 'calc(100% - 16px)' : 320, maxWidth: 360, borderRadius: 2 }}
    >
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <FormatColorResetIcon color="secondary" fontSize="small" />
        <Typography variant="subtitle2" sx={{ flex: 1 }}>
          Supprimer une couleur
        </Typography>
        {count > 0 && <Chip size="small" label={`${count} retirée${count > 1 ? 's' : ''}`} />}
        <IconButton size="small" aria-label="Fermer" onClick={() => setOpen(false)}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </Stack>

      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 1 }}>
        <Button size="small" variant={picking ? 'contained' : 'outlined'} color="secondary" startIcon={<ColorizeIcon />} onClick={onPick} disabled={busy}>
          {picking ? 'Appuyez sur la photo…' : 'Pipette'}
        </Button>
        <Box
          sx={{
            width: 32,
            height: 32,
            borderRadius: 1,
            border: 1,
            borderColor: 'divider',
            bgcolor: sample?.color.hex ?? 'transparent',
            backgroundImage: sample ? 'none' : 'repeating-conic-gradient(#ccc 0 25%, #fff 0 50%)',
            backgroundSize: '10px 10px',
          }}
        />
        <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.3 }}>
          {sample
            ? `${sample.color.hex.toUpperCase()} · L ${sample.color.lab[0].toFixed(0)} a ${sample.color.lab[1].toFixed(0)} b ${sample.color.lab[2].toFixed(0)}${sample.color.spread > 2 ? ` · texture ±${sample.color.spread.toFixed(1)}` : ''}`
            : 'Choisissez la couleur à retirer (fond, ombre, support…).'}
        </Typography>
      </Stack>

      <Typography variant="caption">Tolérance : ΔE {s.tolerance}</Typography>
      <Slider size="small" min={2} max={60} value={s.tolerance} onChange={(_, v) => set({ tolerance: v as number })} valueLabelDisplay="auto" />
      <Typography variant="caption">Bord adouci : ΔE {s.feather}</Typography>
      <Slider size="small" min={0} max={30} value={s.feather} onChange={(_, v) => set({ feather: v as number })} valueLabelDisplay="auto" />

      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mt: 0.5, mb: 0.5, flexWrap: 'wrap', gap: 0.5 }}>
        <ToggleButtonGroup size="small" exclusive value={s.mode} onChange={(_, v) => v && set({ mode: v })}>
          <ToggleButton value="global" sx={{ py: 0.25, px: 1, textTransform: 'none' }}>
            Partout
          </ToggleButton>
          <ToggleButton value="contigu" sx={{ py: 0.25, px: 1, textTransform: 'none' }}>
            Zone touchée
          </ToggleButton>
        </ToggleButtonGroup>
        <FormControlLabel
          sx={{ mr: 0 }}
          control={<Switch size="small" checked={s.chromaOnly} onChange={(e) => set({ chromaOnly: e.target.checked })} />}
          label={<Typography variant="caption">Teinte seule (ombres)</Typography>}
        />
      </Stack>

      <Stack direction="row" spacing={1}>
        <Button size="small" variant="contained" color="secondary" sx={{ flex: 1, textTransform: 'none' }} disabled={!sample || busy} onClick={() => onApply(s)}>
          Supprimer cette couleur
        </Button>
        <Tooltip title="Annuler la dernière">
          <span>
            <IconButton size="small" onClick={onUndo} disabled={!count || busy}>
              <UndoIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title="Tout rétablir">
          <span>
            <IconButton size="small" onClick={onReset} disabled={!count || busy}>
              <RestartAltIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
      </Stack>
    </Paper>
  );
}
