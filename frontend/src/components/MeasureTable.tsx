import { useEffect, useState } from 'react';
import { Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import type { Annotation, Axes, Point } from '../types';
import { dist } from '../lib/geometry';
import { depthMm, gapMm, mm3, positionMm } from '../lib/depth';

interface Props {
  annotations: Annotation[];
  /** Écarts réels saisis (mm) avec le repère précédent (le premier : la butée), même indice que annotations. */
  realMm?: Array<number | null>;
  /** Saisie (ou effacement : null) de l'écart réel d'un repère ; l'échelle est recalculée. */
  onRealMm?: (i: number, mm: number | null) => void;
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
}

/**
 * Tableau des repères — position X, profondeur (depuis le bas de la clé, le long de Y) et longueur, en mm
 * (3 décimales). Un appui sélectionne / désélectionne une ligne.
 */
export function MeasureTable({ annotations, realMm, onRealMm, selected, onSelect, umPerPx, scaleSource, toMm, axes, factor = { x: 1, y: 1 } }: Props) {
  const fx = (v: number) => mm3(v * factor.x);
  const fy = (v: number) => mm3(v * factor.y);
  const lengthUm = (a: Point, b: Point) => (toMm ? dist(toMm(a), toMm(b)) * 1000 : umPerPx ? dist(a, b) * umPerPx : null);
  if (!annotations.length) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
        Aucun repère. Bouton « Repère » puis appui sur la lame, ou écarts entre repères dans la fenêtre « X,Y ».
      </Typography>
    );
  }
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
            <TableCell align="center">X (mm)</TableCell>
            <TableCell align="center">Écart (mm)</TableCell>
            <TableCell align="center">Profondeur (mm)</TableCell>
            <TableCell align="center">Longueur (mm)</TableCell>
            {onRealMm && <TableCell align="center">Écart réel (mm)</TableCell>}
          </TableRow>
        </TableHead>
        <TableBody>
          {axes && axes.unit !== 'px' && (
            <TableRow>
              <TableCell align="center" sx={{ color: '#ff8a00', fontWeight: 600 }}>0 · Butée</TableCell>
              <TableCell align="center">{mm3(0)}</TableCell>
              <TableCell align="center">—</TableCell>
              <TableCell align="center">—</TableCell>
              <TableCell align="center">—</TableCell>
              {onRealMm && <TableCell />}
            </TableRow>
          )}
          {annotations.map(([a, b], i) => (
            <TableRow key={i} hover selected={selected.has(i)} onClick={() => toggle(i)} sx={{ cursor: 'pointer' }}>
              <TableCell align="center">{i + 1}</TableCell>
              <TableCell align="center">{(() => { const v = positionMm([a, b], axes); return v === null ? '—' : fx(v); })()}</TableCell>
              <TableCell align="center">{(() => {
                // Écart avec la perpendiculaire du repère n − 1 (repère 0 = butée).
                const v = gapMm(annotations, i, axes);
                return v === null ? '—' : fx(v);
              })()}</TableCell>
              <TableCell align="center">{(() => { const v = depthMm([a, b], axes); return v === null ? '—' : mm3(v); })()}</TableCell>
              <TableCell align="center">
                {lengthUm(a, b) !== null ? fy(lengthUm(a, b)! / 1000) : '—'}
              </TableCell>
              {onRealMm && (
                <TableCell align="center" onClick={(e) => e.stopPropagation()}>
                  <RealInput value={realMm?.[i] ?? null} onCommit={(v) => onRealMm(i, v)} />
                </TableCell>
              )}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Typography variant="caption" color={umPerPx ? 'text.secondary' : 'warning.main'} sx={{ display: 'block', px: 2, py: 1 }}>
        {scaleSource}
      </Typography>
    </>
  );
}

/** Saisie d'une longueur en mm (virgule ou point), validée à la sortie du champ ou par Entrée. */
function RealInput({ value, onCommit }: { value: number | null; onCommit: (v: number | null) => void }) {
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
      placeholder="saisir"
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      inputProps={{ inputMode: 'decimal', style: { textAlign: 'center', width: 72 } }}
    />
  );
}
