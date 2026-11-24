interface Props {
  brightness: number;
  contrast: number;
  onChange: (brightness: number, contrast: number) => void;
  onClose: () => void;
}

export function ImageSettings({ brightness, contrast, onChange, onClose }: Props) {
  return (
    <div className="dialog-backdrop" onMouseDown={onClose}>
      <div className="dialog" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Réglages visuels — original conservé</h3>
        <label>
          Luminosité <b>{brightness.toFixed(0)}</b>
          <input type="range" min={-100} max={100} step={1} value={brightness} onChange={(e) => onChange(Number(e.target.value), contrast)} />
        </label>
        <label>
          Contraste <b>{contrast.toFixed(2)}</b>
          <input type="range" min={0.5} max={2} step={0.01} value={contrast} onChange={(e) => onChange(brightness, Number(e.target.value))} />
        </label>
        <div className="dialog-actions">
          <button onClick={() => onChange(0, 1)}>Réinitialiser</button>
          <button onClick={onClose}>Fermer</button>
        </div>
      </div>
    </div>
  );
}
