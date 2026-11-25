import { useEffect, useRef } from 'react';
import { Box, IconButton, Paper, Tooltip, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';

interface Props {
  /** Échelles en cours (µm/px) des axes X et Y. */
  umPerPxX: number;
  umPerPxY: number;
  /** Multiplie l'échelle de l'axe : k > 1 agrandit les valeurs mesurées, k < 1 les réduit. */
  onNudge: (axis: 'x' | 'y', k: number) => void;
  compact?: boolean;
}

const STEP = 0.002; // 0,2 % par pas (Maj : 0,05 %)
const REPEAT_MS = 70;
const DELAY_MS = 350;

/**
 * Deux boutons d'échelle en direct (X et Y), posés sur la photo : appui = un pas, appui maintenu = défilement
 * continu (accélère). Les axes, graduations, profondeurs et longueurs sont redessinés à chaque pas.
 */
export function ScaleNudge({ umPerPxX, umPerPxY, onNudge, compact }: Props) {
  const timer = useRef<{ delay?: number; repeat?: number }>({});
  const stop = () => {
    clearTimeout(timer.current.delay);
    clearInterval(timer.current.repeat);
    timer.current = {};
  };
  useEffect(() => stop, []);

  const start = (axis: 'x' | 'y', dir: 1 | -1, fine: boolean) => {
    stop();
    const step = fine ? STEP / 4 : STEP;
    let n = 0;
    onNudge(axis, 1 + dir * step);
    timer.current.delay = window.setTimeout(() => {
      timer.current.repeat = window.setInterval(() => {
        n++;
        // Accélère après ~1 s de maintien.
        const k = n > 14 ? 4 : 1;
        onNudge(axis, Math.pow(1 + dir * step, k));
      }, REPEAT_MS);
    }, DELAY_MS);
  };

  const btn = (axis: 'x' | 'y', dir: 1 | -1) => (
    <IconButton
      size="small"
      aria-label={`${dir > 0 ? 'Agrandir' : 'Réduire'} l’échelle ${axis.toUpperCase()}`}
      onPointerDown={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
        start(axis, dir, e.shiftKey);
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onContextMenu={(e) => e.preventDefault()}
      sx={{ color: 'inherit', p: compact ? 0.5 : 0.75, touchAction: 'none' }}
    >
      {dir > 0 ? <AddIcon fontSize="small" /> : <RemoveIcon fontSize="small" />}
    </IconButton>
  );

  const row = (axis: 'x' | 'y', um: number, color: string) => (
    <Tooltip placement="left" title={`Échelle ${axis.toUpperCase()} en direct : appui = 0,2 %, maintenu = continu, Maj = pas fin`}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.25 }}>
        {btn(axis, -1)}
        <Typography variant="caption" sx={{ minWidth: compact ? 56 : 74, textAlign: 'center', fontWeight: 700, color, lineHeight: 1.1 }}>
          {axis.toUpperCase()} {compact ? '' : '· '}
          {um.toLocaleString('fr-FR', { maximumFractionDigits: 2 })}
          <Typography component="span" variant="caption" sx={{ opacity: 0.7, fontWeight: 400 }}>
            {' '}µm/px
          </Typography>
        </Typography>
        {btn(axis, 1)}
      </Box>
    </Tooltip>
  );

  return (
    <Paper
      elevation={4}
      sx={{ position: 'absolute', top: 8, right: 8, zIndex: 5, px: 0.5, py: 0.25, bgcolor: 'rgba(18,22,27,0.85)', color: '#e8f6ff', userSelect: 'none', display: 'flex', flexDirection: 'column' }}
    >
      {row('x', umPerPxX, '#00b7ff')}
      {row('y', umPerPxY, '#7cffb2')}
    </Paper>
  );
}
