import { type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppBar,
  Box,
  Button,
  ButtonGroup,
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
  SwipeableDrawer,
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
import CameraAltIcon from '@mui/icons-material/CameraAlt';
import ContentCutIcon from '@mui/icons-material/ContentCut';
import DeleteIcon from '@mui/icons-material/Delete';
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep';
import FitScreenIcon from '@mui/icons-material/FitScreen';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import ImageIcon from '@mui/icons-material/Image';
import KeyIcon from '@mui/icons-material/Key';
import LinearScaleIcon from '@mui/icons-material/LinearScale';
import PaletteIcon from '@mui/icons-material/Palette';
import MenuIcon from '@mui/icons-material/Menu';
import OpenWithIcon from '@mui/icons-material/OpenWith';
import RotateLeftIcon from '@mui/icons-material/RotateLeft';
import RotateRightIcon from '@mui/icons-material/RotateRight';
import SaveIcon from '@mui/icons-material/Save';
import SaveAltIcon from '@mui/icons-material/SaveAlt';
import TuneIcon from '@mui/icons-material/Tune';
import ComputerIcon from '@mui/icons-material/Computer';
import HistoryIcon from '@mui/icons-material/History';
import * as api from './lib/api';
import { placed, toScreen, alongY, bottomOnXAxis, buteeHeightPx, buteeMarker, dist, extendAlongY, fitPlaced, markersFromGaps, placeOf, yDir, type Guide } from './lib/geometry';
import { buildSession, download, readSession, renderAnnotated } from './lib/files';
import { shrinkPhoto } from './lib/photo';
import { composeCutout, cutoutPng } from './lib/cutout';
import { depthMm } from './lib/depth';
import { adjustImage } from './lib/adjust';
import { viewStore } from './lib/viewStore';
import { Viewer } from './components/Viewer';
import { ImageSettings } from './components/ImageSettings';
import { MeasureTable } from './components/MeasureTable';
import { FaceCompareCard } from './components/FaceCompareCard';
import { compareFaces } from './lib/compare';
import { PaletteDialog } from './components/PaletteDialog';
import { AxesDialog } from './components/AxesDialog';
import { ScaleNudge } from './components/ScaleNudge';
import { IdentifyDialog } from './components/IdentifyDialog';
import { CatalogDialog } from './components/CatalogDialog';
import { AntiOcrShield } from './components/AntiOcr';
import { KeyScanner } from './components/KeyScanner';
import { ScanLog } from './components/ScanLog';
import { ModelDashboard } from './components/ModelDashboard';
import InsightsIcon from '@mui/icons-material/Insights';
import { DepthsDialog } from './components/DepthsDialog';
import { MobileBar } from './components/MobileBar';
import {
  EMPTY_CALIBRATION,
  type Annotation,
  type Axes,
  type Palette,
  type Calibration,
  type IdentifyResult,
  type KeyFrame,
  type LoadedImage,
  type Mode,
  type Point,
} from './types';

const INITIAL_INFO = 'Ouvrez une photo. Molette : zoom ; glisser : déplacer ; double-clic : ajuster.';
const INITIAL_RESULTS = 'Contrôle de qualité photographique uniquement. Aucun code de taillage n’est calculé.';
const NO_GUIDES = { dent: null as number | null, plat: null as number | null };
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function App() {
  const [image, setImage] = useState<LoadedImage | null>(null);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [calib, setCalib] = useState<Calibration>(EMPTY_CALIBRATION);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  /** Écart réel saisi par l'utilisateur entre chaque repère et le précédent (le premier : la butée), en mm ; null = non saisi. */
  const [markerMm, setMarkerMm] = useState<Array<number | null>>([]);
  /** Hauteur réelle de la butée saisie (masquée, chiffrée × facteur Y) : fixe l'échelle de l'axe Y. */
  const [buteeReal, setButeeReal] = useState<number | null>(null);
  const [mode, setMode] = useState<Mode>('pan');
  const [annotationStart, setAnnotationStart] = useState<Point | null>(null);
  const [brightness, setBrightness] = useState(0);
  const [contrast, setContrast] = useState(1);
  const [showOriginal, setShowOriginal] = useState(false);
  const [hideResults, setHideResults] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [info, setInfo] = useState(INITIAL_INFO);
  const [results, setResults] = useState(INITIAL_RESULTS);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [showCutout, setShowCutout] = useState(false);
  const [cutout, setCutout] = useState<ImageBitmap | null>(null);
  // Repères « dent la plus haute » / « côté plat » posés À LA MAIN : hauteurs (px) le long de l'axe Y depuis l'origine.
  const [guideY, setGuideY] = useState<{ dent: number | null; plat: number | null }>(NO_GUIDES);
  // Autre face (recto / verso) affichée en même temps, même zoom.
  const [otherBitmap, setOtherBitmap] = useState<ImageBitmap | null>(null);
  const [axes, setAxes] = useState<Axes | null>(null);
  const [axesDialog, setAxesDialog] = useState(false);
  // Palette couleur (clé / ombre / fond) et suppression de l'ombre (booléen).
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [palette, setPalette] = useState<Palette | null>(null);
  const [paletteBusy, setPaletteBusy] = useState(false);
  const [paletteError, setPaletteError] = useState<string | null>(null);
  // Longueur de lame du catalogue (cran de butée → pointe), proposée pour l'échelle.
  const [bladeLengthMm, setBladeLengthMm] = useState<number | null>(null);
  // Échelle posée par l'utilisateur (cran de butée → pointe), en attente de la longueur de lame saisie.
  const [scaleFrame, setScaleFrame] = useState<KeyFrame | null>(null);
  // Pas de profondeur du fabricant (catalogue ou saisi).
  const [depthStep, setDepthStep] = useState<{ mm: number | null; fromCatalog: boolean }>({ mm: null, fromCatalog: false });
  const [identifyOpen, setIdentifyOpen] = useState(false);
  // Catalogues d'ébauches (extension navigateur) : référence / marque lues à l'identification.
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [lastRef, setLastRef] = useState<{ reference?: string; brand?: string }>({});
  /** Tolérance (mm) de la comparaison des profondeurs recto / verso. */
  const [faceTolMm, setFaceTolMm] = useState(0.1);
  // Recto / verso : chaque face garde sa photo, sa calibration, ses repères et ses axes X,Y.
  const [faces, setFaces] = useState<Record<Face, FaceSnap> | null>(null);
  const [face, setFace] = useState<Face>('recto');
  const [lastAxesInput, setLastAxesInput] = useState<{ keyLengthMm: number | null; stepMm: number }>({ keyLengthMm: null, stepMm: 1 });
  /** Écarts entre repères saisis dans la fenêtre des axes (butée → 1, 1 → 2, …), en mm. */
  const [lastGaps, setLastGaps] = useState<number[]>([]);
  /**
   * Facteurs des mesures : racines réelles de a·t² + b·t + c = 0 (défaut 1, 8, 5 : −4 ± √11) ;
   * première racine → axe X (position X, écart), seconde → axe Y (profondeur, longueur). Valeurs absolues.
   */
  // Facteurs par jeton (photo affichée et autre face), résolus par le serveur.
  const [factorsByToken, setFactorsByToken] = useState<Record<string, { x: number; y: number }>>({});
  const [busy, setBusy] = useState(false);
  const canvasSize = useRef({ w: 0, h: 0 });
  const photoInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Scanner de clé intégré (caméra de l'app) et feuilles du bas sur smartphone (outils, résultats).
  const [scanner, setScanner] = useState(false);
  const [sheet, setSheet] = useState<'outils' | 'resultats' | null>(null);
  const [scanLogOpen, setScanLogOpen] = useState(false);
  const [depthsOpen, setDepthsOpen] = useState(false);
  const [dashboardOpen, setDashboardOpen] = useState(false);
  const [tab, setTab] = useState(0);
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('md'));
  const sessionInput = useRef<HTMLInputElement>(null);

  // Chargement de la photo affichée (source de vérité : l'API, déjà orientée EXIF).
  useEffect(() => {
    if (!image) return setBitmap(null);
    let cancelled = false;
    api.fetchImage(api.imageUrl(image))
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('Photo indisponible'))))
      .then((b) => createImageBitmap(b))
      .then((bmp) => !cancelled && setBitmap(bmp))
      .catch((e) => !cancelled && setInfo(errorText(e)));
    return () => {
      cancelled = true;
    };
  }, [image?.id, image?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  // Repères toujours parallèles à l'axe Y et posés sur l'axe X (bas de la tête de la clé, pas sur l'ombre) :
  // recalés quand l'axe change.
  const f0 = axes?.frame;
  const yKey = f0 ? [f0.n[0], f0.n[1], f0.origin[0], f0.origin[1], f0.yMin].map((v) => v.toFixed(4)).join(',') : '';
  useEffect(() => {
    if (!axes) return;
    setAnnotations((prev) => (prev.length ? prev.map((a) => bottomOnXAxis(a, axes.frame)) : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [yKey]);
  // Repères « dent la plus haute » / « côté plat » posés à la main : lignes parallèles à l'axe X,
  // de l'origine (X = 0) à la pointe (X = xMax), à la hauteur (px le long de Y) cliquée par l'utilisateur.
  const guides = useMemo(() => {
    if (!axes || (guideY.dent == null && guideY.plat == null)) return null;
    const f = axes.frame;
    const lu = Math.hypot(f.u[0], f.u[1]) || 1;
    const u: Point = [f.u[0] / lu, f.u[1] / lu];
    const n = yDir(f);
    const at = (y: number): [Point, Point] => {
      const x0 = Math.max(f.xMin, 0);
      const x1 = f.xMax;
      return [
        [f.origin[0] + x0 * u[0] + y * n[0], f.origin[1] + x0 * u[1] + y * n[1]],
        [f.origin[0] + x1 * u[0] + y * n[0], f.origin[1] + x1 * u[1] + y * n[1]],
      ];
    };
    const mmY = axes.unit === 'mm' ? axes.mmPerPxY ?? axes.mmPerPx : null;
    const fmt = (px: number) => (mmY && mmY > 0 ? `${(Math.round(px * mmY * 100) / 100).toFixed(2)} mm` : `${Math.round(px)} px`);
    const out: Guide[] = [];
    if (guideY.dent != null && guideY.plat != null)
      out.push({ seg: at(guideY.dent), label: `Dent la plus haute · ${fmt(guideY.dent - guideY.plat)}` });
    if (guideY.plat != null) out.push({ seg: at(guideY.plat), label: 'Côté plat · 0' });
    return out;
  }, [axes, guideY]);

  // Distances mesurées sur la photo (px) à partir des éléments posés à la main :
  // X = cran de butée → pointe (axes), Y = côté plat → dent la plus haute (repères posés).
  const measuredPx = useMemo(() => {
    if (!axes) return null;
    return {
      longueurPx: axes.frame.lengthPx,
      largeurPx: guideY.dent != null && guideY.plat != null ? Math.abs(guideY.dent - guideY.plat) : null,
    };
  }, [axes, guideY]);

  /**
   * Profondeur de chaque repère en mm : hauteur du CÔTÉ PLAT posé à la main jusqu'au point le plus bas du
   * repère (le long de Y), selon l'échelle donnée par l'utilisateur, arrondie au dixième de mm.
   * null sans échelle en mm ou tant que le repère « Côté plat » n'est pas posé.
   */
  const markerDepths = useMemo(() => {
    if (!axes || axes.unit === 'px' || guideY.plat == null) return null;
    const mmPerPxY = axes.mmPerPxY ?? axes.mmPerPx;
    const flatMm = guideY.plat * mmPerPxY;
    return annotations.map((a) => {
      const h = depthMm(a, axes);
      return h === null ? null : Math.round(Math.max(0, h - flatMm) * 10) / 10;
    });
  }, [axes, guideY.plat, annotations]);

  /**
   * Distance réelle saisie dans le résultat des repères : X = butée → pointe, Y = côté plat → dent la plus haute.
   * Seule l'échelle de l'axe saisi change (mm/px) ; aucun point n'est déplacé.
   */
  const setRealDim = (axis: 'x' | 'y', mm: number) => {
    if (!image || !axes) return setInfo('Échelle impossible : posez d’abord les axes X,Y (cran de butée → pointe).');
    const px = axis === 'x' ? axes.frame.lengthPx : measuredPx?.largeurPx ?? null;
    if (!px) return setInfo(axis === 'x' ? 'Cran de butée → pointe non posé.' : 'Repères « côté plat » et « dent la plus haute » non posés.');
    const k = mm / px;
    const isMm = axes.unit === 'mm';
    const mmPerPx = axis === 'x' ? k : isMm ? axes.mmPerPx : k;
    const mmPerPxY = axis === 'y' ? k : isMm ? (axes.mmPerPxY ?? axes.mmPerPx) : k;
    setAxes({
      ...axes,
      unit: 'mm',
      mmPerPx,
      mmPerPxY,
      keyLengthMm: Math.round(axes.frame.lengthPx * mmPerPx * 1000) / 1000,
      stepMm: 1,
      pose: null,
      fromMarkers: undefined,
    });
    setInfo(`Échelle ${axis === 'x' ? 'X (butée → pointe)' : 'Y (côté plat → dent la plus haute)'} posée à la main : ${mm.toLocaleString('fr-FR')} mm.`);
  };


  // Clé détourée (fond transparent), chargée à la demande : détourage IA exécuté dans le navigateur.
  useEffect(() => {
    setCutout(null);
    if (!image || !showCutout || !bitmap) return;
    let cancelled = false;
    setInfo('Détourage de la clé (IA dans le navigateur, premier usage : téléchargement du modèle)…');
    composeCutout(bitmap)
      .then((bmp) => {
        if (cancelled) return;
        setCutout(bmp);
        setInfo('Clé détourée : arrière-plan retiré par l’IA (@imgly/background-removal), sans envoyer la photo au serveur.');
      })
      .catch((e) => !cancelled && setInfo(errorText(e)));
    return () => {
      cancelled = true;
    };
  }, [image?.id, image?.version, showCutout, bitmap]); // eslint-disable-line react-hooks/exhaustive-deps

  // Jetons chiffrés (JWE) des photos ouvertes → facteurs X / Y, déchiffrés par le serveur.
  const tokens = [image?.factorsToken, ...(faces ? [faces.recto.image.factorsToken, faces.verso.image.factorsToken] : [])].filter((t): t is string => !!t);
  useEffect(() => {
    for (const t of tokens) {
      if (factorsByToken[t]) continue;
      api.resolveFactors(t)
        .then((f) => setFactorsByToken((prev) => ({ ...prev, [t]: f })))
        .catch((e) => setInfo(`Facteurs X / Y indisponibles : ${errorText(e)}`));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokens.join('|')]);

  // Autre face : photo (ou clé détourée) chargée pour l'affichage simultané recto / verso.
  const otherFace: Face = face === 'recto' ? 'verso' : 'recto';
  const otherSnap = faces ? faces[otherFace] : null;
  useEffect(() => {
    setOtherBitmap(null);
    if (!otherSnap) return;
    let cancelled = false;
    api.fetchImage(api.imageUrl(otherSnap.image))
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('Autre face indisponible'))))
      .then((b) => createImageBitmap(b))
      .then((photo) => (showCutout ? composeCutout(photo).finally(() => photo.close()) : photo))
      .then((bmp) => !cancelled && setOtherBitmap(bmp))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [otherSnap?.image.id, otherSnap?.image.version, showCutout]); // eslint-disable-line react-hooks/exhaustive-deps

  // Réglages visuels appliqués à l'affichage seulement : pixel × contraste + luminosité.
  const b = useDeferredValue(brightness);
  const c = useDeferredValue(contrast);
  const source = useMemo<CanvasImageSource | null>(() => {
    if (showCutout && cutout) return cutout;
    if (!bitmap || showOriginal || (b === 0 && c === 1)) return bitmap;
    // Une seule passe par le filtre du canvas (plus de boucle JavaScript sur chaque pixel).
    return adjustImage(bitmap, b, c);
  }, [bitmap, showOriginal, b, c, showCutout, cutout]);

  /** Vue qui montre toute la photo (complète, avec son placement : dents au nord, échelle liée à l'autre face). */
  const fit = (img: LoadedImage | null = image) => {
    if (img) viewStore.set(fitPlaced(img, canvasSize.current.w, canvasSize.current.h));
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

  /** Ouvrir UNE photo de la clé depuis l'ordinateur (placée automatiquement : tête à gauche, dents en haut). */
  const openPhotos = () => photoInput.current?.click();

  /**
   * Envoi de la photo, sans AUCUN traitement automatique : pas de détection de la clé, pas de placement,
   * pas de détourage forcé. La photo est affichée telle quelle, centrée ; tout se pose ensuite à la main.
   */
  const openPhoto = (file: File) =>
    withBusy(async () => {
      let uploaded: LoadedImage;
      try {
        // Photo réduite et recompressée dans le navigateur avant l'envoi (souvent ×5 à ×10 plus légère).
        uploaded = { ...(await api.uploadImage(await shrinkPhoto(file), file.name)), fileName: file.name };
      } catch (e) {
        alert(errorText(e) || 'Image illisible');
        return;
      }
      setShowOriginal(false);
      setShowCutout(false);
      setBrightness(0);
      setContrast(1);
      setImage(uploaded);
      setCalib(EMPTY_CALIBRATION);
      setAnnotations([]);
      setMarkerMm([]);
      setSelected(new Set());
      setMode('pan');
      setAnnotationStart(null);
      setResults('');
      setAxes(null);
      setScaleFrame(null);
      setGuideY(NO_GUIDES);
      setFaces(null);
      fit(uploaded);
      setInfo(
        `${file.name} — photo ouverte. Posez les éléments à la main : « X,Y » (cran de butée → pointe), « Butée », « Pointe », « Dent la plus haute », « Côté plat », puis « Échelle (mm) » pour les mesures.`,
      );
    });

  /** Photo prise par le scanner : une seule photo de la clé, analysée seule. */
  const onScan = (file: File) => {
    setScanner(false);
    void openPhoto(file);
  };
  /** Le scanner propose l'appareil photo du système quand la caméra intégrée est indisponible. */
  const scanFallback = () => {
    setScanner(false);
    cameraInput.current?.click();
  };

  /** Charge une face (photo + calibration + repères + axes) dans la visionneuse. */
  const loadFace = async (snap: FaceSnap, keepView = false) => {
    setImage(snap.image);
    setCalib(snap.calib);
    setAnnotations(snap.annotations);
    setMarkerMm(snap.markerMm ?? []);
    setAxes(snap.axes);
    setGuideY(snap.guideY ?? NO_GUIDES);
    setSelected(new Set());
    setMode('pan');
    setAnnotationStart(null);
    // Recto et verso à la même échelle : le zoom reste fixe quand on change de face.
    if (!keepView) fit(snap.image);
  };

  /** Bascule recto ↔ verso en conservant l'état de la face quittée. */
  const switchFace = (target: Face) => {
    if (!faces || !image || target === face) return;
    const saved = { ...faces, [face]: { image, calib, annotations, axes, markerMm, guideY } };
    setFaces(saved);
    setFace(target);
    void withBusy(() => loadFace(saved[target], true));
  };

  /**
   * Résultat de l'identification : recto et verso ouverts, sans aucun placement automatique.
   * Les axes, la butée, la pointe et les repères se posent à la main sur chaque face ;
   * les cotes du catalogue (si trouvées) pré-remplissent la fenêtre « Échelle (mm) ».
   */
  const applyIdentification = (res: IdentifyResult, recto: File, verso: File) =>
    withBusy(async () => {
      setIdentifyOpen(false);
      const snap = (f: Face, file: File): FaceSnap => ({
        image: { ...res.faces[f].image, fileName: file.name },
        calib: EMPTY_CALIBRATION,
        annotations: [],
        axes: null,
        guideY: NO_GUIDES,
      });
      const both = { recto: snap('recto', recto), verso: snap('verso', verso) };
      setShowOriginal(false);
      setShowCutout(false);
      setBrightness(0);
      setContrast(1);
      setFaces(both);
      setFace('recto');
      await loadFace(both.recto);
      const step = res.catalog?.dimensions.depthStepMm ?? null;
      setDepthStep({ mm: step, fromCatalog: !!step });
      setBladeLengthMm(res.catalog?.dimensions.bladeLengthMm ?? null);
      const id = res.identification;
      setLastRef({ reference: res.catalog?.reference ?? id.references[0], brand: id.brand ?? id.fabricants[0] });
      const name = id.name ? `Clé ${id.brand ? id.brand + ' ' : ''}${id.name}` : 'Clé non identifiée';
      setInfo(
        `${name} — ${res.message}. Posez les éléments à la main sur chaque face : « X,Y » (cran de butée → pointe), « Butée », « Pointe », « Dent la plus haute », « Côté plat », puis « Échelle (mm) »${res.catalog?.dimensions.bladeLengthMm ? ` (longueur de lame du catalogue : ${res.catalog.dimensions.bladeLengthMm.toLocaleString('fr-FR')} mm)` : ''}.`,
      );
    });

  // Avis sur le retrait de l'ombre : enregistré dans cleservia, il corrige le perceptron d'ombre pour les photos suivantes.
  const sendShadowFeedback = (verdict: 'ok' | 'ombre' | 'rogne') =>
    image &&
    withBusy(async () => {
      try {
        const r = await api.shadowFeedback(image, verdict);
        const what = verdict === 'ok' ? 'confirmée' : verdict === 'ombre' ? 'ombre restée : la coupe sera plus franche' : 'clé rognée : la coupe sera plus prudente';
        setInfo(`Avis enregistré (${what}) — modèle d’ombre : ${r.updates} mises à jour, base ${r.backend}.`);
      } catch (e) {
        setInfo(`Avis non enregistré : ${errorText(e)}`);
      }
    });

  const startAnnotation = () => {
    if (!image) return;
    setMode('annotate');
    setAnnotationStart(null);
    setInfo(
      mobile
        ? 'Repère : appuyez sur le premier point, puis sur le second (la loupe grossit sous votre doigt ; glissez pour viser).'
        : 'Repère : cliquez sur le premier point puis sur le second. Deux clics, sans glisser. Échap pour terminer.',
    );
  };

  const clearAnnotations = () => {
    if (!annotations.length && !annotationStart) return;
    if (!confirm('Effacer tous les repères visuels ?')) return;
    setAnnotations([]);
    setMarkerMm([]);
    setSelected(new Set());
    setAnnotationStart(null);
    setMode('pan');
  };

  const deleteSelected = () => {
    if (!selected.size) return;
    setAnnotations(annotations.filter((_, i) => !selected.has(i)));
    setMarkerMm(annotations.map((_, i) => markerMm[i] ?? null).filter((_, i) => !selected.has(i)));
    setSelected(new Set());
  };

  const onImageClick = (pt: Point, inside: boolean) => {
    if (!image) return;
    if (!inside) return setInfo('Cliquez directement sur la clé, dans la zone de la photo.');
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
    if (mode === 'scale') {
      // Axes X,Y posés À LA MAIN : premier appui = cran de butée, second = pointe. Aucun accrochage automatique.
      if (!annotationStart) {
        setAnnotationStart(pt);
        setInfo('Cran de butée placé. Appuyez maintenant sur la pointe de la clé.');
        return;
      }
      const head = annotationStart;
      const len = dist(head, pt);
      if (len < 5) {
        setAnnotationStart(null);
        setMode('pan');
        return setInfo('Points trop proches : les axes X,Y ne sont pas posés.');
      }
      const u: Point = [(pt[0] - head[0]) / len, (pt[1] - head[1]) / len];
      // Axe Y perpendiculaire, orienté vers le HAUT de l'écran (côté des dents), quel que soit l'affichage.
      const v = placed(viewStore.get(), placeOf(image));
      const up = (n: Point) => toScreen(v, [head[0] + n[0] * 50, head[1] + n[1] * 50])[1];
      const c1: Point = [-u[1], u[0]];
      const n = up(c1) <= up([u[1], -u[0]]) ? c1 : [u[1], -u[0]];
      const frame: KeyFrame = { origin: head, u, n, xMin: 0, xMax: len, yMin: 0, yMax: Math.max(len * 0.3, 40), lengthPx: len, headBottom: null };
      setAnnotationStart(null);
      setMode('pan');
      setScaleFrame(frame);
      setGuideY(NO_GUIDES);
      setAxes({ frame, keyLengthMm: Math.round(len), stepMm: 10, mmPerPx: 1, unit: 'px', pose: null });
      setAxesDialog(true);
      setInfo(
        `Axes X,Y posés : cran de butée → pointe = ${len.toFixed(1)} px. Saisissez la longueur réelle (mm) pour l’échelle, ou fermez la fenêtre pour rester en pixels.`,
      );
      return;
    }
    if (mode === 'butee' && axes) {
      // Repère « 0 · Butée » posé À LA MAIN : du bas (axe X) au point cliqué au cran de butée.
      const f = axes.frame;
      const n = yDir(f);
      const h = (pt[0] - f.origin[0]) * n[0] + (pt[1] - f.origin[1]) * n[1] - f.yMin;
      if (h < 1) return setInfo('Cliquez plus haut : le repère Butée va de l’axe X au point posé.');
      setAxes({ ...axes, buteeHeightPx: h });
      setMode('pan');
      setInfo(`Repère « 0 · Butée » posé à la main : ${h.toFixed(1)} px au-dessus de l’axe X.`);
      return;
    }
    if (mode === 'pointe' && axes) {
      // Pointe posée À LA MAIN : fin de l'axe X (projection du clic sur l'axe X depuis l'origine).
      const f = axes.frame;
      const lu = Math.hypot(f.u[0], f.u[1]) || 1;
      const u: Point = [f.u[0] / lu, f.u[1] / lu];
      const x = (pt[0] - f.origin[0]) * u[0] + (pt[1] - f.origin[1]) * u[1];
      if (x <= 1) return setInfo('Cliquez au-delà de l’origine : la pointe fixe la fin de l’axe X.');
      const frame = { ...f, xMax: x, lengthPx: x };
      setAxes({
        ...axes,
        frame,
        keyLengthMm: axes.unit === 'mm' ? Math.round(x * axes.mmPerPx * 100) / 100 : Math.round(x),
      });
      setMode('pan');
      setInfo(`Pointe posée à la main : axe X de ${x.toFixed(1)} px.`);
      return;
    }
    if ((mode === 'dent' || mode === 'plat') && axes) {
      // Repères « dent la plus haute » / « côté plat » posés À LA MAIN : hauteur du clic le long de l'axe Y.
      const f = axes.frame;
      const n = yDir(f);
      const y = (pt[0] - f.origin[0]) * n[0] + (pt[1] - f.origin[1]) * n[1];
      const dent = mode === 'dent';
      setGuideY((g) => (dent ? { ...g, dent: y } : { ...g, plat: y }));
      setMode('pan');
      setInfo(`Repère « ${dent ? 'Dent la plus haute' : 'Côté plat · 0'} » posé à la main.`);
      return;
    }
    if (mode === 'annotate') {
      if (!annotationStart) {
        setAnnotationStart(pt);
        setInfo('Premier point jaune placé. Cliquez sur le second point du repère.');
      } else {
        // Repère toujours parallèle à l'axe Y : le second point est projeté sur l'axe passant par le premier.
        const next: Annotation[] = [...annotations, alongY(annotationStart, pt, yDir(axes?.frame))];
        setAnnotations(next);
        setAnnotationStart(null);
        setMode('pan');
        setInfo(`Repère n°${next.length} ajouté. Les repères sont des annotations visuelles sans dimension de taillage.`);
      }
      return;
    }
  };

  const rotate = (clockwise: boolean) => {
    if (!image) return;
    const pl = placeOf(image);
    const img = { ...image, place: { ...pl, angle: pl.angle + (clockwise ? Math.PI / 2 : -Math.PI / 2) } };
    setImage(img);
    fit(img);
    setInfo('Affichage tourné de 90°. Photo, repères et axes inchangés.');
  };

  const saveAnnotated = () =>
    image &&
    bitmap &&
    withBusy(async () => {
      try {
        download(
          await renderAnnotated(
            bitmap,
            image.width,
            image.height,
            annotations,
            markerDepths,
            // Échelle donnée par l'utilisateur : conversion px → mm adaptée à la photo (X le long de la lame, Y = profondeur).
            axes?.unit === 'mm' && axes.mmPerPx > 0 ? { mmPerPx: axes.mmPerPx, mmPerPxY: axes.mmPerPxY } : null,
          ),
          'photo_annotee.png',
        );
        setInfo('Image annotée enregistrée.');
      } catch (e) {
        alert(errorText(e));
      }
    });

  const applyAxes = (keyLengthEnc: number, stepMm: number, gapsEnc: number[] = []) =>
    image &&
    withBusy(async () => {
      setAxesDialog(false);
      // Échelle saisie chiffrée (× facteur X) : déchiffrée avant usage.
      const keyLengthMm = keyLengthEnc / factor.x;
      const gapsMm = gapsEnc.map((g) => g / factor.x);
      setLastAxesInput({ keyLengthMm, stepMm });
      setLastGaps(gapsMm);
      setButeeReal(null);
      // Axes posés à la main (cran de butée → pointe) s'ils viennent d'être placés, sinon axes existants.
      const frame = scaleFrame ?? axes?.frame ?? null;
      if (!frame) {
        setInfo('Posez d’abord les axes X,Y : cliquez sur le cran de butée, puis sur la pointe de la clé.');
        return;
      }
      setScaleFrame(null);
      const mmPerPx = keyLengthMm / frame.lengthPx;
      setAxes((a) => (a ? { ...a, frame, keyLengthMm, stepMm, mmPerPx, unit: 'mm', pose: null } : { frame, keyLengthMm, stepMm, mmPerPx, unit: 'mm', pose: null }));
      // Repères créés à partir des écarts saisis (butée → 1, 1 → 2, …), parallèles à Y.
      if (gapsMm.length) {
        setAnnotations(markersFromGaps(frame, mmPerPx, gapsMm));
        setMarkerMm([]);
        setSelected(new Set());
        setTab(1);
      }
      setInfo(
        `Échelle posée : ${keyLengthEnc.toLocaleString('fr-FR')} saisis = ${frame.lengthPx.toFixed(1)} px ; graduations tous les ${stepMm.toLocaleString('fr-FR')} mm.`,
      );
    });

  const openPalette = async () => {
    if (!image) return;
    setPaletteOpen(true);
    setPaletteBusy(true);
    setPaletteError(null);
    try {
      setPalette(await api.palette(image));
    } catch (e) {
      setPaletteError(errorText(e));
    } finally {
      setPaletteBusy(false);
    }
  };

  /** Hauteur (px) du repère Butée : modifiée par l'utilisateur, sinon hauteur de la clé au cran de butée. */
  const buteeHeight = (a: Axes) => a.buteeHeightPx ?? buteeHeightPx(a.frame, a.mmPerPx);

  /** Allonge (+1) ou raccourcit (−1) le repère Butée de 2 % ; l'échelle Y suit si la hauteur réelle est saisie. */
  const adjustButee = (dir: 1 | -1) => {
    if (!axes || axes.unit === 'px') return;
    const h = Math.max(2, buteeHeight(axes) * (1 + 0.02 * dir));
    setAxes({ ...axes, buteeHeightPx: h, mmPerPxY: buteeReal === null ? axes.mmPerPxY : buteeReal / factor.y / h });
  };

  /**
   * Échelle en direct (boutons X / Y sur la photo) : multiplie l'échelle d'un seul axe par k.
   * X : longueur cran de butée → pointe suit ; Y garde sa valeur (figée à l'échelle courante s'il suivait X).
   */
  const nudgeScale = (axis: 'x' | 'y', k: number) =>
    setAxes((a) => {
      if (!a || a.unit === 'px') return a;
      if (axis === 'y') return { ...a, mmPerPxY: (a.mmPerPxY ?? a.mmPerPx) * k };
      return { ...a, mmPerPx: a.mmPerPx * k, keyLengthMm: a.keyLengthMm * k, mmPerPxY: a.mmPerPxY ?? a.mmPerPx, pose: null, fromMarkers: undefined };
    });

  /**
   * Allonge ou raccourcit les repères sélectionnés (sinon le dernier) de deltaMm, par le haut (Y croissant)
   * ou par le bas, le long de l'axe Y, selon l'échelle des axes.
   */
  const extendMarkers = (end: 'haut' | 'bas', deltaMm: number) => {
    if (!annotations.length) return setInfo('Aucun repère à modifier : tracez d’abord un repère.');
    if (!mmAxes) return setInfo('Échelle inconnue : posez d’abord les axes X,Y (cran de butée → pointe) en mm.');
    const n = yDir(mmAxes.frame);
    const targets = selected.size ? selected : new Set([annotations.length - 1]);
    // Le long de Y : échelle de l'axe Y (hauteur de la butée), sinon celle des axes.
    const yScale = mmAxes.mmPerPxY ?? mmAxes.mmPerPx;
    const px = deltaMm / yScale;
    const minPx = 0.1 / yScale;
    setAnnotations(annotations.map((a, i) => (targets.has(i) ? extendAlongY(a, n, end, px, minPx) : a)));
    const nb = targets.size;
    setInfo(`${nb === 1 ? 'Repère' : `${nb} repères`} ${deltaMm > 0 ? 'allongé' : 'raccourci'}${nb > 1 ? 's' : ''} de ${Math.abs(deltaMm).toLocaleString('fr-FR')} mm vers le ${end}.`);
  };

  const startScale = () => {
    if (!image) return;
    setMode('scale');
    setAnnotationStart(null);
    setScaleFrame(null);
    setInfo('Axes X,Y : appuyez sur le cran de butée (épaulement qui limite l’entrée dans le cylindre), puis sur la pointe de la clé. Rien n’est accroché automatiquement. Échap pour annuler.');
  };

  /** Repère « 0 · Butée » posé à la main : du bas (axe X) au point cliqué au cran de butée. */
  const startButee = () => {
    if (!image) return;
    if (!axes) return setInfo('Posez d’abord les axes X,Y (cran de butée → pointe).');
    setMode('butee');
    setAnnotationStart(null);
    setInfo('Butée : cliquez sur le haut de la clé au cran de butée. Le repère « 0 · Butée » s’arrête là. Échap pour annuler.');
  };

  /** Pointe posée à la main : fin de l'axe X. */
  const startPointe = () => {
    if (!image) return;
    if (!axes) return setInfo('Posez d’abord les axes X,Y (cran de butée → pointe).');
    setMode('pointe');
    setAnnotationStart(null);
    setInfo('Pointe : cliquez sur la pointe de la clé pour fixer la fin de l’axe X. Échap pour annuler.');
  };

  /** Repère « dent la plus haute » posé à la main. */
  const startDent = () => {
    if (!image) return;
    if (!axes) return setInfo('Posez d’abord les axes X,Y (cran de butée → pointe).');
    setMode('dent');
    setAnnotationStart(null);
    setInfo('Dent la plus haute : cliquez sur le sommet de la dent la plus haute de la clé. Échap pour annuler.');
  };

  /** Repère « côté plat » posé à la main. */
  const startPlat = () => {
    if (!image) return;
    if (!axes) return setInfo('Posez d’abord les axes X,Y (cran de butée → pointe).');
    setMode('plat');
    setAnnotationStart(null);
    setInfo('Côté plat : cliquez sur le dos de la lame (côté plat de la clé). Échap pour annuler.');
  };

  /** Échelle en mm : saisie de la longueur réelle cran de butée → pointe (fenêtre X,Y). */
  const openScaleDialog = () => {
    if (!image) return;
    if (!axes && !scaleFrame) return setInfo('Posez d’abord les axes X,Y (cran de butée → pointe).');
    setAxesDialog(true);
  };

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

  /** Export PNG détouré : détourage IA dans le navigateur, la photo ne quitte pas l'appareil. */
  const exportCutout = () =>
    image &&
    bitmap &&
    withBusy(async () => {
      try {
        download(await cutoutPng(bitmap), 'cle_detouree.png');
        setInfo('Clé détourée enregistrée (PNG, fond transparent, détourage IA dans le navigateur).');
      } catch (e) {
        alert(errorText(e));
      }
    });

  const saveSession = () =>
    image &&
    withBusy(async () => {
      try {
        const png = await (await api.fetchImage(api.imageUrl(image, 'png'))).blob();
        download(await buildSession(png, { calib, annotations, brightness, contrast, axes, guidesY: guideY }), 'session.mbsession');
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
        setMarkerMm([]);
        setAxes(session.axes);
        setScaleFrame(null);
        setGuideY(session.guidesY ?? NO_GUIDES);
        setFaces(null);
        setSelected(new Set());
        setShowOriginal(false);
        setBrightness(session.brightness);
        setContrast(session.contrast);
        setMode('pan');
        setAnnotationStart(null);
        fit(img);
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
    else if (ctrl && e.key.toLowerCase() === 'o') openPhotos();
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
    { label: 'Ouvrir une photo', short: 'Ouvrir', icon: <AddPhotoAlternateIcon />, onClick: openPhotos, primary: true, always: true },
    { label: 'X,Y : cran de butée → pointe', short: 'X,Y', icon: <AddIcon />, onClick: startScale, primary: true },
    { label: 'Poser la butée', short: 'Butée', icon: <LinearScaleIcon />, onClick: startButee, primary: true },
    { label: 'Poser la pointe', short: 'Pointe', icon: <LinearScaleIcon />, onClick: startPointe, primary: true },
    { label: 'Poser la dent la plus haute', short: 'Dent', icon: <LinearScaleIcon />, onClick: startDent, primary: true },
    { label: 'Poser le côté plat', short: 'Plat', icon: <LinearScaleIcon />, onClick: startPlat, primary: true },
    { label: 'Échelle (mm)', short: 'Échelle', icon: <TuneIcon />, onClick: openScaleDialog },
    { label: 'Tracer repère', short: 'Repère', icon: <LinearScaleIcon />, onClick: startAnnotation, primary: true },
    { label: 'Effacer repères', short: 'Effacer', icon: <DeleteSweepIcon />, onClick: clearAnnotations },
    { label: 'Enregistrer image', short: 'Image', icon: <SaveIcon />, onClick: saveAnnotated },
  ];

  const menu: Array<{ title: string; items: DrawerItem[] }> = [
    {
      title: 'Session',
      items: [
        { label: 'Ouvrir depuis l’ordinateur', icon: <ComputerIcon />, onClick: () => photoInput.current?.click() },
        { label: 'Scanner une clé (caméra)', icon: <CameraAltIcon />, onClick: () => setScanner(true) },
        { label: 'Tableau de bord du modèle (cleservia)', icon: <InsightsIcon />, onClick: () => setDashboardOpen(true) },
        { label: 'Journal des derniers scans (cleservia)', icon: <HistoryIcon />, onClick: () => setScanLogOpen(true) },
        { label: 'Profondeurs des creux (mm), tous les scans', icon: <HistoryIcon />, onClick: () => setDepthsOpen(true), hint: 'Export CSV' },
        { label: 'Appareil photo du téléphone', icon: <CameraAltIcon />, onClick: () => cameraInput.current?.click() },
        { label: 'Identifier la clé (recto / verso)', icon: <KeyIcon />, onClick: () => setIdentifyOpen(true) },
        { label: 'Catalogues d’ébauches (Silca, JMA…)', icon: <KeyIcon />, onClick: () => setCatalogOpen(true), hint: 'Extension navigateur, OCR, proxy' },
        { label: 'Sauver session', icon: <SaveAltIcon />, onClick: saveSession, hint: 'Ctrl+S' },
        { label: 'Ouvrir session', icon: <FolderOpenIcon />, onClick: () => sessionInput.current?.click() },
        { label: 'Exporter clé détourée (PNG)', icon: <ContentCutIcon />, onClick: exportCutout },
      ],
    },
    {
      title: 'Ombre (apprentissage)',
      items: [
        { label: 'Ombre bien retirée', icon: <ContentCutIcon />, onClick: () => sendShadowFeedback('ok') },
        { label: 'Ombre restée sous la clé', icon: <ContentCutIcon />, onClick: () => sendShadowFeedback('ombre'), hint: 'Couper plus' },
        { label: 'Clé rognée', icon: <ContentCutIcon />, onClick: () => sendShadowFeedback('rogne'), hint: 'Couper moins' },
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
        { label: 'Palette couleur et ombre…', icon: <PaletteIcon />, onClick: () => void openPalette() },
        { label: 'Masquer les résultats', checked: hideResults, onClick: () => setHideResults(!hideResults), hint: 'F8' },
        { label: 'Plein écran', checked: fullscreen, onClick: () => toggleFullscreen(), hint: 'F11' },
        { label: 'Rétablir les réglages image', icon: <ImageIcon />, onClick: resetImageSettings },
      ],
    },
    {
      title: 'Repères',
      items: [
        { label: 'Supprimer repère(s) sélectionné(s)', icon: <DeleteIcon />, onClick: deleteSelected },
        { label: 'Axes X,Y : cran de butée → pointe', icon: <AddIcon />, onClick: startScale },
        { label: 'Poser la butée', icon: <LinearScaleIcon />, onClick: startButee },
        { label: 'Poser la pointe', icon: <LinearScaleIcon />, onClick: startPointe },
        { label: 'Poser la dent la plus haute', icon: <LinearScaleIcon />, onClick: startDent },
        { label: 'Poser le côté plat', icon: <LinearScaleIcon />, onClick: startPlat },
        { label: 'Échelle (mm) : longueur réelle butée → pointe', icon: <TuneIcon />, onClick: openScaleDialog },
        { label: 'Déplacer l’origine des axes', icon: <OpenWithIcon />, onClick: moveAxesOrigin },
      ],
    },
  ];

  // Échelle des longueurs du tableau : axes X,Y (catalogue de l'ébauche ou dimension saisie), en perspective si connue.
  // Facteurs X / Y de la photo affichée et de l'autre face (1 tant que le jeton n'est pas résolu).
  const NO_FACTOR = { x: 1, y: 1 };
  const factor = (image?.factorsToken && factorsByToken[image.factorsToken]) || NO_FACTOR;
  const otherFactor = (otherSnap?.image.factorsToken && factorsByToken[otherSnap.image.factorsToken]) || NO_FACTOR;
  const mmAxes = axes && axes.unit !== 'px' ? axes : null;
  const scaleSource = mmAxes?.fromMarkers
    ? `Échelle chiffrée : écarts réels saisis (${mmAxes.fromMarkers}). X, écarts, longueurs chiffrés ; profondeurs en clair.`
    : mmAxes
    ? `Échelle chiffrée : axes X,Y (clé de ${(Math.round(mmAxes.keyLengthMm * factor.x * 1000) / 1000).toLocaleString('fr-FR')}). X, écarts, longueurs chiffrés ; profondeurs en clair.`
    : 'Aucune échelle : bouton « Identifier » (cotes catalogue) ou « X,Y » (dimension saisie) pour obtenir les longueurs en mm.';

  // Comparaison recto / verso : face affichée (état en cours) et autre face (état sauvegardé), toujours dans l'ordre recto puis verso.
  const faceCompare = useMemo(() => {
    if (!faces || !otherSnap) return null;
    const cur = { annotations, axes: mmAxes };
    const other = { annotations: otherSnap.annotations, axes: otherSnap.axes && otherSnap.axes.unit !== 'px' ? otherSnap.axes : null };
    return face === 'recto' ? compareFaces(cur, other, faceTolMm) : compareFaces(other, cur, faceTolMm);
  }, [faces, otherSnap, annotations, mmAxes, face, faceTolMm]);

  // Rapport et repères : panneau du bas sur ordinateur, feuille glissante (« Résultats ») sur smartphone.
  const resultsPanel = (
    <>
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
          <>
            {annotations.length > 0 && (
              <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, px: 1.5, pt: 1 }}>
                <Typography variant="caption" color="text.secondary">
                  {selected.size ? `${selected.size} repère(s) sélectionné(s)` : 'Dernier repère'} — longueur le long de Y :
                </Typography>
                <ButtonGroup size="small" variant="outlined" disabled={!mmAxes}>
                  <Button title="Allonger de 1 mm vers le haut" onClick={() => extendMarkers('haut', 1)}>↑ +1 mm</Button>
                  <Button title="Raccourcir de 1 mm par le haut" onClick={() => extendMarkers('haut', -1)}>↑ −1 mm</Button>
                </ButtonGroup>
                <ButtonGroup size="small" variant="outlined" disabled={!mmAxes}>
                  <Button title="Allonger de 1 mm vers le bas" onClick={() => extendMarkers('bas', 1)}>↓ +1 mm</Button>
                  <Button title="Raccourcir de 1 mm par le bas" onClick={() => extendMarkers('bas', -1)}>↓ −1 mm</Button>
                </ButtonGroup>
              </Box>
            )}
            <MeasureTable
              annotations={annotations}
              onButeeAdjust={adjustButee}
              selected={selected}
              onSelect={setSelected}
              scaleSource={scaleSource}
              axes={mmAxes}
              depths={markerDepths}
              measured={measuredPx}
              onRealDim={setRealDim}
            />
            {faceCompare && <FaceCompareCard compare={faceCompare} tolMm={faceTolMm} onTol={setFaceTolMm} />}
          </>
        )}
      </Box>
    </>
  );

  return (
    <Box sx={{ height: '100dvh', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}>
      <AppBar position="static" elevation={mobile ? 0 : 1} sx={mobile ? { background: 'linear-gradient(135deg, #0f2238 0%, #1f3a5f 60%, #1b5e8c 100%)', pt: 'env(safe-area-inset-top)' } : undefined}>
        <Toolbar variant="dense" sx={{ gap: 1 }}>
          <IconButton edge="start" color="inherit" aria-label="Menu" onClick={() => setDrawerOpen(true)}>
            <MenuIcon />
          </IconButton>
          <Typography variant="h6" noWrap sx={{ flex: 1, fontSize: { xs: 16, sm: 20 }, fontWeight: 700, letterSpacing: 0.5 }}>
            {mobile ? 'Analyse clé' : 'Analyse Photo clé plate'}
          </Typography>
          <Tooltip title="Scanner une clé">
            <IconButton color="inherit" onClick={() => setScanner(true)}>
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
          display: { xs: 'none', md: 'flex' },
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
          <Chip size="small" color="warning" label={mode === 'origin' ? 'Origine des axes' : mode === 'scale' ? (annotationStart ? 'X,Y : pointe' : 'X,Y : cran de butée') : mode === 'butee' ? 'Butée' : mode === 'pointe' ? 'Pointe' : mode === 'dent' ? 'Dent la plus haute' : mode === 'plat' ? 'Côté plat' : 'Tracé des repères'} onDelete={stopMode} />
        )}
      </Box>

      <Box sx={{ position: 'relative', flex: 1, display: 'flex', flexDirection: 'column', minHeight: 180 }}>
      {mmAxes && image && (
        <ScaleNudge umPerPxX={mmAxes.mmPerPx * 1000} umPerPxY={(mmAxes.mmPerPxY ?? mmAxes.mmPerPx) * 1000} onNudge={nudgeScale} compact={mobile} />
      )}
      {(() => {
        const main = (
          <Viewer
            source={source}
            width={image?.width ?? 0}
            height={image?.height ?? 0}
            place={image ? placeOf(image) : null}
            onSize={(w, h) => (canvasSize.current = { w, h })}
            onFit={() => fit()}
            mode={mode}
            pts={calib.pts}
            annotations={annotations}
            annotationStart={annotationStart}
            axes={axes}
            butee={axes?.buteeHeightPx ? buteeMarker(axes.frame, axes.mmPerPx, axes.buteeHeightPx) : null}
            factorX={factor.x}
            aiAxis={axes?.frame.u ?? null}
            bitting={null}
            dense={null}
            depths={showOriginal ? null : markerDepths}
            guides={showOriginal ? null : guides}
            onImageClick={onImageClick}
            compact={mobile}
          />
        );
        if (!faces || !otherSnap) return main;
        // Recto et verso affichés ensemble (recto en haut), même échelle et MÊME ZOOM : déplacer ou
        // zoomer l'une déplace l'autre. Les outils agissent sur la face active (cadre bleu).
        const other = (
          <Viewer
            source={otherBitmap}
            width={otherSnap.image.width}
            height={otherSnap.image.height}
            place={placeOf(otherSnap.image)}
            onSize={() => undefined}
            onFit={() => fit()}
            mode="pan"
            pts={[]}
            annotations={otherSnap.annotations}
            annotationStart={null}
            axes={otherSnap.axes}
            butee={otherSnap.axes ? buteeMarker(otherSnap.axes.frame, otherSnap.axes.mmPerPx, otherSnap.axes.buteeHeightPx) : null}
            factorX={otherFactor.x}
            onImageClick={() => undefined}
            compact={mobile}
          />
        );
        const pane = (f: Face, node: ReactNode) => (
          <Box
            key={f}
            onDoubleClick={() => f !== face && switchFace(f)}
            sx={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', border: 2, borderColor: f === face ? 'primary.main' : 'transparent', borderRadius: 1 }}
          >
            {node}
            <Chip
              size="small"
              label={f === 'recto' ? 'Recto' : 'Verso'}
              color={f === face ? 'primary' : 'default'}
              onClick={() => f !== face && switchFace(f)}
              sx={{ position: 'absolute', top: 6, right: 6, zIndex: 2 }}
            />
          </Box>
        );
        return (
          <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 0.5, minHeight: 0 }}>
            {pane('recto', face === 'recto' ? main : other)}
            {pane('verso', face === 'verso' ? main : other)}
          </Box>
        );
      })()}


        {!image && !busy && (
          // Accueil : scanner directement depuis l'app, ou importer une photo.
          <div className="pointer-events-none absolute inset-0 z-[3] flex items-center justify-center p-5">
            <div className="pointer-events-auto w-full max-w-sm rounded-3xl bg-white/95 p-6 text-center shadow-2xl ring-1 ring-black/5 backdrop-blur">
              <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-sky-400 to-blue-700 text-white shadow-lg">
                <KeyIcon />
              </div>
              <h2 className="mb-1 text-lg font-bold text-slate-900">Scanner une clé</h2>
              <p className="mb-5 text-sm text-slate-500">Clé à plat sur un fond uni. Butée, pointe, repères et échelle se posent à la main après la photo.</p>
              <button onClick={() => setScanner(true)} className="mb-2 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-sky-500 to-blue-700 py-3.5 text-base font-semibold text-white shadow-lg shadow-sky-500/30 active:scale-[0.98]">
                <CameraAltIcon fontSize="small" /> Scanner la clé
              </button>
              <button onClick={openPhotos} className="w-full rounded-2xl bg-slate-100 py-3 text-sm font-semibold text-slate-700 active:scale-[0.98]">
                Importer une photo
              </button>
            </div>
          </div>
        )}
      </Box>

      <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, py: 0.5, minHeight: 28, ...(mobile && { fontSize: 12, minHeight: 0, maxHeight: 54, overflow: 'auto' }) }}>
        {info}
      </Typography>

      {!hideResults && !mobile && (
        <Paper square elevation={2} sx={{ display: 'flex', flexDirection: 'column', maxHeight: { xs: '32dvh', md: 300 } }}>
          {resultsPanel}
        </Paper>
      )}

      {mobile && (
        <>
          <MobileBar
            hasImage={!!image}
            busy={busy}
            results={annotations.length}
            onMenu={() => setDrawerOpen(true)}
            onTools={() => setSheet('outils')}
            onScan={() => setScanner(true)}
            onResults={() => setSheet('resultats')}
            onFit={() => fit()}
          />
          <SwipeableDrawer
            anchor="bottom"
            open={sheet !== null}
            onOpen={() => undefined}
            onClose={() => setSheet(null)}
            disableSwipeToOpen
            slotProps={{ paper: { sx: { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '78dvh', pb: 'env(safe-area-inset-bottom)' } } }}
          >
            <div className="mx-auto mb-1 mt-2.5 h-1.5 w-10 rounded-full bg-slate-300" />
            {sheet === 'outils' ? (
              <div className="grid grid-cols-3 gap-2.5 p-4">
                {actions.map((a) => (
                  <button
                    key={a.label}
                    disabled={(busy || !image) && !a.always}
                    onClick={() => {
                      setSheet(null);
                      void a.onClick();
                    }}
                    className={`flex flex-col items-center gap-1.5 rounded-2xl px-2 py-3.5 text-xs font-semibold active:scale-95 disabled:opacity-40 ${a.primary ? 'bg-blue-50 text-blue-900' : 'bg-slate-100 text-slate-700'}`}
                  >
                    <span className="text-[22px] leading-none">{a.icon}</span>
                    {a.short}
                  </button>
                ))}
              </div>
            ) : (
              <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: '40dvh', maxHeight: '74dvh' }}>{resultsPanel}</Box>
            )}
          </SwipeableDrawer>
        </>
      )}
      {dashboardOpen && <ModelDashboard onClose={() => setDashboardOpen(false)} />}
      {scanLogOpen && <ScanLog onClose={() => setScanLogOpen(false)} />}
      {depthsOpen && <DepthsDialog onClose={() => setDepthsOpen(false)} />}
      {scanner && <KeyScanner onCapture={onScan} onGallery={scanFallback} onClose={() => setScanner(false)} />}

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

      {catalogOpen && (
        <CatalogDialog
          reference={lastRef.reference}
          brand={lastRef.brand}
          onClose={() => setCatalogOpen(false)}
          onApply={(r) => {
            setCatalogOpen(false);
            if (r.dimensions.bladeLengthMm) setBladeLengthMm(r.dimensions.bladeLengthMm);
            if (r.dimensions.depthStepMm) setDepthStep({ mm: r.dimensions.depthStepMm, fromCatalog: true });
            setLastRef((p) => ({ ...p, reference: r.reference }));
            setInfo(`Cotes catalogue ${r.reference} appliquées — « X,Y » pour poser l’échelle avec la longueur de lame.`);
          }}
        />
      )}
      <AntiOcrShield />
      {identifyOpen && <IdentifyDialog onClose={() => setIdentifyOpen(false)} onApply={(res, recto, verso) => void applyIdentification(res, recto, verso)} />}
      {axesDialog && (
        <AxesDialog
          keyLengthMm={(() => {
            // Échelles affichées chiffrées (× facteur X) dans la fenêtre de saisie.
            const real = bladeLengthMm ?? mmAxes?.keyLengthMm ?? lastAxesInput.keyLengthMm;
            return real === null ? null : Math.round(real * factor.x * 1000) / 1000;
          })()}
          stepMm={mmAxes?.stepMm ?? lastAxesInput.stepMm}
          hasAxes={!!axes}
          lengthPx={(scaleFrame ?? axes?.frame)?.lengthPx ?? null}
          gaps={lastGaps.map((g) => g * factor.x)}
          onApply={(l, st, g) => void applyAxes(l, st, g)}
          onRemove={removeAxes}
          onClose={() => {
            setAxesDialog(false);
            setScaleFrame(null);
          }}
        />
      )}
      {paletteOpen && (
        <PaletteDialog
          palette={palette}
          loading={paletteBusy}
          error={paletteError}
          onClose={() => setPaletteOpen(false)}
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
          // Une seule photo par clé, placée automatiquement comme au scan (tête à gauche, dents en haut).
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
  /** Écarts réels saisis (mm) des repères. */
  markerMm?: Array<number | null>;
  /** Repères « dent la plus haute » / « côté plat » posés à la main sur cette face. */
  guideY?: { dent: number | null; plat: number | null };
}

interface DrawerItem {
  label: string;
  onClick: () => unknown;
  icon?: ReactNode;
  checked?: boolean;
  hint?: string;
}
