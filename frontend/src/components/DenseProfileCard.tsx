import { Box, Chip, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import type { DenseProfile } from '../types';

const fr = (v: number, d: number) => v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d });

/** Résultats du profil dense : statistiques des creux et tableau creux par creux. */
export function DenseProfileCard({ dense }: { dense: DenseProfile }) {
  const { stats: s, creux } = dense;
  const mm = s.unit === 'mm';
  const u = mm ? ' mm' : ' px';
  const d = mm ? 3 : 1;
  return (
    <Box sx={{ p: 1.5, borderBottom: 1, borderColor: 'divider' }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1, flexWrap: 'wrap', gap: 0.5 }}>
        <Typography variant="subtitle2">Profil dense</Typography>
        <Chip size="small" color={dense.nbProfils === 2 ? 'success' : 'default'} label={dense.nbProfils === 2 ? '2 profils (haut + bas)' : '1 profil (haut)'} />
        <Chip size="small" label={`${dense.lines.length} repères`} />
        <Chip size="small" color="secondary" label={`${s.count} creux`} />
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 0.5, mb: 1, fontSize: 13 }}>
        <span>Profondeur moyenne : <b>{fr(s.depthMean, d)}{u}</b></span>
        <span>Médiane : {fr(s.depthMedian, d)}{u}</span>
        <span>Min / max : {fr(s.depthMin, d)} / {fr(s.depthMax, d)}{u}</span>
        <span>Écart-type : {fr(s.depthStd, d)}{u}</span>
        <span>Largeur moyenne : {fr(s.widthMean, d)}{u}</span>
        <span>Espacement moyen : {fr(s.spacingMean, d)}{u}</span>
        <span>Hauteur de lame : {fr(s.nominal, d)}{u}</span>
        <span>Hauteur moyenne : {fr(s.meanHeight, d)}{u}</span>
        <span>Surface retirée : {fr(s.removedArea, mm ? 3 : 0)}{mm ? ' mm²' : ' px²'} ({fr(s.removedPercent, 1)} %)</span>
      </Box>
      {creux.length > 0 && (
        <Table size="small" sx={{ '& td, & th': { py: 0.25, px: 1, fontSize: 12 } }}>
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
                <TableCell>{c.index}</TableCell>
                {dense.doubleProfil && <TableCell>{c.profil === 'bas' ? 'Dent 2' : 'Dent 1'}</TableCell>}
                <TableCell align="right">{mm && c.xMm !== null ? `${fr(c.xMm, 2)} mm` : `${fr(c.xBottomPx, 0)} px`}</TableCell>
                <TableCell align="right">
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
      )}
      {(dense.dents?.length ?? 0) > 0 && (
        // Outil « dents » : hauteur de chaque dent, de son sommet à la ligne du bord opposé.
        <>
          <Typography variant="subtitle2" sx={{ mt: 1.5, mb: 0.5 }}>
            Hauteur des dents
          </Typography>
          <Table size="small" sx={{ '& td, & th': { py: 0.25, px: 1, fontSize: 12 } }}>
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
                  <TableCell>D{t.index}</TableCell>
                  <TableCell>{t.bord === 'bas' ? 'Bas' : 'Haut'}</TableCell>
                  <TableCell align="right">{mm && t.xMm !== null ? `${fr(t.xMm, 2)} mm` : `${fr(t.xPx, 0)} px`}</TableCell>
                  <TableCell align="right">{mm && t.hauteurMm !== null ? `${fr(t.hauteurMm, 3)} mm` : `${fr(t.hauteurPx, 1)} px`}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
            Hauteur mesurée du sommet de la dent jusqu’à la ligne du bord opposé ({dense.doubleProfil ? 'dent la plus haute de l’autre bord' : 'côté plat'}).
          </Typography>
        </>
      )}
      <Typography variant="caption" color="text.secondary">
        {dense.message}
      </Typography>
    </Box>
  );
}
