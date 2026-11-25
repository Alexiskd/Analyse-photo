import { useEffect, useRef } from 'react';

/**
 * Anti-OCR : rend la lecture automatique des valeurs (capture d'écran + OCR, copier-coller, impression)
 * beaucoup moins fiable, sans gêner la lecture humaine.
 * - AntiOcrText : texte dessiné sur canvas (absent du DOM), glyphes décalés / inclinés au hasard,
 *   traits parasites de la couleur du texte, tirage renouvelé toutes les 1,5 s ;
 * - AntiOcrShield : trame fine animée sur tout l'écran (casse le seuillage des moteurs OCR),
 *   sélection et copie bloquées sur les zones protégées, impression masquée.
 * Ralentit un OCR ; n'empêche pas une personne déterminée de recopier ce qu'elle voit.
 */
export const ANTI_OCR = true;

interface TextProps {
  text: string;
  /** Taille de police CSS (px). */
  size?: number;
  color?: string;
  weight?: number | string;
  mono?: boolean;
  letterSpacing?: number;
}

export function AntiOcrText({ text, size = 14, color, weight = 400, mono = false, letterSpacing = 0 }: TextProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !ANTI_OCR) return;
    const draw = () => {
      const dpr = window.devicePixelRatio || 1;
      const ctx = canvas.getContext('2d')!;
      const font = `${weight} ${size}px ${mono ? 'Consolas, "Roboto Mono", monospace' : 'Roboto, Arial, sans-serif'}`;
      ctx.font = font;
      const widths = [...text].map((ch) => ctx.measureText(ch).width + letterSpacing);
      const w = Math.ceil(widths.reduce((a, b) => a + b, 0) + size * 0.4);
      const h = Math.ceil(size * 1.5);
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const ink = color ?? getComputedStyle(canvas).color ?? '#fff';
      ctx.fillStyle = ctx.strokeStyle = ink;
      ctx.font = font;
      ctx.textBaseline = 'middle';
      let x = size * 0.2;
      [...text].forEach((ch, i) => {
        ctx.save();
        ctx.translate(x + widths[i] / 2, h / 2 + (Math.random() - 0.5) * size * 0.14);
        ctx.rotate((Math.random() - 0.5) * 0.16);
        ctx.globalAlpha = 0.82 + Math.random() * 0.18;
        ctx.fillText(ch, -ctx.measureText(ch).width / 2, 0);
        ctx.restore();
        x += widths[i];
      });
      // Traits parasites fins (couleur du texte) qui traversent les glyphes.
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = Math.max(0.6, size / 22);
      for (let k = 0; k < Math.max(2, text.length / 3); k++) {
        ctx.beginPath();
        ctx.moveTo(Math.random() * w * 0.3, Math.random() * h);
        ctx.bezierCurveTo(Math.random() * w, Math.random() * h, Math.random() * w, Math.random() * h, w * (0.7 + Math.random() * 0.3), Math.random() * h);
        ctx.stroke();
      }
      // Points de bruit.
      ctx.globalAlpha = 0.35;
      for (let k = 0; k < w * 0.6; k++) ctx.fillRect(Math.random() * w, Math.random() * h, 1, 1);
    };
    draw();
    const t = setInterval(draw, 1500);
    return () => clearInterval(t);
  }, [text, size, color, weight, mono, letterSpacing]);
  if (!ANTI_OCR) return <span>{text}</span>;
  // Libellé accessible (lecteurs d'écran) sans texte sélectionnable dans la page.
  return <canvas ref={ref} role="img" aria-label={text} className="anti-ocr" style={{ verticalAlign: 'middle', color: color ?? 'inherit' }} />;
}

/** Trame anti-OCR sur tout l'écran + blocage de la copie et de l'impression des zones protégées. */
export function AntiOcrShield() {
  useEffect(() => {
    if (!ANTI_OCR) return;
    const block = (e: Event) => {
      const t = e.target as Element | null;
      if (t?.closest?.('.anti-ocr, .viewer, [data-anti-ocr]')) e.preventDefault();
    };
    document.addEventListener('copy', block);
    document.addEventListener('dragstart', block);
    document.addEventListener('contextmenu', block);
    return () => {
      document.removeEventListener('copy', block);
      document.removeEventListener('dragstart', block);
      document.removeEventListener('contextmenu', block);
    };
  }, []);
  if (!ANTI_OCR) return null;
  return <div className="anti-ocr-shield" aria-hidden="true" />;
}
