import { Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import type { Annotation } from '../types';
import { dist } from '../lib/geometry';

interface Props {
  annotations: Annotation[];
  selected: Set<number>;
  onSelect: (s: Set<number>) => void;
}

/** Tableau des repères — longueurs en pixels (sans dimensions de taillage). Un appui sélectionne / désélectionne. */
export function MeasureTable({ annotations, selected, onSelect }: Props) {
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
    <Table size="small" stickyHeader>
      <TableHead>
        <TableRow>
          <TableCell align="center">Repère</TableCell>
          <TableCell align="center">Longueur image (px)</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {annotations.map(([a, b], i) => (
          <TableRow key={i} hover selected={selected.has(i)} onClick={() => toggle(i)} sx={{ cursor: 'pointer' }}>
            <TableCell align="center">{i + 1}</TableCell>
            <TableCell align="center">{dist(a, b).toFixed(1)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
