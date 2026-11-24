import { Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import type { Annotation, Point } from '../types';
import { dist } from '../lib/geometry';

interface Props {
  annotations: Annotation[];
  selected: Set<number>;
  onSelect: (s: Set<number>) => void;
  /** Échelle en micromètres par pixel (null si aucune échelle). */
  umPerPx: number | null;
  /** Origine de l'échelle, affichée sous le tableau. */
  scaleSource: string;
  /** Perspective connue : photo (px) → plan de la clé (mm). */
  toMm?: ((p: Point) => Point) | null;
}

/** Tableau des repères — longueurs en mm (3 décimales). Un appui sélectionne / désélectionne une ligne. */
export function MeasureTable({ annotations, selected, onSelect, umPerPx, scaleSource, toMm }: Props) {
  const lengthUm = (a: Point, b: Point) => (toMm ? dist(toMm(a), toMm(b)) * 1000 : umPerPx ? dist(a, b) * umPerPx : null);
  if (!annotations.length) {
    return (
      <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
        Aucun repère. Bouton « Repère » puis appui sur la lame.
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
            <TableCell align="center">Longueur (mm)</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {annotations.map(([a, b], i) => (
            <TableRow key={i} hover selected={selected.has(i)} onClick={() => toggle(i)} sx={{ cursor: 'pointer' }}>
              <TableCell align="center">{i + 1}</TableCell>
              <TableCell align="center">
                {lengthUm(a, b) !== null ? (lengthUm(a, b)! / 1000).toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) : '—'}
              </TableCell>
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
