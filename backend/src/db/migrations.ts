/**
 * Schéma de la base cleservia vu par l'app.
 *
 * Règle : les migrations AJOUTENT seulement (tables, colonnes, index). Aucune suppression de table, de colonne ou de
 * ligne, aucun renommage : un test le vérifie (test/migrations.test.ts). Les tables de l'ancienne app qui ne servent
 * plus restent en base, simplement plus lues.
 */

/**
 * Socle : les tables déjà en production que l'app continue d'utiliser, telles qu'elles existent. Ces instructions ne
 * changent rien sur cleservia (tout existe déjà) ; elles permettent seulement de démarrer sur une base vide.
 */
export const SOCLE = `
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
CREATE TABLE IF NOT EXISTS auth_config (cle text PRIMARY KEY, valeur text NOT NULL);
CREATE TABLE IF NOT EXISTS fabricant_references (
  cle text PRIMARY KEY,
  fabricant text NOT NULL,
  reference text NOT NULL,
  fabricant_norm text NOT NULL,
  reference_norm text NOT NULL,
  saisies jsonb NOT NULL DEFAULT '[]'::jsonb,
  scans integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS photos (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  width integer,
  height integer,
  params jsonb,
  rendu jsonb,
  thumbnail text,
  feedback text
);
ALTER TABLE photos ADD COLUMN IF NOT EXISTS cle_type text;
ALTER TABLE photos ADD COLUMN IF NOT EXISTS creux integer;
ALTER TABLE photos ADD COLUMN IF NOT EXISTS image bytea;
ALTER TABLE photos ADD COLUMN IF NOT EXISTS fab_ref text REFERENCES fabricant_references (cle) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS photos_created ON photos (created_at);
CREATE INDEX IF NOT EXISTS photos_fab_ref ON photos (fab_ref);
CREATE TABLE IF NOT EXISTS references_cles (
  reference text PRIMARY KEY,
  libelle text NOT NULL,
  marque text,
  longueur_mm real,
  largeur_mm real,
  creux integer,
  echantillons integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS gabarits_ebauches (
  reference text PRIMARY KEY,
  donnees jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);`;

/** Ajouts de la refonte : deux nouvelles tables, rien d'autre. */
export const AJOUTS = `
-- Mesures d'un scan (une ligne par photo) : échelle, placement automatique et placement validé, profondeurs en mm.
CREATE TABLE IF NOT EXISTS scan_mesures (
  photo_id uuid PRIMARY KEY,
  cree_le timestamptz NOT NULL DEFAULT now(),
  maj_le timestamptz NOT NULL DEFAULT now(),
  -- 'scan' : mesuré par cette version de l'app ; 'ancien' : repris d'un scan de l'ancienne app.
  origine text NOT NULL DEFAULT 'scan',
  utilisateur text,
  valide boolean NOT NULL DEFAULT false,
  double_profil boolean NOT NULL DEFAULT false,
  x_mm real,
  y_mm real,
  source_x text,
  source_y text,
  creux jsonb NOT NULL DEFAULT '[]'::jsonb,
  placement jsonb,
  placement_auto jsonb,
  profil jsonb
);
CREATE INDEX IF NOT EXISTS scan_mesures_maj ON scan_mesures (maj_le);
-- Modèle unique de l'app (une ligne, cle = 'global'), mis à jour à chaque validation.
CREATE TABLE IF NOT EXISTS modele_scan (
  cle text PRIMARY KEY,
  valeurs jsonb NOT NULL,
  maj_le timestamptz NOT NULL DEFAULT now()
);`;

/** Tables de l'ancienne app que le code ne lit plus (laissées en base ; à supprimer ou non, au choix d'Alexis). */
export const TABLES_INUTILISEES = [
  'shadow_model',
  'scan_feedback',
  'ponderations',
  'placements',
  'cumul_jours',
  'echelles_saisies',
  'actions_utilisateur',
  'placements_manuels',
  'reference_profils',
  'perceptrons',
] as const;
