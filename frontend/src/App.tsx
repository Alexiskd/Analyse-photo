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
import AnalyticsIcon from '@mui/icons-material/Analytics';
import CameraAltIcon from '@mui/icons-material/CameraAlt';
import ContentCutIcon from '@mui/icons-material/ContentCut';
import DeleteIcon from '@mui/icons-material/Delete';
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep';
import FileDownloadIcon from '@mui/icons-material/FileDownload';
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
import { alignFrameToDisplay, alongY, teethAndFlatGuides, bottomOnXAxis, buteeHeightPx, buteeMarker, dist, extendAlongY, fitPlaced, markersFromGaps, originAt, parallelToY, placeOf, toHeadBottom, yDir } from './lib/geometry';
import { buildReport, buildSession, download, readSession, renderAnnotated } from './lib/files';
import { type PreparedPhoto, preparePhoto } from './lib/photo';
import { type QualitePhoto, SEUILS_DEFAUT, type SeuilsPhoto, assessPhoto } from './lib/quality';
import { composeCutout } from './lib/cutout';
import { depthMm } from './lib/depth';
import { adjustImage } from './lib/adjust';
import { viewStore } from './lib/viewStore';
import { Viewer } from './components/Viewer';
import { ImageSettings } from './components/ImageSettings';
import { MeasureTable } from './components/MeasureTable';
import { BittingCard } from './components/BittingCard';
import { FaceCompareCard } from './components/FaceCompareCard';
import { compareFaces } from './lib/compare';

/** Carte « Code de taille » sous la visualisation : masquée (et plus lue automatiquement). */
const SHOW_BITTING = false;
/** Profil de taille superposé à la photo (courbe de hauteur de lame + coupes numérotées) : lu automatiquement. */
const SHOW_PROFILE = true;
import { PaletteDialog } from './components/PaletteDialog';
import { AxesDialog } from './components/AxesDialog';
import { ScaleNudge } from './components/ScaleNudge';
import { IdentifyDialog } from './components/IdentifyDialog';
import { CatalogDialog } from './components/CatalogDialog';
import { AntiOcrShield } from './components/AntiOcr';
import { Pose3DView } from './components/Pose3DView';
import { DenseProfileCard } from './components/DenseProfileCard';
import { KeyScanner } from './components/KeyScanner';
import { KeyKindBadge, type KeyKindInfo, keyKindOf } from './components/KeyKindBadge';
import { ScanLog } from './components/ScanLog';
import { ModelDashboard } from './components/ModelDashboard';
import InsightsIcon from '@mui/icons-material/Insights';
import { ScanForm, type ScanAnswers } from './components/ScanForm';
import { DepthsDialog } from './components/DepthsDialog';
import QuizIcon from '@mui/icons-material/Quiz';
import { MobileBar } from './components/MobileBar';
import {
  EMPTY_CALIBRATION,
  type Annotation,
  type Axes,
  type Bitting,
  type Palette,
  type Calibration,
  type DenseProfile,
  type IdentifyResult,
  type KeyFrame,
  type LoadedImage,
  type Mode,
  type Point,
} from './types';

