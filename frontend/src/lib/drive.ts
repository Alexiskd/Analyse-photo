/**
 * Google Drive dans le navigateur : connexion (Google Identity Services, jeton d'accès OAuth) puis choix des photos
 * dans le sélecteur Google Picker, et téléchargement du fichier choisi (API Drive v3).
 *
 * Portée demandée : `drive.file` — l'app ne voit QUE les fichiers que l'utilisateur choisit dans le sélecteur, jamais le
 * reste de son Drive. Le jeton reste en mémoire (perdu au rechargement de la page) ; rien n'est envoyé au serveur
 * à part la photo choisie, comme pour un envoi depuis l'ordinateur.
 */

const SCOPE = 'https://www.googleapis.com/auth/drive.file';

interface GoogleConfig {
  enabled: boolean;
  clientId: string | null;
  apiKey: string | null;
  appId: string | null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const w = window as any;

let config: Promise<GoogleConfig> | null = null;
let token: { value: string; expires: number } | null = null;
let tokenClient: any = null;
const scripts = new Map<string, Promise<void>>();

function loadScript(src: string): Promise<void> {
  let p = scripts.get(src);
  if (!p) {
    p = new Promise<void>((resolve, reject) => {
      const el = document.createElement('script');
      el.src = src;
      el.async = true;
      el.onload = () => resolve();
      el.onerror = () => reject(new Error(`Chargement impossible : ${src}`));
      document.head.appendChild(el);
    });
    scripts.set(src, p);
  }
  return p;
}

/** Configuration Google lue sur le serveur (variables GOOGLE_CLIENT_ID, GOOGLE_API_KEY, GOOGLE_APP_ID). */
export function driveConfig(): Promise<GoogleConfig> {
  config ??= fetch('/api/config/google')
    .then((r) => (r.ok ? r.json() : { enabled: false, clientId: null, apiKey: null, appId: null }))
    .catch(() => ({ enabled: false, clientId: null, apiKey: null, appId: null }));
  return config;
}

export const isDriveConnected = () => !!token && token.expires > Date.now() + 60_000;

/** Déconnexion : le jeton est révoqué chez Google et oublié ici. */
export function disconnectDrive() {
  if (token && w.google?.accounts?.oauth2) w.google.accounts.oauth2.revoke(token.value, () => undefined);
  token = null;
}

/** Connexion à Google Drive (fenêtre Google) ; renvoie le jeton d'accès. Doit être appelée depuis un clic. */
export async function connectDrive(): Promise<string> {
  if (isDriveConnected()) return token!.value;
  const cfg = await driveConfig();
  if (!cfg.enabled || !cfg.clientId) throw new Error('Google Drive n’est pas configuré sur le serveur (GOOGLE_CLIENT_ID et GOOGLE_API_KEY).');
  await loadScript('https://accounts.google.com/gsi/client');
  return new Promise<string>((resolve, reject) => {
    tokenClient ??= w.google.accounts.oauth2.initTokenClient({ client_id: cfg.clientId, scope: SCOPE, callback: () => undefined });
    tokenClient.callback = (res: { access_token?: string; expires_in?: number; error?: string; error_description?: string }) => {
      if (res.error || !res.access_token) return reject(new Error(res.error_description || res.error || 'Connexion Google refusée.'));
      token = { value: res.access_token, expires: Date.now() + (res.expires_in ?? 3600) * 1000 };
      resolve(res.access_token);
    };
    tokenClient.error_callback = (e: { message?: string; type?: string }) =>
      reject(new Error(e?.type === 'popup_closed' ? 'Connexion Google annulée.' : e?.message || 'Connexion Google impossible.'));
    tokenClient.requestAccessToken({ prompt: token ? '' : 'consent' });
  });
}

export interface DrivePhoto {
  id: string;
  name: string;
  mimeType: string;
}

/**
 * Sélecteur Google Picker : photos du Drive (dossiers navigables), jusqu'à `max` à la fois.
 * Renvoie [] si l'utilisateur ferme le sélecteur.
 */
export async function pickDrivePhotos(max: 1 | 2, title: string): Promise<DrivePhoto[]> {
  const access = await connectDrive();
  const cfg = await driveConfig();
  await loadScript('https://apis.google.com/js/api.js');
  await new Promise<void>((resolve) => w.gapi.load('picker', () => resolve()));
  const P = w.google.picker;
  return new Promise<DrivePhoto[]>((resolve) => {
    const view = new P.DocsView(P.ViewId.DOCS_IMAGES).setIncludeFolders(true).setSelectFolderEnabled(false).setMode(P.DocsViewMode.GRID);
    let builder = new P.PickerBuilder()
      .addView(view)
      .setOAuthToken(access)
      .setDeveloperKey(cfg.apiKey)
      .setLocale('fr')
      .setTitle(title)
      .setCallback((data: any) => {
        const action = data[P.Response.ACTION];
        if (action === P.Action.PICKED) {
          const docs = (data[P.Response.DOCUMENTS] ?? []) as any[];
          resolve(docs.slice(0, max).map((d) => ({ id: d[P.Document.ID], name: d[P.Document.NAME], mimeType: d[P.Document.MIME_TYPE] })));
        } else if (action === P.Action.CANCEL) resolve([]);
      });
    if (cfg.appId) builder = builder.setAppId(cfg.appId);
    if (max > 1) builder = builder.enableFeature(P.Feature.MULTISELECT_ENABLED).setMaxItems(max);
    builder.build().setVisible(true);
  });
}

/** Télécharge une photo choisie dans le Drive (contenu du fichier), sous forme de File comme un envoi depuis l'ordinateur. */
export async function downloadDrivePhoto(p: DrivePhoto): Promise<File> {
  const access = await connectDrive();
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(p.id)}?alt=media`, {
    headers: { Authorization: `Bearer ${access}` },
  });
  if (!res.ok) throw new Error(`Téléchargement Drive impossible (${res.status}) : ${p.name}`);
  const blob = await res.blob();
  return new File([blob], p.name, { type: p.mimeType || blob.type });
}

/**
 * Préparation au démarrage (configuration, scripts Google, client OAuth, module Picker) : au clic, la fenêtre de
 * connexion s'ouvre alors tout de suite, sans être bloquée par le navigateur.
 */
export async function prepareDrive(): Promise<boolean> {
  const cfg = await driveConfig();
  if (!cfg.enabled || !cfg.clientId) return false;
  try {
    await Promise.all([loadScript('https://accounts.google.com/gsi/client'), loadScript('https://apis.google.com/js/api.js')]);
    tokenClient ??= w.google.accounts.oauth2.initTokenClient({ client_id: cfg.clientId, scope: SCOPE, callback: () => undefined });
    await new Promise<void>((resolve) => w.gapi.load('picker', () => resolve()));
    return true;
  } catch {
    return false;
  }
}
