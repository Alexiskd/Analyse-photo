import { useEffect, useRef, useState } from 'react';

interface Props {
  /** Face scannée (texte du guide). */
  face: 'recto' | 'verso';
  onCapture: (file: File) => void;
  /** Import depuis la galerie (ou appareil photo du système si la caméra intégrée est indisponible). */
  onGallery: () => void;
  onClose: () => void;
}

type Torch = MediaTrackCapabilities & { torch?: boolean };

/**
 * Scanner de clé intégré : caméra arrière en plein écran (getUserMedia), cadre de visée horizontal pour placer la clé
 * (tête à gauche, dents en haut), lampe si le téléphone la propose, déclencheur. La photo est prise à la pleine
 * résolution de la caméra (JPEG) et envoyée comme une photo importée. Sans caméra accessible (HTTP, refus), le
 * scanner propose l'appareil photo / la galerie du système.
 */
export function KeyScanner({ face, onCapture, onGallery, onClose }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [torchOk, setTorchOk] = useState(false);
  const [torch, setTorch] = useState(false);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    let stopped = false;
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Caméra intégrée indisponible sur ce navigateur.');
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } })
      .then(async (s) => {
        if (stopped) return s.getTracks().forEach((t) => t.stop());
        stream.current = s;
        const v = video.current!;
        v.srcObject = s;
        await v.play().catch(() => undefined);
        setReady(true);
        const track = s.getVideoTracks()[0];
        const caps = (track.getCapabilities?.() ?? {}) as Torch;
        setTorchOk(!!caps.torch);
      })
      .catch((e: Error) => setError(e.name === 'NotAllowedError' ? 'Accès à la caméra refusé : autorisez-le dans le navigateur.' : `Caméra indisponible (${e.message}).`));
    return () => {
      stopped = true;
      stream.current?.getTracks().forEach((t) => t.stop());
      stream.current = null;
    };
  }, []);

  const toggleTorch = async () => {
    const track = stream.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torch } as unknown as MediaTrackConstraintSet] });
      setTorch(!torch);
    } catch {
      setTorchOk(false);
    }
  };

  const shoot = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    setFlash(true);
    navigator.vibrate?.(30);
    c.toBlob(
      (b) => {
        if (!b) return;
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        onCapture(new File([b], `scan-${face}-${stamp}.jpg`, { type: 'image/jpeg' }));
      },
      'image/jpeg',
      0.92,
    );
  };

  return (
    <div className="fixed inset-0 z-[1500] flex flex-col bg-black text-white select-none">
      <video ref={video} playsInline muted className="absolute inset-0 h-full w-full object-cover" />
      {flash && <div className="pointer-events-none absolute inset-0 bg-white/80 transition-opacity" onAnimationEnd={() => setFlash(false)} style={{ animation: 'scan-flash 0.25s ease-out forwards' }} />}

      {/* Cadre de visée : clé à plat, horizontale, tête à gauche, dents en haut. */}
      {ready && !error && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="relative aspect-[3/1] w-[86%] max-w-[560px] rounded-3xl shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]">
            <span className="absolute -left-0.5 -top-0.5 h-8 w-8 rounded-tl-3xl border-l-4 border-t-4 border-sky-400" />
            <span className="absolute -right-0.5 -top-0.5 h-8 w-8 rounded-tr-3xl border-r-4 border-t-4 border-sky-400" />
            <span className="absolute -bottom-0.5 -left-0.5 h-8 w-8 rounded-bl-3xl border-b-4 border-l-4 border-sky-400" />
            <span className="absolute -bottom-0.5 -right-0.5 h-8 w-8 rounded-br-3xl border-b-4 border-r-4 border-sky-400" />
            <div className="absolute inset-x-[8%] top-1/2 h-px bg-sky-400/50" />
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold uppercase tracking-wider text-sky-300/90">Tête</span>
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold uppercase tracking-wider text-sky-300/90">Pointe</span>
            <span className="absolute left-1/2 top-2 -translate-x-1/2 text-[11px] font-semibold uppercase tracking-wider text-sky-300/90">Dents ↑</span>
          </div>
        </div>
      )}

      {/* Barre du haut */}
      <div className="relative flex items-center justify-between gap-3 px-4 pb-3 pt-[max(12px,env(safe-area-inset-top))]">
        <button onClick={onClose} aria-label="Fermer" className="grid h-11 w-11 place-items-center rounded-full bg-white/15 text-2xl backdrop-blur active:scale-95">
          ×
        </button>
        <div className="rounded-full bg-white/15 px-4 py-1.5 text-sm font-semibold backdrop-blur">Scanner le {face}</div>
        <button
          onClick={() => void toggleTorch()}
          disabled={!torchOk}
          aria-label="Lampe"
          className={`grid h-11 w-11 place-items-center rounded-full text-lg backdrop-blur active:scale-95 disabled:opacity-30 ${torch ? 'bg-amber-400 text-black' : 'bg-white/15'}`}
        >
          ϟ
        </button>
      </div>

      <div className="relative flex-1" />

      {error ? (
        <div className="relative mx-4 mb-4 rounded-2xl bg-white/10 p-4 text-center text-sm backdrop-blur">
          <p className="mb-3">{error}</p>
          <button onClick={onGallery} className="w-full rounded-xl bg-sky-500 py-3 font-semibold text-white active:scale-[0.98]">
            Utiliser l’appareil photo du téléphone
          </button>
        </div>
      ) : (
        <p className="relative mx-6 mb-3 text-center text-xs text-white/80">Clé à plat sur un fond uni, bien éclairée, dans le cadre. Évitez l’ombre : lumière face à la clé.</p>
      )}

      {/* Barre du bas : galerie · déclencheur · fermer */}
      <div className="relative flex items-center justify-around px-6 pb-[max(20px,env(safe-area-inset-bottom))] pt-2">
        <button onClick={onGallery} className="grid h-12 w-12 place-items-center rounded-2xl bg-white/15 text-xs font-semibold backdrop-blur active:scale-95">
          Galerie
        </button>
        <button
          onClick={shoot}
          disabled={!ready}
          aria-label="Prendre la photo"
          className="grid h-20 w-20 place-items-center rounded-full border-4 border-white/90 disabled:opacity-40 active:scale-95"
        >
          <span className="h-16 w-16 rounded-full bg-white" />
        </button>
        <div className="h-12 w-12" />
      </div>
    </div>
  );
}
