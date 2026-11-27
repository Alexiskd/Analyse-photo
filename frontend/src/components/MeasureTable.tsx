import { useEffect, useState } from 'react';
import { AntiOcrText } from './AntiOcr';
import { Box, Button, InputAdornment, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import type { Annotation, Axes } from '../types';
import { mm3 } from '../lib/depth';

interface Props {
  annotations: Annotation[];
  /** Allonger (+1) ou raccourcir (−1) le repère Butée. */
  onButeeAdjust?: (dir: 1 | -1) => void;
  selected: Set<number>;
  onSelect: (s: Set<number>) => void;
  /** Origine de l'échelle, affichée sous le tableau. */
  scaleSource: string;
  /** Axes X,Y (null tant qu'aucune échelle en mm n'est posée). */
  axes?: Axes | null;
  /** Profondeur de chaque repère en mm (du haut de la dent la plus haute au bas du repère), même indice que annotations. */
  depths?: Array<number | null> | null;
  /** Profondeur ESTIMÉE de chaque repère en mm (échelle estimée), affichée tant qu'aucune échelle n'est saisie. */
  estimated?: Array<number | null> | null;
  /** Échelle estimée (cotes estimées, incertitude, nombre d'échelles saisies qui ont compté). */
  estimate?: { mmPerPx: number; longueurMm: number; largeurMm: number | null; echantillons: number; incertitudePct: number; source: 'apprise' | 'typique' } | null;
  /** Distances mesurées sur la photo (px) : butée → pointe (X) et côté plat → dent la plus haute (Y). */
  measured?: { longueurPx: number | null; largeurPx: number | null } | null;
  /**
   * Distance réelle saisie (mm) entre les deux points d'un axe : seule l'échelle change (mm/px),
   * la butée, la pointe, le plat et les dents restent où ils sont sur la photo.
   */
  onRealDim?: (axis: 'x' | 'y', mm: number) => void;
  /** Partie affichée : « echelle » (distances réelles X / Y) ou « reperes » (profondeurs) ; les deux par défaut. */
  part?: 'echelle' | 'reperes';
  /** Noms des deux bords parallèles (« Côté dent » / « Côté plat », ou « Bord à dent 1 » / « Bord à dent 2 »). */
  bords?: [string, string];
}

const fr = (v: number) => v.toLocaleString('fr-FR', { maximumFractionDigits: 3 });

/**
 * Résultat des repères : échelles X / Y saisies en mm (distances réelles butée → pointe et plat → dent la plus haute),
 * puis la profondeur de chaque repère en mm. Un appui sur une ligne la sélectionne / désélectionne.
 */
export function MeasureTable({ annotations, onButeeAdjust, selected, onSelect, scaleSource, axes, depths, estimated, estimate, measured, onRealDim, part, bords }: Props) {
  const double = bords?.[1] === 'Bord à dent 2';
  const showScale = part !== 'reperes';
  const showDepths = part !== 'echelle';
  const hasScale = !!axes && axes.unit !== 'px';
  // Sans échelle saisie : profondeurs estimées (« ≈ ») d'après les échelles déjà saisies sur des clés ressemblantes.
  const est = !hasScale && estimate && estimated?.length ? estimate : null;
  const origine = (e: NonNullable<Props['estimate']>) =>
    e.source === 'apprise' ? `${e.echantillons} échelle${e.echantillons > 1 ? 's' : ''} saisie${e.echantillons > 1 ? 's' : ''} sur des clés ressemblantes` : 'cotes typiques d’une clé plate (aucune échelle saisie sur une clé ressemblante)';
  const toggle = (i: number) => {
    const next = new Set(selected);
    if (next.has(i)) next.delete(i);
    else next.add(i);
    onSelect(next);
  };
  const lx = measured?.longueurPx ?? null;
  const ly = measured?.largeurPx ?? null;
  const curX = hasScale && lx ? lx * axes!.mmPerPx : null;
  const curY = hasScale && ly ? ly * (axes!.mmPerPxY ?? axes!.mmPerPx) : null;
  const vals = (depths ?? []).filter((v): v is number => v !== null);
  const mean = vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
  const max = vals.length ? Math.max(...vals) : null;

  return (
    <>
      {showScale && onRealDim && (
        <Box sx={{ px: 1.5, pt: 1.5, pb: 1, borderBottom: 1, borderColor: 'divider' }}>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>Échelle (distances réelles)</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
            <DimInput
              label="X : butée → pointe"
              value={curX}
              disabled={!lx}
              helper={lx ? `${fr(lx)} px sur la photo${hasScale ? ` · ${fr(axes!.mmPerPx * 1000)} µm/px` : estimate ? ` · estimé ≈ ${fr(Math.round(estimate.longueurMm * 10) / 10)} mm` : ''}` : 'Butée / pointe non détectées'}
              onCommit={(v) => onRealDim('x', v)}
            />
            <DimInput
              label={double ? 'Y : bord à dent 2 → bord à dent 1' : 'Y : côté plat → dent la plus haute'}
              value={curY}
              disabled={!ly}
              helper={ly ? `${fr(ly)} px sur la photo${hasScale ? ` · ${fr((axes!.mmPerPxY ?? axes!.mmPerPx) * 1000)} µm/px` : estimate?.largeurMm ? ` · estimé ≈ ${fr(Math.round(estimate.largeurMm * 10) / 10)} mm` : ''}` : double ? 'Bords à dent non détectés' : 'Plat / dents non détectés'}
              onCommit={(v) => onRealDim('y', v)}
            />
          </Box>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
            Saisir la distance réelle entre les deux points : seule l’échelle change, rien n’est déplacé sur la photo.
            {' '}Chaque échelle saisie est enregistrée et sert à estimer celle des prochaines clés.
          </Typography>
          {!hasScale && estimate && (
            <Typography variant="caption" sx={{ display: 'block', mt: 0.5, color: 'info.main' }}>
              Échelle estimée : ≈ {fr(Math.round(estimate.mmPerPx * 100000) / 100)} µm/px (± {estimate.incertitudePct} %) — {origine(estimate)}.
            </Typography>
          )}
        </Box>
      )}
      {showDepths && hasScale && vals.length > 0 && (
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', px: 1.5, py: 1, fontSize: 13 }}>
          <span>{vals.length} repère{vals.length > 1 ? 's' : ''}</span>
          <span>Profondeur moyenne : <b>{mm3(mean!)} mm</b></span>
          <span>Max : <b>{mm3(max!)} mm</b></span>
        </Box>
      )}
      {showDepths && (
      <>
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            <TableCell align="center">Repère</TableCell>
            <TableCell align="center">{est ? 'Profondeur estimée (mm)' : 'Profondeur (mm)'}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {hasScale && onButeeAdjust && (
            <TableRow>
              <TableCell align="center" sx={{ color: '#ff8a00', fontWeight: 600 }}>0 · Butée</TableCell>
              <TableCell align="center">
                <Box sx={{ display: 'inline-flex', gap: 0.5 }}>
                  <Button size="small" variant="outlined" sx={{ minWidth: 32, px: 0.5 }} title="Raccourcir le repère Butée" onClick={() => onButeeAdjust(-1)}>−</Button>
                  <Button size="small" variant="outlined" sx={{ minWidth: 32, px: 0.5 }} title="Allonger le repère Butée" onClick={() => onButeeAdjust(1)}>+</Button>
                </Box>
              </TableCell>
            </TableRow>
          )}
          {annotations.map((_, i) => {
            const v = hasScale && depths ? (depths[i] ?? null) : null;
            const e = est ? (estimated![i] ?? null) : null;
            return (
              <TableRow key={i} hover selected={selected.has(i)} onClick={() => toggle(i)} sx={{ cursor: 'pointer' }}>
                <TableCell align="center">{i + 1}</TableCell>
                <TableCell align="center" data-anti-ocr sx={e !== null ? { color: 'info.main', fontStyle: 'italic' } : undefined}>
                  {v !== null ? <AntiOcrText text={mm3(v)} size={13} /> : e !== null ? `≈ ${e.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}` : '—'}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {!annotations.length && (
        <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
          Aucun repère. Les repères des creux se posent automatiquement dès que la clé est détectée.
        </Typography>
      )}
      </>
      )}
      <Typography variant="caption" color={hasScale ? 'text.secondary' : 'warning.main'} sx={{ display: 'block', px: 2, py: 1 }}>
        {hasScale
          ? scaleSource
          : showScale
            ? 'Pas encore d’échelle en mm : saisir la distance réelle X et/ou Y ci-dessus pour obtenir les profondeurs exactes en mm.'
            : est
              ? `Profondeurs estimées (± ${est.incertitudePct} %) d’après ${origine(est)}. Saisir l’échelle dans « Échelle clé » pour la mesure exacte.`
              : 'Profondeurs en px : saisir l’échelle dans « Échelle clé » pour les obtenir en mm.'}
      </Typography>
    </>
  );
}

/** Champ texte d'une distance réelle en mm (virgule ou point), validé à la sortie du champ ou par Entrée. */
function DimInput({ label, value, helper, disabled, onCommit }: { label: string; value: number | null; helper: string; disabled?: boolean; onCommit: (v: number) => void }) {
  const fmt = (v: number | null) => (v === null ? '' : v.toLocaleString('fr-FR', { maximumFractionDigits: 3 }));
  const [text, setText] = useState(fmt(value));
  useEffect(() => setText(fmt(value)), [value]);
  const commit = () => {
    const t = text.trim().replace(/\s/g, '').replace(',', '.');
    const v = Number(t);
    if (!t || !Number.isFinite(v) || v <= 0) return setText(fmt(value));
    const r = Math.round(v * 1000) / 1000;
    if (value === null || Math.abs(r - value) > 1e-4) onCommit(r);
  };
  return (
    <TextField
      size="small"
      label={label}
      value={text}
      disabled={disabled}
      helperText={helper}
      autoComplete="off"
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
      InputProps={{ endAdornment: <InputAdornment position="end">mm</InputAdornment> }}
      inputProps={{ inputMode: 'decimal' }}
    />
  );
}
