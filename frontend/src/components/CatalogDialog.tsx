import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Link,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import * as api from '../lib/api';
import { download } from '../lib/files';
import { type ExtensionResult, cancelLookup, extensionZip, hasConsent, onExtension, pingExtension, setConsent, startLookup } from '../lib/extension';

interface Props {
  /** Référence et marque lues à l'identification (pré-remplies). */
  reference?: string;
  brand?: string;
  onApply: (r: ExtensionResult) => void;
  onClose: () => void;
}

const LABEL: Record<string, string> = { bladeLengthMm: 'Longueur de lame', bladeWidthMm: 'Largeur de lame', depthStepMm: 'Pas de profondeur', keyLengthMm: 'Longueur totale' };

/**
 * Catalogues d'ébauches (Silca, JMA, Keyline, Errebi…) : après accord de l'utilisateur, installation de
 * l'extension « AP Catalogues », ouverture de la fiche catalogue, relevé des cotes (DOM, API interceptées
 * dans l'onglet, OCR d'écran) et retour automatique dans l'app.
 */
export function CatalogDialog({ reference: initialRef = '', brand, onApply, onClose }: Props) {
  const [consent, setConsentState] = useState(hasConsent());
  const [version, setVersion] = useState<string | null>(null);
  const [reference, setReference] = useState(initialRef);
  const [status, setStatus] = useState<string | null>(null);
  const [result, setResult] = useState<ExtensionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const plan = useRef<Array<{ name: string; url: string }>>([]);

  // Détection de l'extension (sondée toutes les 2 s : l'utilisateur peut l'installer pendant que la fenêtre est ouverte).
  useEffect(() => {
    let alive = true;
    const probe = async () => {
      const v = await pingExtension();
      if (alive) setVersion(v);
    };
    void probe();
    const t = setInterval(() => void probe(), 2000);
    const off = onExtension((m) => {
      if (m.type === 'result') {
        setResult(m);
        setStatus(`Cotes relevées ${m.method === 'ocr' ? 'par OCR' : 'sur la fiche'}${m.url ? ` (${new URL(m.url).hostname})` : ''}.`);
      } else if (m.type === 'progress') setStatus(m.text);
    });
    return () => {
      alive = false;
      clearInterval(t);
      off();
    };
  }, []);

  const accept = (v: boolean) => {
    setConsent(v);
    setConsentState(v);
  };

  const install = async () => {
    try {
      download(await extensionZip(), 'analyse-photo-catalogues.zip');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const search = async () => {
    setError(null);
    setResult(null);
    const ref = reference.trim();
    if (!ref) return;
    try {
      plan.current = await api.catalogPlan(ref, brand);
      if (version) {
        const { token } = await api.catalogToken();
        startLookup(ref, brand, plan.current.map((p) => p.url), token);
        setStatus(`Recherche de ${ref} sur ${plan.current[0]?.name ?? 'les catalogues'} : ouvrez la fiche de l’ébauche dans l’onglet ouvert.`);
      } else {
        window.open(plan.current[0]?.url, '_blank', 'noopener');
        setStatus('Page ouverte sans extension : les cotes ne reviendront pas automatiquement.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  /** Sans extension : cotes déjà relevées (cache serveur, contributions, recherche publique). */
  const lookupServer = async () => {
    setError(null);
    try {
      const c = await api.catalogLookup(reference.trim());
      if (Object.keys(c.dimensions).length) setResult({ reference: c.reference, dimensions: c.dimensions, url: c.sources[0]?.url, method: 'extension' });
      setStatus(c.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      onClose={() => {
        cancelLookup();
        onClose();
      }}
    >
      <DialogTitle>Catalogues d’ébauches</DialogTitle>
      <DialogContent>
        {!consent ? (
          <Stack spacing={1.5}>
            <Typography variant="body2">
              L’extension « AP Catalogues » relève les cotes (longueur et largeur de lame, pas de profondeur) sur les fiches Silca, JMA, Keyline, Errebi, Kaba Ilco, CISA,
              ABUS… que <b>vous</b> ouvrez, puis les renvoie ici. Elle lit la page affichée, les réponses JSON que la page charge elle-même, et peut faire une capture d’écran
              lue par OCR sur notre serveur quand vous cliquez sur « Lire cette page ».
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Active uniquement sur ces catalogues et sur Analyse Photo ; aucune connexion, aucun contournement d’accès ; rien n’est envoyé sans recherche lancée de votre part.
            </Typography>
            <FormControlLabel control={<Checkbox onChange={(e) => accept(e.target.checked)} />} label="J’accepte d’installer l’extension et l’envoi des cotes relevées" />
          </Stack>
        ) : (
          <Stack spacing={1.5}>
            <Stack direction="row" spacing={1} alignItems="center">
              <Chip size="small" color={version ? 'success' : 'default'} label={version ? `Extension active (v${version})` : 'Extension non détectée'} />
              {!version && (
                <Button size="small" onClick={() => void install()}>
                  Télécharger l’extension
                </Button>
              )}
              <Box sx={{ flex: 1 }} />
              <Link component="button" variant="caption" onClick={() => accept(false)}>
                Retirer mon accord
              </Link>
            </Stack>
            {!version && (
              <Alert severity="info" variant="outlined">
                Les navigateurs n’autorisent pas l’installation directe par un site : décompressez le .zip, ouvrez <b>chrome://extensions</b> (ou edge://extensions), activez le{' '}
                <b>mode développeur</b>, puis « Charger l’extension non empaquetée » et choisissez le dossier. Cette fenêtre la détecte toute seule.
              </Alert>
            )}
            <Stack direction="row" spacing={1}>
              <TextField size="small" label="Référence de l’ébauche" placeholder="ex. LW4, CS14R, AB6" value={reference} onChange={(e) => setReference(e.target.value)} sx={{ flex: 1 }} />
              <Button variant="contained" onClick={() => void search()} disabled={!reference.trim()}>
                Rechercher
              </Button>
            </Stack>
            <Button size="small" sx={{ alignSelf: 'flex-start' }} onClick={() => void lookupServer()} disabled={!reference.trim()}>
              Cotes déjà connues du serveur
            </Button>
            {status && <Typography variant="body2">{status}</Typography>}
            {error && <Alert severity="error">{error}</Alert>}
            {result && (
              <Box sx={{ p: 1, border: 1, borderColor: 'divider', borderRadius: 1 }}>
                <Typography variant="subtitle2">{result.reference}</Typography>
                {Object.entries(result.dimensions).map(([k, v]) => (
                  <Typography key={k} variant="body2">
                    {LABEL[k] ?? k} : {String(v).replace('.', ',')} mm
                  </Typography>
                ))}
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button
          onClick={() => {
            cancelLookup();
            onClose();
          }}
        >
          Fermer
        </Button>
        <Button variant="contained" disabled={!result} onClick={() => result && onApply(result)}>
          Appliquer les cotes
        </Button>
      </DialogActions>
    </Dialog>
  );
}
