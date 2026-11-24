import { type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppBar,
  Box,
  Button,
  Checkbox,
  Chip,
  Drawer,
  IconButton,
  LinearProgress,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  ListSubheader,
  Paper,
  Tab,
  Tabs,
  ToggleButton,
  ToggleButtonGroup,
  Toolbar,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import AddPhotoAlternateIcon from '@mui/icons-material/AddPhotoAlternate';
import AnalyticsIcon from '@mui/icons-material/Analytics';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import CameraAltIcon from '@mui/icons-material/CameraAlt';
import CenterFocusStrongIcon from '@mui/icons-material/CenterFocusStrong';
import ContentCutIcon from '@mui/icons-material/ContentCut';
import DeleteIcon from '@mui/icons-material/Delete';
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
import FitScreenIcon from '@mui/icons-material/FitScreen';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import ImageIcon from '@mui/icons-material/Image';
import KeyIcon from '@mui/icons-material/Key';
import LinearScaleIcon from '@mui/icons-material/LinearScale';
import MenuIcon from '@mui/icons-material/Menu';
import OpenWithIcon from '@mui/icons-material/OpenWith';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import RotateLeftIcon from '@mui/icons-material/RotateLeft';
import RotateRightIcon from '@mui/icons-material/RotateRight';
import SaveIcon from '@mui/icons-material/Save';
import SaveAltIcon from '@mui/icons-material/SaveAlt';
import StraightenIcon from '@mui/icons-material/Straighten';
import TuneIcon from '@mui/icons-material/Tune';
import UndoIcon from '@mui/icons-material/Undo';
import * as api from './lib/api';
import { COIN_MM, dist, fitView, rotatePoint, validDiameter } from './lib/geometry';
import { buildReport, buildSession, download, readSession, renderAnnotated } from './lib/files';
import { Viewer } from './components/Viewer';
import { ImageSettings } from './components/ImageSettings';
import { MeasureTable } from './components/MeasureTable';
import { AxesDialog } from './components/AxesDialog';
import { IdentifyDialog } from './components/IdentifyDialog';
import {
  EMPTY_CALIBRATION,
  type AnalyzeResult,
  type Annotation,
  type AiMarkersResult,
  type Axes,
  type Calibration,
  type DetectCoinResult,
  type IdentifyResult,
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
  const [identifyOpen, setIdentifyOpen] = useState(false);
  const [aiCloud, setAiCloud] = useState<AiMarkersResult | null>(null);
  // Recto / verso : chaque face garde sa photo, sa calibration, ses repères et ses axes X,Y.
  const [faces, setFaces] = useState<Record<Face, FaceSnap> | null>(null);
  const [face, setFace] = useState<Face>('recto');
  const [lastAxesInput, setLastAxesInput] = useState<{ keyLengthMm: number | null; stepMm: number }>({ keyLengthMm: null, stepMm: 1 });
  const [busy, setBusy] = useState(false);
  const canvasSize = useRef({ w: 0, h: 0 });
  const photoInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [tab, setTab] = useState(0);
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('md'));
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
      setFaces(null);
      setAiCloud(null);
      fit(img);
      setInfo(`${file.name} — image chargée. Recherche de la pièce de 2 € et de la clé…`);
      await autoScale(img, EMPTY_CALIBRATION, 0);
    });

  const calibFromCoin = (res: DetectCoinResult, base: Calibration): Calibration => {
    const reset: Calibration = { ...base, pts: [], diameter: null, coinConfidence: res.confidence, perspectiveNote: 'Non évaluée' };
    return res.status === 'ok'
      ? {
          ...reset,
          pts: res.pts!,
          diameter: res.diameter!,
          autoDiameter: res.diameter!,
          autoCenter: res.center!,
          method: 'Auto (à confirmer)',
          perspectiveNote: res.perspectiveNote!,
        }
      : { ...reset, method: 'Non calibré' };
  };

  /**
   * Échelle automatique : pièce de 2 € détectée → mm/px → ébauche mesurée → axes X,Y gradués
   * avec la longueur de la clé calculée (aucune saisie). Sans pièce, l'utilisateur saisit la longueur.
   */
  const autoScale = async (img: LoadedImage, base: Calibration, nAnnotations: number) => {
    let coin: DetectCoinResult;
    try {
      coin = await api.detectCoin(img.id);
    } catch (e) {
      setInfo(errorText(e));
      return;
    }
    const cal = calibFromCoin(coin, base);
    setCalib(cal);
    if (coin.status !== 'ok') {
      await runAnalyze(img, cal, nAnnotations);
      setInfo(`${img.fileName} — pièce de 2 € non détectée : bouton X,Y pour saisir la dimension de la clé.`);
      return;
    }
    const mmPerPx = COIN_MM / coin.diameter!;
    try {
      const b = await api.blank(img, mmPerPx);
      const lengthMm = Math.round(b.dimensions.lengthMm! * 10) / 10;
      setAxes({ frame: b.frame, keyLengthMm: lengthMm, stepMm: 1, mmPerPx });
      setInfo(
        `Échelle automatique (pièce de 2 €, contour ${coin.confidence} %) : clé de ${lengthMm.toLocaleString('fr-FR')} mm, ` +
          `${(mmPerPx * 1000).toFixed(1)} µm/px. Vérifiez la ligne verte sur la pièce.`,
      );
    } catch (e) {
      setInfo(`Pièce détectée, mais ${errorText(e).toLowerCase()}`);
    }
    await runAnalyze(img, cal, nAnnotations);
  };

  /** Charge une face (photo + calibration + repères + axes) dans la visionneuse. */
  const loadFace = async (snap: FaceSnap) => {
    setImage(snap.image);
    setAiCloud(snap.aiCloud ?? null);
    setCalib(snap.calib);
    setAnnotations(snap.annotations);
    setAxes(snap.axes);
    setSelected(new Set());
    setMode('pan');
    setAnnotationStart(null);
    fit(snap.image);
    await runAnalyze(snap.image, snap.calib, snap.annotations.length);
  };

  /** Bascule recto ↔ verso en conservant l'état de la face quittée. */
  const switchFace = (target: Face) => {
    if (!faces || !image || target === face) return;
    const saved = { ...faces, [face]: { image, calib, annotations, axes, aiCloud } };
    setFaces(saved);
    setFace(target);
    void withBusy(() => loadFace(saved[target]));
  };

  /**
   * Résultat de l'identification : recto et verso ouverts, repère X,Y posé automatiquement sur les deux
   * faces avec l'échelle du catalogue. Ébauche introuvable (found = false) : saisie manuelle de l'échelle.
   */
  const applyIdentification = (res: IdentifyResult, recto: File, verso: File) =>
    withBusy(async () => {
      setIdentifyOpen(false);
      const snap = (f: Face, file: File): FaceSnap => {
        const r = res.faces[f];
        const b = r.blank;
        const mm = r.scale?.mmPerPx;
        return {
          image: { ...r.image, fileName: file.name },
          calib: EMPTY_CALIBRATION,
          annotations: [],
          axes: res.found && mm && b?.dimensions.lengthMm ? { frame: b.frame, keyLengthMm: Math.round(b.dimensions.lengthMm * 10) / 10, stepMm: 1, mmPerPx: mm } : null,
        };
      };
      const both = { recto: snap('recto', recto), verso: snap('verso', verso) };
      setShowOriginal(false);
      setBrightness(0);
      setContrast(1);
      setSummary(EMPTY_SUMMARY);
      setFaces(both);
      setFace('recto');
      await loadFace(both.recto);
      const id = res.identification;
      const name = id.name ? `Clé ${id.brand ? id.brand + ' ' : ''}${id.name}` : 'Clé non identifiée';
      setInfo(`${name} — ${res.message}`);
      if (!res.found) {
        // Ébauche introuvable en API et en recherche DOM : l'utilisateur saisit l'échelle (appliquée aux deux faces).
        setLastAxesInput((prev) => ({ ...prev, keyLengthMm: null }));
        setAxesDialog(true);
      }
    });

  const exportBlank = () =>
    image &&
    withBusy(async () => {
      try {
        const scale = axes?.mmPerPx ?? (calib.diameter && validDiameter(calib.diameter, image.width, image.height) ? COIN_MM / calib.diameter : null);
        const b = await api.blank(image, scale);
        download(new Blob([JSON.stringify({ fichier: image.fileName, ...b }, null, 2)], { type: 'application/json' }), 'ebauche_cle.json');
        const d = b.dimensions;
        setInfo(
          d.lengthMm
            ? `Ébauche : ${d.lengthMm} × ${d.headWidthMm} mm (lame ${d.bladeLengthMm} × ${d.bladeWidthMm} mm).`
            : `Ébauche : ${d.lengthPx} px de long (aucune échelle).`,
        );
      } catch (e) {
        setInfo(errorText(e));
      }
    });

  const exportBlankPng = () =>
    image &&
    withBusy(async () => {
      try {
        const res = await fetch(api.blankPngUrl(image));
        if (!res.ok) throw new Error('Aucune clé détectée sur la photo.');
        download(await res.blob(), 'ebauche_cle.png');
        setInfo('Ébauche détourée enregistrée (PNG recadré, fond transparent).');
      } catch (e) {
        setInfo(errorText(e));
      }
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
      const next = calibFromCoin(res, calib);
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
      setInfo('Repères IA : analyse des cuvettes, alvéoles et perçages par Claude…');
      try {
        const res = await api.aiMarkers(image.id, axes?.frame, axes?.mmPerPx);
        const next = [...annotations, ...res.annotations];
        setAnnotations(next);
        setSelected(new Set());
        setAiCloud(res);
        const pts = res.points ?? [];
        const count = (t: string) => pts.filter((p) => p.type === t).length;
        const note = res.note ? ` ${res.note}` : '';
        setInfo(
          pts.length
            ? `Repères IA : ${count('cuvette')} cuvette(s), ${count('alveole')} alvéole(s), ${count('percage')} perçage(s) — nuage de points ` +
                `${res.mmPerPx ? 'en mm dans le cadre de l’échelle' : 'en px (pas d’échelle)'} ; positions à vérifier.${note}`
            : `Repères IA : aucune cuvette, alvéole ni perçage repéré.${note}`,
        );
        await runAnalyze(image, calib, next.length);
      } catch (e) {
        setInfo(errorText(e));
      }
    });

  const exportAiCloud = () => {
    if (!aiCloud?.points?.length) return setInfo('Lancez d’abord « Repères IA ».');
    const data = {
      fichier: image?.fileName,
      face: faces ? face : undefined,
      cadre: aiCloud.frame,
      mm_par_px: aiCloud.mmPerPx,
      unite: aiCloud.mmPerPx ? 'mm' : 'px',
      note_cadre: 'X : le long de la lame depuis l’origine (épaulement) ; Y : depuis l’axe X (dos de la lame), vers les entailles.',
      points: aiCloud.points,
    };
    download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), 'nuage_points_ia.json');
    setInfo('Nuage de points IA enregistré (JSON).');
  };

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
    setAiCloud(null);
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
      setAiCloud(null);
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
        // Recto / verso : la même dimension de clé calibre aussi l'autre face (sa propre longueur en pixels).
        if (faces) {
          const other: Face = face === 'recto' ? 'verso' : 'recto';
          const snap = faces[other];
          try {
            const f2 = snap.axes?.frame ?? (await api.keyFrame(snap.image));
            setFaces({ ...faces, [other]: { ...snap, axes: { frame: f2, keyLengthMm, stepMm, mmPerPx: keyLengthMm / f2.lengthPx } } });
          } catch {
            /* pas de clé détectée sur l'autre face : elle reste sans axes */
          }
        }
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
        setFaces(null);
        setAiCloud(null);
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
    if (e.key === 'Escape' && (axesDialog || settingsOpen || identifyOpen)) {
      setIdentifyOpen(false);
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

  const stopMode = () => {
    setMode('pan');
    setAnnotationStart(null);
    setInfo('Tracé terminé.');
  };

  const actions: Array<{ label: string; short: string; icon: ReactNode; onClick: () => unknown; primary?: boolean; always?: boolean }> = [
    { label: 'Ouvrir une photo', short: 'Ouvrir', icon: <AddPhotoAlternateIcon />, onClick: () => photoInput.current?.click(), primary: true, always: true },
    { label: 'Identifier (recto / verso)', short: 'Identifier', icon: <KeyIcon />, onClick: () => setIdentifyOpen(true), primary: true, always: true },
    { label: 'Détection auto', short: 'Pièce auto', icon: <CenterFocusStrongIcon />, onClick: autoCoin },
    { label: 'Calibration manuelle', short: 'Calibrer', icon: <StraightenIcon />, onClick: manual },
    { label: 'Réinitialiser calibration', short: 'Réinit.', icon: <RestartAltIcon />, onClick: resetCalibration },
    { label: 'Tracer repère', short: 'Repère', icon: <LinearScaleIcon />, onClick: startAnnotation, primary: true },
    { label: 'Repères IA', short: 'IA', icon: <AutoAwesomeIcon />, onClick: aiMarkers },
    { label: 'X,Y', short: 'X,Y', icon: <AddIcon />, onClick: openAxesDialog, primary: true },
    { label: 'Annuler repère', short: 'Annuler', icon: <UndoIcon />, onClick: undoAnnotation },
    { label: 'Effacer repères', short: 'Effacer', icon: <DeleteSweepIcon />, onClick: clearAnnotations },
    { label: 'Enregistrer image', short: 'Image', icon: <SaveIcon />, onClick: saveAnnotated },
    { label: 'Analyser', short: 'Analyser', icon: <AnalyticsIcon />, onClick: analyze },
    { label: 'Exporter rapport', short: 'Rapport', icon: <FileDownloadIcon />, onClick: exportReport },
  ];

  const menu: Array<{ title: string; items: DrawerItem[] }> = [
    {
      title: 'Session',
      items: [
        { label: 'Prendre une photo', icon: <CameraAltIcon />, onClick: () => cameraInput.current?.click() },
        { label: 'Identifier la clé (recto / verso)', icon: <KeyIcon />, onClick: () => setIdentifyOpen(true) },
        { label: 'Sauver session', icon: <SaveAltIcon />, onClick: saveSession, hint: 'Ctrl+S' },
        { label: 'Ouvrir session', icon: <FolderOpenIcon />, onClick: () => sessionInput.current?.click() },
        { label: 'Exporter clé détourée (PNG)', icon: <ContentCutIcon />, onClick: exportCutout },
        { label: 'Récupérer l’ébauche (JSON : dimensions, contour)', icon: <KeyIcon />, onClick: exportBlank },
        { label: 'Ébauche détourée recadrée (PNG)', icon: <KeyIcon />, onClick: exportBlankPng },
        { label: 'Exporter nuage de points IA (JSON)', icon: <AutoAwesomeIcon />, onClick: exportAiCloud },
      ],
    },
    {
      title: 'Affichage',
      items: [
        { label: 'Recentrer', icon: <FitScreenIcon />, onClick: () => fit(), hint: 'Origine' },
        { label: 'Rotation 90° droite', icon: <RotateRightIcon />, onClick: () => rotate(true) },
        { label: 'Rotation 90° gauche', icon: <RotateLeftIcon />, onClick: () => rotate(false) },
        { label: 'Réglages image', icon: <TuneIcon />, onClick: () => setSettingsOpen(true) },
        { label: 'Afficher original (sans réglages)', checked: showOriginal, onClick: () => setShowOriginal(!showOriginal) },
        { label: 'Afficher la clé détourée', checked: showCutout, onClick: () => setShowCutout(!showCutout) },
        { label: 'Masquer les résultats', checked: hideResults, onClick: () => setHideResults(!hideResults), hint: 'F8' },
        { label: 'Plein écran', checked: fullscreen, onClick: () => toggleFullscreen(), hint: 'F11' },
        { label: 'Rétablir les réglages image', icon: <ImageIcon />, onClick: resetImageSettings },
      ],
    },
    {
      title: 'Repères',
      items: [
        { label: 'Accrocher au contour de la clé', checked: snapToEdge, onClick: () => setSnapToEdge(!snapToEdge) },
        { label: 'Supprimer repère(s) sélectionné(s)', icon: <DeleteIcon />, onClick: deleteSelected },
        { label: 'Échelle automatique (pièce de 2 €)', icon: <CenterFocusStrongIcon />, onClick: () => image && withBusy(() => autoScale(image, calib, annotations.length)) },
        { label: 'Axes X,Y : échelle et dimension…', icon: <AddIcon />, onClick: openAxesDialog },
        { label: 'Déplacer l’origine des axes', icon: <OpenWithIcon />, onClick: moveAxesOrigin },
      ],
    },
  ];

  // Échelle des longueurs du tableau : axes X,Y (dimension de clé saisie) en priorité, sinon pièce de 2 €.
  const coinOk = !!image && calib.diameter !== null && validDiameter(calib.diameter, image.width, image.height);
  const umPerPx = axes ? axes.mmPerPx * 1000 : coinOk ? (COIN_MM / calib.diameter!) * 1000 : null;
  const scaleSource = axes
    ? `Échelle : axes X,Y (clé de ${axes.keyLengthMm} mm) — ${umPerPx!.toFixed(1)} µm/px, indicative.`
    : coinOk
      ? `Échelle : pièce de 2 € (${calib.method}) — ${umPerPx!.toFixed(1)} µm/px, indicative.`
      : 'Aucune échelle : calibrez la pièce de 2 € ou ajoutez les axes X,Y pour obtenir les longueurs en µm.';

  const summaryColor = summary.level === 'alert' ? 'error' : summary.level === 'ok' ? 'success' : 'default';

  return (
    <Box sx={{ height: '100dvh', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}>
      <AppBar position="static" elevation={1}>
        <Toolbar variant="dense" sx={{ gap: 1 }}>
          <IconButton edge="start" color="inherit" aria-label="Menu" onClick={() => setDrawerOpen(true)}>
            <MenuIcon />
          </IconButton>
          <Typography variant="h6" noWrap sx={{ flex: 1, fontSize: { xs: 16, sm: 20 }, fontWeight: 700, letterSpacing: 0.5 }}>
            {mobile ? 'Maison Bouvet' : 'MAISON BOUVET — ANALYSE PHOTO'}
          </Typography>
          <Tooltip title="Prendre une photo">
            <IconButton color="inherit" onClick={() => cameraInput.current?.click()}>
              <CameraAltIcon />
            </IconButton>
          </Tooltip>
          <Tooltip title="Recentrer">
            <span>
              <IconButton color="inherit" onClick={() => fit()} disabled={!image}>
                <FitScreenIcon />
              </IconButton>
            </span>
          </Tooltip>
        </Toolbar>
        {busy && <LinearProgress color="secondary" />}
      </AppBar>

      {/* Actions : rangées sur ordinateur, bande défilante sur smartphone. */}
      <Box
        component="nav"
        sx={{
          display: 'flex',
          gap: 1,
          px: 1,
          py: 1,
          flexWrap: { xs: 'nowrap', md: 'wrap' },
          overflowX: { xs: 'auto', md: 'visible' },
          scrollbarWidth: 'none',
          bgcolor: 'background.paper',
          borderBottom: 1,
          borderColor: 'divider',
        }}
      >
        {actions.map((a) => (
          <Button
            key={a.label}
            size="small"
            variant={a.primary ? 'contained' : 'outlined'}
            startIcon={a.icon}
            onClick={() => void a.onClick()}
            disabled={(busy || !image) && !a.always}
            sx={{ flexShrink: 0, whiteSpace: 'nowrap', textTransform: 'none', borderRadius: 5 }}
          >
            {mobile ? a.short : a.label}
          </Button>
        ))}
      </Box>

      <Box sx={{ px: 1, pt: 1, display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
        <Chip size="small" color={summaryColor} variant={summary.level === 'none' ? 'outlined' : 'filled'} label={summary.text} sx={{ maxWidth: '100%' }} />
        {faces && (
          <ToggleButtonGroup size="small" exclusive value={face} onChange={(_, v) => v && switchFace(v)} disabled={busy}>
            <ToggleButton value="recto" sx={{ py: 0.25, px: 1.5 }}>
              Recto
            </ToggleButton>
            <ToggleButton value="verso" sx={{ py: 0.25, px: 1.5 }}>
              Verso
            </ToggleButton>
          </ToggleButtonGroup>
        )}
        {mode !== 'pan' && (
          <Chip size="small" color="warning" label={mode === 'manual' ? 'Calibration' : mode === 'origin' ? 'Origine des axes' : 'Tracé des repères'} onDelete={stopMode} />
        )}
      </Box>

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
        aiPoints={aiCloud?.points}
        aiAxis={aiCloud?.frame?.u ?? axes?.frame.u ?? null}
        onImageClick={onImageClick}
        compact={mobile}
      />

      <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, py: 0.5, minHeight: 28 }}>
        {info}
      </Typography>

      {!hideResults && (
        <Paper square elevation={2} sx={{ display: 'flex', flexDirection: 'column', maxHeight: { xs: '32dvh', md: 300 } }}>
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="fullWidth" sx={{ minHeight: 40, '& .MuiTab-root': { minHeight: 40 } }}>
            <Tab label="Rapport" />
            <Tab label={`Repères (${annotations.length})`} />
          </Tabs>
          <Box sx={{ overflow: 'auto', flex: 1 }}>
            {tab === 0 ? (
              <Box component="pre" sx={{ m: 0, p: 1.5, fontFamily: 'Consolas, "Roboto Mono", monospace', fontSize: { xs: 11, sm: 13 }, whiteSpace: 'pre-wrap' }}>
                {results}
              </Box>
            ) : (
              <MeasureTable annotations={annotations} selected={selected} onSelect={setSelected} umPerPx={umPerPx} scaleSource={scaleSource} />
            )}
          </Box>
        </Paper>
      )}

      <Drawer anchor="left" open={drawerOpen} onClose={() => setDrawerOpen(false)}>
        <Box sx={{ width: 300 }} role="presentation">
          {menu.map((group) => (
            <List key={group.title} dense subheader={<ListSubheader>{group.title}</ListSubheader>}>
              {group.items.map((item) => (
                <ListItemButton
                  key={item.label}
                  disabled={!image && group.title !== 'Session'}
                  onClick={() => {
                    setDrawerOpen(false);
                    void item.onClick();
                  }}
                >
                  <ListItemIcon sx={{ minWidth: 40 }}>
                    {item.checked !== undefined ? <Checkbox edge="start" size="small" checked={item.checked} tabIndex={-1} disableRipple sx={{ p: 0 }} /> : item.icon}
                  </ListItemIcon>
                  <ListItemText primary={item.label} secondary={!mobile ? item.hint : undefined} />
                </ListItemButton>
              ))}
            </List>
          ))}
        </Box>
      </Drawer>

      {identifyOpen && <IdentifyDialog onClose={() => setIdentifyOpen(false)} onApply={(res, recto, verso) => void applyIdentification(res, recto, verso)} />}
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
        ref={cameraInput}
        type="file"
        hidden
        accept="image/*"
        capture="environment"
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
    </Box>
  );
}

type Face = 'recto' | 'verso';

interface FaceSnap {
  image: LoadedImage;
  calib: Calibration;
  annotations: Annotation[];
  axes: Axes | null;
  aiCloud?: AiMarkersResult | null;
}

interface DrawerItem {
  label: string;
  onClick: () => unknown;
  icon?: ReactNode;
  checked?: boolean;
  hint?: string;
}
