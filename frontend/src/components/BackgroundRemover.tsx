import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@mui/material';
import { useBackgroundRemoval, type RemovalMode, type RemovalStatus } from '../lib/useBackgroundRemoval';

const ACCEPT = 'image/jpeg,image/png,image/webp';
const ACCEPTED_TYPES = ACCEPT.split(',');
const CHECKERBOARD = 'repeating-conic-gradient(#cbd5e1 0% 25%, #f8fafc 0% 50%) 0 0 / 16px 16px';

type BgChoice = 'transparent' | 'white' | 'black' | 'custom';

const STATUS_LABEL: Record<RemovalStatus, string> = {
  idle: 'Prêt',
  'loading-model': 'Téléchargement du modèle IA…',
  processing: 'Détourage en cours…',
  success: 'Terminé',
  error: 'Erreur',
};

export function BackgroundRemover() {
  const { status, progress, resultUrl, error, remove, reset } = useBackgroundRemoval();
  const [mode, setMode] = useState<RemovalMode>('client');
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [slider, setSlider] = useState(50);
  const [bgChoice, setBgChoice] = useState<BgChoice>('transparent');
  const [customColor, setCustomColor] = useState('#22c55e');
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const originalRef = useRef<string | null>(null);

  const busy = status === 'loading-model' || status === 'processing';

  const setOriginal = useCallback((url: string | null) => {
    if (originalRef.current) URL.revokeObjectURL(originalRef.current);
    originalRef.current = url;
    setOriginalUrl(url);
  }, []);

  useEffect(
    () => () => {
      if (originalRef.current) URL.revokeObjectURL(originalRef.current);
    },
    [],
  );

  const pickFile = useCallback(
    (f: File | null | undefined) => {
      if (!f) return;
      if (!ACCEPTED_TYPES.includes(f.type)) {
        setFileError('Formats acceptés : JPEG, PNG, WebP.');
        return;
      }
      setFileError(null);
      setFile(f);
      setOriginal(URL.createObjectURL(f));
      reset();
    },
    [reset, setOriginal],
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      pickFile(e.dataTransfer.files?.[0]);
    },
    [pickFile],
  );

  const download = useCallback(async () => {
    if (!resultUrl) return;
    const blob = await (await fetch(resultUrl)).blob();
    let out = blob;
    const color = bgChoice === 'white' ? '#ffffff' : bgChoice === 'black' ? '#000000' : bgChoice === 'custom' ? customColor : null;
    if (color) {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image illisible'));
        el.src = resultUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas indisponible');
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      out = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Export PNG impossible'))), 'image/png'),
      );
    }
    const url = URL.createObjectURL(out);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(file?.name ?? 'image').replace(/\.[^.]+$/, '')}-sans-fond.png`;
    a.click();
    URL.revokeObjectURL(url);
  }, [resultUrl, bgChoice, customColor, file]);

  return (
    <div className="flex flex-col gap-3 p-3 max-w-2xl">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1 text-sm">
          <input type="radio" name="bg-mode" checked={mode === 'client'} onChange={() => setMode('client')} />
          Navigateur (IA locale)
        </label>
        <label className="flex items-center gap-1 text-sm">
          <input type="radio" name="bg-mode" checked={mode === 'server'} onChange={() => setMode('server')} />
          Serveur (API)
        </label>
      </div>

      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDrop}
        className={`flex flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed p-6 text-sm cursor-pointer select-none ${
          dragOver ? 'border-blue-500 bg-blue-50' : 'border-slate-300 bg-slate-50'
        }`}
      >
        <span>Glissez-déposez une image ici, ou cliquez pour choisir un fichier</span>
        <span className="text-xs text-slate-500">JPEG, PNG ou WebP — 10 Mo max</span>
      </div>
      <input ref={inputRef} type="file" accept={ACCEPT} className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
      {fileError && <p className="text-sm text-red-600">{fileError}</p>}
      {file && <p className="text-xs text-slate-600">{file.name}</p>}

      {(busy || status === 'success' || status === 'error') && (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-sm">
            <span>{STATUS_LABEL[status]}</span>
            <span>{progress}%</span>
          </div>
          <div className="h-2 rounded bg-slate-200 overflow-hidden">
            <div className={`h-2 rounded ${status === 'error' ? 'bg-red-500' : 'bg-blue-600'}`} style={{ width: `${progress}%` }} />
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      )}

      {originalUrl && resultUrl && (
        <>
          <div
            className="relative w-full overflow-hidden rounded-lg border border-slate-200 select-none"
            style={{ background: CHECKERBOARD }}
          >
            <img src={resultUrl} alt="Après détourage" className="block w-full" draggable={false} />
            <img
              src={originalUrl}
              alt="Avant"
              draggable={false}
              className="absolute inset-0 h-full w-full object-contain"
              style={{ clipPath: `inset(0 ${100 - slider}% 0 0)` }}
            />
            <span className="absolute left-2 top-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">Avant</span>
            <span className="absolute right-2 top-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">Après</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={slider}
            onChange={(e) => setSlider(Number(e.target.value))}
            className="w-full"
            aria-label="Comparateur avant/après"
          />
        </>
      )}

      {status === 'success' && resultUrl && (
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label className="flex items-center gap-1">
              <input type="radio" name="bg-color" checked={bgChoice === 'transparent'} onChange={() => setBgChoice('transparent')} />
              Transparent
            </label>
            <label className="flex items-center gap-1">
              <input type="radio" name="bg-color" checked={bgChoice === 'white'} onChange={() => setBgChoice('white')} />
              Blanc
            </label>
            <label className="flex items-center gap-1">
              <input type="radio" name="bg-color" checked={bgChoice === 'black'} onChange={() => setBgChoice('black')} />
              Noir
            </label>
            <label className="flex items-center gap-1">
              <input type="radio" name="bg-color" checked={bgChoice === 'custom'} onChange={() => setBgChoice('custom')} />
              Couleur
              {bgChoice === 'custom' && (
                <input type="color" value={customColor} onChange={(e) => setCustomColor(e.target.value)} aria-label="Couleur de fond" />
              )}
            </label>
          </div>
          <Button variant="contained" onClick={() => void download()}>
            Télécharger le PNG
          </Button>
        </div>
      )}

      <div className="flex gap-2">
        <Button variant="contained" disabled={!file || busy} onClick={() => file && void remove(file, mode)}>
          Détourer
        </Button>
        {(status !== 'idle' || file) && (
          <Button
            variant="outlined"
            onClick={() => {
              reset();
              setFile(null);
              setOriginal(null);
              setFileError(null);
            }}
          >
            Recommencer
          </Button>
        )}
      </div>
    </div>
  );
}
