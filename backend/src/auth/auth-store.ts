/**
 * Utilisateurs de l'app (table « utilisateurs » de cleservia ; en mémoire sans Postgres) et clé de signature des
 * sessions (JWT_SECRET, sinon clé tirée une fois et gardée dans la table « auth_config »).
 * Compte administrateur « admin123 » créé au démarrage, sans abonnement (mot de passe : ADMIN_PASSWORD, sinon celui
 * fixé à la création de l'app, gardé ici seulement sous forme hachée).
 */
import { createHash, randomBytes } from 'node:crypto';
import { learning, type PgClient } from '../analysis/apprentissage/learning-store';
import { hacher } from './auth-crypto';

export interface Utilisateur {
  id: string;
  nom: string;
  /** Mot de passe haché (scrypt). */
  mdp: string;
  role: 'admin' | 'client';
  /** admin : sans abonnement ; actif : payé ; en_attente : paiement pas encore fait ; expire : abonnement arrêté. */
  abonnement: 'admin' | 'actif' | 'en_attente' | 'expire';
  stripeClient: string | null;
  stripeAbonnement: string | null;
  abonnementVerifie: number | null;
  /** Trois questions personnelles et réponses hachées. */
  questions: Array<{ q: string; r: string }>;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS utilisateurs (
  id bigserial PRIMARY KEY,
  nom text NOT NULL,
  mdp text NOT NULL,
  role text NOT NULL DEFAULT 'client',
  abonnement text NOT NULL DEFAULT 'en_attente',
  stripe_client text,
  stripe_abonnement text,
  abonnement_verifie timestamptz,
  questions jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS utilisateurs_nom ON utilisateurs (lower(nom));
CREATE TABLE IF NOT EXISTS auth_config (cle text PRIMARY KEY, valeur text NOT NULL);`;

export const ADMIN_NOM = 'admin123';
export const ADMIN_HACHE =
  'scrypt$16384$8$1$fa5f5d880be19f76b4fcef3da5b5c470$311ccea65ae16fbd318f463eb3471c8b6576db45b89c098acb0532e180914d6f2f5a444ccad198b11e0003bd62ccf03bc6538738fa600dddb8418b39a132e651';

const ligne = (r: Record<string, unknown>): Utilisateur => ({
  id: String(r.id),
  nom: String(r.nom),
  mdp: String(r.mdp),
  role: r.role === 'admin' ? 'admin' : 'client',
  abonnement: (['admin', 'actif', 'en_attente', 'expire'].includes(String(r.abonnement)) ? r.abonnement : 'en_attente') as Utilisateur['abonnement'],
  stripeClient: (r.stripe_client as string) ?? null,
  stripeAbonnement: (r.stripe_abonnement as string) ?? null,
  abonnementVerifie: r.abonnement_verifie ? new Date(r.abonnement_verifie as string).getTime() : null,
  questions: Array.isArray(r.questions) ? (r.questions as Utilisateur['questions']) : [],
});

class AuthStore {
  private pg: PgClient | null = null;
  private memoire = new Map<string, Utilisateur>();
  private suivant = 1;
  private pret: Promise<void> | null = null;
  cle: Buffer = randomBytes(32);
  /** Identifiant du compte admin123 en base (null s'il n'a pas pu être créé). */
  adminId: string | null = null;

  prepare(): Promise<void> {
    if (!this.pret) this.pret = this.charger();
    return this.pret;
  }

  private async charger() {
    await learning.load();
    this.pg = learning.db();
    if (this.pg) await this.pg.query(SCHEMA);
    // Clé de signature des sessions : JWT_SECRET, sinon clé gardée en base (sessions valables après un redémarrage).
    if (process.env.JWT_SECRET) this.cle = createHash('sha256').update(`session:${process.env.JWT_SECRET}`).digest();
    else if (this.pg) {
      await this.pg.query(`INSERT INTO auth_config (cle, valeur) VALUES ('session', $1) ON CONFLICT (cle) DO NOTHING`, [randomBytes(32).toString('hex')]);
      const { rows } = await this.pg.query(`SELECT valeur FROM auth_config WHERE cle = 'session'`);
      this.cle = Buffer.from(String(rows[0].valeur), 'hex');
    }
    // Compte administrateur par défaut, sans abonnement : recréé ou remis en état à chaque démarrage (rôle, accès,
    // mot de passe par défaut ou ADMIN_PASSWORD).
    const mdp = process.env.ADMIN_PASSWORD ? hacher(process.env.ADMIN_PASSWORD) : ADMIN_HACHE;
    const admin = await this.parNom(ADMIN_NOM);
    if (!admin) await this.creer({ nom: ADMIN_NOM, mdp, role: 'admin', abonnement: 'admin', questions: [] });
    else {
      await this.modifier(admin.id, { mdp, abonnement: 'admin' });
      if (this.pg) await this.pg.query(`UPDATE utilisateurs SET role = 'admin' WHERE id = $1`, [admin.id]);
    }
    this.adminId = (await this.parNom(ADMIN_NOM))?.id ?? null;
    console.log(`[auth] compte ${ADMIN_NOM} prêt (mot de passe ${process.env.ADMIN_PASSWORD ? 'ADMIN_PASSWORD' : 'par défaut'}, sans abonnement).`);
  }

  async parNom(nom: string): Promise<Utilisateur | null> {
    if (this.pg) {
      const { rows } = await this.pg.query('SELECT * FROM utilisateurs WHERE lower(nom) = lower($1)', [nom]);
      return rows[0] ? ligne(rows[0]) : null;
    }
    return [...this.memoire.values()].find((u) => u.nom.toLowerCase() === nom.toLowerCase()) ?? null;
  }

  async parId(id: string): Promise<Utilisateur | null> {
    if (this.pg) {
      if (!/^\d+$/.test(id)) return null;
      const { rows } = await this.pg.query('SELECT * FROM utilisateurs WHERE id = $1', [id]);
      return rows[0] ? ligne(rows[0]) : null;
    }
    return this.memoire.get(id) ?? null;
  }

  async creer(u: Pick<Utilisateur, 'nom' | 'mdp' | 'role' | 'abonnement' | 'questions'>): Promise<Utilisateur> {
    if (this.pg) {
      const { rows } = await this.pg.query(
        'INSERT INTO utilisateurs (nom, mdp, role, abonnement, questions) VALUES ($1, $2, $3, $4, $5) RETURNING *',
        [u.nom, u.mdp, u.role, u.abonnement, JSON.stringify(u.questions)],
      );
      return ligne(rows[0]);
    }
    const n: Utilisateur = { ...u, id: String(this.suivant++), stripeClient: null, stripeAbonnement: null, abonnementVerifie: null };
    this.memoire.set(n.id, n);
    return n;
  }

  async modifier(id: string, m: Partial<Pick<Utilisateur, 'mdp' | 'abonnement' | 'stripeClient' | 'stripeAbonnement' | 'abonnementVerifie' | 'questions'>>) {
    if (this.pg) {
      const champs: Array<[string, unknown]> = [];
      if (m.mdp !== undefined) champs.push(['mdp', m.mdp]);
      if (m.abonnement !== undefined) champs.push(['abonnement', m.abonnement]);
      if (m.stripeClient !== undefined) champs.push(['stripe_client', m.stripeClient]);
      if (m.stripeAbonnement !== undefined) champs.push(['stripe_abonnement', m.stripeAbonnement]);
      if (m.abonnementVerifie !== undefined) champs.push(['abonnement_verifie', m.abonnementVerifie === null ? null : new Date(m.abonnementVerifie).toISOString()]);
      if (m.questions !== undefined) champs.push(['questions', JSON.stringify(m.questions)]);
      if (!champs.length) return;
      const set = champs.map(([c], i) => `${c} = $${i + 2}`).join(', ');
      await this.pg.query(`UPDATE utilisateurs SET ${set}, updated_at = now() WHERE id = $1`, [id, ...champs.map(([, v]) => v)]);
      return;
    }
    const u = this.memoire.get(id);
    if (u) Object.assign(u, m);
  }
}

export const authStore = new AuthStore();
