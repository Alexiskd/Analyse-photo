import { useEffect, useState } from 'react';
import { Box, InputAdornment, TextField } from '@mui/material';
import { Note, Section } from './ResultUi';
import type { Annotation, Axes } from '../types';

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
  /** Distances tapées par l'utilisateur (mm) : affichées telles quelles, jamais recalculées. */
  saisie?: { x?: number; y?: number } | null;
  /** Nombre de creux saisi par l'utilisateur, et nombre de repères sur la modélisation. */
  nbCreux?: number | null;
  nbCreuxModele?: number;
  onNbCreux?: (n: number) => void;
  /** Distances mesurées sur la photo (px) : butée → pointe (X) et côté plat → dent la plus haute (Y). */
  measured?: { longueurPx: number | null; largeurPx: number | null } | null;
  /**
   * Distance réelle saisie (mm) entre les deux points d'un axe : seule l'échelle change (mm/px),
   * la butée, la pointe, le plat et les dents restent où ils sont sur la photo.
   */
  onRealDim?: (axis: 'x' | 'y', mm: number) => void;
  /** Partie affichée : « echelle » (distances réelles X / Y) ou « reperes » (profondeurs) ; les deux par défaut. */
  part?: 'echelle' | 'reperes';
  /** Noms des deux bords parallèles (« Côté haut lame » / « Côté bas lame »). */
  bords?: [string, string];
}

const fr = (v: number) => v.toLocaleString('fr-FR', { maximumFractionDigits: 3 });

/** Échelle de la clé : distances réelles X (butée → pointe) et Y (plat → dent la plus haute), en mm. */
export function MeasureTable({ axes, estimate, measured, saisie, nbCreux, nbCreuxModele, onNbCreux, onRealDim, part }: Props) {
  const showScale = part !== 'reperes';
  const hasScale = !!axes && axes.unit !== 'px';
  const lx = measured?.longueurPx ?? null;
  const ly = measured?.largeurPx ?? null;
  const curX = saisie?.x ?? (hasScale && lx ? lx * axes!.mmPerPx : null);
  const curY = saisie?.y ?? (hasScale && ly ? ly * (axes!.mmPerPxY ?? axes!.mmPerPx) : null);
  const estimee = hasScale ? axes!.estimee ?? null : null;

  return (
    <>
      {showScale && onRealDim && (
        <Section title="Échelle (distances réelles)" chips={estimee ? [{ label: `Estimée ± ${estimee.incertitudePct} %`, tone: 'info' }] : hasScale ? [{ label: 'Saisie', tone: 'ok' }] : []}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5, p: 1.5 }}>
            <DimInput
              label="X : butée → pointe"
              value={curX}
              disabled={!lx}
              helper={lx ? `${fr(lx)} px sur la photo${hasScale ? ` · ${fr(axes!.mmPerPx * 1000)} µm/px` : estimate ? ` · estimé ≈ ${fr(Math.round(estimate.longueurMm * 10) / 10)} mm` : ''}` : 'Butée / pointe non détectées'}
              onCommit={(v) => onRealDim('x', v)}
            />
            <DimInput
              label="Y : côté bas lame → côté haut lame"
              value={curY}
              disabled={!ly}
              helper={ly ? `${fr(ly)} px sur la photo${hasScale ? ` · ${fr((axes!.mmPerPxY ?? axes!.mmPerPx) * 1000)} µm/px` : estimate?.largeurMm ? ` · estimé ≈ ${fr(Math.round(estimate.largeurMm * 10) / 10)} mm` : ''}` : 'Côté haut / bas lame non détectés'}
              onCommit={(v) => onRealDim('y', v)}
            />
            {onNbCreux && (
              <TextField
                size="small"
                type="number"
                label="Nombre de creux"
                defaultValue={nbCreux ?? ''}
                key={nbCreux ?? 'vide'}
                helperText={
                  nbCreux == null
                    ? `${nbCreuxModele ?? 0} repère(s) sur la modélisation`
                    : nbCreux === nbCreuxModele
                      ? 'Identique à la modélisation : aucun repère ajouté au recalcul'
                      : `Modélisation : ${nbCreuxModele ?? 0} repère(s)`
                }
                inputProps={{ min: 0, max: 20, step: 1, inputMode: 'numeric' }}
                onBlur={(e) => {
                  const v = Math.round(Number(e.target.value));
                  if (e.target.value !== '' && Number.isFinite(v) && v >= 0 && v <= 20 && v !== nbCreux) onNbCreux(v);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                }}
              />
            )}
          </Box>
          <Note tone={estimee ? 'info' : hasScale ? undefined : 'warn'}>
            {estimee
              ? 'Échelle estimée automatiquement : saisir une distance réelle pour la remplacer.'
              : hasScale
                ? 'Échelle saisie : figée, jamais recalculée quand un axe ou l’échelle est déplacé.'
                : 'Saisir la distance réelle X ou Y pour passer en mm.'}
          </Note>
        </Section>
      )}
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
