import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import * as api from './lib/api';
import { COIN_MM, dist, fitView, rotatePoint, validDiameter } from './lib/geometry';
import { buildReport, buildSession, download, readSession, renderAnnotated } from './lib/files';
import { Viewer } from './components/Viewer';
import { MenuBar } from './components/MenuBar';
import { ImageSettings } from './components/ImageSettings';
import { MeasureTable } from './components/MeasureTable';
import { AxesDialog } from './components/AxesDialog';
import {
  EMPTY_CALIBRATION,
  type AnalyzeResult,
  type Annotation,
  type Axes,
  type Calibration,
  type LoadedImage,
  type Mode,
  type Point,
  type View,
} from './types';

const INITIAL_INFO = 'Ouvrez une photo. Molette : zoom ; glisser : déplacer ; double-clic : ajuster.';
const INITIAL_RESULTS = 'Contrôle de qualité photographique uniquement. Aucun code de taillage n’est calculé.';
const EMPTY_SUMMARY = { text: 'Auto : — | Manuel : — | Écart : —', level: 'none' as const };
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function App() {
  const [image, setImage] = useState<LoadedImage | null>(null);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [calib, setCalib] = useState<Calibration>(EMPTY_CALIBRATION);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [mode, setMode] = useState<Mode>('pan');
  const [annotationStart, setAnnotationStart] = useState<Point | null>(null);
  const [view, setView] = useState<View>({ base: 1, zoom: 1, offset: [0, 0] });
  const [brightness, setBrightness] = useState(0);
  const [contrast, setContrast] = useState(1);
  const [showOriginal, setShowOriginal] = useState(false);
  const [hideResults, setHideResults] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [info, setInfo] = useState(INITIAL_INFO);
  const [results, setResults] = useState(INITIAL_RESULTS);
  const [summary, setSummary] = useState<{ text: string; level: AnalyzeResult['summaryLevel'] }>(EMPTY_SUMMARY);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [snapToEdge, setSnapToEdge] = useState(true);
  const [showCutout, setShowCutout] = useState(false);
  const [cutout, setCutout] = useState<ImageBitmap | null>(null);
  const [axes, setAxes] = useState<Axes | null>(null);
  const [axesDialog, setAxesDialog] = useState(false);
  const [lastAxesInput, setLastAxesInput] = useState<{ keyLengthMm: number | null; stepMm: number }>({ keyLengthMm: null, stepMm: 1 });
  const [busy, setBusy] = useState(false);
  const canvasSize = useRef({ w: 0, h: 0 });
  const photoInput = useRef<HTMLInputElement>(null);
  const sessionInput = useRef<HTMLInputElement>(null);

  // Chargement de la photo affichée (source de vérité : l'API, déjà orientée EXIF).
  useEffect(() => {
    if (!image) return setBitmap(null);
    let cancelled = false;
    fetch(api.imageUrl(image))
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('Photo indisponible'))))
      .then((b) => createImageBitmap(b))
      .then((bmp) => !cancelled && setBitmap(bmp))
      .catch((e) => !cancelled && setInfo(errorText(e)));
    return () => {
      cancelled = true;
    };
  }, [image?.id, image?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  // Clé détourée (fond transparent), chargée à la demande.
  useEffect(() => {
    setCutout(null);
    if (!image || !showCutout) return;
    let cancelled = false;
    setInfo('Détourage de la clé…');
    fetch(api.cutoutUrl(image))
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('Détourage impossible'))))
      .then((b) => createImageBitmap(b))
      .then((bmp) => {
        if (cancelled) return;
        setCutout(bmp);
        setInfo('Clé détourée : fond supprimé automatiquement.');
      })
      .catch((e) => !cancelled && setInfo(errorText(e)));
    return () => {
      cancelled = true;
    };
  }, [image?.id, image?.version, showCutout]); // eslint-disable-line react-hooks/exhaustive-deps

  // Réglages visuels appliqués à l'affichage seulement : pixel × contraste + luminosité.
  const b = useDeferredValue(brightness);
  const c = useDeferredValue(contrast);
  const source = useMemo<CanvasImageSource | null>(() => {
    if (showCutout && cutout) return cutout;
    if (!bitmap || showOriginal || (b === 0 && c === 1)) return bitmap;
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const px = data.data;
    for (let i = 0; i < px.length; i += 4) {
      px[i] = px[i] * c + b;
      px[i + 1] = px[i + 1] * c + b;
      px[i + 2] = px[i + 2] * c + b;
    }
    ctx.putImageData(data, 0, 0);
    return canvas;
  }, [bitmap, showOriginal, b, c, showCutout, cutout]);

  const fit = (img: { width: number; height: number } | null = image) => {
    if (img) setView(fitView(img.width, img.height, canvasSize.current.w, canvasSize.current.h));
  };

  const runAnalyze = async (img: LoadedImage | null, cal: Calibration, nAnnotations: number) => {
    if (!img) return null;
    try {
      const r = await api.analyzeImage(img.id, cal, nAnnotations, img.fileName);
      setResults(r.lines.join('\n'));
      setSummary({ text: r.summary, level: r.summaryLevel });
      return r;
    } catch (e) {
      setInfo(errorText(e));
      return null;
    }
  };

  const withBusy = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  // ---------- Actions (portage 1:1 de la v2.5) ----------

  const openPhoto = (file: File) =>
    withBusy(async () => {
      let uploaded;
      try {
        uploaded = await api.uploadImage(file, file.name);
      } catch (e) {
        alert(errorText(e) || 'Image illisible');
        return;
      }
      const img = { ...uploaded, fileName: file.name };
      setShowOriginal(false);
      setBrightness(0);
      setContrast(1);
      setImage(img);
      setCalib(EMPTY_CALIBRATION);
      setAnnotations([]);
      setSelected(new Set());
      setMode('pan');
      setAnnotationStart(null);
      setSummary(EMPTY_SUMMARY);
      setResults('');
      setAxes(null);
      fit(img);
      setInfo(`${file.name} — image chargée.`);
    });

  const autoCoin = () =>
    image &&
    withBusy(async () => {
      setMode('pan');
      setAnnotationStart(null);
      let res;
      try {
        res = await api.detectCoin(image.id);
      } catch (e) {
        setInfo(errorText(e));
        return;
      }
      const base: Calibration = { ...calib, pts: [], diameter: null, coinConfidence: res.confidence, perspectiveNote: 'Non évaluée' };
      const next: Calibration =
        res.status === 'ok'
          ? {
              ...base,
              pts: res.pts!,
              diameter: res.diameter!,
              autoDiameter: res.diameter!,
              autoCenter: res.center!,
              method: 'Auto (à confirmer)',
              perspectiveNote: res.perspectiveNote!,
            }
          : { ...base, method: 'Non calibré' };
      setCalib(next);
      setInfo(res.message);
      await runAnalyze(image, next, annotations.length);
    });

  const manual = () => {
    if (!image) return;
    setAnnotationStart(null);
    setMode('manual');
    setCalib({ ...calib, pts: [], diameter: null, method: 'Manuel (en cours)' });
    setInfo('Mode manuel : cliquez sur le PREMIER bord de la pièce, puis sur le bord OPPOSÉ. Le déplacement est désactivé pendant la sélection.');
  };

  const resetCalibration = () => {
    if (!image) return;
    setCalib(EMPTY_CALIBRATION);
    setMode('pan');
    setAnnotationStart(null);
    setInfo('Calibration réinitialisée. Photo, zoom et repères conservés.');
    void runAnalyze(image, EMPTY_CALIBRATION, annotations.length);
  };

  const startAnnotation = () => {
    if (!image) return;
    setMode('annotate');
    setAnnotationStart(null);
    setInfo(
      snapToEdge
        ? 'Repère accroché au contour : cliquez sur la lame à l’endroit voulu ; le repère se place droit, d’un bord à l’autre. Échap pour terminer.'
        : 'Repère visuel : cliquez sur le premier point puis sur le second. Deux clics, sans glisser.',
    );
  };

  const aiMarkers = () =>
    image &&
    withBusy(async () => {
      setMode('pan');
      setAnnotationStart(null);
      setInfo('Repères IA : analyse de la clé par Claude en cours…');
      try {
        const res = await api.aiMarkers(image.id);
        const next = [...annotations, ...res.annotations];
        setAnnotations(next);
        setSelected(new Set());
        const note = res.note ? ` ${res.note}` : '';
        setInfo(
          res.annotations.length
            ? `Repères IA : ${res.annotations.length} entaille(s) repérée(s) (n°${annotations.length + 1} à ${next.length}). Positions approximatives à vérifier.${note}`
            : `Repères IA : aucune entaille repérée.${note}`,
        );
        await runAnalyze(image, calib, next.length);
      } catch (e) {
        setInfo(errorText(e));
      }
    });

  const undoAnnotation = () => {
    if (annotationStart) setAnnotationStart(null);
    else if (annotations.length) setAnnotations(annotations.slice(0, -1));
    setSelected(new Set());
    setMode('pan');
    setInfo('Dernier repère annulé.');
  };

  const clearAnnotations = () => {
    if (!annotations.length && !annotationStart) return;
    if (!confirm('Effacer tous les repères visuels ?')) return;
    setAnnotations([]);
    setSelected(new Set());
    setAnnotationStart(null);
    setMode('pan');
  };

  const deleteSelected = () => {
    if (!selected.size) return;
    setAnnotations(annotations.filter((_, i) => !selected.has(i)));
    setSelected(new Set());
  };

  const onImageClick = (pt: Point, inside: boolean) => {
    if (!image) return;
    if (!inside) return setInfo('Cliquez directement sur la pièce, dans la zone de la photo.');
    if (mode === 'origin' && axes) {
      // Le croisement glisse le long de X (l'axe X reste sur le dos de la lame).
      const f = axes.frame;
      const d = (pt[0] - f.origin[0]) * f.u[0] + (pt[1] - f.origin[1]) * f.u[1];
      setAxes({
        ...axes,
        frame: { ...f, origin: [f.origin[0] + d * f.u[0], f.origin[1] + d * f.u[1]], xMin: f.xMin - d, xMax: f.xMax - d },
      });
      setMode('pan');
      setInfo(`Origine des axes déplacée de ${(d * axes.mmPerPx).toFixed(2)} mm le long de X.`);
      return;
    }
    if (mode === 'annotate' && snapToEdge) {
      void withBusy(async () => {
        try {
          const { segment } = await api.snapMarker(image.id, pt);
          // Mise à jour fonctionnelle : plusieurs clics rapides ne s'écrasent pas.
          setAnnotations((prev) => {
            setInfo(`Repère n°${prev.length + 1} accroché au contour (${dist(segment[0], segment[1]).toFixed(1)} px). Cliquez sur une autre entaille, ou Échap pour terminer.`);
            return [...prev, segment];
          });
        } catch (e) {
          setInfo(errorText(e));
        }
      });
      return;
    }
    if (mode === 'annotate') {
      if (!annotationStart) {
        setAnnotationStart(pt);
        setInfo('Premier point jaune placé. Cliquez sur le second point du repère.');
      } else {
        const next: Annotation[] = [...annotations, [annotationStart, pt]];
        setAnnotations(next);
        setAnnotationStart(null);
        setMode('pan');
        setInfo(`Repère n°${next.length} ajouté. Les repères sont des annotations visuelles sans dimension de taillage.`);
      }
      return;
    }
    if (mode !== 'manual') return;
    const pts = [...calib.pts, pt];
    if (pts.length === 1) {
      setCalib({ ...calib, pts });
      setInfo('Premier point enregistré (jaune). Cliquez maintenant sur le bord opposé de la pièce.');
      return;
    }
    const d = dist(pts[0], pts[1]);
    if (!validDiameter(d, image.width, image.height)) {
      setCalib({ ...calib, pts: [], diameter: null });
      setInfo('Diamètre incohérent avec la taille de la photo : recommencez sur les deux bords de la pièce.');
      return;
    }
    const next: Calibration = { ...calib, pts, diameter: d, method: 'Manuel', manualDiameter: d };
    setCalib(next);
    setMode('pan');
    setInfo(`Calibration manuelle enregistrée : ${d.toFixed(1)} pixels ; échelle indicative ${(COIN_MM / d).toFixed(5)} mm/pixel.`);
    void runAnalyze(image, next, annotations.length);
  };

  const rotate = (clockwise: boolean) =>
    image &&
    withBusy(async () => {
      let rotated;
      try {
        rotated = await api.rotateImage(image.id, clockwise);
      } catch (e) {
        setInfo(errorText(e));
        return;
      }
      const rp = (p: Point) => rotatePoint(p, image.width, image.height, clockwise);
      const next: Calibration = {
        ...calib,
        pts: mode === 'manual' ? [] : calib.pts.map(rp),
        autoCenter: calib.autoCenter ? rp(calib.autoCenter) : null,
      };
      const nextAnn = annotations.map(([a, b]) => [rp(a), rp(b)] as Annotation);
      const img = { ...rotated, fileName: image.fileName };
      setImage(img);
      setCalib(next);
      setAnnotations(nextAnn);
      setAxes(null);
      setMode('pan');
      setAnnotationStart(null);
      fit(img);
      await runAnalyze(img, next, nextAnn.length);
      setInfo('Photo tournée de 90°. Repères conservés.');
    });

  const saveAnnotated = () =>
    image &&
    bitmap &&
    withBusy(async () => {
      try {
        download(await renderAnnotated(bitmap, image.width, image.height, annotations), 'photo_annotee.png');
        setInfo('Image annotée enregistrée.');
      } catch (e) {
        alert(errorText(e));
      }
    });

  const openAxesDialog = () => {
    if (!image) return;
    setMode('pan');
    setAnnotationStart(null);
    setAxesDialog(true);
  };

  const applyAxes = (keyLengthMm: number, stepMm: number) =>
    image &&
    withBusy(async () => {
      setAxesDialog(false);
      setLastAxesInput({ keyLengthMm, stepMm });
      try {
        const frame = axes?.frame ?? (await api.keyFrame(image));
        const mmPerPx = keyLengthMm / frame.lengthPx;
        setAxes({ frame, keyLengthMm, stepMm, mmPerPx });
        setInfo(
          `Axes X,Y : clé de ${keyLengthMm} mm = ${frame.lengthPx.toFixed(1)} px → ${mmPerPx.toFixed(5)} mm/px ; graduations tous les ${stepMm} mm. ` +
            'Échelle indicative (perspective et coplanarité non garanties).',
        );
      } catch (e) {
        setInfo(errorText(e));
      }
    });

  const removeAxes = () => {
    setAxes(null);
    setAxesDialog(false);
    setInfo('Axes X,Y retirés.');
  };

  const moveAxesOrigin = () => {
    if (!axes) return setInfo('Ajoutez d’abord les axes avec le bouton X,Y.');
    setMode('origin');
    setAnnotationStart(null);
    setInfo('Cliquez sur la clé à l’endroit où l’axe Y doit croiser l’axe X. Échap pour annuler.');
  };

  const exportCutout = () =>
    image &&
    withBusy(async () => {
      try {
        const res = await fetch(api.cutoutUrl(image));
        if (!res.ok) throw new Error('Détourage impossible');
        download(await res.blob(), 'cle_detouree.png');
        setInfo('Clé détourée enregistrée (PNG, fond transparent).');
      } catch (e) {
        alert(errorText(e));
      }
    });

  const analyze = () => image && withBusy(async () => void (await runAnalyze(image, calib, annotations.length)));

  const exportReport = () =>
    image &&
    withBusy(async () => {
      const r = await runAnalyze(image, calib, annotations.length);
      if (!r) return;
      download(buildReport(r.metrics, annotations, axes), 'rapport_photo.json');
      setInfo('Rapport enregistré.');
    });

  const saveSession = () =>
    image &&
    withBusy(async () => {
      try {
        const png = await (await fetch(api.imageUrl(image, 'png'))).blob();
        download(await buildSession(png, { calib, annotations, brightness, contrast, axes }), 'session.mbsession');
        setInfo('Session enregistrée.');
      } catch (e) {
        alert(`Session : ${errorText(e)}`);
      }
    });

  const loadSession = (file: File) =>
    withBusy(async () => {
      try {
        const { photo, session } = await readSession(file);
        const uploaded = await api.uploadImage(photo, 'photo.png');
        const img = { ...uploaded, fileName: file.name };
        setImage(img);
        setCalib(session.calib);
        setAnnotations(session.annotations);
        setAxes(session.axes);
        setSelected(new Set());
        setShowOriginal(false);
        setBrightness(session.brightness);
        setContrast(session.contrast);
        setMode('pan');
        setAnnotationStart(null);
        fit(img);
        await runAnalyze(img, session.calib, session.annotations.length);
        setInfo('Session restaurée.');
      } catch (e) {
        alert(`Session : ${errorText(e)}`);
      }
    });

  const toggleFullscreen = (on = !document.fullscreenElement) => {
    if (on && !document.fullscreenElement) void document.documentElement.requestFullscreen?.();
    if (!on && document.fullscreenElement) void document.exitFullscreen();
  };

  const resetImageSettings = () => {
    setBrightness(0);
    setContrast(1);
    setShowOriginal(false);
  };

  useEffect(() => {
    const onChange = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // Raccourcis clavier : F11, Échap, F8, Ctrl+O, Ctrl+S, Origine.
  const shortcuts = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcuts.current = (e: KeyboardEvent) => {
    const ctrl = e.ctrlKey || e.metaKey;
    // Pendant une saisie (fenêtre X,Y), seules Échap et Ctrl+S restent des raccourcis.
    const typing = (e.target as HTMLElement | null)?.tagName === 'INPUT';
    if (typing && e.key !== 'Escape' && !(ctrl && e.key.toLowerCase() === 's')) return;
    if (e.key === 'Escape' && (axesDialog || settingsOpen)) {
      setAxesDialog(false);
      setSettingsOpen(false);
      e.preventDefault();
      return;
    }
    if (e.key === 'F11') toggleFullscreen();
    else if (e.key === 'Escape') {
      if (mode !== 'pan') {
        setMode('pan');
        setAnnotationStart(null);
        setInfo('Tracé terminé.');
      }
      toggleFullscreen(false);
    }
    else if (e.key === 'F8') setHideResults((h) => !h);
    else if (ctrl && e.key.toLowerCase() === 'o') photoInput.current?.click();
    else if (ctrl && e.key.toLowerCase() === 's') void saveSession();
    else if (e.key === 'Home') fit();
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => shortcuts.current(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const buttons: Array<[string, () => unknown]> = [
    ['Ouvrir une photo', () => photoInput.current?.click()],
    ['Détection auto', autoCoin],
    ['Calibration manuelle', manual],
    ['Réinitialiser calibration', resetCalibration],
    ['Tracer repère', startAnnotation],
    ['Repères IA', aiMarkers],
    ['X,Y', openAxesDialog],
    ['Annuler repère', undoAnnotation],
    ['Effacer repères', clearAnnotations],
    ['Enregistrer image', saveAnnotated],
    ['Analyser', analyze],
    ['Exporter rapport', exportReport],
  ];

  return (
    <div className="app">
      <MenuBar
        menus={[
          {
            label: 'Session',
            items: [
              { type: 'action', label: 'Sauver session', onClick: saveSession, shortcut: 'Ctrl+S' },
              { type: 'action', label: 'Ouvrir session', onClick: () => sessionInput.current?.click() },
              { type: 'separator' },
              { type: 'action', label: 'Exporter clé détourée (PNG)', onClick: exportCutout },
            ],
          },
          {
            label: 'Affichage',
            items: [
              { type: 'action', label: 'Recentrer', onClick: () => fit(), shortcut: 'Origine' },
              { type: 'action', label: 'Rotation 90° droite', onClick: () => rotate(true) },
              { type: 'action', label: 'Rotation 90° gauche', onClick: () => rotate(false) },
              { type: 'action', label: 'Réglages image', onClick: () => setSettingsOpen(true) },
              { type: 'check', label: 'Afficher original (sans réglages)', checked: showOriginal, onClick: () => setShowOriginal(!showOriginal) },
              { type: 'check', label: 'Afficher la clé détourée (fond supprimé)', checked: showCutout, onClick: () => setShowCutout(!showCutout) },
              { type: 'separator' },
              { type: 'check', label: 'Plein écran', checked: fullscreen, onClick: () => toggleFullscreen(), shortcut: 'F11' },
              { type: 'check', label: 'Masquer les résultats', checked: hideResults, onClick: () => setHideResults(!hideResults), shortcut: 'F8' },
              { type: 'action', label: 'Rétablir les réglages image', onClick: resetImageSettings },
            ],
          },
          {
            label: 'Repères',
            items: [
              { type: 'check', label: 'Accrocher les repères au contour de la clé', checked: snapToEdge, onClick: () => setSnapToEdge(!snapToEdge) },
              { type: 'action', label: 'Supprimer repère sélectionné', onClick: deleteSelected },
              { type: 'separator' },
              { type: 'action', label: 'Axes X,Y : échelle et dimension…', onClick: openAxesDialog },
              { type: 'action', label: 'Déplacer l’origine des axes (clic)', onClick: moveAxesOrigin },
            ],
          },
        ]}
      />
      <header className="toolbar">
        <h1>MAISON BOUVET — ANALYSE PHOTO</h1>
        {[buttons.slice(0, 6), buttons.slice(6)].map((row, r) => (
          <div className="button-row" key={r}>
            {row.map(([label, fn]) => (
              <button key={label} onClick={() => void fn()} disabled={busy && label !== 'Ouvrir une photo'}>
                {label}
              </button>
            ))}
          </div>
        ))}
      </header>
      <div className={`summary ${summary.level}`}>{summary.text}</div>
      <Viewer
        source={source}
        width={image?.width ?? 0}
        height={image?.height ?? 0}
        view={view}
        onViewChange={setView}
        onSize={(w, h) => (canvasSize.current = { w, h })}
        onFit={() => fit()}
        mode={mode}
        pts={calib.pts}
        annotations={annotations}
        annotationStart={annotationStart}
        axes={axes}
        onImageClick={onImageClick}
      />
      <div className="info">
        {busy && <span className="spinner" />}
        {info}
      </div>
      {!hideResults && (
        <>
          <pre className="results">{results}</pre>
          <MeasureTable annotations={annotations} selected={selected} onSelect={setSelected} />
        </>
      )}
      {axesDialog && (
        <AxesDialog
          keyLengthMm={axes?.keyLengthMm ?? lastAxesInput.keyLengthMm}
          stepMm={axes?.stepMm ?? lastAxesInput.stepMm}
          hasAxes={!!axes}
          onApply={(l, st) => void applyAxes(l, st)}
          onRemove={removeAxes}
          onClose={() => setAxesDialog(false)}
        />
      )}
      {settingsOpen && (
        <ImageSettings
          brightness={brightness}
          contrast={contrast}
          onChange={(bv, cv) => {
            setBrightness(bv);
            setContrast(cv);
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      <input
        ref={photoInput}
        type="file"
        hidden
        accept=".jpg,.jpeg,.png,.bmp,.webp,image/*"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void openPhoto(f);
        }}
      />
      <input
        ref={sessionInput}
        type="file"
        hidden
        accept=".mbsession"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void loadSession(f);
        }}
      />
    </div>
  );
}
