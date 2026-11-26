import { useEffect, useState } from 'react';
import { AntiOcrText } from './AntiOcr';
import { Box, Button, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import type { Annotation, Axes, Point } from '../types';
import { depthMm, mm3 } from '../lib/depth';

interface Props {
  annotations: Annotation[];
  /** Écarts réels saisis (mm) avec le repère précédent (le premier : la butée), même indice que annotations. */
  realMm?: Array<number | null>;
  /** Saisie (ou effacement : null) de l'écart réel d'un repère ; l'échelle est recalculée. */
  onRealMm?: (i: number, mm: number | null) => void;
  /** Hauteur réelle de la butée saisie (chiffrée), et sa saisie / son effacement. */
  buteeReal?: number | null;
  onButeeReal?: (v: number | null) => void;
  /** Allonger (+1) ou raccourcir (−1) le repère Butée. */
  onButeeAdjust?: (dir: 1 | -1) => void;
  selected: Set<number>;
  onSelect: (s: Set<number>) => void;
  /** Échelle en micromètres par pixel (null si aucune échelle). */
  umPerPx: number | null;
  /** Origine de l'échelle, affichée sous le tableau. */
  scaleSource: string;
  /** Perspective connue : photo (px) → plan de la clé (mm). */
  toMm?: ((p: Point) => Point) | null;
  /** Axes X,Y en mm : position X et profondeur (distance au bas de la clé) de chaque repère. */
  axes?: Axes | null;
  /**
   * Facteurs de chiffrement des mesures : x pour l'axe X (position X, écart), y pour l'axe Y (longueur).
   * La profondeur seule est affichée déchiffrée (valeur réelle).
   */
  factor?: { x: number; y: number };
  /** Profondeur de chaque repère en mm (du haut de la dent la plus haute au bas du repère). */
  depths?: Array<number | null> | null;
}

/**
 * Tableau des repères : seule la profondeur (depuis le bas de la clé, le long de Y) est affichée, en clair.
 * Les dimensions réelles (hauteur de la butée, écarts réels) se saisissent masquées, comme un mot de passe.
 * Un appui sélectionne / désélectionne une ligne.
 */
export function MeasureTable({ annotations, realMm, onRealMm, buteeReal, onButeeReal, onButeeAdjust, selected, onSelect, umPerPx, scaleSource, axes, depths }: Props) {
  const hasScale = !!axes && axes.unit !== 'px';
  const toggle = (i: number) => {
    const next = new Set(selected);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    onSelect(next);
  };
  return (
    <>
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            <TableCell align="center">Repère</TableCell>
            <TableCell align="center">Profondeur (mm)</TableCell>
            {onRealMm && <TableCell align="center">Dimension réelle</TableCell>}
          </TableRow>
        </TableHead>
        <TableBody>
          {hasScale && (
            <TableRow>
              <TableCell align="center" sx={{ color: '#ff8a00', fontWeight: 600 }}>0 · Butée</TableCell>
              <TableCell align="center">
                {onButeeAdjust && (
                  <Box sx={{ display: 'inline-flex', gap: 0.5 }}>
                    <Button size="small" variant="outlined" sx={{ minWidth: 32, px: 0.5 }} title="Raccourcir le repère Butée" onClick={() => onButeeAdjust(-1)}>−</Button>
                    <Button size="small" variant="outlined" sx={{ minWidth: 32, px: 0.5 }} title="Allonger le repère Butée" onClick={() => onButeeAdjust(1)}>+</Button>
                  </Box>
                )}
              </TableCell>
              {onRealMm && (
                <TableCell align="center">
                  {onButeeReal && <RealInput value={buteeReal ?? null} onCommit={onButeeReal} placeholder="hauteur" />}
                </TableCell>
              )}
            </TableRow>
          )}
          {annotations.map(([a, b], i) => (
            <TableRow key={i} hover selected={selected.has(i)} onClick={() => toggle(i)} sx={{ cursor: 'pointer' }}>
              <TableCell align="center">{i + 1}</TableCell>
              <TableCell align="center" data-anti-ocr>{(() => { const v = depths ? (depths[i] ?? null) : depthMm([a, b], axes); return v === null ? '—' : <AntiOcrText text={mm3(v)} size={13} />; })()}</TableCell>
              {onRealMm && (
                <TableCell align="center" onClick={(e) => e.stopPropagation()}>
                  <RealInput value={realMm?.[i] ?? null} onCommit={(v) => onRealMm(i, v)} placeholder="écart" />
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {!annotations.length && (
        <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
          Aucun repère. Bouton « Repère » puis appui sur la lame, ou écarts entre repères dans la fenêtre « X,Y ».
        </Typography>
      )}
      <Typography variant="caption" color={umPerPx ? 'text.secondary' : 'warning.main'} sx={{ display: 'block', px: 2, py: 1 }}>
        {scaleSource}
      </Typography>
    </>
  );
}

/** Saisie masquée (comme un mot de passe) d'une dimension (virgule ou point), validée à la sortie du champ ou par Entrée. */
function RealInput({ value, onCommit, placeholder = 'saisir' }: { value: number | null; onCommit: (v: number | null) => void; placeholder?: string }) {
  const fmt = (v: number | null) => (v === null ? '' : v.toLocaleString('fr-FR', { maximumFractionDigits: 3 }));
  const [text, setText] = useState(fmt(value));
  useEffect(() => setText(fmt(value)), [value]);
  const commit = () => {
    const t = text.trim().replace(',', '.');
    if (!t) {
      if (value !== null) onCommit(null);
      return;
    }
    const v = Number(t);
    if (!Number.isFinite(v) || v <= 0) {
      setText(fmt(value));
      return;
    }
    if (v !== value) onCommit(Math.round(v * 1000) / 1000);
  };
  return (
    <TextField
      size="small"
      variant="standard"
      placeholder={placeholder}
      type="password"
      autoComplete="off"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      inputProps={{ inputMode: 'decimal', style: { textAlign: 'center', width: 72 } }}
    />
  );
}