const INITIAL_INFO = 'Ouvrez une photo. Molette : zoom ; glisser : déplacer ; double-clic : ajuster.';
const INITIAL_RESULTS = 'Contrôle de qualité photographique uniquement. Aucun code de taillage n’est calculé.';
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function App() {
  const [image, setImage] = useState<LoadedImage | null>(null);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  // Outil 1 : aperçu affiché dès la sélection de la photo (avant l'envoi et le détourage), puis réutilisé comme photo
  // affichée (pas de nouveau téléchargement depuis le serveur).
  const [preview, setPreview] = useState<ImageBitmap | null>(null);
  const preloaded = useRef(new Map<string, ImageBitmap>());
  // Outil 2 : clé détourée composée dès que le masque est prêt, en parallèle du placement (clé « id:version »).
  const cutoutCache = useRef(new Map<string, Promise<ImageBitmap>>());
  // Outil 6 : placement complet rendu par le serveur (axe X compris), réutilisé sans nouvel appel.
  const placed = useRef(new Map<string, Awaited<ReturnType<typeof api.placementInit>>>());
  // Début du chargement de la photo (mesure du temps d'affichage de la clé détourée).
  const openedAt = useRef(0);
  // Lot 13 : seuils du contrôle qualité (appris dans cleservia), chargés une fois au démarrage.
  const seuils = useRef<SeuilsPhoto>(SEUILS_DEFAUT);
  useEffect(() => {
    api.seuilsPhoto().then((s) => (seuils.current = { nettete: s.nettete, sombre: s.sombre, reflets: s.reflets, bouge: s.bouge })).catch(() => undefined);
  }, []);
  const qualite = useRef<QualitePhoto | null>(null);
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
  const [snapToEdge, setSnapToEdge] = useState(true);
  const [showCutout, setShowCutout] = useState(false);
  const [cutout, setCutout] = useState<ImageBitmap | null>(null);
  // Profil dense (repères du cran de butée à la pointe, creux et statistiques), recalculé avec les axes.
  const [dense, setDense] = useState<DenseProfile | null>(null);
  const [showDense, setShowDense] = useState(true);
  // Repères des creux tracés automatiquement (un par creux du profil dense) ; ceux tracés à la main sont gardés.
  const [autoCreux, setAutoCreux] = useState(true);
  // Repères automatiques reconnus par leur haut (fond du creux) : ils survivent aux recalages des axes.
  const autoTops = useRef<Set<string>>(new Set());
  // Perceptrons par photo : corrections d'orientation appliquées et facteur d'échelle (log), pour l'affinage.
  const hints = useRef(new Map<string, { miroir: boolean; retournee: boolean; echelle: number }>());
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
  // Code de taille (profondeur de chaque coupe) et pas de profondeur du fabricant (catalogue ou saisi).
  const [bitting, setBitting] = useState<Bitting | null>(null);
  const [bittingBusy, setBittingBusy] = useState(false);
  const [bittingError, setBittingError] = useState<string | null>(null);
  const [depthStep, setDepthStep] = useState<{ mm: number | null; fromCatalog: boolean }>({ mm: null, fromCatalog: false });
  const [identifyOpen, setIdentifyOpen] = useState(false);
  // Catalogues d'ébauches (extension navigateur) : référence / marque lues à l'identification.
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [lastRef, setLastRef] = useState<{ reference?: string; brand?: string }>({});
  /** Tolérance (mm) de la comparaison des profondeurs recto / verso. */
  const [faceTolMm, setFaceTolMm] = useState(0.1);
  const [show3d, setShow3d] = useState(true);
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
  // Questionnaire après chaque scan (une fois par photo, à l'apparition du type de clé) ; « Plus tard » le referme.
  const [formOpen, setFormOpen] = useState(false);
  const formAsked = useRef(new Set<string>());
  const [tab, setTab] = useState(0);
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('md'));
  const sessionInput = useRef<HTMLInputElement>(null);

  // Chargement de la photo affichée (source de vérité : l'API, déjà orientée EXIF).
  useEffect(() => {
    if (!image) return setBitmap(null);
    // Photo préparée dans le navigateur (mêmes dimensions que côté serveur) : affichée sans la retélécharger.
    const pre = preloaded.current.get(image.id);
    if (pre && image.version === 1 && pre.width === image.width && pre.height === image.height) {
      setBitmap(pre);
      setPreview(null);
      return;
    }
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

  // Profil dense : dès que les axes X,Y (cran de butée → pointe) existent ou changent, à l'échelle de l'image.
  const denseKey = axes ? [axes.frame.origin[0], axes.frame.origin[1], axes.frame.u[0], axes.frame.u[1], axes.frame.xMax, axes.unit ?? 'mm', axes.mmPerPx, axes.mmPerPxY ?? ''].map(String).join(',') : '';
  useEffect(() => {
    setDense(null);
    if (!image || !axes || !(axes.frame.xMax > 10)) return;
    let cancelled = false;
    const mm = axes.unit === 'mm' ? axes.mmPerPx : null;
    api
      .denseProfile(image.id, {
        origin: axes.frame.origin,
        u: axes.frame.u,
        n: axes.frame.n,
        lengthPx: axes.frame.xMax,
        mmPerPx: mm,
        mmPerPxY: mm ? (axes.mmPerPxY ?? mm) : null,
      })
      .then((d) => !cancelled && setDense(d))
      .catch((e) => !cancelled && setInfo(`Profil dense : ${errorText(e)}`));
    return () => {
      cancelled = true;
    };
  }, [image?.id, image?.version, denseKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Repères des creux tracés automatiquement : à chaque profil dense, un repère par creux, du bas de la clé (découpage)
  // au fond du creux, parallèle à Y. Les anciens repères automatiques sont remplacés, les repères manuels restent.
  useEffect(() => {
    const key = (p: Point) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
    const prevTops = autoTops.current;
    const isAuto = (a: Annotation) => prevTops.has(key(a[0])) || prevTops.has(key(a[1]));
    const next: Annotation[] =
      autoCreux && dense
        ? dense.creux.map((c) => {
            // Lot 11 : pied sur la droite du dos de la lame, à l'aplomb du fond exact (sinon pied du repère le plus proche).
            if (c.pied) return [c.pied, c.bottom] as Annotation;
            const l = dense.lines.reduce((best, x) => (Math.abs(x.x - c.xBottomPx) < Math.abs(best.x - c.xBottomPx) ? x : best), dense.lines[0]);
            return [l.base, c.bottom] as Annotation;
          })
        : [];
    autoTops.current = new Set(next.map((a) => key(a[1])));
    if (!prevTops.size && !next.length) return;
    // Anciens repères automatiques remplacés (en tête), repères manuels gardés.
    setAnnotations((prev) => [...next, ...prev.filter((a) => !isAuto(a))]);
    setMarkerMm([]);
    if (next.length) setInfo(`${next.length} repère${next.length > 1 ? 's' : ''} de creux tracé${next.length > 1 ? 's' : ''} automatiquement (un par creux, du bas de la clé au fond du creux).`);
  }, [dense, autoCreux]); // eslint-disable-line react-hooks/exhaustive-deps

  // Repère « 0 · Butée » : sur l'origine de l'échelle (X = 0, cran de butée), de l'axe X au haut de la clé mesuré par le
  // profil dense au cran ; il est donc aligné avec l'axe Y de l'échelle et avec le premier repère du profil.
  // Clé taillée ou ébauche (au moins 2 creux ?) : affichée sur la photo, enregistrée dans cleservia.
  const [keyKind, setKeyKind] = useState<KeyKindInfo | null>(null);
  useEffect(() => {
    if (!image || !dense) return setKeyKind(null);
    // Lot 12 : type décidé par le serveur avec le profil (signature + perceptron), affiché sans attendre.
    const local = dense.type ? { kind: dense.type.kind, creux: dense.type.creux } : keyKindOf(dense);
    setKeyKind(local);
    let cancelled = false;
    const s = dense.stats;
    api
      .keyKind(image, {
        creux: s.count,
        depthMax: s.depthMax,
        depthStd: s.depthStd,
        nominal: s.nominal,
        removedPercent: s.removedPercent,
        // Infos accompagnant le scan dans cleservia (journal des scans).
        info: {
          fileName: image.fileName,
          source: image.fileName.startsWith('scan-cle-') ? 'scan' : 'import',
          unite: s.unit,
          hauteurLame: s.nominal,
          profondeurMoyenne: s.depthMean,
          profondeurMax: s.depthMax,
          largeurMoyenne: s.widthMean,
          espacementMoyen: s.spacingMean,
          surfaceRetireePct: s.removedPercent,
          reperes: dense.lines.length,
          miroir: !!image.place?.flip,
          angleDeg: Math.round(((image.place?.angle ?? 0) * 180) / Math.PI),
        },
      })
      .then((r) => !cancelled && setKeyKind(r))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [dense]); // eslint-disable-line react-hooks/exhaustive-deps
  // Dépend seulement de « type connu » (pas de l'objet keyKind) : la réponse du serveur, qui arrive
  // avant 1,5 s, n'annule plus la minuterie. La photo n'est marquée « questionnée » qu'à l'ouverture du pop-up.
  const kindReady = !!keyKind;
  useEffect(() => {
    if (!image || !kindReady || formAsked.current.has(image.id)) return;
    const id = image.id;
    const t = window.setTimeout(() => {
      formAsked.current.add(id);
      setFormOpen(true);
    }, 1500);
    return () => window.clearTimeout(t);
  }, [image?.id, kindReady]); // eslint-disable-line react-hooks/exhaustive-deps
  /**
   * Mesures du scan pour la base des références : longueur butée → pointe et largeur plat → dent (px, mm si l'échelle
   * est connue), profil de l'ébauche (hauteur du bord des dents ÷ hauteur nominale) et creux détectés.
   */
  const refMesures = (a?: ScanAnswers): api.RefMesures | null => {
    if (!axes || !dense?.lines.length) return null;
    const f = axes.frame;
    const n = yDir(f);
    const g = teethAndFlatGuides(f, dense.lines, null);
    const hOf = (p?: Point) => (p ? (p[0] - f.origin[0]) * n[0] + (p[1] - f.origin[1]) * n[1] : null);
    const ht = hOf(g[0]?.seg[0]), hp = hOf(g[1]?.seg[0]);
    const hs = dense.lines.map((l) => l.heightPx).filter((h) => h > 0).sort((x, y) => x - y);
    const nominalPx = hs[Math.floor((hs.length - 1) * 0.95)] || 0;
    const type = a?.cleTypeReel === 'taillee' || a?.cleTypeReel === 'ebauche' ? a.cleTypeReel : (keyKind?.kind ?? null);
    return {
      longueurPx: f.lengthPx,
      largeurPx: ht !== null && hp !== null ? Math.abs(ht - hp) : null,
      profil: nominalPx > 0 ? dense.lines.map((l) => Math.round((l.heightPx / nominalPx) * 1000) / 1000) : null,
      cleType: type,
      creuxDetectes: a?.creuxReel ?? keyKind?.creux ?? dense.stats.count,
      mmPerPx: axes.unit === 'mm' ? axes.mmPerPx : null,
    };
  };
  // Reconnaissance de l'ébauche dans la base des références dès que le questionnaire s'ouvre (pré-remplit la fiche).
  const [refSuggest, setRefSuggest] = useState<{ matches: api.RefMatch[]; recognized: api.RefMatch | null } | null>(null);
  /**
   * Échelles posées par les cotes de la référence : X = longueur butée → pointe (mm) ÷ longueur mesurée (px),
   * Y = largeur plat → dent (mm) ÷ largeur mesurée (px), sinon l'échelle X. Le profil dense est alors recalculé en mm.
   */
  const [refScale, setRefScale] = useState<{ imageId: string; libelle: string } | null>(null);
  const applyRefScale = (f: { libelle: string; longueurMm: number | null; largeurMm: number | null }) => {
    const m = refMesures();
    if (!image || !axes || !f.longueurMm || !m?.longueurPx) return false;
    // Échelle affinée par le perceptron « echelle/correction » (questionnaire « Échelle en mm »).
    const k = Math.exp(hints.current.get(image.id)?.echelle ?? 0);
    const mmPerPx = (f.longueurMm / m.longueurPx) * k;
    const mmPerPxY = (f.largeurMm && m.largeurPx ? f.largeurMm / m.largeurPx : f.longueurMm / m.longueurPx) * k;
    setAxes({ ...axes, unit: 'mm', mmPerPx, mmPerPxY, keyLengthMm: f.longueurMm, stepMm: 1, pose: null, fromMarkers: undefined });
    setRefScale({ imageId: image.id, libelle: f.libelle });
    return true;
  };
  /**
   * Profondeur de chaque repère de creux en mm : hauteur du côté plat de la clé jusqu'au point le plus bas du creux
   * (le long de Y), et non plus depuis la dent la plus haute. Conversion px → mm enregistrée selon l'échelle
   * donnée par l'utilisateur, résultat arrondi au dixième de mm. null sans échelle en mm.
   */
  const markerDepths = useMemo(() => {
    if (!axes || axes.unit === 'px' || !dense?.lines.length) return null;
    const gp = teethAndFlatGuides(axes.frame, dense.lines, null)[1];
    if (!gp) return null;
    const n = yDir(axes.frame);
    // Côté plat de la clé (repère vert « Côté plat ») : hauteur Y du plat, point de départ de la profondeur.
    const flatPx = Math.abs((gp.seg[0][0] - axes.frame.origin[0]) * n[0] + (gp.seg[0][1] - axes.frame.origin[1]) * n[1]);
    // Conversion enregistrée entre px (échelle image) et mm, selon l'échelle donnée par l'utilisateur (Y = hauteur).
    const mmPerPxY = axes.mmPerPxY ?? axes.mmPerPx;
    const flatMm = flatPx * mmPerPxY;
    // Lot 11 : repères automatiques des creux → hauteur du fond au-dessus de la droite du dos, mesurée par le serveur.
    const key = (p: Point) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
    // Profondeur réelle calibrée (130 sous-outils, 13 perceptrons) si disponible, sinon hauteur mesurée au-dessus du dos.
    const fromServer = new Map(dense.creux.filter((c) => (c.profondeurReelleMm ?? c.hauteurDosMm) != null).map((c) => [key(c.bottom), (c.profondeurReelleMm ?? c.hauteurDosMm) as number]));
    return annotations.map((a) => {
      const s = fromServer.get(key(a[1]));
      if (s !== undefined) return Math.round(s * 10) / 10;
      const h = depthMm(a, axes);
      return h === null ? null : Math.round(Math.max(0, h - flatMm) * 10) / 10;
    });
  }, [axes, dense, annotations]);
  const markerDepthsRef = useRef<Array<number | null> | null>(null);
  markerDepthsRef.current = markerDepths;
  /**
   * Cotes saisies dans le questionnaire : X = longueur butée → pointe ÷ longueur mesurée (px), Y = largeur plat → dent
   * ÷ largeur mesurée (px). Une seule cote : elle fixe les deux axes. Les profondeurs des repères passent en mm.
   */
  const calibrateFromForm = (d: { libelle: string; longueurMm: number | null; largeurMm: number | null }) => {
    const m = refMesures();
    if (!image || !axes || !m) return setInfo('Calibrage impossible : la clé (butée, pointe, profil) n’est pas encore détectée.');
    const x = d.longueurMm && m.longueurPx ? d.longueurMm / m.longueurPx : null;
    const y = d.largeurMm && m.largeurPx ? d.largeurMm / m.largeurPx : null;
    const mmPerPx = x ?? y;
    if (!mmPerPx) return;
    setAxes({ ...axes, unit: 'mm', mmPerPx, mmPerPxY: y ?? mmPerPx, keyLengthMm: Math.round(axes.frame.lengthPx * mmPerPx * 100) / 100, stepMm: 1, pose: null, fromMarkers: undefined });
    setRefScale({ imageId: image.id, libelle: d.libelle || 'cotes du questionnaire' });
  };
  /**
   * Distance réelle saisie dans le résultat des repères : X = butée → pointe, Y = côté plat → dent la plus haute.
   * Seule l'échelle de l'axe saisi change (mm/px) ; aucun point n'est déplacé. L'autre axe garde son échelle
   * (ou prend la même tant qu'aucune échelle en mm n'existe).
   */
  const setRealDim = (axis: 'x' | 'y', mm: number) => {
    const m = refMesures();
    if (!image || !axes || !m) return setInfo('Échelle impossible : la clé (butée, pointe, profil) n’est pas encore détectée.');
    const px = axis === 'x' ? m.longueurPx : m.largeurPx;
    if (!px) return setInfo(axis === 'x' ? 'Butée → pointe non détectée.' : 'Côté plat → dent la plus haute non détecté.');
    const k = mm / px;
    const isMm = axes.unit === 'mm';
    const mmPerPx = axis === 'x' ? k : isMm ? axes.mmPerPx : k;
    const mmPerPxY = axis === 'y' ? k : isMm ? (axes.mmPerPxY ?? axes.mmPerPx) : k;
    setAxes({ ...axes, unit: 'mm', mmPerPx, mmPerPxY, keyLengthMm: Math.round(axes.frame.lengthPx * mmPerPx * 1000) / 1000, stepMm: 1, pose: null, fromMarkers: undefined });
    setRefScale({ imageId: image.id, libelle: 'distances saisies (repères)' });
  };
  // Reconnaissance de l'ébauche dès le premier profil dense de chaque photo : la référence reconnue pose les échelles.
  const refMatched = useRef(new Set<string>());
  useEffect(() => {
    const m = refMesures();
    if (!image || !m || refMatched.current.has(image.id)) return;
    refMatched.current.add(image.id);
    setRefSuggest(null);
    const id = image.id;
    api
      .matchReference(image, m)
      .then((r) => {
        if (image?.id !== id) return;
        setRefSuggest(r);
        if (r.recognized && axes?.unit !== 'mm') applyRefScale(r.recognized);
      })
      .catch(() => undefined);
  }, [image?.id, !!dense]); // eslint-disable-line react-hooks/exhaustive-deps
  // Profondeur de chaque repère de creux en mm (mêmes valeurs que sur la photo et dans le tableau), dès l'échelle posée.
  useEffect(() => {
    if (!image || !dense || refScale?.imageId !== image.id || dense.stats.unit !== 'mm' || !markerDepths?.length) return;
    const f = (v: number | null) => (v === null ? '?' : v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    const list = markerDepths.map((v, i) => `${i + 1} : ${f(v)} mm`).join(' · ');
    setInfo(`Échelle calibrée (${refScale.libelle}). Profondeur des repères — ${list}.`);
  }, [markerDepths, refScale]); // eslint-disable-line react-hooks/exhaustive-deps
  const submitScanForm = async (a: ScanAnswers) => {
    if (!image) return;
    const s = dense?.stats;
    const msgs: string[] = [];
    try {
      const h = hints.current.get(image.id);
      const r = await api.sendScanForm(image, { ...a, miroirApplique: !!h?.miroir, retourneeApplique: !!h?.retournee }, s ? { creux: s.count, depthMax: s.depthMax, depthStd: s.depthStd, nominal: s.nominal, removedPercent: s.removedPercent } : undefined);
      msgs.push(`Merci, questionnaire enregistré dans cleservia : ${r.effets.join(' ; ')}.`);
    } catch (e) {
      msgs.push(`Questionnaire non enregistré : ${errorText(e)}.`);
    }
    // Référence saisie : fiche (cotes, creux) dans references_cles et profil de cette clé dans reference_profils.
    if (a.reference) {
      try {
        const m = refMesures(a) ?? { longueurPx: null, largeurPx: null, profil: null, cleType: null, creuxDetectes: a.creuxReel ?? null, mmPerPx: null };
        const r = await api.addReference(image, { ...m, reference: a.reference.libelle, longueurMm: a.reference.longueurMm, largeurMm: a.reference.largeurMm, creux: a.reference.creux });
        setLastRef((p) => ({ ...p, reference: r.libelle }));
        msgs.push(`Référence : ${r.effets.join(' ; ')}.`);
        // Cotes saisies (ou celles de la fiche reconnue) : échelles X et Y posées, profondeurs des creux en mm.
        const fiche = refSuggest?.matches.find((x) => x.libelle.toUpperCase() === r.libelle.toUpperCase());
        const cotes = { libelle: r.libelle, longueurMm: a.reference.longueurMm ?? fiche?.longueurMm ?? null, largeurMm: a.reference.largeurMm ?? fiche?.largeurMm ?? null };
        if (applyRefScale(cotes)) msgs.push('Échelles posées avec les cotes de la référence.');
      } catch (e) {
        msgs.push(`Référence non enregistrée : ${errorText(e)}.`);
      }
    }
    setFormOpen(false);
    setInfo(msgs.join(' '));
  };
  // Placement de chaque scan (butée, pointe, axes, repères « dent la plus haute » / « côté plat », creux) → cleservia.
  useEffect(() => {
    if (!image || !axes || !dense?.lines.length) return;
    const f = axes.frame;
    const lu = Math.hypot(f.u[0], f.u[1]) || 1;
    const u: Point = [f.u[0] / lu, f.u[1] / lu];
    const n = yDir(f);
    const g = teethAndFlatGuides(f, dense.lines, null);
    const hOf = (p?: Point) => (p ? (p[0] - f.origin[0]) * n[0] + (p[1] - f.origin[1]) * n[1] : null);
    const t = window.setTimeout(() => {
      api
        .sendPlacement(image, {
          butee: f.origin,
          pointe: [f.origin[0] + f.lengthPx * u[0], f.origin[1] + f.lengthPx * u[1]],
          origine: f.origin,
          u,
          n,
          longueurPx: f.lengthPx,
          angleDeg: Math.round(((image.place?.angle ?? 0) * 180) / Math.PI),
          miroir: !!image.place?.flip,
          hauteurDentsPx: hOf(g[0]?.seg[0]),
          cotePlatPx: hOf(g[1]?.seg[0]),
          creux: dense.creux.map((c) => ({ x: c.xBottomPx, profondeur: c.depthPx })),
          reperes: dense.lines.length,
          // Mesures complètes du scan (enregistrées à chaque recalcul : en px, puis en mm dès que l'échelle est posée).
          mesures: {
            fichier: image.fileName ?? null,
            unite: dense.stats.unit,
            mmPerPx: axes.unit === 'mm' ? axes.mmPerPx : null,
            mmPerPxY: axes.unit === 'mm' ? (axes.mmPerPxY ?? axes.mmPerPx) : null,
            reference: refScale?.imageId === image.id ? refScale.libelle : (lastRef.reference ?? null),
            cleType: keyKind?.kind ?? null,
            stats: dense.stats,
            creux: dense.creux.map((c) => ({ n: c.index, xPx: c.xBottomPx, profondeurPx: c.depthPx, largeurPx: c.widthPx, xMm: c.xMm, profondeurMm: c.depthMm, largeurMm: c.widthMm })),
            // Profondeur des repères (dent la plus haute → bas du repère), celle affichée sur la photo.
            profondeursReperesMm: markerDepthsRef.current,
          },
        })
        .catch(() => undefined);
    }, 800);
    return () => window.clearTimeout(t);
  }, [dense]); // eslint-disable-line react-hooks/exhaustive-deps
  const buteeFromDense = dense?.lines.length && dense.lines[0].x < 1 ? dense.lines[0].heightPx : undefined;
  // Lot 11 : objets passés à la visionneuse mémorisés : un rendu sans changement ne redessine rien.
  const viewButee = useMemo(() => (axes ? buteeMarker(axes.frame, axes.mmPerPx, axes.buteeHeightPx ?? buteeFromDense) : null), [axes, buteeFromDense]);
  const viewGuides = useMemo(
    () => (axes && dense && !showOriginal ? teethAndFlatGuides(axes.frame, dense.lines, axes.unit === 'px' ? null : axes.mmPerPxY ?? axes.mmPerPx) : null),
    [axes, dense, showOriginal],
  );
  const viewPlace = useMemo(() => (image ? placeOf(image) : null), [image]);

  // Clé détourée (fond transparent), chargée à la demande.
  useEffect(() => {
    setCutout(null);
    if (!image || !showCutout || !bitmap) return;
    let cancelled = false;
    setInfo('Détourage de la clé (gomme locale)…');
    // Masque léger du serveur posé sur la photo déjà chargée (pas de PNG détouré de toute la photo) ; déjà composé
    // pendant le placement quand la photo vient d'être envoyée.
    const cached = bitmap === preloaded.current.get(image.id) ? cutoutCache.current.get(`${image.id}:${image.version}`) : undefined;
    (cached ?? composeCutout(bitmap, api.maskUrl(image)))
      .then((bmp) => {
        if (cancelled) return;
        setCutout(bmp);
        const ms = image.detourageMs;
        const total = openedAt.current ? Math.round(performance.now() - openedAt.current) : null;
        openedAt.current = 0;
        setInfo(
          'Clé détourée : arrière-plan retiré automatiquement (gomme locale)' +
            (ms?.total ? ` — détourage ${ms.total} ms, préparation ${ms.preparation ?? 0} ms` : '') +
            (total ? `, affichée ${total} ms après l'ouverture.` : '.'),
        );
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
      .then((photo) => (showCutout ? composeCutout(photo, api.maskUrl(otherSnap.image)).finally(() => photo.close()) : photo))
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

  const runAnalyze = async (img: LoadedImage | null, cal: Calibration, nAnnotations: number) => {
    if (!img) return null;
    try {
      const r = await api.analyzeImage(img.id, cal, nAnnotations, img.fileName);
      setResults(r.lines.join('\n'));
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

  /** Ouvrir UNE photo de la clé depuis l'ordinateur (placée automatiquement : tête à gauche, dents en haut). */
  const openPhotos = () => photoInput.current?.click();

  /**
   * Envoi de la photo, puis placement d'AFFICHAGE : rotation pour mettre les dents au nord, centrée sur la clé.
   * La photo n'est ni tournée, ni recadrée, ni redimensionnée : elle reste complète et à sa taille d'origine.
   */
  const uploadAligned = async (file: File, prepared?: PreparedPhoto): Promise<{ img: LoadedImage; angle: number | null }> => {
    // Photo préparée dans le navigateur (outil 1) : réduite haute qualité, WebP / JPEG 0,92, prête pour le détourage.
    const p = prepared ?? (await preparePhoto(file));
    const uploaded = await api.uploadImage(p.blob, file.name);
    if (p.preview) {
      preloaded.current.set(uploaded.id, p.preview);
      // Quelques aperçus seulement en mémoire.
      if (preloaded.current.size > 4) preloaded.current.delete(preloaded.current.keys().next().value as string);
    }
    const img: LoadedImage = { ...uploaded, fileName: file.name };
    // Lot 13 : mesure de qualité de l'aperçu enregistrée avec la photo (cleservia ajuste les seuils avec les avis).
    if (qualite.current) void api.sendQualite(img, qualite.current).catch(() => undefined);
    // Détourage affiché sans attendre le placement : masque demandé et composé sur l'aperçu en parallèle.
    if (p.preview) {
      const k = `${img.id}:${img.version}`;
      cutoutCache.current.set(k, composeCutout(p.preview, api.maskUrl(img)));
      if (cutoutCache.current.size > 4) cutoutCache.current.delete(cutoutCache.current.keys().next().value as string);
    }
    try {
      // Étape 3 préparée côté serveur : repère de la clé + butée / pointe en un seul aller-retour.
      const pl = await api.placementInit(img);
      img.detourageMs = pl.detourageMs;
      placed.current.set(`${img.id}:${img.version}`, pl);
      if (placed.current.size > 4) placed.current.delete(placed.current.keys().next().value as string);
      const kf = pl.frame;
      // Clé toujours placée comme sur le modèle du scan : TÊTE À GAUCHE, DENTS EN HAUT, sans que l'utilisateur la place.
      // n (vers les entailles) pointe vers le haut de l'écran ; si la pointe tombe alors à gauche, la photo est
      // affichée en miroir (une rotation seule ne peut pas changer ce sens). La photo elle-même n'est pas modifiée.
      const ends = pl.ends;
      // s = −1 : clé retournée (les entailles sont du côté opposé à n).
      const angleFor = (flip: boolean, s = 1) => {
        const nx = flip ? -kf.n[0] : kf.n[0];
        return -Math.PI / 2 - Math.atan2(s * kf.n[1], s * nx);
      };
      let flip = false;
      let angle = angleFor(false);
      if (ends) {
        const d: Point = [ends.tip[0] - ends.butee[0], ends.tip[1] - ends.butee[1]];
        // X écran de la direction tête → pointe : doit être positif (pointe à droite).
        if (Math.cos(angle) * d[0] - Math.sin(angle) * d[1] < 0) {
          flip = true;
          angle = angleFor(true);
        }
      }
      // Perceptrons « orientation » : affichage inversé (miroir) et / ou retourné (dents en bas) s'ils le jugent utile.
      const pm = ends?.perceptrons;
      let miroir = (pm?.miroir ?? 0) > 0.5, retournee = (pm?.retournee ?? 0) > 0.5;
      if (miroir) {
        flip = !flip;
        angle = angleFor(flip);
      }
      if (retournee) {
        // Entailles de l'autre côté de n : miroir inversé et n retourné → dents en haut, pointe toujours à droite.
        flip = !flip;
        angle = angleFor(flip, -1);
      }
      // Outil 3 (serveur) : dos de la lame horizontal, pointe à droite, dents en haut, perceptrons déjà appliqués.
      const af = pl.affichage;
      if (af) {
        angle = af.angle;
        flip = af.flip;
        miroir = af.miroir;
        retournee = af.retournee;
      }
      hints.current.set(img.id, { miroir, retournee, echelle: pm?.echelle ?? 0 });
      const mx = (kf.xMin + kf.xMax) / 2, my = (kf.yMin + kf.yMax) / 2;
      const center: Point = [kf.origin[0] + mx * kf.u[0] + my * kf.n[0], kf.origin[1] + mx * kf.u[1] + my * kf.n[1]];
      const deg = Math.round(((((angle * 180) / Math.PI) % 360) + 540) % 360 - 180);
      return { img: { ...img, place: { angle, scale: 1, center, flip } }, angle: deg };
    } catch {
      return { img, angle: null };
    }
  };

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

  const openPhoto = (file: File) =>
    withBusy(async () => {
      let uploaded;
      let angle: number | null = null;
      // Aperçu immédiat : la photo s'affiche pendant l'envoi, le détourage et le placement automatique.
      openedAt.current = performance.now();
      const prepared = await preparePhoto(file);
      if (prepared.preview && prepared.width) {
        setImage(null);
        setPreview(prepared.preview);
        viewStore.set(fitPlaced({ width: prepared.width, height: prepared.height }, canvasSize.current.w, canvasSize.current.h));
        // Lot 13 : contrôle qualité sur l'aperçu, avant l'envoi (quelques ms) ; conseils de reprise si besoin.
        const q = assessPhoto(prepared.preview, seuils.current);
        qualite.current = q;
        setInfo(
          q && !q.ok
            ? `${file.name} — à reprendre de préférence : ${q.conseils.join(' ; ')}. Analyse lancée quand même…`
            : `${file.name} — aperçu affiché (photo nette et bien éclairée), détourage en cours…`,
        );
      }
      try {
        const a = await uploadAligned(file, prepared);
        uploaded = a.img;
        angle = a.angle;
      } catch (e) {
        setPreview(null);
        alert(errorText(e) || 'Image illisible');
        return;
      }
      const img = { ...uploaded, fileName: file.name };
      setShowOriginal(false);
      // Fond retiré automatiquement à l'ouverture : la clé détourée est affichée d'office.
      setShowCutout(true);
      setBrightness(0);
      setContrast(1);
      setImage(img);
      setCalib(EMPTY_CALIBRATION);
      setAnnotations([]);
      setMarkerMm([]);
      setSelected(new Set());
      setMode('pan');
      setAnnotationStart(null);
      setResults('');
      setAxes(null);
      setFaces(null);
      fit(img);
      setInfo(`${file.name} — photo complète${angle === null ? '' : `, clé affichée comme au scan : tête à gauche, dents en haut (tournée de ${angle}°${img.place?.flip ? ', en miroir' : ''})`}.`);
      // Cran de butée et pointe placés automatiquement dès l'envoi (repère de la clé en pixels si impossible).
      await autoPlaceEnds(img);
      await runAnalyze(img, EMPTY_CALIBRATION, 0);
    });

  /** Repère X,Y dans le plan de l'image, gradué en pixels (pas d'échelle) : posé dès l'ouverture d'une photo. */
  const pixelAxes = async (img: LoadedImage): Promise<Axes | null> => {
    try {
      return await pxAxesOf(toHeadBottom(await api.keyFrame(img)), img);
    } catch {
      return null;
    }
  };

  /** Charge une face (photo + calibration + repères + axes) dans la visionneuse. */
  const loadFace = async (snap: FaceSnap, keepView = false) => {
    setImage(snap.image);
    setCalib(snap.calib);
    setAnnotations(snap.annotations);
    setMarkerMm(snap.markerMm ?? []);
    setAxes(snap.axes);
    setSelected(new Set());
    setMode('pan');
    setAnnotationStart(null);
    // Recto et verso à la même échelle : le zoom reste fixe quand on change de face.
    if (!keepView) fit(snap.image);
    await runAnalyze(snap.image, snap.calib, snap.annotations.length);
  };

  /** Bascule recto ↔ verso en conservant l'état de la face quittée. */
  const switchFace = (target: Face) => {
    if (!faces || !image || target === face) return;
    const saved = { ...faces, [face]: { image, calib, annotations, axes, markerMm } };
    setFaces(saved);
    setFace(target);
    void withBusy(() => loadFace(saved[target], true));
  };

  /**
   * Résultat de l'identification : recto et verso ouverts, repère X,Y posé automatiquement sur les deux
   * faces avec l'échelle du catalogue. Ébauche introuvable (found = false) : saisie manuelle de l'échelle.
   */
  const applyIdentification = (res: IdentifyResult, recto: File, verso: File) =>
    withBusy(async () => {
      setIdentifyOpen(false);
      // Même placement que pour une photo ouverte : cran de butée et pointe automatiques, échelle alignée sur l'image et
      // collée au bas de la tête ; l'échelle en mm du catalogue (si trouvée) est posée sur ces mêmes axes.
      const snap = async (f: Face, file: File): Promise<FaceSnap> => {
        const r = res.faces[f];
        const mm = r.scale?.mmPerPx;
        const image = { ...r.image, fileName: file.name };
        const base = await autoAxes(image);
        const axes: Axes | null =
          base && res.found && mm
            ? { ...base, unit: 'mm', mmPerPx: mm, keyLengthMm: Math.round(base.frame.lengthPx * mm * 10) / 10, stepMm: 1, pose: r.pose }
            : base;
        return { image, calib: EMPTY_CALIBRATION, annotations: [], axes };
      };
      const both = { recto: await snap('recto', recto), verso: await snap('verso', verso) };
      setShowOriginal(false);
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
      const rec = res.recognition;
      const recTxt = rec?.learned
        ? ` Ébauche ${rec.learned.reference} apprise par la base locale (${rec.learned.samples} signature${rec.learned.samples > 1 ? 's' : ''}).`
        : rec?.recognized
          ? ` Base locale : ${rec.recognized.reference} (ressemblance ${rec.recognized.score} %).`
          : '';
      setInfo(`${name} — ${res.message}${recTxt}`);
      if (!res.found) {
        // Ébauche introuvable en API et en recherche DOM : l'utilisateur saisit l'échelle (appliquée aux deux faces).
        setLastAxesInput((prev) => ({ ...prev, keyLengthMm: null }));
        startScale();
      }
    });

  /** Reconnaissance de l'ébauche par la base locale (signatures apprises), sans API. */
  // Avis sur le retrait de l'ombre : enregistré dans cleservia, il ajuste les seuils pour les photos suivantes.
  const sendShadowFeedback = (verdict: 'ok' | 'ombre' | 'rogne') =>
    image &&
    withBusy(async () => {
      try {
        const r = await api.shadowFeedback(image, verdict);
        const what = verdict === 'ok' ? 'confirmée' : verdict === 'ombre' ? 'ombre restée : la coupe sera plus franche' : 'clé rognée : la coupe sera plus prudente';
        setInfo(`Avis enregistré (${what}) — réglages : ${r.reglages.updates} mises à jour, base ${r.backend}.`);
      } catch (e) {
        setInfo(`Avis non enregistré : ${errorText(e)}`);
      }
    });

  const recognizeBlank = () =>
    image &&
    withBusy(async () => {
      try {
        const r = await api.matchBlank(image);
        if (!r.matches.length) return setInfo('Base locale vide : identifiez une clé (référence lue ou saisie) ou « Apprendre l’ébauche » pour la remplir.');
        const list = r.matches.slice(0, 3).map((m) => `${m.reference}${m.brand ? ` (${m.brand})` : ''} ${m.score} %`).join(' · ');
        setInfo(
          r.recognized
            ? `Ébauche reconnue : ${r.recognized.reference}${r.recognized.brand ? ` (${r.recognized.brand})` : ''}, ressemblance ${r.recognized.score} %. Autres : ${list}.`
            : `Aucune ébauche au-dessus de ${r.minScore} % de ressemblance. Plus proches : ${list}.`,
        );
        if (r.recognized) setLastRef({ reference: r.recognized.reference, brand: r.recognized.brand ?? undefined });
      } catch (e) {
        setInfo(errorText(e));
      }
    });

  /** Ajoute la signature de cette clé à la base locale, sous la référence saisie. */
  const learnThisBlank = () => {
    if (!image) return;
    const reference = window.prompt('Référence de l’ébauche (ex. AB12) :', lastRef.reference ?? '')?.trim();
    if (!reference) return;
    const brand = window.prompt('Marque (facultatif) :', lastRef.brand ?? '')?.trim() || undefined;
    return withBusy(async () => {
      try {
        const r = await api.learnBlank(image, reference, brand, faces ? face : 'recto');
        setLastRef({ reference, brand });
        setInfo(`Ébauche ${r.reference} apprise (${r.samples} signature${r.samples > 1 ? 's' : ''}).`);
      } catch (e) {
        setInfo(errorText(e));
      }
    });
  };

  const exportBlank = () =>
    image &&
    withBusy(async () => {
      try {
        const scale = mmAxes?.mmPerPx ?? null;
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
        const res = await api.fetchImage(api.blankPngUrl(image));
        if (!res.ok) throw new Error('Aucune clé détectée sur la photo.');
        download(await res.blob(), 'ebauche_cle.png');
        setInfo('Ébauche détourée enregistrée (PNG recadré, fond transparent).');
      } catch (e) {
        setInfo(errorText(e));
      }
    });

  const startAnnotation = () => {
    if (!image) return;
    setMode('annotate');
    setAnnotationStart(null);
    setInfo(
      mobile
        ? snapToEdge
          ? 'Repère accroché au contour : appuyez sur la lame à l’endroit voulu — la loupe grossit sous votre doigt, glissez pour viser la croix puis relâchez pour poser le repère (pincez pour zoomer avant de viser).'
          : 'Repère visuel : appuyez sur le premier point, puis sur le second (la loupe grossit sous votre doigt ; glissez pour viser).'
        : snapToEdge
        ? 'Repère accroché au contour : cliquez sur la lame à l’endroit voulu ; le repère se place droit, d’un bord à l’autre. Échap pour terminer.'
        : 'Repère visuel : cliquez sur le premier point puis sur le second. Deux clics, sans glisser.',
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
      if (!annotationStart) {
        setAnnotationStart(pt);
        setInfo('Cran de butée placé. Appuyez maintenant sur la pointe de la clé.');
        return;
      }
      const head = annotationStart;
      void withBusy(async () => {
        try {
          const snapped = await api.scaleEnds(image.id, head, pt, 'butee');
          // Axe Y aligné sur le point placé au cran de butée (l'axe X reste collé au bord bas de la lame).
          const res = { ...snapped, ...originAt(snapped, head) };
          // Échelle de l'image (px) : aucune dimension à saisir.
          setScaleFrame(null);
          setAxes(await pxAxesOf(res));
          setAnnotationStart(null);
          setMode('pan');
          // Seule la pointe est accrochée : l'axe Y suit le point placé au cran de butée.
          const loose = res.snapped[1] ? 0 : 1;
          setInfo(
            `Axes X,Y, cran de butée → pointe : ${res.lengthPx.toFixed(1)} px (échelle de l'image), axe X collé au bas de la tête.` +
              (loose ? ' Pointe non accrochée : appui trop loin de la clé.' : ''),
          );
        } catch (e) {
          setAnnotationStart(null);
          setInfo(errorText(e));
        }
      });
      return;
    }
    if (mode === 'annotate' && snapToEdge) {
      void withBusy(async () => {
        try {
          const snapped = await api.snapMarker(image.id, pt);
          // Repère toujours parallèle à l'axe Y, bas posé sur l'axe X (bas de la tête, pas sur l'ombre).
          const segment = axes ? bottomOnXAxis(snapped.segment, axes.frame) : parallelToY(snapped.segment, yDir(undefined));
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

  /** Rotation de 90° de l'AFFICHAGE : la photo, les repères et les axes ne bougent pas dans l'image. */
  const rotate = (clockwise: boolean) => {
    if (!image) return;
    const pl = placeOf(image);
    const img = { ...image, place: { ...pl, angle: pl.angle + (clockwise ? Math.PI / 2 : -Math.PI / 2) } };
    setImage(img);
    // Échelle en pixels : réalignée sur la nouvelle inclinaison de l'affichage.
    if (axes && axes.unit === 'px') {
      const a = axes;
      void glueToKey(img, alignFrameToDisplay(a.frame, img.place.angle, img.place.flip)).then((frame) => setAxes({ ...a, frame }));
    }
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
      try {
        // Axes posés cran de butée → pointe s'ils viennent d'être placés, sinon axes existants, sinon repère automatique.
        const frame = scaleFrame ?? axes?.frame ?? toHeadBottom(await api.keyFrame(image));
        setScaleFrame(null);
        const mmPerPx = keyLengthMm / frame.lengthPx;
        // Perspective : position de la caméra estimée sur la lame (échelle saisie, sans pièce de référence).
        const pose = await api.pose(image, { mmPerPx }).catch(() => null);
        setAxes({ frame, keyLengthMm, stepMm, mmPerPx, pose, unit: 'mm' });
        // Repères créés à partir des écarts saisis (butée → 1, 1 → 2, …), parallèles à Y.
        if (gapsMm.length) {
          setAnnotations(markersFromGaps(frame, mmPerPx, gapsMm));
          setMarkerMm([]);
          setSelected(new Set());
          setTab(1);
        }
        // Recto / verso : la même dimension de clé calibre aussi l'autre face (sa propre longueur en pixels).
        if (faces) {
          const other: Face = face === 'recto' ? 'verso' : 'recto';
          const snap = faces[other];
          try {
            const f2 = snap.axes?.frame ?? toHeadBottom(await api.keyFrame(snap.image));
            // Même clé sur les deux faces : mm/px de l'autre face = mm/px de celle-ci × (longueur auto ici ÷ longueur auto là-bas).
            const [autoHere, autoThere] = await Promise.all([api.keyFrame(image), api.keyFrame(snap.image)]);
            const mm2 = mmPerPx * (autoHere.lengthPx / autoThere.lengthPx);
            const pose2 = await api.pose(snap.image, { mmPerPx: mm2 }).catch(() => null);
            setFaces({ ...faces, [other]: { ...snap, axes: { frame: f2, keyLengthMm, stepMm, mmPerPx: mm2, pose: pose2, unit: 'mm' } } });
          } catch {
            /* pas de clé détectée sur l'autre face : elle reste sans axes */
          }
        }
        setInfo(
          `Axes X,Y : échelle chiffrée (${keyLengthEnc.toLocaleString('fr-FR')} saisis = ${frame.lengthPx.toFixed(1)} px) ; graduations tous les ${stepMm.toLocaleString('fr-FR')} mm. ` +
            (pose
              ? `Perspective : caméra à ${pose.distanceMm} mm, inclinée de ${pose.tiltDeg}° (focale supposée ${pose.intrinsics.focal35} mm éq. 24×36).`
              : 'Perspective non calculable : échelle uniforme (indicative).'),
        );
      } catch (e) {
        setInfo(errorText(e));
      }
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

  /** Axes X,Y en pixels de l'image (aucune dimension saisie) sur un repère cran de butée → pointe. */
  const pxAxesOf = async (frame: KeyFrame, img: LoadedImage | null = image): Promise<Axes> => {
    // Échelle alignée sur l'inclinaison de l'image affichée (X horizontal, Y vertical à l'écran) ; la photo ne tourne pas.
    let f = img ? alignFrameToDisplay(frame, placeOf(img).angle, placeOf(img).flip) : frame;
    if (img) f = await glueToKey(img, f);
    return { frame: f, keyLengthMm: Math.round(f.lengthPx), stepMm: 10, mmPerPx: 1, unit: 'px', pose: null };
  };

  /** Axe X collé à la clé : décalé le long de Y jusqu'à toucher le bas de la tête (tangent), sans la couper. */
  const glueToKey = async (img: LoadedImage, f: KeyFrame): Promise<KeyFrame> => {
    try {
      const { offset } = await api.axisTangent(img.id, f.origin, f.u, f.n);
      const o = Number.isFinite(offset) ? offset : 0;
      // L'axe X est le bas de la clé : Y commence à 0 sur l'axe (origin = 0 de l'échelle = cran de butée).
      return { ...f, origin: [f.origin[0] + o * f.n[0], f.origin[1] + o * f.n[1]], yMin: 0, yMax: Math.max(1, f.yMax - o) };
    } catch {
      return { ...f, yMin: 0 };
    }
  };

  /**
   * Cran de butée et pointe placés automatiquement (moteur key-ends) : axes X,Y à l'échelle de l'image (px),
   * axe Y sur le cran de butée trouvé, axe X sur le bas de la tête. Aucune dimension n'est demandée.
   */
  /** Axes X,Y d'une photo dès l'envoi : cran de butée et pointe automatiques, sinon repère de la clé (px). */
  const autoAxes = async (img: LoadedImage): Promise<Axes | null> => {
    try {
      const r = await api.autoKeyEnds(img);
      return await pxAxesOf({ ...r.ends, ...originAt(r.ends, r.butee) }, img);
    } catch {
      return pixelAxes(img);
    }
  };

  const autoPlaceEnds = async (img: LoadedImage | null = image) => {
    if (!img) return;
    // Outil 6 : axe X déjà calculé par le serveur avec le placement (dos de la lame, bas de la tête) : posé tel quel.
    const pl = placed.current.get(`${img.id}:${img.version}`);
    if (pl?.axe) {
      const f: KeyFrame = { ...pl.axe, yMin: 0 };
      setMode('pan');
      setAnnotationStart(null);
      setScaleFrame(null);
      const ech = pl.echelle;
      if (ech) {
        // Lot 8 : échelle en mm posée avec le placement (référence reconnue, deux cotes).
        setAxes({ frame: f, keyLengthMm: Math.round(f.lengthPx * ech.mmPerPx * 100) / 100, stepMm: 1, mmPerPx: ech.mmPerPx, mmPerPxY: ech.mmPerPxY, unit: 'mm', pose: null });
        setRefScale({ imageId: img.id, libelle: ech.reference });
        setLastRef((p) => ({ ...p, reference: ech.reference }));
      } else {
        setAxes({ frame: f, keyLengthMm: Math.round(f.lengthPx), stepMm: 10, mmPerPx: 1, unit: 'px', pose: null });
      }
      const r = pl.ends;
      setInfo(
        `Cran de butée et pointe placés automatiquement : ${f.lengthPx.toFixed(1)} px, axe X parallèle au dos de la lame et collé au bas de la tête` +
          (r?.shoulderFound ? `, confiance ${Math.round(r.confidence * 100)} %.` : ' — épaulement peu net : vérifiez ou utilisez « X,Y » manuel.') +
          (ech
            ? ` Échelle ${ech.reference} (${ech.score} %) : ${(ech.mmPerPx * 1000).toFixed(2)} µm/px` +
              (ech.ecartPct === null ? ' (une seule cote).' : ech.coherente ? `, cotes cohérentes (écart ${ech.ecartPct} %).` : ` — écart X / Y de ${ech.ecartPct} % : vérifiez la référence ou la prise de vue.`)
            : ''),
      );
      return;
    }
    try {
      const r = await api.autoKeyEnds(img);
      const res = { ...r.ends, ...originAt(r.ends, r.butee) };
      setMode('pan');
      setAnnotationStart(null);
      setScaleFrame(null);
      setAxes(await pxAxesOf(res, img));
      setInfo(
        `Cran de butée et pointe placés automatiquement : ${res.lengthPx.toFixed(1)} px (échelle de l'image)` +
          (r.shoulderFound ? `, confiance ${Math.round(r.confidence * 100)} %.` : ' — épaulement peu net, cran de butée estimé : vérifiez ou utilisez « X,Y » manuel.'),
      );
    } catch (e) {
      setAxes(await pixelAxes(img));
      setInfo(`Placement automatique impossible : ${errorText(e)} Utilisez « X,Y » pour placer le cran de butée et la pointe à la main.`);
    }
  };

  const startScale = () => {
    if (!image) return;
    setMode('scale');
    setAnnotationStart(null);
    setScaleFrame(null);
    setInfo('Axes X,Y : appuyez sur le cran de butée (épaulement qui limite l’entrée dans le cylindre), puis sur la pointe de la clé. Échelle de l’image (px), rien à saisir. Échap pour annuler.');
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

  const exportCutout = () =>
    image &&
    withBusy(async () => {
      try {
        const res = await api.fetchImage(api.cutoutUrl(image));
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
        const png = await (await api.fetchImage(api.imageUrl(image, 'png'))).blob();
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
        setMarkerMm([]);
        setAxes(session.axes);
        setFaces(null);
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
    { label: 'Tracer repère', short: 'Repère', icon: <LinearScaleIcon />, onClick: startAnnotation, primary: true },
    { label: 'X,Y : cran de butée → pointe', short: 'X,Y', icon: <AddIcon />, onClick: startScale },
    { label: 'Effacer repères', short: 'Effacer', icon: <DeleteSweepIcon />, onClick: clearAnnotations },
    { label: 'Enregistrer image', short: 'Image', icon: <SaveIcon />, onClick: saveAnnotated },
    { label: 'Analyser', short: 'Analyser', icon: <AnalyticsIcon />, onClick: analyze },
    { label: 'Exporter rapport', short: 'Rapport', icon: <FileDownloadIcon />, onClick: exportReport },
  ];

  const menu: Array<{ title: string; items: DrawerItem[] }> = [
    {
      title: 'Session',
      items: [
        { label: 'Ouvrir depuis l’ordinateur', icon: <ComputerIcon />, onClick: () => photoInput.current?.click() },
        { label: 'Scanner une clé (caméra)', icon: <CameraAltIcon />, onClick: () => setScanner(true) },
        { label: 'Questionnaire du scan (améliorer cleservia)', icon: <QuizIcon />, onClick: () => (image && keyKind ? setFormOpen(true) : setInfo('Ouvrez ou scannez une clé : le questionnaire porte sur le scan affiché.')) },
        { label: 'Tableau de bord du modèle (cleservia)', icon: <InsightsIcon />, onClick: () => setDashboardOpen(true) },
        { label: 'Journal des derniers scans (cleservia)', icon: <HistoryIcon />, onClick: () => setScanLogOpen(true) },
        { label: 'Profondeurs des creux (mm), tous les scans', icon: <HistoryIcon />, onClick: () => setDepthsOpen(true), hint: 'Export CSV' },
        { label: 'Appareil photo du téléphone', icon: <CameraAltIcon />, onClick: () => cameraInput.current?.click() },
        { label: 'Identifier la clé (recto / verso)', icon: <KeyIcon />, onClick: () => setIdentifyOpen(true) },
        { label: 'Catalogues d’ébauches (Silca, JMA…)', icon: <KeyIcon />, onClick: () => setCatalogOpen(true), hint: 'Extension navigateur, OCR, proxy' },
        { label: 'Sauver session', icon: <SaveAltIcon />, onClick: saveSession, hint: 'Ctrl+S' },
        { label: 'Ouvrir session', icon: <FolderOpenIcon />, onClick: () => sessionInput.current?.click() },
        { label: 'Exporter clé détourée (PNG)', icon: <ContentCutIcon />, onClick: exportCutout },
        { label: 'Récupérer l’ébauche (JSON : dimensions, contour)', icon: <KeyIcon />, onClick: exportBlank },
        { label: 'Ébauche détourée recadrée (PNG)', icon: <KeyIcon />, onClick: exportBlankPng },
        { label: 'Reconnaître l’ébauche (base locale)', icon: <KeyIcon />, onClick: recognizeBlank },
        { label: 'Apprendre l’ébauche de cette clé…', icon: <KeyIcon />, onClick: learnThisBlank },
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
        { label: 'Profil dense (repères cran → pointe)', checked: showDense, onClick: () => setShowDense(!showDense) },
        { label: 'Repères des creux automatiques', checked: autoCreux, onClick: () => setAutoCreux(!autoCreux) },
        { label: 'Palette couleur et ombre…', icon: <PaletteIcon />, onClick: () => void openPalette() },
        { label: 'Vue 3D de la caméra (three.js)', checked: show3d, onClick: () => setShow3d(!show3d) },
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
        { label: 'Axes X,Y : cran de butée → pointe (mm)', icon: <AddIcon />, onClick: startScale },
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

  /** Lecture du code de taille sur la photo affichée, avec l'échelle des axes X,Y et le pas de profondeur. */
  const readBitting = async () => {
    if (!image) return;
    setBittingBusy(true);
    setBittingError(null);
    try {
      setBitting(
        await api.bitting(image, {
          mmPerPx: mmAxes?.mmPerPx ?? null,
          depthStepMm: depthStep.mm,
          stepSource: depthStep.fromCatalog ? 'catalogue' : 'client',
        }),
      );
    } catch (e) {
      setBitting(null);
      setBittingError(e instanceof Error ? e.message : String(e));
    } finally {
      setBittingBusy(false);
    }
  };
  // Relecture automatique : nouvelle photo (ou rotation), nouvelle échelle, nouveau pas.
  useEffect(() => {
    if (image && (SHOW_BITTING || SHOW_PROFILE)) void readBitting();
    else setBitting(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image?.id, image?.version, mmAxes?.mmPerPx, depthStep.mm]);


  // Rapport et repères : panneau du bas sur ordinateur, feuille glissante (« Résultats ») sur smartphone.
  const resultsPanel = (
    <>
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="fullWidth" sx={{ minHeight: 40, '& .MuiTab-root': { minHeight: 40 } }}>
        <Tab label="Rapport" />
        <Tab label={`Repères (${annotations.length})`} />
      </Tabs>
      <Box sx={{ overflow: 'auto', flex: 1 }}>
        {tab === 0 ? (
          <>
          {dense && <DenseProfileCard dense={dense} />}
          <Box component="pre" sx={{ m: 0, p: 1.5, fontFamily: 'Consolas, "Roboto Mono", monospace', fontSize: { xs: 11, sm: 13 }, whiteSpace: 'pre-wrap' }}>
            {results}
          </Box>
          </>
        ) : (
          <>
            {image && SHOW_BITTING && (
              <BittingCard
                bitting={bitting}
                loading={bittingBusy}
                error={bittingError}
                stepMm={depthStep.mm}
                stepFromCatalog={depthStep.fromCatalog}
                onStep={(mm) => setDepthStep({ mm, fromCatalog: false })}
                onRead={() => void readBitting()}
              />
            )}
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
              measured={refMesures()}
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
          <Chip size="small" color="warning" label={mode === 'manual' ? 'Calibration' : mode === 'origin' ? 'Origine des axes' : mode === 'scale' ? (annotationStart ? 'X,Y : pointe' : 'X,Y : cran de butée') : 'Tracé des repères'} onDelete={stopMode} />
        )}
      </Box>

      <Box sx={{ position: 'relative', flex: 1, display: 'flex', flexDirection: 'column', minHeight: 180 }}>
      {mmAxes && image && (
        <ScaleNudge umPerPxX={mmAxes.mmPerPx * 1000} umPerPxY={(mmAxes.mmPerPxY ?? mmAxes.mmPerPx) * 1000} onNudge={nudgeScale} compact={mobile} />
      )}
      {(() => {
        const main = (
          <Viewer
            source={source ?? preview}
            width={image?.width ?? preview?.width ?? 0}
            height={image?.height ?? preview?.height ?? 0}
            place={viewPlace}
            onSize={(w, h) => (canvasSize.current = { w, h })}
            onFit={() => fit()}
            mode={mode}
            pts={calib.pts}
            annotations={annotations}
            annotationStart={annotationStart}
            axes={axes}
            butee={viewButee}
            factorX={factor.x}
            aiAxis={axes?.frame.u ?? null}
            bitting={SHOW_PROFILE && !showOriginal && !(showDense && dense) ? bitting : null}
            dense={showDense && !showOriginal ? dense : null}
            depths={showOriginal ? null : markerDepths}
            guides={viewGuides}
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
        {keyKind && !showOriginal && <KeyKindBadge info={keyKind} />}
        {show3d && mmAxes?.pose && <Pose3DView pose={mmAxes.pose} onClose={() => setShow3d(false)} />}
        {!image && !busy && (
          // Accueil : scanner directement depuis l'app, ou importer une photo.
          <div className="pointer-events-none absolute inset-0 z-[3] flex items-center justify-center p-5">
            <div className="pointer-events-auto w-full max-w-sm rounded-3xl bg-white/95 p-6 text-center shadow-2xl ring-1 ring-black/5 backdrop-blur">
              <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-sky-400 to-blue-700 text-white shadow-lg">
                <KeyIcon />
              </div>
              <h2 className="mb-1 text-lg font-bold text-slate-900">Scanner une clé</h2>
              <p className="mb-5 text-sm text-slate-500">Clé à plat sur un fond uni : détourage, butée, pointe et creux sont trouvés automatiquement.</p>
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

      {mobile && formOpen && keyKind && (
        // Smartphone : questionnaire SOUS le rendu (la zone photo rétrécit et la clé est recentrée), jamais par-dessus.
        <ScanForm
          key={image?.id}
          mobile
          detected={{ kind: keyKind.kind, creux: keyKind.creux, profondeurs: dense?.creux.map((c) => c.profondeurReelleMm ?? c.hauteurDosMm ?? null) }}
          onSubmit={submitScanForm}
          references={refSuggest}
          onDims={calibrateFromForm}
          onClose={() => {
            setFormOpen(false);
            window.setTimeout(() => fit(), 80);
          }}
          onLayout={() => fit()}
        />
      )}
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
            results={annotations.length + (dense?.creux.length ?? 0)}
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
      {!mobile && formOpen && keyKind && <ScanForm key={image?.id} mobile={false} detected={{ kind: keyKind.kind, creux: keyKind.creux, profondeurs: dense?.creux.map((c) => c.profondeurReelleMm ?? c.hauteurDosMm ?? null) }} onSubmit={submitScanForm} references={refSuggest} onDims={calibrateFromForm} onClose={() => setFormOpen(false)} />}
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
}

interface DrawerItem {
  label: string;
  onClick: () => unknown;
  icon?: ReactNode;
  checked?: boolean;
  hint?: string;
}
