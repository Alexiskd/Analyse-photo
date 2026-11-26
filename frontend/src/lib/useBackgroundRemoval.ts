import { useCallback, useEffect, useRef, useState } from 'react';
import type { Config } from '@imgly/background-removal';

export type RemovalMode = 'client' | 'server';
export type RemovalStatus = 'idle' | 'loading-model' | 'processing' | 'success' | 'error';

export interface UseBackgroundRemoval {
  status: RemovalStatus;
  progress: number;
  resultUrl: string | null;
  error: string | null;
  remove: (file: File, mode: RemovalMode) => Promise<void>;
  reset: () => void;
}

const MODELS_PATH = '/models/';
const MODEL_KEY = /download|fetch|model|init|wasm/i;

export function useBackgroundRemoval(): UseBackgroundRemoval {
  const [status, setStatus] = useState<RemovalStatus>('idle');
  const [progress, setProgress] = useState(0);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const urlRef = useRef<string | null>(null);

  const setUrl = useCallback((url: string | null) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = url;
    setResultUrl(url);
  }, []);

  useEffect(
    () => () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    [],
  );

  const remove = useCallback(
    async (file: File, mode: RemovalMode) => {
      setError(null);
      setProgress(0);
      setUrl(null);
      try {
        if (mode === 'client') {
          setStatus('loading-model');
          const { removeBackground } = await import('@imgly/background-removal');
          const config: Config = {
            device: 'gpu',
            model: 'isnet_fp16',
            output: { format: 'image/png', quality: 1 },
            progress: (key: string, current: number, total: number) => {
              setProgress(total > 0 ? Math.round((current / total) * 100) : 0);
              setStatus(MODEL_KEY.test(key) ? 'loading-model' : 'processing');
            },
          };
          let blob: Blob;
          try {
            blob = await removeBackground(file, { ...config, publicPath: MODELS_PATH });
          } catch {
            blob = await removeBackground(file, config);
          }
          setUrl(URL.createObjectURL(blob));
        } else {
          setStatus('processing');
          const form = new FormData();
          form.append('file', file, file.name);
          const res = await fetch('/api/images/remove-bg', { method: 'POST', body: form, cache: 'no-store' });
          if (!res.ok) {
            let message = `Erreur ${res.status}`;
            try {
              const body = (await res.json()) as { message?: string | string[] };
              if (body?.message) message = Array.isArray(body.message) ? body.message.join(', ') : body.message;
            } catch {
              message = `Erreur ${res.status}`;
            }
            throw new Error(message);
          }
          setUrl(URL.createObjectURL(await res.blob()));
          setProgress(100);
        }
        setStatus('success');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Erreur inconnue');
        setStatus('error');
      }
    },
    [setUrl],
  );

  const reset = useCallback(() => {
    setUrl(null);
    setStatus('idle');
    setProgress(0);
    setError(null);
  }, [setUrl]);

  return { status, progress, resultUrl, error, remove, reset };
}
