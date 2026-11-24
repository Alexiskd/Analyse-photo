import type { Annotation } from '../types';
import { dist } from '../lib/geometry';

interface Props {
  annotations: Annotation[];
  selected: Set<number>;
  onSelect: (s: Set<number>) => void;
}

export function MeasureTable({ annotations, selected, onSelect }: Props) {
  const click = (i: number, e: React.MouseEvent) => {
    const next = new Set(e.ctrlKey || e.metaKey ? selected : []);
    if (e.ctrlKey || e.metaKey) {
      if (next.has(i)) next.delete(i);
      else next.add(i);
    } else next.add(i);
    onSelect(next);
  };
  return (
    <fieldset className="measure-panel">
      <legend>Tableau des repères — longueurs en pixels (sans dimensions de taillage)</legend>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Repère</th>
              <th>Longueur image (px)</th>
            </tr>
          </thead>
          <tbody>
            {annotations.map(([a, b], i) => (
              <tr key={i} className={selected.has(i) ? 'selected' : ''} onClick={(e) => click(i, e)}>
                <td>{i + 1}</td>
                <td>{dist(a, b).toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </fieldset>
  );
}
