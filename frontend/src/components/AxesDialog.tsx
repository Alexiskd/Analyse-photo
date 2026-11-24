import { useState } from 'react';

interface Props {
  keyLengthMm: number | null;
  stepMm: number;
  hasAxes: boolean;
  onApply: (keyLengthMm: number, stepMm: number) => void;
  onRemove: () => void;
  onClose: () => void;
}

/** Saisie de la dimension de la clé et de l'échelle (pas des graduations) pour les axes X,Y. */
export function AxesDialog({ keyLengthMm, stepMm, hasAxes, onApply, onRemove, onClose }: Props) {
  const [length, setLength] = useState(keyLengthMm ? String(keyLengthMm) : '');
  const [step, setStep] = useState(String(stepMm));
  const l = Number(length.replace(',', '.'));
  const st = Number(step.replace(',', '.'));
  const valid = Number.isFinite(l) && l > 0 && l <= 500 && Number.isFinite(st) && st > 0 && st <= l;
  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <form
        className="dialog"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onApply(l, st);
        }}
      >
        <h3>Axes X,Y — échelle de la clé</h3>
        <label>
          Dimension de la clé : longueur totale, de la tête à la pointe (mm)
          <input autoFocus type="text" inputMode="decimal" value={length} placeholder="ex. 50" onChange={(e) => setLength(e.target.value)} />
        </label>
        <label>
          Échelle : pas des graduations (mm)
          <input type="text" inputMode="decimal" value={step} placeholder="ex. 1" onChange={(e) => setStep(e.target.value)} />
        </label>
        <p className="hint">
          X suit la lame vers la pointe (dos rectiligne, ou axe central pour une clé réversible) ; Y la croise à l'épaulement (croix latine). Toute clé plate, toute orientation.
          Repères → « Déplacer l'origine des axes » pour changer le croisement.
        </p>
        <div className="dialog-actions">
          {hasAxes && (
            <button type="button" onClick={onRemove}>
              Retirer les axes
            </button>
          )}
          <button type="button" onClick={onClose}>
            Annuler
          </button>
          <button type="submit" disabled={!valid}>
            Appliquer
          </button>
        </div>
      </form>
    </div>
  );
}
