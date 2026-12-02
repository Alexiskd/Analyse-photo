/**
 * La photo redressée et ses outils. Chaque outil se déplace et se redimensionne à la souris ou au doigt, comme une
 * fenêtre : on attrape une barre pour la déplacer, un bout d'échelle pour l'étirer, un repère de creux pour le
 * glisser le long de la lame ou sa poignée pour régler son fond. Aucun bouton.
 */
import { useEffect, useRef, useState, type PointerEvent as PointerEventReact, type ReactElement } from 'react';
import { facteurs } from '../../../shared/mesure/echelle';
import { sommetsDesDents } from '../../../shared/mesure/placement';
import type { CreuxMesure, Echelle, Profil } from '../../../shared/types';
import { nombreFr } from '../api';
import type { Barre, ScanActions, ScanPret } from './useScan';

/** Couleurs constantes des repères. */
export const COULEURS = { creux: '#dc2626', creuxBas: '#c2410c', dents: '#38bdf8', basLame: '#16a34a', echelle: '#1d4ed8' } as const;

interface Point {
  x: number;
  y: number;
}

interface Props {
  pret: ScanPret;
  echelle: Echelle;
  mesures: CreuxMesure[];
  avances: boolean;
  actions: Pick<ScanActions, 'deplacerBarre' | 'deplacerCreux'>;
}

