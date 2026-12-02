import { type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  SwipeableDrawer,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import AddPhotoAlternateIcon from '@mui/icons-material/AddPhotoAlternate';
import KeyIcon from '@mui/icons-material/Key';
import LogoutIcon from '@mui/icons-material/Logout';
import { deconnexion } from './lib/auth';
import LinearScaleIcon from '@mui/icons-material/LinearScale';
import StraightenIcon from '@mui/icons-material/Straighten';
import AssessmentIcon from '@mui/icons-material/Assessment';
import AddCircleOutlineIcon from '@mui/icons-material/AddCircleOutline';
import RemoveCircleOutlineIcon from '@mui/icons-material/RemoveCircleOutline';
import SwapVertIcon from '@mui/icons-material/SwapVert';
import TaskAltIcon from '@mui/icons-material/TaskAlt';
import LockIcon from '@mui/icons-material/Lock';
import SettingsIcon from '@mui/icons-material/Settings';
import ExploreIcon from '@mui/icons-material/Explore';
import ContrastIcon from '@mui/icons-material/Contrast';
import { noirEtBlanc } from './lib/noir-blanc';
import { Compass } from './components/Compass';
import { ParametresAffichage } from './components/ParametresAffichage';
import { creuxParMinimums } from './lib/creux-minimums';
import { AFFICHAGE_DEFAUT, type Affichage } from './types';
import * as api from './lib/api';
import { alignFrameToDisplay, alongY, teethAndFlatGuides, buteeHeightPx, buteeMarker, dist, entreButeePointe, fitPlaced, originAt, parallelToY, placeOf, toHeadBottom, yDir } from './lib/geometry';
import { type PreparedPhoto, preparePhoto } from './lib/photo';
import { estPdf, pagePdf } from './lib/pdf-page';
import { type QualitePhoto, SEUILS_DEFAUT, type SeuilsPhoto, assessPhoto } from './lib/quality';
import { depthMm } from './lib/depth';
import { adjustImage } from './lib/adjust';
import { viewStore } from './lib/viewStore';
import { Viewer } from './components/Viewer';
import { MeasureTable } from './components/MeasureTable';

/** Carte « Code de taille » sous la visualisation : masquée (et plus lue automatiquement). */
const SHOW_BITTING = false;
/** Profil de taille superposé à la photo (courbe de hauteur de lame + coupes numérotées) : lu automatiquement. */
const SHOW_PROFILE = true;
import { AntiOcrShield } from './components/AntiOcr';
import { EcartsCard } from './components/EcartsCard';
import { KeyKindBadge, type KeyKindInfo, keyKindOf } from './components/KeyKindBadge';
import { DepthsDialog } from './components/DepthsDialog';
import { ControleBadge } from './components/ControleBadge';
import { controlerGeometrie } from './lib/controle';
import { FabRefFields } from './components/FabRefFields';
import { LoadingSteps } from './components/LoadingSteps';
import { ErrorPanel } from './components/ErrorPanel';
import { type ErreurLisible, expliquer } from './lib/erreurs';
import { type EtapeEtat, type EtapeId, type EtapesEtat, avancement, etapesVides } from './lib/etapes';
import {
  EMPTY_CALIBRATION,
  type Annotation,
  type Axes,
  type Bitting,
  type Calibration,
  type Creux,
  type DenseProfile,
  type Dent,
  type KeyFrame,
  type LoadedImage,
  type Mode,
  type Point,
  type ToolEdit,
} from './types';

const INITIAL_INFO = 'Ouvrez une photo. Molette : zoom ; glisser : déplacer ; double-clic : ajuster.';
/** Erreur en une ligne lisible (ce qui a échoué — quoi faire) pour le bandeau d'information. */
const errorText = (e: unknown) => {
  const x = expliquer(e);
  return `${x.titre} — ${x.action}`;
};

/**
 * Repères de creux toujours numérotés de la butée vers la pointe : triés par leur position le long de l'axe X
 * (projection du milieu de chaque repère, origine au cran de butée). Sans axes : de gauche à droite.
 */
function ordonnerReperes(list: Annotation[], frame: KeyFrame | null | undefined): Annotation[] {
  const lu = frame ? Math.hypot(frame.u[0], frame.u[1]) || 1 : 1;
  const u: Point = frame ? [frame.u[0] / lu, frame.u[1] / lu] : [1, 0];
  const o: Point = frame ? frame.origin : [0, 0];
  const x = (a: Annotation) => ((a[0][0] + a[1][0]) / 2 - o[0]) * u[0] + ((a[0][1] + a[1][1]) / 2 - o[1]) * u[1];
  return list.map((a) => ({ a, x: x(a) })).sort((p, q) => p.x - q.x).map((e) => e.a);
}

/** Corrections faites à la main sur une photo (déplacements cumulés), enregistrées avec les placements manuels. */
interface Corrections {
  imageId: string;
  butee: number;
  pointe: number;
  axe: number;
  creux: number[];
  reperes: number;
  plat: number;
  dent: number;
  ajoutes: number;
  retires: number;
  double: boolean | null;
  /** Avis sur le repérage de la clé et l'outil ombre / clé. */
  reperage: 'ok' | 'fond' | 'rogne' | null;
  ombre: 'ok' | 'ombre' | 'rogne' | null;
}
const correctionsVides = (imageId: string): Corrections => ({
  imageId, butee: 0, pointe: 0, axe: 0, creux: [], reperes: 0, plat: 0, dent: 0, ajoutes: 0, retires: 0, double: null,
  reperage: null, ombre: null,
});

export default function App() {
  const [image, setImage] = useState<LoadedImage | null>(null);
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  // Outil 1 : aperçu affiché dès la sélection de la photo (avant l'envoi et le détourage), puis réutilisé comme photo
  // affichée (pas de nouveau téléchargement depuis le serveur).
  const [preview, setPreview] = useState<ImageBitmap | null>(null);
  const preloaded = useRef(new Map<string, ImageBitmap>());
  // Outil 2 : clé détourée composée dès que le masque est prêt, en parallèle du placement (clé « id:version »).
  // Outil 6 : placement complet rendu par le serveur (axe X compris), réutilisé sans nouvel appel.
  const placed = useRef(new Map<string, Awaited<ReturnType<typeof api.placementInit>>>());
  // Début du chargement de la photo (mesure du temps d'affichage de la clé détourée).
  // Lot 13 : seuils du contrôle qualité (appris dans cleservia), chargés une fois au démarrage.
  const seuils = useRef<SeuilsPhoto>(SEUILS_DEFAUT);
  useEffect(() => {
    api.seuilsPhoto().then((s) => (seuils.current = { nettete: s.nettete, sombre: s.sombre, reflets: s.reflets, bouge: s.bouge })).catch(() => undefined);
  }, []);
  const qualite = useRef<QualitePhoto | null>(null);
  const [calib, setCalib] = useState<Calibration>(EMPTY_CALIBRATION);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  /** Paramètres d'affichage des outils (gardés dans ce navigateur) ; outils déjà affichés cochés par défaut. */
  const [affichage, setAffichageState] = useState<Affichage>(() => {
    try {
      const v = JSON.parse(localStorage.getItem('affichage-outils') ?? 'null');
      return v && typeof v === 'object' ? { ...AFFICHAGE_DEFAUT, ...v } : AFFICHAGE_DEFAUT;
    } catch {
      return AFFICHAGE_DEFAUT;
    }
  });
  const setAffichage = (a: Affichage) => {
    setAffichageState(a);
    try {
      localStorage.setItem('affichage-outils', JSON.stringify(a));
    } catch {
      /* stockage indisponible : réglage gardé pour la session */
    }
  };
  const [parametresOpen, setParametresOpen] = useState(false);
  /** Confiance du côté des dents (vote géométrique) pour la photo affichée ; « Retourner » proposé si elle est basse. */
  const [confianceDents, setConfianceDents] = useState<{ imageId: string; confiance: number; inverse: boolean } | null>(null);
  const annotationsRef = useRef<Annotation[]>([]);
  annotationsRef.current = annotations;
  /** Écart réel saisi par l'utilisateur entre chaque repère et le précédent (le premier : la butée), en mm ; null = non saisi. */
  const [, setMarkerMm] = useState<Array<number | null>>([]);
  const [mode, setMode] = useState<Mode>('pan');
  /** Boussole d'orientation affichée (outil Orientation). */
  const [boussole, setBoussole] = useState(false);
  /** Outil « Noir et blanc » : 0 = photo, 1 = clé en blanc sur fond noir, 2 = noir et blanc en transparence sur la photo. */
  const [noirBlanc, setNoirBlanc] = useState<0 | 1 | 2>(0);
  const [masqueNB, setMasqueNB] = useState<{ key: string; bmp: ImageBitmap } | null>(null);
  const [annotationStart, setAnnotationStart] = useState<Point | null>(null);
  const [brightness, setBrightness] = useState(0);
  const [contrast, setContrast] = useState(1);
  const [showOriginal, setShowOriginal] = useState(false);
  /** Cran de butée du placement automatique : trouvé (épaulement net) et confiance, par photo. */
  const [buteeInfo, setButeeInfo] = useState<{ imageId: string; trouvee: boolean; confiance: number } | null>(null);
  const [info, setInfo] = useState(INITIAL_INFO);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [snapToEdge] = useState(true);
  // Profil dense (repères du cran de butée à la pointe, creux et statistiques), recalculé avec les axes.
  const [dense, setDense] = useState<DenseProfile | null>(null);
  const [showDense] = useState(true);
  // Repères des creux tracés automatiquement (un par creux du profil dense) ; ceux tracés à la main sont gardés.
  const [autoCreux] = useState(true);
  // Repères automatiques reconnus par leur haut (fond du creux) : ils survivent aux recalages des axes.
  const autoTops = useRef<Set<string>>(new Set());
  /** Repères placés ou replacés par l'utilisateur : plus jamais déplacés, recollés ni remplacés automatiquement. */
  const manuels = useRef<WeakSet<Annotation>>(new WeakSet());
  /** Échelle saisie (par photo) : figée, plus aucun outil automatique ne la change (mm/px, axes, origine). */
  const echelleFixe = useRef<{
    imageId: string;
    /** mm/px X et Y saisis : jamais recalculés, quel que soit l'outil déplacé (axe, échelle, pointe, butée). */
    echelle: Pick<Axes, 'unit' | 'mmPerPx' | 'mmPerPxY' | 'keyLengthMm' | 'stepMm'>;
    /** Distances tapées par l'utilisateur (mm), affichées telles quelles. */
    saisie: { x?: number; y?: number };
    /** Écart (px) côté bas lame → côté haut lame au moment de la saisie : fixe, il vaut toujours la distance Y saisie. */
    ecartPx: number | null;
  } | null>(null);
  /** Photo dont un repère de creux a été placé, déplacé ou retiré par l'utilisateur : plus aucun repère ajouté ni bougé automatiquement. */
  const reperesTouches = useRef<string | null>(null);
  /** Nombre de creux saisi dans « Échelle » (par photo). */
  const [nbCreuxSaisi, setNbCreuxSaisi] = useState<{ imageId: string; n: number } | null>(null);
  const nbCreuxRef = useRef<number | null>(null);
  /** Nombre de creux venant d'être saisi : les repères automatiques sont choisis à nouveau, même après une retouche. */
  const selectionDemandee = useRef(false);
  nbCreuxRef.current = image && nbCreuxSaisi?.imageId === image.id ? nbCreuxSaisi.n : null;
  const echelleFixee = (id?: string | null) => !!id && echelleFixe.current?.imageId === id;
  // Perceptrons par photo : corrections d'orientation appliquées et facteur d'échelle (log), pour l'affinage.
  const hints = useRef(new Map<string, { miroir: boolean; retournee: boolean; echelle: number }>());
  // Autre face (recto / verso) affichée en même temps, même zoom.
  const [, setOtherBitmap] = useState<ImageBitmap | null>(null);
  const [axes, setAxes] = useState<Axes | null>(null);
  /**
   * Barres « dent la plus haute » / « côté plat » (ou les deux bords à dent d'un double profil) attachées à l'échelle :
   * gardées en coordonnées de l'échelle (x en fraction de la longueur butée → pointe, y en px le long de Y). Quand
   * l'échelle est déplacée ou étirée, elles la suivent au lieu d'être recalculées ; `manuel` : barre replacée à la main.
   */
  const [guidePin, setGuidePin] = useState<{ imageId: string; segs: Record<number, [Point, Point]>; manuel: Record<number, boolean> } | null>(null);
  /** Placement validé et fixé par l'utilisateur (outils verrouillés, enregistré dans cleservia). */
  const [valide, setValide] = useState<{ imageId: string; at: string } | null>(null);
  const fixe = !!image && valide?.imageId === image.id;
  const fixeRef = useRef(fixe);
  fixeRef.current = fixe;
  /** Double profil choisi par l'utilisateur (sinon celui détecté par le profil dense). */
  const [doubleChoix, setDoubleChoix] = useState<{ imageId: string; v: boolean } | null>(null);
  const double = image && doubleChoix?.imageId === image.id ? doubleChoix.v : !!dense?.doubleProfil;
  const pins = image && guidePin?.imageId === image.id ? guidePin : null;
  /** Point de la photo → coordonnées de l'échelle (fraction de longueur, px le long de Y), et retour. */
  const frameIO = (f: KeyFrame) => {
    const lu = Math.hypot(f.u[0], f.u[1]) || 1;
    const u: Point = [f.u[0] / lu, f.u[1] / lu];
    const n = yDir(f);
    const L = Math.max(1, f.lengthPx);
    return {
      local: (p: Point): Point => [((p[0] - f.origin[0]) * u[0] + (p[1] - f.origin[1]) * u[1]) / L, (p[0] - f.origin[0]) * n[0] + (p[1] - f.origin[1]) * n[1]],
      world: (q: Point): Point => [f.origin[0] + q[0] * L * u[0] + q[1] * n[0], f.origin[1] + q[0] * L * u[1] + q[1] * n[1]],
    };
  };
  /** Barres affichées : celles du profil dense, remplacées par les barres attachées à l'échelle. */
  const editedGuides = useMemo(() => {
    if (!axes) return null;
    const mmY = axes.unit === 'px' ? null : (axes.mmPerPxY ?? axes.mmPerPx);
    const base = dense ? teethAndFlatGuides(axes.frame, dense.lines, mmY, double, dense.niveaux) : [];
    const io = frameIO(axes.frame);
    const segs = pins?.segs ?? {};
    // Profil en cours de recalcul : les barres attachées restent affichées.
    // Deux barres : côté haut lame et côté bas lame (un ou deux profils) ; les profils sont toujours entre les deux.
    const noms = ['Côté haut lame', 'Côté bas lame · 0'];
    const out = [0, 1]
      .map((i) => {
        const pin = segs[i];
        const g = base[i] ?? (pin ? { seg: [pin[0], pin[1]] as Annotation, label: noms[i] } : null);
        if (!g) return null;
        const label = g.label;
        // Toujours entre l'axe de la butée et celui de la pointe, même replacée ou étendue à la main.
        return { label, seg: entreButeePointe(pin ? ([io.world(pin[0]), io.world(pin[1])] as Annotation) : g.seg, axes.frame) as Annotation };
      })
      .filter((g): g is { label: string; seg: Annotation } => !!g);
    if (out.length < 2) return out.length ? out : null;
    // Écart plat → dent recalculé sur les barres affichées.
    const n = yDir(axes.frame);
    const y = (p: Point) => (p[0] - axes.frame.origin[0]) * n[0] + (p[1] - axes.frame.origin[1]) * n[1];
    // Échelle saisie : côté haut lame fixé à sa distance du côté bas lame, toujours égale à l'échelle Y de
    // l'utilisateur ; seules les distances des repères sont recalculées par rapport à cet écart.
    const fx = image && echelleFixee(image.id) ? echelleFixe.current! : null;
    if (fx?.ecartPx && fx.ecartPx > 0) {
      const dh = y(out[0].seg[0]) - y(out[1].seg[0]);
      const sens = dh >= 0 ? 1 : -1;
      const shift = sens * fx.ecartPx - dh;
      const mv = (p: Point): Point => [p[0] + shift * n[0], p[1] + shift * n[1]];
      out[0] = { ...out[0], seg: [mv(out[0].seg[0]), mv(out[0].seg[1])] as Annotation };
    }
    const gap = Math.abs(y(out[0].seg[0]) - y(out[1].seg[0]));
    const saisiY = fx?.saisie.y;
    const txt = saisiY != null ? `${saisiY.toFixed(2)} mm` : mmY && mmY > 0 ? `${(Math.round(gap * mmY * 100) / 100).toFixed(2)} mm` : `${Math.round(gap)} px`;
    out[0] = { ...out[0], label: `${out[0].label.split(' · ')[0]} · ${txt}` };
    return out;
  }, [axes, dense, pins, double]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Côté plat replacé à la main : les profondeurs se mesurent depuis lui (plus celles du serveur). */
  const flatEdited = !!pins?.manuel[1];
  /** Attache à l'échelle `f` les barres affichées (et la barre `index` à sa nouvelle place, replacée à la main). */
  const pinGuides = (f: KeyFrame, current: Array<{ seg: Annotation }> | null, index?: number, seg?: Annotation) => {
    if (!image) return;
    const io = frameIO(f);
    const segs: Record<number, [Point, Point]> = { ...(pins?.segs ?? {}) };
    (current ?? []).forEach((g, i) => {
      if (!segs[i]) segs[i] = [io.local(g.seg[0]), io.local(g.seg[1])];
    });
    const manuel = { ...(pins?.manuel ?? {}) };
    if (index !== undefined && seg) {
      segs[index] = [io.local(seg[0]), io.local(seg[1])];
      manuel[index] = true;
    }
    setGuidePin({ imageId: image.id, segs, manuel });
  };
  // Échelle posée par l'utilisateur (cran de butée → pointe), en attente de la longueur de lame saisie.
  const [, setScaleFrame] = useState<KeyFrame | null>(null);
  // Code de taille (profondeur de chaque coupe) et pas de profondeur du fabricant (catalogue ou saisi).
  const [bitting, setBitting] = useState<Bitting | null>(null);
  const [, setBittingBusy] = useState(false);
  const [, setBittingError] = useState<string | null>(null);
  const [depthStep] = useState<{ mm: number | null; fromCatalog: boolean }>({ mm: null, fromCatalog: false });
  const [lastRef, setLastRef] = useState<{ reference?: string; brand?: string }>({});
  // Recto / verso : chaque face garde sa photo, sa calibration, ses repères et ses axes X,Y.
  const [faces, setFaces] = useState<Record<Face, FaceSnap> | null>(null);
  const [face] = useState<Face>('recto');
  /**
   * Facteurs des mesures : racines réelles de a·t² + b·t + c = 0 (défaut 1, 8, 5 : −4 ± √11) ;
   * première racine → axe X (position X, écart), seconde → axe Y (profondeur, longueur). Valeurs absolues.
   */
  // Facteurs par jeton (photo affichée et autre face), résolus par le serveur.
  const [factorsByToken, setFactorsByToken] = useState<Record<string, { x: number; y: number }>>({});
  const [busy, setBusy] = useState(false);
  // Chargement : état de chaque outil (affiché dans la carte de chargement), message d'attente d'un nouvel essai.
  const [etapes, setEtapes] = useState<EtapesEtat>(etapesVides);
  const step = (id: EtapeId, etat: EtapeEtat, note?: string) => setEtapes((p) => ({ ...p, [id]: { etat, note } }));
  const [attente, setAttente] = useState<string | null>(null);
  // Erreur lisible affichée sous la photo (titre, cause, quoi faire) ; `retry` relance l'étape qui a échoué.
  const [erreur, setErreur] = useState<{ e: ErreurLisible; retry?: () => void } | null>(null);
  const [denseTry, setDenseTry] = useState(0);
  useEffect(() => {
    api.surAttente(setAttente);
    // Erreur d'affichage non prévue : montrée en clair au lieu de rester dans la console du navigateur.
    const onErr = (ev: ErrorEvent) => setErreur({ e: expliquer(ev.error ?? new Error(ev.message), 'Affichage') });
    const onRej = (ev: PromiseRejectionEvent) => {
      if ((ev.reason as Error | undefined)?.name !== 'AbortError') setErreur({ e: expliquer(ev.reason) });
    };
    window.addEventListener('error', onErr);
    window.addEventListener('unhandledrejection', onRej);
    return () => {
      api.surAttente(null);
      window.removeEventListener('error', onErr);
      window.removeEventListener('unhandledrejection', onRej);
    };
  }, []);
  const canvasSize = useRef({ w: 0, h: 0 });
  const placementError = useRef<unknown>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  /** Page du catalogue (PDF) en cours d'envoi : dimensions réelles en mm, l'échelle en découle. */
  const pageCatalogue = useRef<{ largeurMm: number; hauteurMm: number } | null>(null);
  const [depthsOpen, setDepthsOpen] = useState(false);
  /** Panneau affiché : repères de profondeur ou échelle de la clé. */
  const [panel, setPanel] = useState<'reperes' | 'echelle' | null>(() => (window.matchMedia('(min-width: 900px)').matches ? 'reperes' : null));
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down('md'));

  /** Photos téléchargées d'avance (id:version), pendant que le serveur fait le placement. */
  const prechargees = useRef(new Map<string, Promise<ImageBitmap>>());
  const chargerBitmap = (img: Parameters<typeof api.imageUrl>[0]) =>
    api
      .fetchImage(api.imageUrl(img))
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('Photo indisponible'))))
      .then((b) => createImageBitmap(b));
  const precharger = (img: Parameters<typeof api.imageUrl>[0]) => {
    const p = chargerBitmap(img);
    p.catch(() => undefined);
    prechargees.current.set(`${img.id}:${img.version}`, p);
    // Quelques photos seulement en attente.
    if (prechargees.current.size > 3) prechargees.current.delete(prechargees.current.keys().next().value as string);
  };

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
    const cle = `${image.id}:${image.version}`;
    const deja = prechargees.current.get(cle);
    prechargees.current.delete(cle);
    (deja ?? chargerBitmap(image))
      .then((bmp) => !cancelled && setBitmap(bmp))
      .catch((e) => !cancelled && setErreur({ e: expliquer(e, 'Affichage de la photo') }));
    return () => {
      cancelled = true;
    };
  }, [image?.id, image?.version]); // eslint-disable-line react-hooks/exhaustive-deps

  // Repères de creux : placés uniquement entre la barre « dent la plus haute » et la barre verte du côté plat
  // (gluedAnnotations), jamais recalés sur l'axe X de l'échelle bleue.

  // Profil dense : dès que les axes X,Y (cran de butée → pointe) existent ou changent, à l'échelle de l'image.
  const denseKey = axes ? [axes.frame.origin[0], axes.frame.origin[1], axes.frame.u[0], axes.frame.u[1], axes.frame.xMax, axes.unit ?? 'mm', axes.mmPerPx, axes.mmPerPxY ?? ''].map(String).join(',') : '';
  useEffect(() => {
    setDense(null);
    if (!image || !axes || !(axes.frame.xMax > 10)) return;
    let cancelled = false;
    const mm = axes.unit === 'mm' ? axes.mmPerPx : null;
    step('profil', 'encours');
    api
      .denseProfile(image.id, {
        origin: axes.frame.origin,
        u: axes.frame.u,
        n: axes.frame.n,
        lengthPx: axes.frame.xMax,
        mmPerPx: mm,
        mmPerPxY: mm ? (axes.mmPerPxY ?? mm) : null,
      })
      .then((d) => {
        if (cancelled) return;
        setDense(d);
        step('profil', 'ok', `${d.creux.length} creux`);
      })
      .catch((e) => {
        if (cancelled) return;
        step('profil', 'erreur');
        step('type', 'saute');
        setErreur({ e: expliquer(e, 'Profil dense et creux'), retry: () => setDenseTry((n) => n + 1) });
      });
    return () => {
      cancelled = true;
    };
  }, [image?.id, image?.version, denseKey, denseTry]); // eslint-disable-line react-hooks/exhaustive-deps

  // Repères des creux tracés automatiquement : à chaque profil dense, un repère par creux, du bas de la clé (découpage)
  // au fond du creux, parallèle à Y. Les anciens repères automatiques sont remplacés, les repères manuels restent.
  useEffect(() => {
    const key = (p: Point) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
    const prevTops = autoTops.current;
    const isAuto = (a: Annotation) => prevTops.has(key(a[0])) || prevTops.has(key(a[1]));
    const nbVoulu = nbCreuxRef.current;
    const demande = selectionDemandee.current;
    selectionDemandee.current = false;
    // Nombre de creux saisi (un seul profil) : minimums locaux de la fonction profil, N meilleurs choisis
    // (proéminence, régularité du pas, bords), les repères de l'utilisateur comptant d'office.
    const f0 = axes?.frame;
    const xDe = (a: Annotation) => {
      if (!f0) return (a[0][0] + a[1][0]) / 2;
      const lu = Math.hypot(f0.u[0], f0.u[1]) || 1;
      return (((a[0][0] + a[1][0]) / 2 - f0.origin[0]) * f0.u[0] + ((a[0][1] + a[1][1]) / 2 - f0.origin[1]) * f0.u[1]) / lu;
    };
    const parMinimums = autoCreux && dense && nbVoulu !== null && !double;
    const next: Annotation[] = parMinimums
      ? creuxParMinimums(dense.lines, nbVoulu, annotationsRef.current.filter((a) => manuels.current.has(a)).map(xDe)).map((m) => [m.pied, m.fond] as Annotation)
      : autoCreux && dense
        ? dense.creux.map((c) => {
            // Lot 11 : pied sur la droite du dos de la lame, à l'aplomb du fond exact (sinon pied du repère le plus proche).
            if (c.pied) return [c.pied, c.bottom] as Annotation;
            const l = dense.lines.reduce((best, x) => (Math.abs(x.x - c.xBottomPx) < Math.abs(best.x - c.xBottomPx) ? x : best), dense.lines[0]);
            return [l.base, c.bottom] as Annotation;
          })
        : [];
    autoTops.current = new Set(next.map((a) => key(a[1])));
    if (!prevTops.size && !next.length) return;
    // Placement validé : les repères fixés ne sont plus remplacés.
    if (fixeRef.current) return;
    // Repère de creux déjà touché par l'utilisateur sur cette photo : aucun ajout, aucune position modifiée
    // (sauf choix demandé en saisissant le nombre de creux : seuls les repères automatiques sont alors refaits).
    if (image && reperesTouches.current === image.id && !demande) return;
    // Nombre de creux saisi déjà atteint au recalcul du profil : rien n'est changé.
    if (!demande && nbVoulu !== null && annotationsRef.current.length === nbVoulu) return;
    // Anciens repères automatiques remplacés (en tête), repères manuels gardés tels quels ; un repère automatique
    // tombant sur un repère de l'utilisateur n'est pas ajouté.
    setAnnotations((prev) => {
      const gardes = prev.filter((a) => manuels.current.has(a) || !isAuto(a));
      const f = axes?.frame;
      const lu = f ? Math.hypot(f.u[0], f.u[1]) || 1 : 1;
      const xOf = (a: Annotation) => (f ? (((a[0][0] + a[1][0]) / 2 - f.origin[0]) * f.u[0] + ((a[0][1] + a[1][1]) / 2 - f.origin[1]) * f.u[1]) / lu : (a[0][0] + a[1][0]) / 2);
      const tol = Math.max(4, (f?.lengthPx ?? 400) * 0.012);
      const xs = gardes.filter((a) => manuels.current.has(a)).map(xOf);
      let nouveaux = next.filter((a) => !xs.some((x) => Math.abs(x - xOf(a)) < tol));
      // Jamais plus de repères que le nombre de creux saisi.
      if (nbVoulu !== null) nouveaux = nouveaux.slice(0, Math.max(0, nbVoulu - gardes.length));
      return ordonnerReperes([...nouveaux, ...gardes], f);
    });
    setMarkerMm([]);
    if (parMinimums) setInfo(`${nbVoulu} creux saisis : ${next.length} repère${next.length > 1 ? 's' : ''} placé${next.length > 1 ? 's' : ''} sur les meilleurs minimums locaux du profil (proéminence, régularité du pas), repères de l'utilisateur gardés.`);
    else if (next.length) setInfo(`${next.length} repère${next.length > 1 ? 's' : ''} de creux tracé${next.length > 1 ? 's' : ''} automatiquement (un par creux, du bas de la clé au fond du creux).`);
  }, [dense, autoCreux, nbCreuxSaisi]); // eslint-disable-line react-hooks/exhaustive-deps

  // Repère « 0 · Butée » : sur l'origine de l'échelle (X = 0, cran de butée), de l'axe X au haut de la clé mesuré par le
  // profil dense au cran ; il est donc aligné avec l'axe Y de l'échelle et avec le premier repère du profil.
  // Clé taillée ou ébauche (au moins 2 creux ?) : affichée sur la photo, enregistrée dans cleservia.
  const [keyKind, setKeyKind] = useState<KeyKindInfo | null>(null);
  useEffect(() => {
    if (!image || !dense) return setKeyKind(null);
    // Lot 12 : type décidé par le serveur avec le profil (signature + perceptron), affiché sans attendre.
    const local = dense.type ? { kind: dense.type.kind, creux: dense.type.creux } : keyKindOf(dense);
    setKeyKind(local);
    step('type', 'ok', dense.doubleProfil ? '2 profils' : local.kind === 'taillee' ? 'clé taillée' : 'ébauche');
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
  /**
   * Mesures du scan pour la base des références : longueur butée → pointe et largeur plat → dent (px, mm si l'échelle
   * est connue), profil de l'ébauche (hauteur du bord des dents ÷ hauteur nominale) et creux détectés.
   */
  const refMesures = (): api.RefMesures | null => {
    if (!axes || !dense?.lines.length) return null;
    const f = axes.frame;
    const n = yDir(f);
    const g = editedGuides ?? teethAndFlatGuides(f, dense.lines, null, false, dense.niveaux);
    const hOf = (p?: Point) => (p ? (p[0] - f.origin[0]) * n[0] + (p[1] - f.origin[1]) * n[1] : null);
    const ht = hOf(g[0]?.seg[0]), hp = hOf(g[1]?.seg[0]);
    const hs = dense.lines.map((l) => l.heightPx).filter((h) => h > 0).sort((x, y) => x - y);
    const nominalPx = hs[Math.floor((hs.length - 1) * 0.95)] || 0;
    const type = keyKind?.kind ?? null;
    return {
      longueurPx: f.lengthPx,
      largeurPx: ht !== null && hp !== null ? Math.abs(ht - hp) : null,
      profil: nominalPx > 0 ? dense.lines.map((l) => Math.round((l.heightPx / nominalPx) * 1000) / 1000) : null,
      cleType: type,
      creuxDetectes: keyKind?.creux ?? dense.stats.count,
      mmPerPx: axes.unit === 'mm' ? axes.mmPerPx : null,
    };
  };
  /** Échelle saisie dans les repères (seule saisie autorisée) : libellé affiché avec les profondeurs en mm. */
  const [refScale, setRefScale] = useState<{ imageId: string; libelle: string } | null>(null);
  /** Fond d'un creux du serveur sous l'une des extrémités du repère (repère automatique) : indice de cette extrémité. */
  const creuxEnd = useMemo(() => {
    const key = (p: Point) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
    const fonds = new Map((dense?.creux ?? []).map((c) => [key(c.bottom), c]));
    return (a: Annotation): { i: 0 | 1; c: Creux } | null => {
      const c1 = fonds.get(key(a[1]));
      if (c1) return { i: 1, c: c1 };
      const c0 = fonds.get(key(a[0]));
      return c0 ? { i: 0, c: c0 } : null;
    };
  }, [dense]);
  /** Bord de chaque repère de creux (double profil) : celui du creux du serveur, sinon selon sa hauteur entre les barres. */
  const markerProfils = useMemo((): Array<'haut' | 'bas'> | null => {
    if (!double || !axes) return null;
    const n = yDir(axes.frame);
    const y = (p: Point) => (p[0] - axes.frame.origin[0]) * n[0] + (p[1] - axes.frame.origin[1]) * n[1];
    const g = editedGuides;
    const mid = g && g.length === 2 ? (y(g[0].seg[0]) + y(g[1].seg[0])) / 2 : (axes.frame.yMin + axes.frame.yMax) / 2;
    return annotations.map((a) => creuxEnd(a)?.c.profil ?? (Math.max(y(a[0]), y(a[1])) >= mid ? 'haut' : 'bas'));
  }, [double, axes, creuxEnd, editedGuides, annotations]);
  const markerProfilsRef = useRef(markerProfils);
  markerProfilsRef.current = markerProfils;
  const annotationColors = useMemo(() => markerProfils?.map((p) => (p === 'bas' ? '#b388ff' : '#ffd500')) ?? null, [markerProfils]);
  /**
   * Repères de creux affichés et mesurés : le fond du creux ne bouge pas, le pied est toujours collé sur la barre
   * horizontale du bord opposé (parallèle à Y) — côté plat pour un seul profil ; en double profil, barre « dent la
   * plus haute » de l'autre bord (bord du bas pour un creux du haut, bord du haut pour un creux du bas). Les barres
   * suivant l'échelle, les pieds la suivent aussi.
   */
  const gluedAnnotations = useMemo((): Annotation[] => {
    const g = editedGuides;
    if (!axes || !g || g.length < 2) return annotations;
    const n = yDir(axes.frame);
    const o = axes.frame.origin;
    const y = (p: Point) => (p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1];
    const yHaut = y(g[0].seg[0]), yBas = y(g[1].seg[0]);
    return annotations.map((a, i) => {
      const bas = markerProfils?.[i] === 'bas';
      const cible = bas ? yHaut : yBas;
      // Repère de l'utilisateur : fond du creux gardé exactement où il l'a mis ; seul le pied reste fixé sur l'axe
      // du bas de la lame (barre du bord opposé en double profil), à l'aplomb du fond.
      if (manuels.current.has(a)) {
        const cm = Math.abs(y(a[0]) - cible) >= Math.abs(y(a[1]) - cible) ? 0 : 1;
        const km = cible - y(a[cm]);
        const om: Annotation = [a[0], a[1]];
        om[cm === 0 ? 1 : 0] = [a[cm][0] + km * n[0], a[cm][1] + km * n[1]];
        return om;
      }
      // Fond du creux : celui du serveur, sinon l'extrémité la plus éloignée de la barre où se pose le pied.
      const ci = creuxEnd(a)?.i ?? (Math.abs(y(a[0]) - cible) >= Math.abs(y(a[1]) - cible) ? 0 : 1);
      // Fond du creux gardé entre les deux barres (dent la plus haute ↔ côté plat), jamais au-delà.
      const lo = Math.min(yHaut, yBas), hi = Math.max(yHaut, yBas);
      const yc = y(a[ci]);
      const dc = Math.min(hi, Math.max(lo, yc)) - yc;
      const c: Point = [a[ci][0] + dc * n[0], a[ci][1] + dc * n[1]];
      const k = cible - y(c);
      const out: Annotation = [a[0], a[1]];
      out[ci] = c;
      out[ci === 0 ? 1 : 0] = [c[0] + k * n[0], c[1] + k * n[1]];
      return out;
    });
  }, [axes, editedGuides, annotations, markerProfils, creuxEnd]);
  const gluedRef = useRef(gluedAnnotations);
  gluedRef.current = gluedAnnotations;
  /**
   * Profondeur de chaque repère de creux en mm : hauteur du côté plat de la clé jusqu'au point le plus bas du creux
   * (le long de Y), et non plus depuis la dent la plus haute. Conversion px → mm enregistrée selon l'échelle
   * donnée par l'utilisateur, résultat arrondi au millième de mm. null sans échelle en mm.
   */
  const depthsOf = (real: boolean) => {
    if (!axes || axes.unit === 'px' || !dense?.lines.length) return null;
    const gp = (editedGuides ?? teethAndFlatGuides(axes.frame, dense.lines, null, false, dense.niveaux))[1];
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
    // Échelle saisie par l'utilisateur : profondeur = hauteur mesurée × SON échelle, sans correction des perceptrons
    // (un recalcul du profil ne change plus l'échelle appliquée).
    const corrige = real && !(image && echelleFixee(image.id));
    const fromServer = new Map(flatEdited ? [] : dense.creux.filter((c) => (corrige ? (c.profondeurReelleMm ?? c.hauteurDosMm) : c.hauteurDosMm) != null).map((c) => [key(c.bottom), (corrige ? (c.profondeurReelleMm ?? c.hauteurDosMm) : c.hauteurDosMm) as number]));
    const collee = editedGuides && editedGuides.length >= 2;
    return gluedAnnotations.map((a) => {
      const s = fromServer.get(key(a[1])) ?? fromServer.get(key(a[0]));
      if (s !== undefined) return Math.round(s * 1000) / 1000;
      // Pied collé sur la barre du bord opposé : la profondeur est la longueur du repère (le long de Y).
      if (collee) return Math.round(Math.abs((a[1][0] - a[0][0]) * n[0] + (a[1][1] - a[0][1]) * n[1]) * mmPerPxY * 1000) / 1000;
      const h = depthMm(a, axes);
      return h === null ? null : Math.round(Math.max(0, h - flatMm) * 1000) / 1000;
    });
  };
  const markerDepths = useMemo(() => depthsOf(true), [axes, dense, gluedAnnotations, editedGuides, flatEdited]); // eslint-disable-line react-hooks/exhaustive-deps
  // Écart mesuré fond du creux → bas plat (bord opposé en double profil), sans correction : panneau Repères profondeur.
  const ecartDepths = useMemo(() => depthsOf(false), [axes, dense, gluedAnnotations, editedGuides, flatEdited]); // eslint-disable-line react-hooks/exhaustive-deps
  /**
   * Creux (points rouges) et dents (losanges bleu clair) affichés : recalculés à partir des repères de creux. Un repère
   * ajouté donne un creux, un repère retiré enlève le sien ; les sommets de dents du bord du haut sont recherchés entre
   * deux creux successifs (hors cran et pointe). Le profil du serveur reste la source des traits.
   */
  const shownDense = useMemo((): DenseProfile | null => {
    if (!dense || !axes || !editedGuides || editedGuides.length < 2) return dense;
    const f = axes.frame;
    const n = yDir(f);
    const lu = Math.hypot(f.u[0], f.u[1]) || 1;
    const u: Point = [f.u[0] / lu, f.u[1] / lu];
    const o = f.origin;
    const y = (p: Point) => (p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1];
    const xu = (p: Point) => (p[0] - o[0]) * u[0] + (p[1] - o[1]) * u[1];
    const yHaut = y(editedGuides[0].seg[0]), yBas = y(editedGuides[1].seg[0]);
    const mmY = axes.unit === 'px' ? null : (axes.mmPerPxY ?? axes.mmPerPx);
    const mmX = axes.unit === 'px' ? null : axes.mmPerPx;
    const creux: Creux[] = gluedAnnotations.map((a, i) => {
      const bas = markerProfils?.[i] === 'bas';
      const cible = bas ? yHaut : yBas;
      const fi = Math.abs(y(a[0]) - cible) >= Math.abs(y(a[1]) - cible) ? 0 : 1;
      const fond = a[fi];
      const src = creuxEnd(annotations[i] ?? a)?.c;
      const depthPx = Math.abs(y(fond) - cible);
      const x = xu(fond);
      return {
        ...(src ?? ({ xStartPx: x, xEndPx: x, widthPx: 0, areaPx2: 0, widthMm: null } as unknown as Creux)),
        index: i + 1,
        profil: bas ? 'bas' : 'haut',
        bottom: fond,
        xBottomPx: x,
        depthPx,
        depthMm: ecartDepths?.[i] ?? (mmY ? depthPx * mmY : null),
        xMm: mmX ? x * mmX : null,
      };
    });
    // Dents du bord du haut : point le plus haut du profil entre deux creux successifs.
    const lines = dense.lines;
    const L = lines.length ? lines[lines.length - 1].x : 0;
    const xs = creux.filter((c) => c.profil !== 'bas').map((c) => c.xBottomPx).sort((p, q) => p - q);
    const bornes = [L * 0.06, ...xs, L * 0.97];
    const dentsHaut: Dent[] = [];
    for (let k = 0; k + 1 < bornes.length; k++) {
      const a = bornes[k], b = bornes[k + 1];
      if (b - a < 2) continue;
      let best: (typeof lines)[number] | null = null;
      for (const l of lines) if (l.x > a && l.x < b && (!best || l.heightPx > best.heightPx)) best = l;
      if (!best) continue;
      dentsHaut.push({
        index: dentsHaut.length + 1,
        bord: 'haut',
        xPx: best.x,
        sommet: best.top,
        pied: best.base,
        hauteurPx: best.heightPx,
        xMm: mmX ? best.x * mmX : null,
        hauteurMm: mmY ? best.heightPx * mmY : null,
      });
    }
    const dents = [...dentsHaut, ...(dense.dents ?? []).filter((t) => t.bord === 'bas')];
    return { ...dense, creux, dents };
  }, [dense, axes, editedGuides, gluedAnnotations, markerProfils, creuxEnd, annotations, ecartDepths]);
  const markerDepthsRef = useRef<Array<number | null> | null>(null);
  markerDepthsRef.current = markerDepths;
  /**
   * Distance réelle saisie dans le résultat des repères : X = butée → pointe, Y = côté plat → dent la plus haute.
   * Seule l'échelle de l'axe saisi change (mm/px) ; aucun point n'est déplacé. L'autre axe garde son échelle
   * (ou prend la même tant qu'aucune échelle en mm n'existe).
   */
  /** Journal en base de chaque saisie / modification de l'utilisateur pour le scan affiché. */
  /** Journal de l'action (actions_utilisateur) et enregistrement différé de l'état des placements manuels. */
  const noter = (type: string, details: unknown) => {
    if (!image) return;
    api.noterAction(image.id, type, details);
    planifierManuels();
  };
  const pt2 = (p: Point) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10];
  const seg2 = (a: Annotation) => [pt2(a[0]), pt2(a[1])];
  const setRealDim = (axis: 'x' | 'y', mm: number) => {
    const m = refMesures();
    if (!image || !axes || !m) return setInfo('Échelle impossible : la clé (butée, pointe, profil) n’est pas encore détectée.');
    const px = axis === 'x' ? m.longueurPx : m.largeurPx;
    if (!px) return setInfo(axis === 'x' ? 'Butée → pointe non détectée.' : 'Côté bas lame → côté haut lame non détecté.');
    const k = mm / px;
    const isMm = axes.unit === 'mm';
    // Échelle estimée remplacée par une saisie : l'autre axe garde son estimation, corrigée du même rapport (zoom réel).
    const yEst = axes.mmPerPxY ?? axes.mmPerPx;
    const r = axes.estimee ? (axis === 'x' ? k / axes.mmPerPx : k / yEst) : 1;
    const mmPerPx = axis === 'x' ? k : isMm ? axes.mmPerPx * r : k;
    const mmPerPxY = axis === 'y' ? k : isMm ? yEst * r : k;
    const fixee: Axes = { ...axes, unit: 'mm', mmPerPx, mmPerPxY, keyLengthMm: Math.round(axes.frame.lengthPx * mmPerPx * 1000) / 1000, stepMm: 1, pose: null, fromMarkers: undefined, estimee: undefined };
    // Échelle tapée : figée pour cette photo. Seule une nouvelle saisie la change ; déplacer un axe ou l'échelle
    // ne la recalcule jamais.
    const prev = echelleFixee(image.id) ? echelleFixe.current!.saisie : {};
    echelleFixe.current = {
      imageId: image.id,
      echelle: { unit: 'mm', mmPerPx, mmPerPxY, keyLengthMm: fixee.keyLengthMm, stepMm: 1 },
      saisie: { ...prev, [axis]: mm },
      ecartPx: m.largeurPx ?? null,
    };
    setAxes(fixee);
    noter('echelle-saisie', { axe: axis, mm, mmParPxX: mmPerPx, mmParPxY: mmPerPxY, pxMesures: px });
    setRefScale({ imageId: image.id, libelle: 'distances saisies (repères)' });
    // Échelle saisie : enregistrée et apprise (pondération + perceptron de l'axe) pour estimer les prochaines clés.
    const em = echelleMesures();
    if (em) api.echelleSaisie(image, axis, mm, em).then((r) => setEchEst({ imageId: image.id, e: r.estimation })).catch(() => undefined);
  };
  /** Mesures de la clé pour l'échelle estimée : cotes en px (le zoom), type, nombre de profils, taille de la photo. */
  const echelleMesures = (): api.EchelleMesures | null => {
    const m = refMesures();
    if (!image || !m?.longueurPx) return null;
    return { longueurPx: m.longueurPx, largeurPx: m.largeurPx, cleType: m.cleType, nbProfils: dense?.nbProfils ?? null, photoW: image.width, photoH: image.height };
  };
  // Échelle estimée (sans échelle saisie) : demandée dès que la clé est mesurée et son type connu.
  const [echEst, setEchEst] = useState<{ imageId: string; e: api.EchelleEstimee | null } | null>(null);
  useEffect(() => {
    const em = echelleMesures();
    if (!image || !em) return;
    let cancelled = false;
    const id = image.id;
    api
      .echelleEstimee(em)
      .then((r) => !cancelled && setEchEst({ imageId: id, e: r.estimation }))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [image?.id, !!dense, keyKind?.kind, dense?.nbProfils, axes?.frame.lengthPx]); // eslint-disable-line react-hooks/exhaustive-deps
  const estimation = image && echEst?.imageId === image.id ? echEst.e : null;
  // Échelle saisie : quoi qu'il arrive aux axes (déplacés, étendus, replacés), mm/px X et Y restent ceux saisis.
  useEffect(() => {
    if (!image || !axes || !echelleFixee(image.id)) return;
    const e = echelleFixe.current!.echelle;
    if (axes.unit === e.unit && axes.mmPerPx === e.mmPerPx && axes.mmPerPxY === e.mmPerPxY && axes.keyLengthMm === e.keyLengthMm && !axes.estimee) return;
    setAxes({ ...axes, ...e, pose: null, fromMarkers: undefined, estimee: undefined });
  }, [axes, image?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Échelle estimée posée automatiquement par défaut : toute clé encore en px passe en mm (X d'après mm/px estimé,
  // Y d'après la largeur estimée si connue). Une distance saisie dans « Échelle clé » la remplace.
  useEffect(() => {
    if (!image || !axes || axes.unit !== 'px' || !estimation || !(estimation.mmPerPx > 0) || echelleFixee(image.id)) return;
    const m = refMesures();
    const kx = estimation.mmPerPx;
    const ky = estimation.largeurMm && m?.largeurPx ? estimation.largeurMm / m.largeurPx : kx;
    setAxes({
      ...axes,
      unit: 'mm',
      mmPerPx: kx,
      mmPerPxY: ky,
      keyLengthMm: Math.round(axes.frame.lengthPx * kx * 1000) / 1000,
      stepMm: 1,
      pose: null,
      fromMarkers: undefined,
      estimee: { incertitudePct: estimation.incertitudePct, source: estimation.source, echantillons: estimation.echantillons },
    });
  }, [estimation, axes?.unit, image?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  /**
   * Profondeur ESTIMÉE de chaque repère en mm tant qu'aucune échelle n'est saisie : même mesure que la profondeur
   * exacte (du côté plat au fond du creux, en px sur la photo) × l'échelle estimée.
   */
  const estDepths = useMemo(() => {
    if (!axes || axes.unit !== 'px' || !estimation || !dense?.lines.length) return null;
    const gp = (editedGuides ?? teethAndFlatGuides(axes.frame, dense.lines, null, false, dense.niveaux))[1];
    if (!gp) return null;
    const n = yDir(axes.frame);
    const y = (p: Point) => (p[0] - axes.frame.origin[0]) * n[0] + (p[1] - axes.frame.origin[1]) * n[1];
    const flatPx = Math.abs(y(gp.seg[0]));
    const key = (p: Point) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
    const fromServer = new Map<string, number>();
    if (!flatEdited) for (const c of dense.creux) if (typeof c.hauteurDosPx === 'number') fromServer.set(key(c.bottom), c.hauteurDosPx);
    const collee = editedGuides && editedGuides.length >= 2;
    return gluedAnnotations.map((a) => {
      const px = fromServer.get(key(a[1])) ?? fromServer.get(key(a[0])) ?? (collee ? Math.abs(y(a[1]) - y(a[0])) : Math.max(0, Math.max(y(a[0]), y(a[1])) - flatPx));
      return Math.round(px * estimation.mmPerPx * 1000) / 1000;
    });
  }, [axes, dense, gluedAnnotations, estimation, editedGuides, flatEdited]);
  // Profondeur de chaque repère de creux en mm (mêmes valeurs que sur la photo et dans le tableau), dès l'échelle posée.
  useEffect(() => {
    if (!image || !dense || refScale?.imageId !== image.id || dense.stats.unit !== 'mm' || !markerDepths?.length) return;
    const f = (v: number | null) => (v === null ? '?' : v.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    const list = markerDepths.map((v, i) => `${i + 1} : ${f(v)} mm`).join(' · ');
    setInfo(`Échelle calibrée (${refScale.libelle}). Profondeur des repères — ${list}.`);
  }, [markerDepths, refScale]); // eslint-disable-line react-hooks/exhaustive-deps
  // Placement de chaque scan (butée, pointe, axes, repères « dent la plus haute » / « côté plat », creux) → cleservia.
  /** Envoie le placement affiché (automatique, ou replacé à la main avec ses corrections) à cleservia. */
  const pushPlacement = (corrections?: Record<string, unknown>, validation?: Record<string, unknown>) => {
    if (!image || !axes || !dense?.lines.length) return;
    const f = axes.frame;
    const lu = Math.hypot(f.u[0], f.u[1]) || 1;
    const u: Point = [f.u[0] / lu, f.u[1] / lu];
    const n = yDir(f);
    const g = editedGuides ?? teethAndFlatGuides(f, dense.lines, null, false, dense.niveaux);
    const hOf = (p?: Point) => (p ? (p[0] - f.origin[0]) * n[0] + (p[1] - f.origin[1]) * n[1] : null);
    {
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
            // Outil « dents » : hauteur de chaque dent des deux bords, jusqu'à la ligne du bord opposé.
            dents: (dense.dents ?? []).map((d) => ({ bord: d.bord, n: d.index, xPx: d.xPx, hauteurPx: d.hauteurPx, xMm: d.xMm, hauteurMm: d.hauteurMm })),
            // Profondeur des repères (dent la plus haute → bas du repère), celle affichée sur la photo.
            profondeursReperesMm: markerDepthsRef.current,
            // Outils replacés à la main par l'utilisateur (remplacent le questionnaire) : déplacements en px.
            ...(corrections ? { manuel: true, corrections, reperesManuels: gluedRef.current.map((a) => [a[0], a[1]]) } : {}),
            doubleProfil: double,
            // Barres du haut et du bas affichées (attachées à l'échelle) et bord de chaque repère de creux.
            barres: (editedGuides ?? []).map((b) => ({ libelle: b.label, seg: b.seg })),
            profilsReperes: markerProfilsRef.current,
            // Placement validé et fixé par l'utilisateur : repères, barres et profondeurs font foi.
            ...(validation ? { valide: true, ...validation, reperesValides: gluedRef.current.map((a) => [a[0], a[1]]), profondeursValideesMm: markerDepthsRef.current } : {}),
          },
        })
        .catch(() => undefined);
    }
  };
  const pushPlacementRef = useRef(pushPlacement);
  pushPlacementRef.current = pushPlacement;
  useEffect(() => {
    // Placement validé : il n'est plus réécrit par un recalcul.
    if (!image || !axes || !dense?.lines.length || fixe) return;
    const t = window.setTimeout(() => pushPlacementRef.current(), 800);
    return () => window.clearTimeout(t);
  }, [dense]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Placements faits à la main, enregistrés en base (table placements_manuels) 1,5 s après la dernière action de
   * l'utilisateur : orientation, axes, butée, pointe, barres, repères de creux (avec leur profondeur), échelle saisie,
   * nombre de creux, double profil, avis, déplacements cumulés et validation. Remplace l'ancien questionnaire.
   */
  const corr = useRef<Corrections | null>(null);
  const corrOf = (id: string) => {
    if (corr.current?.imageId !== id) corr.current = correctionsVides(id);
    return corr.current;
  };
  const manuelTimer = useRef<number | null>(null);
  const enregistrerManuels = async (validation?: { valideLe: string }) => {
    if (manuelTimer.current != null) window.clearTimeout(manuelTimer.current);
    manuelTimer.current = null;
    if (!image) return;
    const r1 = (v: number) => Math.round(v * 10) / 10;
    const pt = (p: Point): Point => [r1(p[0]), r1(p[1])];
    const pl = placeOf(image);
    const elements: Array<{ element: string; idx?: number; donnees: unknown }> = [
      {
        element: 'orientation',
        donnees: { angleDeg: Math.round(((pl.angle * 180) / Math.PI) * 100) / 100, miroir: !!pl.flip, retournee: !!(confianceDents?.imageId === image.id && confianceDents.inverse) },
      },
    ];
    if (axes) {
      const f = axes.frame;
      const lu = Math.hypot(f.u[0], f.u[1]) || 1;
      const u: Point = [f.u[0] / lu, f.u[1] / lu];
      elements.push(
        { element: 'axes', donnees: { origine: pt(f.origin), u, n: yDir(f), longueurPx: r1(f.lengthPx), unite: axes.unit, mmPerPx: axes.mmPerPx, mmPerPxY: axes.mmPerPxY ?? null } },
        { element: 'butee', donnees: { point: pt(f.origin) } },
        { element: 'pointe', donnees: { point: pt([f.origin[0] + f.lengthPx * u[0], f.origin[1] + f.lengthPx * u[1]]) } },
      );
    }
    (editedGuides ?? []).forEach((g, i) => elements.push({ element: i === 0 ? 'barre-haut' : 'barre-bas', donnees: { libelle: g.label, seg: [pt(g.seg[0]), pt(g.seg[1])] } }));
    const prof = markerDepthsRef.current ?? [];
    elements.push({ element: 'reperes', donnees: gluedRef.current.map((a, i) => ({ n: i + 1, seg: [pt(a[0]), pt(a[1])], profondeurMm: prof[i] ?? null })) });
    const ef = echelleFixe.current?.imageId === image.id ? echelleFixe.current : null;
    elements.push(
      { element: 'echelle', donnees: ef ? { ...ef.echelle, saisie: ef.saisie } : null },
      { element: 'nombre-creux', donnees: nbCreuxSaisi?.imageId === image.id ? nbCreuxSaisi.n : null },
      { element: 'double-profil', donnees: double },
    );
    const c = corr.current?.imageId === image.id ? corr.current : null;
    if (c) {
      elements.push(
        { element: 'avis', donnees: { reperage: c.reperage, ombre: c.ombre } },
        { element: 'corrections', donnees: { buteePx: c.butee, pointePx: c.pointe, axePx: c.axe, creuxPx: c.creux, reperesReplaces: c.reperes, cotePlatPx: c.plat, dentHautePx: c.dent, reperesAjoutes: c.ajoutes, reperesRetires: c.retires } },
      );
    }
    if (validation || fixe) elements.push({ element: 'validation', donnees: validation ?? { valideLe: valide?.at ?? null } });
    else elements.push({ element: 'validation', donnees: null });
    if (validation) pushPlacementRef.current(c ? { manuel: true } : undefined, validation);
    try {
      await api.placementsManuels(image.id, elements);
      if (validation) setInfo('Placement validé, fixé et enregistré en base.');
    } catch (e) {
      if (validation) setInfo(`Placement fixé mais non enregistré : ${errorText(e)}.`);
    }
  };
  const enregistrerManuelsRef = useRef(enregistrerManuels);
  enregistrerManuelsRef.current = enregistrerManuels;
  /** Enregistrement différé (1,5 s après la dernière action de l'utilisateur). */
  const planifierManuels = () => {
    if (manuelTimer.current != null) window.clearTimeout(manuelTimer.current);
    manuelTimer.current = window.setTimeout(() => void enregistrerManuelsRef.current(), 1500);
  };
  // Photo quittée : les placements en attente partent avec la photo qu'ils concernent (fonction de ce rendu).
  const envoiPhotoQuittee = useRef(enregistrerManuels);
  useEffect(() => {
    envoiPhotoQuittee.current = enregistrerManuels;
  });
  useEffect(() => {
    return () => {
      if (manuelTimer.current != null) void envoiPhotoQuittee.current();
    };
  }, [image?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Valide le placement : il est fixé (plus rien ne se replace) et enregistré dans cleservia ; un second appui le libère. */
  const valider = () => {
    if (!image || !axes) return;
    if (fixe) {
      setValide(null);
      noter('deverrouillage', null);
      setInfo('Placement déverrouillé : les outils se replacent de nouveau à la main.');
      return;
    }
    const valideLe = new Date().toISOString();
    setValide({ imageId: image.id, at: valideLe });
    noter('validation', { valideLe, reperes: annotations.map(seg2), profondeursMm: markerDepthsRef.current });
    setMode('pan');
    setAnnotationStart(null);
    setInfo('Placement validé : enregistrement dans cleservia…');
    void enregistrerManuelsRef.current({ valideLe });
  };
  /** Bascule clé à double profil / un seul profil (barres et couleurs des repères suivent ; appris par cleservia). */
  const basculerDouble = () => {
    if (!image || fixe) return;
    const v = !double;
    setDoubleChoix({ imageId: image.id, v });
    noter('double-profil', { double: v });
    noteCorrection((c) => (c.double = v));
    setInfo(v ? 'Double profil : creux du côté haut lame en jaune, du côté bas lame en violet.' : 'Un seul profil : creux entre le côté haut lame et le côté bas lame.');
  };
  /** Ajoute une correction manuelle (déplacements cumulés) et relance l'enregistrement différé des placements. */
  const noteCorrection = (apply: (c: NonNullable<typeof corr.current>) => void) => {
    if (!image) return;
    apply(corrOf(image.id));
    planifierManuels();
  };
  const buteeFromDense = dense?.lines.length && dense.lines[0].x < 1 ? dense.lines[0].heightPx : undefined;
  // Lot 11 : objets passés à la visionneuse mémorisés : un rendu sans changement ne redessine rien.
  const viewButee = useMemo(() => (axes ? buteeMarker(axes.frame, axes.mmPerPx, axes.buteeHeightPx ?? buteeFromDense) : null), [axes, buteeFromDense]);
  const viewGuides = useMemo(() => {
    if (showOriginal) return null;
    return editedGuides;
  }, [showOriginal, editedGuides]);
  // Contrôle géométrique (côté bas lame ∥ axe X, butée sur l'épaulement) : objet d'erreur affiché sur la photo,
  // résultats gardés.
  const controle = useMemo(() => {
    if (!image || !axes || !dense) return null;
    return controlerGeometrie({
      axes,
      hautLame: editedGuides?.[0]?.seg ?? null,
      basLame: editedGuides?.[1]?.seg ?? null,
      dense,
      butee: buteeInfo?.imageId === image.id ? buteeInfo : null,
    });
  }, [image, axes, dense, editedGuides, buteeInfo]);

  /**
   * Outil replacé à la main dans la visionneuse (comme une fenêtre : corps glissé = déplacé, extrémité glissée = étendue).
   * L'échelle X,Y relance le profil dense ; repères et lignes vertes changent seuls.
   */
  const onToolEdit = (e: ToolEdit) => {
    if (e.kind === 'guide' && (!editedGuides || e.index >= editedGuides.length)) return;
    if (e.kind === 'axes') {
      if (axes) {
        const f0 = axes.frame, f1 = e.axes.frame;
        const lu = Math.hypot(f0.u[0], f0.u[1]) || 1;
        const u: Point = [f0.u[0] / lu, f0.u[1] / lu];
        const n = yDir(f0);
        const d: Point = [f1.origin[0] - f0.origin[0], f1.origin[1] - f0.origin[1]];
        const dx = d[0] * u[0] + d[1] * u[1], dy = d[0] * n[0] + d[1] * n[1];
        noteCorrection((c) => {
          if (e.what === 'butee' || e.what === 'deplacer') c.butee += dx;
          if (e.what === 'deplacer') c.axe += dy;
          if (e.what === 'pointe') c.pointe += f1.lengthPx - f0.lengthPx;
        });
      }
      // Barres du haut et du bas attachées à l'échelle avant qu'elle bouge : elles la suivent.
      if (axes) pinGuides(axes.frame, editedGuides);
      // Échelle saisie : seule la position change, mm/px gardés.
      setAxes(image && echelleFixee(image.id) ? { ...e.axes, ...echelleFixe.current!.echelle } : e.axes);
      noter('echelle-deplacee', { outil: e.what, origine: pt2(e.axes.frame.origin), longueurPx: Math.round(e.axes.frame.lengthPx * 10) / 10 });
      const msg = {
        deplacer: 'Échelle X,Y déplacée à la main.',
        pointe: 'Pointe replacée à la main : axe X étendu jusqu’à elle.',
        hauteur: 'Axe Y étendu à la main.',
        butee: 'Cran de butée replacé à la main (la pointe ne bouge pas).',
        'hauteur-butee': 'Repère Butée étendu à la main.',
      } as const;
      setInfo(`${msg[e.what]} Correction envoyée à cleservia après 8 s sans autre correction.`);
      return;
    }
    if (e.kind === 'annotation') {
      const old = annotations[e.index];
      if (old) {
        const lu = axes ? Math.hypot(axes.frame.u[0], axes.frame.u[1]) || 1 : 1;
        const u: Point = axes ? [axes.frame.u[0] / lu, axes.frame.u[1] / lu] : [1, 0];
        const mid = (a: Annotation): Point => [(a[0][0] + a[1][0]) / 2, (a[0][1] + a[1][1]) / 2];
        const m0 = mid(old), m1 = mid(e.seg);
        noteCorrection((c) => {
          c.reperes++;
          c.creux.push(Math.round(((m1[0] - m0[0]) * u[0] + (m1[1] - m0[1]) * u[1]) * 10) / 10);
        });
      }
      const key = (q: Point) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`;
      setAnnotations((prev) => {
        const old = prev[e.index];
        // Repère replacé par l'utilisateur : il devient manuel, plus jamais changé automatiquement.
        if (old) {
          autoTops.current.delete(key(old[1]));
          autoTops.current.delete(key(old[0]));
        }
        const seg: Annotation = [e.seg[0], e.seg[1]];
        manuels.current.add(seg);
        if (image) reperesTouches.current = image.id;
        noter('repere-deplace', { numero: e.index + 1, avant: old ? seg2(old) : null, apres: seg2(seg) });
        return ordonnerReperes(prev.map((a, i) => (i === e.index ? seg : a)), axes?.frame);
      });
      setInfo('Repère replacé à la main ; numéros remis dans l’ordre, de la butée à la pointe.');
      return;
    }
    if (!axes) return;
    const before = editedGuides?.[e.index]?.seg;
    if (before && axes) {
      const n = yDir(axes.frame);
      const dy = (e.seg[0][0] - before[0][0]) * n[0] + (e.seg[0][1] - before[0][1]) * n[1];
      noteCorrection((c) => {
        if (e.index === 1) c.plat += dy;
        else c.dent += dy;
      });
    }
    pinGuides(axes.frame, editedGuides, e.index, e.seg);
    noter('barre-deplacee', { barre: e.index === 0 ? 'côté haut lame' : 'côté bas lame', avant: before ? seg2(before) : null, apres: seg2(e.seg) });
    const nom = e.index === 0 ? 'Côté haut lame' : 'Côté bas lame';
    setInfo(`${nom} replacé à la main ; il suit maintenant l'échelle.`);
  };
  const viewPlace = useMemo(() => (image ? placeOf(image) : null), [image]);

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

  // Autre face : photo chargée pour l'affichage simultané recto / verso.
  const otherFace: Face = face === 'recto' ? 'verso' : 'recto';
  const otherSnap = faces ? faces[otherFace] : null;
  useEffect(() => {
    setOtherBitmap(null);
    if (!otherSnap) return;
    let cancelled = false;
    api.fetchImage(api.imageUrl(otherSnap.image))
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('Autre face indisponible'))))
      .then((b) => createImageBitmap(b))
      .then((bmp) => !cancelled && setOtherBitmap(bmp))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [otherSnap?.image.id, otherSnap?.image.version]); // eslint-disable-line react-hooks/exhaustive-deps

  // Réglages visuels appliqués à l'affichage seulement : pixel × contraste + luminosité.
  const b = useDeferredValue(brightness);
  const c = useDeferredValue(contrast);
  // Masque du repérage chargé à la demande pour l'outil « Noir et blanc » (une fois par version de la photo).
  useEffect(() => {
    if (!image || !noirBlanc) return;
    const key = `${image.id}:${image.version}`;
    if (masqueNB?.key === key) return;
    let annule = false;
    api.fetchImage(`/api/images/${image.id}/mask?v=${image.version}`)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error('masque indisponible'))))
      .then((bl) => createImageBitmap(bl))
      .then((bmp) => !annule && setMasqueNB({ key, bmp }))
      .catch(() => !annule && setInfo('Noir et blanc indisponible : le repérage de la clé n’est pas encore terminé.'));
    return () => {
      annule = true;
    };
  }, [image?.id, image?.version, noirBlanc]); // eslint-disable-line react-hooks/exhaustive-deps
  const source = useMemo<CanvasImageSource | null>(() => {
    if (bitmap && noirBlanc && image && masqueNB?.key === `${image.id}:${image.version}`) return noirEtBlanc(bitmap, masqueNB.bmp, noirBlanc === 2);
    if (!bitmap || showOriginal || (b === 0 && c === 1)) return bitmap;
    // Une seule passe par le filtre du canvas (plus de boucle JavaScript sur chaque pixel).
    return adjustImage(bitmap, b, c);
  }, [bitmap, showOriginal, b, c, noirBlanc, masqueNB]); // eslint-disable-line react-hooks/exhaustive-deps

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
   * Envoi de la photo, puis placement d'AFFICHAGE : rotation pour mettre les dents au nord, centrée sur la clé.
   * La photo n'est ni tournée, ni recadrée, ni redimensionnée : elle reste complète et à sa taille d'origine.
   */
  const uploadAligned = async (file: File, prepared?: PreparedPhoto): Promise<{ img: LoadedImage; angle: number | null }> => {
    // Photo préparée dans le navigateur (outil 1) : réduite haute qualité, WebP / JPEG 0,92, prête pour le détourage.
    const p = prepared ?? (await preparePhoto(file));
    step('envoi', 'encours');
    const uploaded = await api.uploadImage(p.blob, file.name, pageCatalogue.current);
    step('envoi', 'ok', `${Math.max(1, Math.round(p.blob.size / 1024))} Ko`);
    // Détourage, orientation, butée / pointe et axe X : calculés par le serveur en un seul appel.
    step('detourage', 'encours');
    if (p.preview) {
      preloaded.current.set(uploaded.id, p.preview);
      // Quelques aperçus seulement en mémoire.
      if (preloaded.current.size > 4) preloaded.current.delete(preloaded.current.keys().next().value as string);
    }
    const img: LoadedImage = { ...uploaded, fileName: file.name };
    // Lot 13 : mesure de qualité de l'aperçu enregistrée avec la photo (cleservia ajuste les seuils avec les avis).
    if (qualite.current) void api.sendQualite(img, qualite.current).catch(() => undefined);
    // Avant tous les autres outils : photo recadrée sur la clé et zone agrandie en interne (sans API) ; le serveur
    // refait le repérage dessus (bord de lame, creux et ombre lus à plus haute résolution). Le visualiseur et les
    // outils de placement travaillent ensuite sur cette zone. En cas d'échec, la photo complète est gardée.
    step('agrandissement', 'encours');
    try {
      const ag = await api.cadrerAgrandir(img.id);
      Object.assign(img, ag.image);
      // Photo agrandie téléchargée et décodée EN MÊME TEMPS que le placement (au lieu d'après) : prête à l'affichage.
      precharger(img);
      step('agrandissement', 'ok', ag.moteur === 'aucun' ? `${ag.image.width} × ${ag.image.height} px · recadrée` : `${ag.image.width} × ${ag.image.height} px · ×${ag.facteur.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} ${ag.moteur === 'fsrcnn+espcn' ? 'FSRCNN + ESPCN' : 'Lanczos'}`);
    } catch {
      step('agrandissement', 'erreur', 'photo complète gardée');
    }
    return placerAffichage(img);
  };

  /** Placement d'affichage d'une photo envoyée (dents au nord, pointe à droite), calculé par le serveur. */
  const placerAffichage = async (img: LoadedImage): Promise<{ img: LoadedImage; angle: number | null }> => {
    try {
      // Étape 3 préparée côté serveur : repère de la clé + butée / pointe en un seul aller-retour.
      const pl = await api.placementInit(img);
      img.detourageMs = pl.detourageMs;
      const ms = pl.detourageMs?.total;
      // Indicateur de confiance du détourage : méthode retenue (contours, écart au fond, réunion) et sa plausibilité.
      const dt = pl.detourage;
      const METHODES: Record<string, string> = { contours: 'contours', 'ecart-fond': 'écart au fond', reunion: 'contours + fond' };
      const conf = dt ? `${METHODES[dt.methode] ?? dt.methode} · confiance ${Math.round(dt.confiance * 100)} %${dt.confiance < 0.6 ? ' ⚠' : ''}` : '';
      const duree = typeof ms === 'number' && ms > 0 ? `${(ms / 1000).toFixed(1)} s` : pl.detourageMs?.fondFourni ? 'fond déjà détouré' : '';
      step('detourage', 'ok', [duree, conf].filter(Boolean).join(' · ') || undefined);
      placed.current.set(`${img.id}:${img.version}`, pl);
      const vd = (pl.frame as { dents?: { score: number; confiance: number; inverseParUtilisateur: boolean } }).dents;
      setConfianceDents(vd ? { imageId: img.id, confiance: vd.confiance, inverse: vd.inverseParUtilisateur } : null);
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
      step('orientation', 'ok', `${deg}°${flip ? ', miroir' : ''}`);
      step('butee', ends ? 'ok' : 'erreur', ends ? (ends.shoulderFound ? `confiance ${Math.round(ends.confidence * 100)} %` : 'cran estimé') : 'introuvables');
      if (ends) setButeeInfo({ imageId: img.id, trouvee: !!ends.shoulderFound, confiance: ends.confidence ?? 0 });
      step('axe', pl.axe ? 'ok' : 'saute', pl.axe ? `${Math.round(pl.axe.lengthPx)} px` : undefined);
      return { img: { ...img, place: { angle, scale: 1, center, flip } }, angle: deg };
    } catch (e) {
      // Placement impossible (clé non trouvée, serveur indisponible) : gardé pour l'expliquer après le dernier essai.
      placementError.current = e;
      for (const id of ['detourage', 'orientation', 'butee', 'axe'] as const) step(id, id === 'detourage' ? 'erreur' : 'saute');
      return { img, angle: null };
    }
  };


  const openPhoto = (fichier: File) =>
    withBusy(async () => {
      // Page du catalogue en PDF (A4, références en taille réelle) : rendue en image, dimensions en mm gardées.
      let file = fichier;
      pageCatalogue.current = null;
      if (estPdf(fichier)) {
        try {
          const p = await pagePdf(fichier, (n) => {
            const r = window.prompt(`Page du catalogue à analyser (1 à ${n}) :`, '1');
            return r ? Math.round(Number(r)) : null;
          });
          if (!p) return;
          file = p.file;
          pageCatalogue.current = { largeurMm: p.largeurMm, hauteurMm: p.hauteurMm };
        } catch (e) {
          setErreur({ e: expliquer(e, 'PDF du catalogue') });
          return;
        }
      }
      let uploaded;
      let angle: number | null = null;
      setErreur(null);
      placementError.current = null;
      setEtapes(etapesVides());
      step('preparation', 'encours');
      // Aperçu immédiat : la photo s'affiche pendant l'envoi, le détourage et le placement automatique.
      const prepared = await preparePhoto(file);
      step('preparation', 'ok', prepared.width ? `${prepared.width} × ${prepared.height} px` : undefined);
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
            : `${file.name} — aperçu affiché (photo nette et bien éclairée), repérage de la clé en cours…`,
        );
      }
      try {
        const a = await uploadAligned(file, prepared);
        uploaded = a.img;
        angle = a.angle;
      } catch (e) {
        setPreview(null);
        step('envoi', 'erreur');
        setErreur({ e: expliquer(e, 'Envoi au serveur'), retry: () => void openPhoto(file) });
        return;
      }
      const img = { ...uploaded, fileName: file.name };
      setShowOriginal(false);
      setBrightness(0);
      setContrast(1);
      setImage(img);
      setCalib(EMPTY_CALIBRATION);
      setAnnotations([]);
      setMarkerMm([]);
      setSelected(new Set());
      setMode('pan');
      setAnnotationStart(null);
      setAxes(null);
      setFaces(null);
      fit(img);
      setInfo(`${file.name} — photo complète${angle === null ? '' : `, clé affichée comme au scan : tête à gauche, dents en haut (tournée de ${angle}°${img.place?.flip ? ', en miroir' : ''})`}.`);
      // Cran de butée et pointe placés automatiquement dès l'envoi (repère de la clé en pixels si impossible).
      await autoPlaceEnds(img);
    });

  /**
   * Boussole : la photo affichée tourne (la photo elle-même n'est pas modifiée) ; les axes suivent l'affichage.
   * Chaque réglage est noté (journal) et enregistré avec les placements manuels, une fois la rotation terminée.
   */
  const orientationTimer = useRef<number | null>(null);
  const noterOrientation = (angle: number, miroir: boolean) => {
    if (orientationTimer.current != null) window.clearTimeout(orientationTimer.current);
    orientationTimer.current = window.setTimeout(() => noter('orientation', { angleDeg: Math.round(((angle * 180) / Math.PI) * 100) / 100, miroir }), 600);
  };
  const tournerPhoto = (angle: number) => {
    if (!image) return;
    const pl = placeOf(image);
    setImage({ ...image, place: { ...pl, angle } });
    setAxes((a) => {
      if (!a) return a;
      const al = alignFrameToDisplay(a.frame, angle, pl.flip);
      return { ...a, frame: { ...a.frame, u: al.u, n: al.n } };
    });
    noterOrientation(angle, !!pl.flip);
  };
  /** Miroir de l'affichage (gauche ↔ droite) ; la photo elle-même n'est pas modifiée. */
  const basculerMiroir = () => {
    if (!image) return;
    const pl = placeOf(image);
    const flip = !pl.flip;
    setImage({ ...image, place: { ...pl, flip } });
    setAxes((a) => {
      if (!a) return a;
      const al = alignFrameToDisplay(a.frame, pl.angle, flip);
      return { ...a, frame: { ...a.frame, u: al.u, n: al.n } };
    });
    noterOrientation(pl.angle, flip);
    setInfo(flip ? 'Photo affichée en miroir.' : 'Miroir retiré.');
  };

  /**
   * Retourner la clé (dents de l'autre côté) : l'orientation automatique s'est trompée. Le serveur inverse le repère de
   * la clé, puis tout est replacé (orientation, butée, pointe, axe, profil, repères) comme à l'ouverture de la photo.
   */
  const retournerCle = () => {
    if (!image) return;
    const courante = image;
    void withBusy(async () => {
      try {
        const info = await api.retournerCle(courante.id);
        api.noterAction(courante.id, 'cle-retournee', { inverserDents: info.inverserDents, confianceAvant: confianceDents?.confiance ?? null });
        const r = await placerAffichage({ ...courante, ...info, fileName: courante.fileName });
        // Repère inversé : échelle figée, repères touchés et nombre de creux de l'ancien sens ne s'appliquent plus.
        echelleFixe.current = null;
        reperesTouches.current = null;
        setNbCreuxSaisi(null);
        setAnnotations([]);
        setMarkerMm([]);
        setAxes(null);
        setImage(r.img);
        fit(r.img);
        await autoPlaceEnds(r.img);
        setInfo('Clé retournée : dents de l’autre côté, tout a été replacé.');
      } catch (e) {
        setInfo(errorText(e));
      }
    });
  };

  /** Repère X,Y dans le plan de l'image, gradué en pixels (pas d'échelle) : posé dès l'ouverture d'une photo. */
  const pixelAxes = async (img: LoadedImage): Promise<Axes | null> => {
    try {
      return await pxAxesOf(toHeadBottom(await api.keyFrame(img)), img);
    } catch {
      return null;
    }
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
          noter('echelle-tracee', { butee: pt2(head), pointe: pt2(pt), longueurPx: Math.round(res.lengthPx * 10) / 10 });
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
    if (mode === 'remove') {
      // Retirer le repère de creux le plus proche du clic.
      const d2 = (a: Annotation) => {
        const [p0, p1] = a;
        const vx = p1[0] - p0[0], vy = p1[1] - p0[1];
        const l2 = vx * vx + vy * vy;
        const t = l2 ? Math.max(0, Math.min(1, ((pt[0] - p0[0]) * vx + (pt[1] - p0[1]) * vy) / l2)) : 0;
        return Math.hypot(pt[0] - p0[0] - t * vx, pt[1] - p0[1] - t * vy);
      };
      let best = -1, bestD = Infinity;
      gluedAnnotations.forEach((a, i) => {
        const d = d2(a);
        if (d < bestD) (best = i), (bestD = d);
      });
      const seuil = Math.max(15, (axes?.frame.lengthPx ?? 400) * 0.04);
      if (best < 0 || bestD > seuil) return setInfo('Aucun repère de creux sous le clic : cliquez sur le trait du repère à retirer.');
      const key = (q: Point) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`;
      autoTops.current.delete(key(annotations[best][1]));
      autoTops.current.delete(key(annotations[best][0]));
      reperesTouches.current = image.id;
      noter('repere-retire', { numero: best + 1, repere: seg2(annotations[best]) });
      setAnnotations((prev) => prev.filter((_, i) => i !== best));
      noteCorrection((c) => c.retires++);
      setInfo(`Repère n°${best + 1} retiré. Cliquez sur un autre repère, ou Échap pour terminer.`);
      return;
    }
    if (mode === 'annotate' && snapToEdge) {
      void withBusy(async () => {
        try {
          const snapped = await api.snapMarker(image.id, pt);
          // Repère parallèle à Y ; son pied est ensuite posé sur la barre du côté plat (gluedAnnotations).
          const segment = parallelToY(snapped.segment, yDir(axes?.frame));
          manuels.current.add(segment);
          noter('repere-ajoute', { repere: seg2(segment), accroche: true });
          reperesTouches.current = image.id;
          // Mise à jour fonctionnelle : plusieurs clics rapides ne s'écrasent pas.
          noteCorrection((c) => c.ajoutes++);
          setAnnotations((prev) => {
            const next = ordonnerReperes([...prev, segment], axes?.frame);
            setInfo(`Repère n°${next.indexOf(segment) + 1} accroché au contour (${dist(segment[0], segment[1]).toFixed(1)} px), repères renumérotés de la butée à la pointe. Cliquez sur une autre entaille, ou Échap pour terminer.`);
            return next;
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
        const ajout = alongY(annotationStart, pt, yDir(axes?.frame));
        manuels.current.add(ajout);
        noter('repere-ajoute', { repere: seg2(ajout), accroche: false });
        reperesTouches.current = image.id;
        const next: Annotation[] = ordonnerReperes([...annotations, ajout], axes?.frame);
        setAnnotations(next);
        noteCorrection((c) => c.ajoutes++);
        setAnnotationStart(null);
        setMode('pan');
        setInfo(`Repère n°${next.indexOf(ajout) + 1} ajouté (numéros de la butée à la pointe). Les repères sont des annotations visuelles sans dimension de taillage.`);
      }
      return;
    }
  };





  /** Hauteur (px) du repère Butée : modifiée par l'utilisateur, sinon hauteur de la clé au cran de butée. */
  const buteeHeight = (a: Axes) => a.buteeHeightPx ?? buteeHeightPx(a.frame, a.mmPerPx);

  /** Allonge (+1) ou raccourcit (−1) le repère Butée de 2 % ; l'échelle Y n'en dépend plus (hauteur de la lame). */
  const adjustButee = (dir: 1 | -1) => {
    if (!axes || axes.unit === 'px') return;
    const h = Math.max(2, buteeHeight(axes) * (1 + 0.02 * dir));
    setAxes({ ...axes, buteeHeightPx: h });
    noter('butee-ajustee', { sens: dir > 0 ? 'allongée' : 'raccourcie', hauteurPx: Math.round(h * 10) / 10 });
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
   * Alignement sur le dos de la lame (l'outil tête est retiré) : l'axe X bleu, le profil dense et la barre « Côté bas
   * lame » partent du bord bas de la lame (même inclinaison, origine au cran de butée sur ce bord) ; la photo tourne
   * pour que la lame soit horizontale, l'échelle restant droite à l'écran. Appelé après chaque placement automatique.
   */
  const alignerSurLame = async (a: Axes, img: LoadedImage) => {
    const f = a.frame;
    const lu = Math.hypot(f.u[0], f.u[1]) || 1;
    const u0: Point = [f.u[0] / lu, f.u[1] / lu];
    const n0 = yDir(f);
    // Engine d'orientation : droite du dos de la lame ajustée par itérations (jusqu'à 4 passes), chaque passe relisant
    // le dos dans le repère corrigé, jusqu'à ce que la pente résiduelle soit négligeable (< 0,03°). Résultat rejeté si le
    // dos repose sur trop peu de colonnes ou si la correction totale est invraisemblable (> 20°).
    let u: Point = u0, n: Point = n0, origin: Point = f.origin;
    let colonnes = 0;
    try {
      // Les passes sont faites par le serveur en un seul appel (avant : un aller-retour par passe).
      const r = await api.bladeBackAligne(img.id, origin, u, n);
      ({ origin, u, n, colonnes } = r);
    } catch {
      /* dos non trouvé : axes du serveur gardés */
      return;
    }
    const tourne = Math.abs(Math.atan2(u0[0] * u[1] - u0[1] * u[0], u0[0] * u[0] + u0[1] * u[1]));
    if (colonnes < 15 || tourne > (20 * Math.PI) / 180) return;
    // Correction négligeable (< 0,05°, origine à moins de 0,3 px) : axes du serveur gardés tels quels. Le profil dense
    // déjà préparé par le serveur pour ces axes sert alors directement (pas de second calcul en file d'attente).
    if (tourne < (0.05 * Math.PI) / 180 && Math.hypot(origin[0] - f.origin[0], origin[1] - f.origin[1]) < 0.3) return;
    // Pointe et bout de la tête gardés, longueurs recalculées le long du nouvel axe.
    const along = (p: Point) => (p[0] - origin[0]) * u[0] + (p[1] - origin[1]) * u[1];
    const pointe = along([f.origin[0] + f.xMax * u0[0], f.origin[1] + f.xMax * u0[1]]);
    const bout = along([f.origin[0] + f.xMin * u0[0], f.origin[1] + f.xMin * u0[1]]);
    const frame: KeyFrame = { ...f, origin, u, n, yMin: 0, xMin: Math.min(0, bout), xMax: pointe, lengthPx: pointe };
    if (echelleFixee(img.id)) return;
    // Lame horizontale à l'écran, pointe à droite.
    setImage((im) => {
      if (!im || im.id !== img.id) return im;
      const pl = placeOf(im);
      const dx = pl.flip ? -u[0] : u[0];
      return { ...im, place: { ...pl, angle: -Math.atan2(u[1], dx) } };
    });
    setAxes((cur) => (cur && cur.frame === f ? { ...cur, frame, decalageX: 0 } : cur));
  };

  const autoPlaceEnds = async (img: LoadedImage | null = image) => {
    if (!img) return;
    // Échelle saisie : figée, pas de nouveau placement automatique.
    if (echelleFixee(img.id) && axes) return;
    // Outil 6 : axe X déjà calculé par le serveur avec le placement (dos de la lame, bas de la tête) : posé tel quel.
    const pl = placed.current.get(`${img.id}:${img.version}`);
    if (pl?.axe) {
      const f: KeyFrame = { ...pl.axe, yMin: 0 };
      setMode('pan');
      setAnnotationStart(null);
      setScaleFrame(null);
      const ech = pl.echelle;
      // Tout en px par défaut ; une référence reconnue est seulement signalée (l'échelle se saisit dans les repères).
      const a0: Axes = { frame: f, keyLengthMm: Math.round(f.lengthPx), stepMm: 10, mmPerPx: 1, unit: 'px', pose: null };
      setAxes(a0);
      void alignerSurLame(a0, img);
      if (ech) setLastRef((p) => ({ ...p, reference: ech.reference }));
      const r = pl.ends;
      setInfo(
        `Cran de butée et pointe placés automatiquement : ${f.lengthPx.toFixed(1)} px, axe X parallèle au dos de la lame et collé au bas de la tête` +
          (r?.shoulderFound ? `, confiance ${Math.round(r.confidence * 100)} %.` : ' — épaulement peu net : vérifiez ou utilisez « X,Y » manuel.') +
          (ech ? ` Référence proposée : ${ech.reference} (${ech.score} %) — mesures en px ; saisissez l'échelle dans les repères pour passer en mm.` : ''),
      );
      return;
    }
    try {
      const r = await api.autoKeyEnds(img);
      const res = { ...r.ends, ...originAt(r.ends, r.butee) };
      setMode('pan');
      setAnnotationStart(null);
      setScaleFrame(null);
      const a1 = await pxAxesOf(res, img);
      setAxes(a1);
      void alignerSurLame(a1, img);
      setInfo(
        `Cran de butée et pointe placés automatiquement : ${res.lengthPx.toFixed(1)} px (échelle de l'image)` +
          (r.shoulderFound ? `, confiance ${Math.round(r.confidence * 100)} %.` : ' — épaulement peu net, cran de butée estimé : vérifiez ou utilisez « X,Y » manuel.'),
      );
      step('butee', 'ok', r.shoulderFound ? `confiance ${Math.round(r.confidence * 100)} %` : 'cran estimé');
      setButeeInfo({ imageId: img.id, trouvee: !!r.shoulderFound, confiance: r.confidence ?? 0 });
    } catch (e) {
      setAxes(await pixelAxes(img));
      step('butee', 'erreur');
      for (const id of ['profil', 'type'] as const) step(id, 'saute');
      // L'erreur du premier appel (détourage / placement) dit mieux ce qui s'est passé que celle du repli.
      setErreur({ e: expliquer(placementError.current ?? e, placementError.current ? 'Détourage de la clé' : 'Cran de butée et pointe'), retry: () => void withBusy(() => autoPlaceEnds(img)) });
      setInfo('Placement automatique impossible sur cette photo.');
    }
  };










  // Raccourcis clavier : Échap (fin de tracé), Ctrl+O (importer), Origine (recentrer).
  const shortcuts = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcuts.current = (e: KeyboardEvent) => {
    const ctrl = e.ctrlKey || e.metaKey;
    if ((e.target as HTMLElement | null)?.tagName === 'INPUT' && e.key !== 'Escape') return;
    if (e.key === 'Escape') {
      if (mode === 'pan') return;
      setMode('pan');
      setAnnotationStart(null);
      setInfo('Tracé terminé.');
    } else if (ctrl && e.key.toLowerCase() === 'o') openPhotos();
    else if (e.key === 'Home') fit();
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => shortcuts.current(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);


  // Échelle des longueurs du tableau : axes X,Y (catalogue de l'ébauche ou dimension saisie), en perspective si connue.
  // Facteurs X / Y de la photo affichée et de l'autre face (1 tant que le jeton n'est pas résolu).
  const NO_FACTOR = { x: 1, y: 1 };
  const factor = (image?.factorsToken && factorsByToken[image.factorsToken]) || NO_FACTOR;
  const mmAxes = axes && axes.unit !== 'px' ? axes : null;
  const scaleSource = mmAxes?.fromMarkers
    ? `Échelle chiffrée : écarts réels saisis (${mmAxes.fromMarkers}). X, écarts, longueurs chiffrés ; profondeurs en clair.`
    : mmAxes
    ? `Échelle chiffrée${mmAxes.estimee ? ` estimée (± ${mmAxes.estimee.incertitudePct} %)` : ''} : axes X,Y (clé de ${(Math.round(mmAxes.keyLengthMm * factor.x * 1000) / 1000).toLocaleString('fr-FR')}). X, écarts, longueurs chiffrés ; profondeurs en clair.`
    : 'Mesures en px : saisir la distance réelle X et/ou Y dans « Échelle clé » pour obtenir les longueurs en mm.';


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


  // Interface épurée : import, repères de profondeur, échelle de la clé, rapport des scans en base.
  // Chargement visible tant qu'un outil travaille (envoi, serveur, profil).
  const av = avancement(etapes);
  const chargement = busy || av.actif;
  const kindCut = keyKind?.kind === 'taillee';
  const tools: Array<{ id: string; label: string; icon: ReactNode; onClick: () => void; active?: boolean; needsImage?: boolean; locked?: boolean }> = [
    { id: 'upload', label: 'Importer', icon: <AddPhotoAlternateIcon fontSize="small" />, onClick: openPhotos },
    { id: 'reperes', label: 'Repères profondeur', icon: <LinearScaleIcon fontSize="small" />, onClick: () => setPanel(panel === 'reperes' && mobile ? null : 'reperes'), active: panel === 'reperes', needsImage: true },
    { id: 'echelle', label: 'Échelle clé', icon: <StraightenIcon fontSize="small" />, onClick: () => setPanel(panel === 'echelle' && mobile ? null : 'echelle'), active: panel === 'echelle', needsImage: true },
    { id: 'rapport', label: 'Rapport des scans', icon: <AssessmentIcon fontSize="small" />, onClick: () => setDepthsOpen(true) },
    {
      id: 'ajout',
      label: 'Ajouter repère',
      icon: <AddCircleOutlineIcon fontSize="small" />,
      onClick: () => {
        setAnnotationStart(null);
        setMode(mode === 'annotate' ? 'pan' : 'annotate');
        setInfo(mode === 'annotate' ? 'Ajout de repères terminé.' : 'Cliquez sur le fond d’un creux pour y poser un repère (Échap pour terminer).');
      },
      active: mode === 'annotate',
      needsImage: true,
      locked: true,
    },
    {
      id: 'retrait',
      label: 'Retirer repère',
      icon: <RemoveCircleOutlineIcon fontSize="small" />,
      onClick: () => {
        setAnnotationStart(null);
        setMode(mode === 'remove' ? 'pan' : 'remove');
        setInfo(mode === 'remove' ? 'Retrait de repères terminé.' : 'Cliquez sur le repère de creux à retirer (Échap pour terminer).');
      },
      active: mode === 'remove',
      needsImage: true,
      locked: true,
    },
    { id: 'double', label: 'Double profil', icon: <SwapVertIcon fontSize="small" />, onClick: basculerDouble, active: double, needsImage: true, locked: true },
    {
      id: 'orient',
      label: confianceDents && image && confianceDents.imageId === image.id && confianceDents.confiance < 0.35 ? 'Orientation ⚠' : 'Orientation',
      icon: <ExploreIcon fontSize="small" />,
      onClick: () => {
        setBoussole(!boussole);
        setInfo(boussole ? 'Boussole fermée.' : 'Boussole : glissez la rose pour tourner la photo, ↺ / ↻ pour un quart de tour, Miroir, Retourner (dents de l’autre côté). Déplacez-la par sa poignée.');
      },
      active: boussole,
      needsImage: true,
    },
    {
      id: 'noir-blanc',
      label: noirBlanc === 2 ? 'N&B superposé' : 'Noir et blanc',
      icon: <ContrastIcon fontSize="small" />,
      onClick: () => {
        const v = ((noirBlanc + 1) % 3) as 0 | 1 | 2;
        setNoirBlanc(v);
        setInfo(
          v === 1
            ? 'Noir et blanc : la clé repérée en blanc, le fond en noir, le contour en cyan. Un clic de plus : en transparence sur la photo.'
            : v === 2
              ? 'Noir et blanc en transparence sur la photo : vérifiez que le contour cyan suit bien le bord du métal.'
              : 'Photo affichée.',
        );
      },
      active: noirBlanc > 0,
      needsImage: true,
    },
    // Page du catalogue (taille réelle) : l'ébauche affichée devient le gabarit de sa référence (cran, pointe, dos et
    // haut de lame des photos placés ensuite grâce à lui).
    ...(image?.page
      ? [
          {
            id: 'gabarit',
            label: 'Gabarit catalogue',
            icon: <StraightenIcon fontSize="small" />,
            onClick: () => {
              const ref = window.prompt('Référence de l’ébauche de cette page (ex. AB13) :', '')?.trim();
              if (!ref || !image) return;
              void withBusy(async () => {
                try {
                  const g = await api.enregistrerGabarit(image.id, ref);
                  setInfo(
                    `Gabarit ${g.reference} enregistré : lame ${g.longueurMm.toFixed(2)} mm (cran → pointe), largeur ${g.largeurMm.toFixed(2)} mm (dos → haut), tête ${g.teteMm.toFixed(1)} mm, cran ${g.cranMm.toFixed(1)} mm.`,
                  );
                } catch (e) {
                  setErreur({ e: expliquer(e, 'Gabarit du catalogue') });
                }
              });
            },
            active: false,
            needsImage: true,
          },
        ]
      : []),
    { id: 'parametres', label: 'Paramètres', icon: <SettingsIcon fontSize="small" />, onClick: () => setParametresOpen(true), active: parametresOpen },
    { id: 'valider', label: fixe ? 'Validé' : 'Valider', icon: fixe ? <LockIcon fontSize="small" /> : <TaskAltIcon fontSize="small" />, onClick: valider, active: fixe, needsImage: true },
  ];
  // Placement validé : ajout, retrait de repères et double profil verrouillés jusqu'à « Validé » (déverrouiller).
  const toolDisabled = (t: (typeof tools)[number]) => busy || (!!t.needsImage && !(image && keyKind)) || (!!t.locked && fixe);

  const measure = (part: 'echelle') => (
    <MeasureTable
      part={part}
      annotations={gluedAnnotations}
      onButeeAdjust={adjustButee}
      selected={selected}
      onSelect={setSelected}
      scaleSource={scaleSource}
      axes={mmAxes}
      depths={markerDepths}
      estimated={estDepths}
      estimate={estimation}
      measured={refMesures()}
      saisie={image && echelleFixee(image.id) ? echelleFixe.current!.saisie : null}
      nbCreux={image && nbCreuxSaisi?.imageId === image.id ? nbCreuxSaisi.n : null}
      nbCreuxModele={annotations.length}
      onNbCreux={
        image
          ? (n: number) => {
              selectionDemandee.current = true;
              setNbCreuxSaisi({ imageId: image.id, n });
              noter('nombre-creux', { n });
            }
          : undefined
      }
      onRealDim={setRealDim}
      bords={['Côté haut lame', 'Côté bas lame']}
    />
  );
  const panelBody =
    panel === 'echelle' ? (
      <>
        {image && <FabRefFields imageId={image.id} onInfo={setInfo} />}
        {measure('echelle')}
      </>
    ) : (
      <>
        <EcartsCard
          annotations={gluedAnnotations}
          depths={ecartDepths}
          dense={dense}
          double={double}
          selected={selected}
          onSelect={setSelected}
          estimeePct={mmAxes?.estimee?.incertitudePct ?? null}
          onButeeAdjust={mmAxes ? adjustButee : undefined}
        />
      </>
    );

  return (
    <Box sx={{ height: '100dvh', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}>
      <header className="relative z-10 flex items-center gap-3 bg-gradient-to-r from-slate-900 via-[#1f3a5f] to-sky-800 px-4 pb-2.5 pt-[calc(env(safe-area-inset-top)+10px)] text-white shadow-md">
        {/* Logo de la clé (couleurs du site) : scintille au survol. */}
        <div className="logo-scintille grid h-10 w-10 shrink-0 place-items-center rounded-xl ring-1 ring-sky-300/40">
          <img src="/logo.webp" alt="Analyse Photo clé plate" width={40} height={40} className="h-10 w-10" draggable={false} />
          <span className="etincelle e1" aria-hidden="true" />
          <span className="etincelle e2" aria-hidden="true" />
          <span className="etincelle e3" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="m-0 truncate text-base font-bold tracking-wide sm:text-lg">Analyse Photo clé plate</h1>
          <p className="m-0 truncate text-[11px] text-sky-100/80">Profondeur des creux à l’échelle réelle</p>
        </div>
        <button
          type="button"
          title="Se déconnecter"
          onClick={() => void deconnexion().finally(() => window.location.reload())}
          className="order-last grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/10 ring-1 ring-white/25 transition hover:bg-white/20"
        >
          <LogoutIcon sx={{ fontSize: 17 }} />
        </button>
        {keyKind && (
          <span
            className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold shadow ring-1 ${kindCut ? 'bg-emerald-500 text-white ring-emerald-300/60' : 'bg-amber-400 text-amber-950 ring-amber-200/70'}`}
          >
            {double ? `Double profil · ${dense?.creux.length ?? keyKind.creux} creux` : kindCut ? `Clé taillée · ${keyKind.creux} creux` : 'Ébauche'}
          </span>
        )}
        {chargement && (
          <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/15">
            <div className="h-full bg-sky-300 transition-[width] duration-300" style={{ width: `${Math.max(6, Math.round((av.finies / av.total) * 100))}%` }} />
          </div>
        )}
      </header>

      {!mobile && (
        <nav className="flex gap-2 border-b border-slate-200 bg-white px-3 py-2">
          {tools.map((t) => (
            <button
              key={t.id}
              disabled={toolDisabled(t)}
              onClick={t.onClick}
              className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-semibold transition active:scale-[0.97] disabled:cursor-default disabled:opacity-40 ${
                t.active ? 'bg-[#1f3a5f] text-white shadow' : t.id === 'upload' ? 'bg-sky-50 text-sky-900 ring-1 ring-sky-200 hover:bg-sky-100' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </nav>
      )}

      <Box sx={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <Box sx={{ position: 'relative', flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 180 }}>
          <Viewer
            source={source ?? preview}
            width={image?.width ?? preview?.width ?? 0}
            height={image?.height ?? preview?.height ?? 0}
            place={viewPlace}
            onSize={(w, h) => (canvasSize.current = { w, h })}
            onFit={() => fit()}
            mode={mode}
            pts={calib.pts}
            annotations={gluedAnnotations}
            annotationStart={annotationStart}
            axes={axes}
            butee={viewButee}
            factorX={factor.x}
            aiAxis={axes?.frame.u ?? null}
            bitting={SHOW_PROFILE && !(showDense && dense) ? bitting : null}
            dense={showDense ? shownDense : null}
            depths={markerDepths}
            guides={viewGuides}
            affichage={affichage}
            onImageClick={onImageClick}
            onEdit={image && !fixe ? onToolEdit : undefined}
            annotationColors={annotationColors}
            compact={mobile}
          />
          {keyKind && <KeyKindBadge info={keyKind} double={double ? (dense?.creux.length ?? 0) : null} />}
          {controle && !chargement && (
            <ControleBadge
              controle={controle}
              onAvis={
                fixe
                  ? undefined
                  : (outil, v) => {
                      noteCorrection((c) => Object.assign(c, { [outil]: v }));
                      setInfo(`Avis « ${outil === 'reperage' ? 'repérage' : 'ombre'} » noté et enregistré avec les placements.`);
                    }
              }
            />
          )}
          {image && boussole && (
            <Compass
              angle={placeOf(image).angle}
              miroir={!!placeOf(image).flip}
              retournee={!!(confianceDents && confianceDents.imageId === image.id && confianceDents.inverse)}
              onAngle={tournerPhoto}
              onMiroir={basculerMiroir}
              onRetourner={retournerCle}
              onFermer={() => setBoussole(false)}
              disabled={fixe || busy}
            />
          )}
          {chargement && <LoadingSteps etapes={etapes} compact={mobile} attente={attente} />}
          {!image && !busy && !erreur && (
            <div className="pointer-events-none absolute inset-0 z-[3] flex items-center justify-center p-5">
              <div className="pointer-events-auto w-full max-w-sm rounded-3xl bg-white/95 p-6 text-center shadow-2xl ring-1 ring-black/5 backdrop-blur">
                <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-sky-400 to-blue-700 text-white shadow-lg">
                  <KeyIcon />
                </div>
                <h2 className="mb-1 text-lg font-bold text-slate-900">Importer une clé</h2>
                <p className="mb-5 text-sm text-slate-500">Clé plate à plat sur un fond uni : détourage, butée, pointe et creux sont trouvés automatiquement, en px.</p>
                <button onClick={openPhotos} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-sky-500 to-blue-700 py-3.5 text-base font-semibold text-white shadow-lg shadow-sky-500/30 active:scale-[0.98]">
                  <AddPhotoAlternateIcon fontSize="small" /> Importer une photo
                </button>
              </div>
            </div>
          )}
        </Box>
        {!mobile && image && panel && (
          <aside className="flex w-[380px] shrink-0 flex-col overflow-auto border-l border-slate-200 bg-white">
            <div className="sticky top-0 z-[1] border-b border-slate-200 bg-white/95 px-4 py-2.5 text-sm font-bold text-slate-800 backdrop-blur">
              {panel === 'echelle' ? 'Échelle de la clé' : 'Repères de profondeur'}
            </div>
            {panelBody}
          </aside>
        )}
      </Box>

      {erreur && (
        <ErrorPanel
          erreur={erreur.e}
          onRetry={
            erreur.retry &&
            (() => {
              const again = erreur.retry!;
              setErreur(null);
              again();
            })
          }
          onClose={() => setErreur(null)}
        />
      )}
      {info && <p className="m-0 border-t border-slate-200 bg-white px-4 py-1.5 text-xs text-slate-600 md:text-sm">{info}</p>}

      {mobile && (
        <>
          <nav className="grid grid-cols-4 gap-1 border-t border-slate-200 bg-white px-1.5 pb-[calc(env(safe-area-inset-bottom)+6px)] pt-1.5">
            {tools.map((t) => (
              <button
                key={t.id}
                disabled={toolDisabled(t)}
                onClick={t.onClick}
                className={`flex flex-col items-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-semibold leading-tight active:scale-95 disabled:opacity-40 ${t.active ? 'bg-[#1f3a5f] text-white' : 'text-slate-700'}`}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </nav>
          <SwipeableDrawer
            anchor="bottom"
            open={!!panel && !!image}
            onOpen={() => undefined}
            onClose={() => setPanel(null)}
            disableSwipeToOpen
            slotProps={{ paper: { sx: { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '74dvh', pb: 'env(safe-area-inset-bottom)' } } }}
          >
            <div className="mx-auto mb-1 mt-2.5 h-1.5 w-10 rounded-full bg-slate-300" />
            <div className="px-4 pb-1 text-sm font-bold text-slate-800">{panel === 'echelle' ? 'Échelle de la clé' : 'Repères de profondeur'}</div>
            <Box sx={{ overflow: 'auto' }}>{panelBody}</Box>
          </SwipeableDrawer>
        </>
      )}
      {depthsOpen && <DepthsDialog onClose={() => setDepthsOpen(false)} />}
      <ParametresAffichage open={parametresOpen} value={affichage} onChange={setAffichage} onClose={() => setParametresOpen(false)} />
      <AntiOcrShield />
      <input
        ref={photoInput}
        type="file"
        hidden
        accept=".jpg,.jpeg,.png,.bmp,.webp,.pdf,image/*,application/pdf"
        onChange={(e) => {
          // Une seule photo par clé, placée automatiquement (tête à gauche, pointe à droite, dents en haut).
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void openPhoto(f);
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

