import { Table, TableBody, TableCell, TableHead, TableRow } from '@mui/material';
import { Kpi, KpiGrid, Note, Section, SubTitle, tableSx } from './ResultUi';
import type { DenseProfile } from '../types';

const fr = (v: number, d: number) => v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Résultats du profil dense : statistiques des creux et tableau creux par creux. */
export function DenseProfileCard({ dense }: { dense: DenseProfile }) {
  const { stats: s, creux } = dense;
  const mm = s.unit === 'mm';
  const u = mm ? ' mm' : ' px';
  const d = mm ? 3 : 1;
  const val = (v: number, dd = d) => `${fr(v, dd)}${u}`;
  const chips = [
    { label: dense.nbProfils === 2 ? '2 profils (haut + bas)' : '1 profil (haut)', tone: dense.nbProfils === 2 ? ('ok' as const) : undefined },
    { label: `${dense.lines.length} repères` },
    { label: `${s.count} creux`, tone: 'accent' as const },
  ];
  return (
    <Section title="Profil dense" chips={chips}>
      <KpiGrid>
        <Kpi strong label="Profondeur moy." value={val(s.depthMean)} />
        <Kpi label="Médiane" value={val(s.depthMedian)} />
        <Kpi label="Min / max" value={`${fr(s.depthMin, d)} / ${fr(s.depthMax, d)}`} sub={mm ? 'mm' : 'px'} />
        <Kpi label="Écart-type" value={val(s.depthStd)} />
        <Kpi label="Largeur moy." value={val(s.widthMean)} />
        <Kpi label="Espacement moy." value={val(s.spacingMean)} />
        <Kpi label="Hauteur de lame" value={val(s.nominal)} />
        <Kpi label="Hauteur moy." value={val(s.meanHeight)} />
        <Kpi label="Surface retirée" value={`${fr(s.removedArea, mm ? 3 : 0)}${mm ? ' mm²' : ' px²'}`} sub={`${fr(s.removedPercent, 1)} %`} />
      </KpiGrid>
      {creux.length > 0 && (
        <>
          <SubTitle>Creux</SubTitle>
          <Table size="small" sx={tableSx}>
            <TableHead>
              <TableRow>
                <TableCell>Creux</TableCell>
                {dense.doubleProfil && <TableCell>Bord</TableCell>}
                <TableCell align="right">Position X</TableCell>
                <TableCell align="right">Profondeur</TableCell>
                <TableCell align="right">Largeur</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {creux.map((c) => (
                <TableRow key={c.index}>
                  <TableCell sx={{ fontWeight: 700, color: '#b35a00' }}>{c.index}</TableCell>
                  {dense.doubleProfil && <TableCell>{c.profil === 'bas' ? 'Dent 2' : 'Dent 1'}</TableCell>}
                  <TableCell align="right">{mm && c.xMm !== null ? `${fr(c.xMm, 2)} mm` : `${fr(c.xBottomPx, 0)} px`}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>
                    {dense.doubleProfil
                      ? // Double profil : du fond du creux à la dent la plus haute du bord opposé.
                        mm && c.hauteurDosMm != null ? `${fr(c.hauteurDosMm, 3)} mm` : `${fr(c.hauteurDosPx ?? c.depthPx, 1)} px`
                      : mm && c.depthMm !== null ? `${fr(c.depthMm, 3)} mm` : `${fr(c.depthPx, 1)} px`}
                  </TableCell>
                  <TableCell align="right">{mm && c.widthMm !== null ? `${fr(c.widthMm, 2)} mm` : `${fr(c.widthPx, 0)} px`}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </>
      )}
      {(dense.dents?.length ?? 0) > 0 && (
        // Outil « dents » : hauteur de chaque dent, de son sommet à la ligne du bord opposé.
        <>
          <SubTitle>Hauteur des dents</SubTitle>
          <Table size="small" sx={tableSx}>
            <TableHead>
              <TableRow>
                <TableCell>Dent</TableCell>
                <TableCell>Bord</TableCell>
                <TableCell align="right">Position X</TableCell>
                <TableCell align="right">Hauteur</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {dense.dents!.map((t) => (
                <TableRow key={`${t.bord}-${t.index}`}>
                  <TableCell sx={{ fontWeight: 700, color: '#1f3a5f' }}>D{t.index}</TableCell>
                  <TableCell>{t.bord === 'bas' ? 'Bas' : 'Haut'}</TableCell>
                  <TableCell align="right">{mm && t.xMm !== null ? `${fr(t.xMm, 2)} mm` : `${fr(t.xPx, 0)} px`}</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>{mm && t.hauteurMm !== null ? `${fr(t.hauteurMm, 3)} mm` : `${fr(t.hauteurPx, 1)} px`}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Note>Hauteur mesurée du sommet de la dent jusqu’à la ligne du bord opposé ({dense.doubleProfil ? 'dent la plus haute de l’autre bord' : 'côté plat'}).</Note>
        </>
      )}
      {dense.message && <Note>{dense.message}</Note>}
    </Section>
  );
}