export function Visionneuse({ pret, echelle, mesures, avances, actions }: Props): ReactElement {
  const svg = useRef<SVGSVGElement>(null);
  const geste = useRef<{ depart: Point; origine: Record<Barre, number> } | null>(null);
  const { largeur: W, hauteur: H, placement: p } = pret;
  // Unité de dessin : traits, textes et poignées gardent la même taille à l'écran, du smartphone au grand écran
  // (une poignée reste attrapable au doigt quand la photo est affichée en petit).
  const [largeurEcran, setLargeurEcran] = useState(900);
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    const observateur = new ResizeObserver(([e]) => setLargeurEcran(e.contentRect.width || 900));
    observateur.observe(el);
    return () => observateur.disconnect();
  }, []);
  const u = (W / 900) * Math.min(2.6, Math.max(1, 900 / largeurEcran));
  const f = facteurs(p, echelle);

  const versPhoto = (e: PointerEventReact): Point => {
    const m = svg.current?.getScreenCTM();
    if (!m) return { x: 0, y: 0 };
    const pt = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: pt.x, y: pt.y };
  };

  /**
   * Gestes d'un outil. `glisser` reçoit la position du pointeur, son décalage depuis le début du geste et la position
   * des barres à ce moment-là. Le geste vit dans une référence : il survit aux rendus que chaque déplacement provoque.
   */
  const outil = (glisser: (pt: Point, depuis: Point, origine: Record<Barre, number>) => void) => {
    const finir = (e: PointerEventReact<SVGElement>) => {
      geste.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    };
    return {
      onPointerDown: (e: PointerEventReact<SVGElement>) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        geste.current = { depart: versPhoto(e), origine: { butee: p.butee.valeur, pointe: p.pointe.valeur, basLame: p.basLame.valeur, hautLame: p.hautLame.valeur } };
      },
      onPointerMove: (e: PointerEventReact<SVGElement>) => {
        const g = geste.current;
        if (!g || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const pt = versPhoto(e);
        glisser(pt, { x: pt.x - g.depart.x, y: pt.y - g.depart.y }, g.origine);
      },
      onPointerUp: finir,
      onPointerCancel: finir,
    };
  };

  const barre = (nom: Barre, axe: 'x' | 'y') => outil((pt) => actions.deplacerBarre(nom, pt[axe]));

  /** Déplacer une échelle entière : ses deux bouts glissent ensemble, à partir de leur position au début du geste. */
  const translater = (a: Barre, b: Barre, axe: 'x' | 'y') =>
    outil((_, depuis, origine) => {
      actions.deplacerBarre(a, origine[a] + depuis[axe]);
      actions.deplacerBarre(b, origine[b] + depuis[axe]);
    });

  const yEchelleX = Math.min(H - 14 * u, pret.geometrie.basTete + 16 * u);
  const xEchelleY = Math.min(W - 10 * u, p.pointe.valeur + 20 * u);
  const texte = { fontSize: 13 * u, fontFamily: 'var(--chasse-fixe)', paintOrder: 'stroke', stroke: '#fff', strokeWidth: 3.5 * u } as const;
  const prise = { stroke: 'transparent', strokeWidth: 22 * u } as const;
  const cote = (mm: number | null, lettre: string) => (mm === null ? lettre : `${lettre} ${nombreFr(mm)} mm`);
  const pied = (profil: Profil) => (profil === 'haut' ? p.basLame.valeur : p.hautLame.valeur);
  const visibles = p.creux.filter((c) => c.profil === 'haut' || p.doubleProfil);
  // Mesure de chaque repère : les repères et les mesures sont dans le même ordre, profil par profil.
  const mesureDe = new Map<string, CreuxMesure>();
  for (const profil of ['haut', 'bas'] as const) {
    const duProfil = mesures.filter((m) => m.profil === profil);
    visibles.filter((c) => c.profil === profil).forEach((c, i) => duProfil[i] && mesureDe.set(c.id, duProfil[i]));
  }

  return (
    <svg ref={svg} className="visionneuse" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Photo de la clé et repères">
      <image href={pret.url} width={W} height={H} />

      {/* Côté bas lame (vert) et côté haut lame : barres horizontales, déplaçables en hauteur. */}
      <g className="outil outil-y" {...barre('basLame', 'y')}>
        <line x1={0} x2={W} y1={p.basLame.valeur} y2={p.basLame.valeur} {...prise} />
        <line x1={0} x2={W} y1={p.basLame.valeur} y2={p.basLame.valeur} stroke={COULEURS.basLame} strokeWidth={1.6 * u} />
        <text x={6 * u} y={p.basLame.valeur + 16 * u} fill={COULEURS.basLame} {...texte}>Côté bas lame</text>
      </g>
      <g className="outil outil-y" {...barre('hautLame', 'y')}>
        <line x1={0} x2={W} y1={p.hautLame.valeur} y2={p.hautLame.valeur} {...prise} />
        <line x1={0} x2={W} y1={p.hautLame.valeur} y2={p.hautLame.valeur} stroke={COULEURS.dents} strokeWidth={1.6 * u} strokeDasharray={`${7 * u} ${5 * u}`} />
        <text x={6 * u} y={p.hautLame.valeur - 7 * u} fill="#0369a1" {...texte}>Côté haut lame</text>
      </g>

      {/* Cran de butée et pointe : barres verticales, déplaçables le long de la clé. */}
      {(['butee', 'pointe'] as const).map((nom) => (
        <g key={nom} className="outil outil-x" {...barre(nom, 'x')}>
          <line x1={p[nom].valeur} x2={p[nom].valeur} y1={0} y2={H} {...prise} />
          <line x1={p[nom].valeur} x2={p[nom].valeur} y1={0} y2={H} stroke={COULEURS.echelle} strokeWidth={1.2 * u} strokeDasharray={`${3 * u} ${4 * u}`} />
          <text x={p[nom].valeur - 6 * u} y={15 * u} textAnchor="end" fill={COULEURS.echelle} {...texte}>
            {nom === 'butee' ? 'Cran de butée' : 'Pointe'}
          </text>
        </g>
      ))}

      {/* Échelle X (bleu) : du cran de butée à la pointe, collée au bas de la tête. Le corps se déplace, les bouts s'étirent. */}
      <g>
        <g className="outil outil-x" {...translater('butee', 'pointe', 'x')}>
          <line x1={p.butee.valeur} x2={p.pointe.valeur} y1={yEchelleX} y2={yEchelleX} {...prise} />
          <line x1={p.butee.valeur} x2={p.pointe.valeur} y1={yEchelleX} y2={yEchelleX} stroke={COULEURS.echelle} strokeWidth={2.4 * u} />
          <text x={(p.butee.valeur + p.pointe.valeur) / 2} y={yEchelleX - 7 * u} textAnchor="middle" fill={COULEURS.echelle} {...texte}>{cote(echelle.xMm, 'X')}</text>
        </g>
        {(['butee', 'pointe'] as const).map((nom) => (
          <rect key={nom} className="outil outil-x" x={p[nom].valeur - 5 * u} y={yEchelleX - 9 * u} width={10 * u} height={18 * u} rx={2 * u} fill={COULEURS.echelle} stroke="#fff" strokeWidth={1.2 * u} {...barre(nom, 'x')} />
        ))}
      </g>

      {/* Échelle Y (bleu) : du côté bas lame au côté haut lame. */}
      <g>
        <g className="outil outil-y" {...translater('basLame', 'hautLame', 'y')}>
          <line x1={xEchelleY} x2={xEchelleY} y1={p.hautLame.valeur} y2={p.basLame.valeur} {...prise} />
          <line x1={xEchelleY} x2={xEchelleY} y1={p.hautLame.valeur} y2={p.basLame.valeur} stroke={COULEURS.echelle} strokeWidth={2.4 * u} />
          <text x={xEchelleY - 8 * u} y={p.hautLame.valeur - 16 * u} textAnchor="end" fill={COULEURS.echelle} {...texte}>{cote(echelle.yMm, 'Y')}</text>
        </g>
        {(['hautLame', 'basLame'] as const).map((nom) => (
          <rect key={nom} className="outil outil-y" x={xEchelleY - 9 * u} y={p[nom].valeur - 5 * u} width={18 * u} height={10 * u} rx={2 * u} fill={COULEURS.echelle} stroke="#fff" strokeWidth={1.2 * u} {...barre(nom, 'y')} />
        ))}
      </g>

      {/* Dents (bleu clair) : repères avancés. */}
      {avances &&
        (['haut', 'bas'] as const)
          .filter((profil) => profil === 'haut' || p.doubleProfil)
          .flatMap((profil) => sommetsDesDents(pret.profil, p, profil).map((d, i) => <circle key={`${profil}${i}`} cx={d.x} cy={d.y} r={4.5 * u} fill={COULEURS.dents} stroke="#fff" strokeWidth={1.2 * u} pointerEvents="none" />))}

      {/* Creux (rouge) : le pied reste collé sur la barre de référence ; le corps glisse, la poignée règle le fond. */}
      {visibles.map((c) => {
        const couleur = c.profil === 'haut' ? COULEURS.creux : COULEURS.creuxBas;
        const mesure = mesureDe.get(c.id);
        const sens = c.profil === 'haut' ? -1 : 1;
        return (
          <g key={c.id}>
            <g className="outil outil-x" {...outil((pt) => actions.deplacerCreux(c.id, pt.x))}>
              <line x1={c.x} x2={c.x} y1={pied(c.profil)} y2={c.y} {...prise} strokeWidth={18 * u} />
              <line x1={c.x} x2={c.x} y1={pied(c.profil)} y2={c.y} stroke={couleur} strokeWidth={2.2 * u} />
            </g>
            <circle className="outil outil-y" cx={c.x} cy={c.y} r={6.5 * u} fill={couleur} stroke="#fff" strokeWidth={1.6 * u} {...outil((pt) => actions.deplacerCreux(c.id, c.x, pt.y))} />
            {/* Repères avancés : les profondeurs sont affichées en quinconce pour rester lisibles entre creux voisins. */}
            <text x={c.x} y={c.y + sens * (12 + (avances && mesure && mesure.rang % 2 === 0 ? 15 : 0)) * u + (sens > 0 ? 10 * u : 0)} textAnchor="middle" fill={couleur} pointerEvents="none" {...texte}>
              {mesure ? `${mesure.rang}${avances && mesure.profondeurMm !== null ? ` · ${nombreFr(mesure.profondeurMm)}` : ''}` : ''}
            </text>
          </g>
        );
      })}

      {avances && f.x !== null && (
        <text x={6 * u} y={H - 8 * u} fill="#475569" pointerEvents="none" {...texte}>{`${nombreFr(f.x, 4)} mm/px`}</text>
      )}
    </svg>
  );
}
