import { Injectable, type OnModuleInit } from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import type { Session } from '../../../shared/types';
import { Db } from '../db/db.service';
import { DUREE_SESSION_S, hacher, lireJeton, normaliserReponse, signerJeton, verifier } from './crypto';

interface Utilisateur {
  id: string;
  nom: string;
  mdp: string;
  role: 'admin' | 'client';
  /** Compte ouvert : administrateur ou compte activé. Les comptes jamais activés restent fermés. */
  actif: boolean;
  questions: Array<{ q: string; r: string }>;
}

/** Comptes existants de la table « utilisateurs » : connexion, session, mot de passe oublié. Aucune inscription. */
@Injectable()
export class AuthService implements OnModuleInit {
  /** Clé de signature des sessions. */
  private cle: Buffer = randomBytes(32);

  constructor(private readonly db: Db) {}

  async onModuleInit(): Promise<void> {
    // JWT_SECRET si elle est définie, sinon la clé gardée dans auth_config (les sessions survivent aux redémarrages).
    if (process.env.JWT_SECRET) {
      this.cle = createHash('sha256').update(`session:${process.env.JWT_SECRET}`).digest();
      return;
    }
    await this.db.lignes(`INSERT INTO auth_config (cle, valeur) VALUES ('session', $1) ON CONFLICT (cle) DO NOTHING`, [randomBytes(32).toString('hex')]);
    const ligne = await this.db.une<{ valeur: string }>(`SELECT valeur FROM auth_config WHERE cle = 'session'`);
    if (ligne) this.cle = Buffer.from(ligne.valeur, 'hex');
  }

  private async parNom(nom: unknown): Promise<Utilisateur | null> {
    if (typeof nom !== 'string' || !nom.trim() || nom.length > 64) return null;
    const r = await this.db.une('SELECT id, nom, mdp, role, abonnement, questions FROM utilisateurs WHERE lower(nom) = lower($1)', [nom.trim()]);
    if (!r) return null;
    const role = r.role === 'admin' ? 'admin' : 'client';
    return {
      id: String(r.id),
      nom: String(r.nom),
      mdp: String(r.mdp),
      role,
      actif: role === 'admin' || r.abonnement === 'admin' || r.abonnement === 'actif',
      questions: Array.isArray(r.questions) ? (r.questions as Utilisateur['questions']) : [],
    };
  }

  /** Jeton de session si le nom et le mot de passe sont justes et le compte ouvert ; null sinon. */
  async connecter(nom: unknown, mdp: unknown): Promise<{ session: Session; jeton: string } | null> {
    const u = await this.parNom(nom);
    if (!u || typeof mdp !== 'string') return null;
    // Compte administrateur : ADMIN_PASSWORD, si elle est définie, ouvre aussi la session.
    const secours = u.role === 'admin' && !!process.env.ADMIN_PASSWORD && mdp === process.env.ADMIN_PASSWORD;
    if (!secours && !verifier(mdp, u.mdp)) return null;
    if (!u.actif) return null;
    const session: Session = { nom: u.nom, role: u.role };
    return { session, jeton: signerJeton({ sub: u.id, ...session }, this.cle, DUREE_SESSION_S) };
  }

  /** Session portée par le cookie ; null si elle est absente, fausse ou expirée. */
  session(jeton: string | undefined): Session | null {
    const j = lireJeton(jeton, this.cle);
    return j ? { nom: j.nom, role: j.role } : null;
  }

  /**
   * Les trois questions personnelles d'un compte. Pour un nom inconnu, trois questions factices toujours identiques
   * pour ce nom : on ne révèle pas quels comptes existent.
   */
  async questions(nom: unknown): Promise<string[]> {
    const u = await this.parNom(nom);
    if (u && u.questions.length === 3) return u.questions.map((x) => x.q);
    const factices = ['Nom de votre premier animal de compagnie ?', 'Ville de naissance de votre mère ?', 'Nom de votre école primaire ?', 'Marque de votre première voiture ?', 'Prénom de votre meilleur ami d’enfance ?'];
    let h = 0;
    for (const c of String(nom ?? '').toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return [0, 1, 2].map((i) => factices[(h + i * 2) % factices.length]);
  }

  /** Nouveau mot de passe, accordé si les trois réponses sont justes. */
  async changerMotDePasse(nom: unknown, reponses: unknown, nouveau: string): Promise<boolean> {
    const u = await this.parNom(nom);
    const rep = Array.isArray(reponses) ? reponses.map((x) => normaliserReponse(String(x ?? ''))) : [];
    if (!u || u.questions.length !== 3 || rep.length !== 3) return false;
    if (!u.questions.every((x, i) => verifier(rep[i], x.r))) return false;
    await this.db.lignes('UPDATE utilisateurs SET mdp = $2, updated_at = now() WHERE id = $1', [u.id, hacher(nouveau)]);
    return true;
  }
}
