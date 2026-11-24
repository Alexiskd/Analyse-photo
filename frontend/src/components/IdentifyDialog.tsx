import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Link,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import CameraAltIcon from '@mui/icons-material/CameraAlt';
import * as api from '../lib/api';
import type { IdentifyResult } from '../types';

interface Props {
  onClose: () => void;
  /** Applique le résultat : recto ouvert dans la visionneuse, axes X,Y calibrés. */
  onApply: (res: IdentifyResult, recto: File, verso: File) => void;
}

function PhotoSlot({ label, file, onFile }: { label: string; file: File | null; onFile: (f: File) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return setUrl(null);
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return (
    <Box
      component="label"
      sx={{
        flex: 1,
        minHeight: 130,
        border: 2,
        borderStyle: 'dashed',
        borderColor: file ? 'primary.main' : 'divider',
        borderRadius: 2,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        cursor: 'pointer',
        overflow: 'hidden',
        bgcolor: 'background.default',
        position: 'relative',
      }}
    >
      {url ? (
        <Box component="img" src={url} alt={label} sx={{ width: '100%', height: 130, objectFit: 'contain' }} />
      ) : (
        <>
          <CameraAltIcon color="action" />
          <Typography variant="body2" color="text.secondary">
            Photo {label.toLowerCase()}
          </Typography>
        </>
      )}
      <Chip size="small" label={label} color={file ? 'primary' : 'default'} sx={{ position: 'absolute', top: 6, left: 6 }} />
      <input
        hidden
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) onFile(f);
        }}
      />
    </Box>
  );
}

/** Identification de la clé : recto + verso → nom de l'ébauche, cotes catalogue, calibrage X,Y automatique. */
export function IdentifyDialog({ onClose, onApply }: Props) {
  const [recto, setRecto] = useState<File | null>(null);
  const [verso, setVerso] = useState<File | null>(null);
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<IdentifyResult | null>(null);

  const run = async () => {
    if (!recto || !verso) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await api.identifyKey(recto, verso, reference));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const id = result?.identification;
  const dims = result?.catalog?.dimensions;
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>Identifier la clé — recto et verso</DialogTitle>
      <DialogContent>
        <Stack direction="row" spacing={1.5} sx={{ mb: 2 }}>
          <PhotoSlot label="Recto" file={recto} onFile={setRecto} />
          <PhotoSlot label="Verso" file={verso} onFile={setVerso} />
        </Stack>
        <TextField
          fullWidth
          size="small"
          label="Référence gravée (facultatif, sinon lue par OCR sur l’image)"
          value={reference}
          onChange={(e) => setReference(e.target.value)}
        />
        {busy && (
          <Box sx={{ mt: 2 }}>
            <LinearProgress />
            <Typography variant="caption" color="text.secondary">
              Lecture OCR des caractères (recto puis verso, 4 orientations), recherche des cotes de l’ébauche dans les pages publiques, mesure…
            </Typography>
          </Box>
        )}
        {error && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
        {result && id && (
          <Stack spacing={1.5} sx={{ mt: 2 }}>
            <Box>
              <Typography variant="overline" color="text.secondary">
                Nom de la clé
              </Typography>
              <Typography variant="h5" sx={{ fontWeight: 700 }}>
                {id.name ?? 'Non identifiée'} {id.brand && <Chip size="small" label={id.brand} sx={{ ml: 1, verticalAlign: 'middle' }} />}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Confiance {Math.round(id.confidence * 100)} %
                {id.cutSides ? ` · taillée sur ${id.cutSides} bord${id.cutSides === 'deux' ? 's' : ''}` : ''}
                {id.note ? ` · ${id.note}` : ''}
              </Typography>
            </Box>
            <Box>
              <Typography variant="overline" color="text.secondary">
                Textes lus sur l’ébauche (JSON)
              </Typography>
              <Stack spacing={0.5}>
                {(['fabricant', 'reference', 'autre'] as const).map((kind) => {
                  const items = id.texts.filter((t) => t.kind === kind);
                  if (!items.length) return null;
                  return (
                    <Stack key={kind} direction="row" spacing={0.5} sx={{ flexWrap: 'wrap', gap: 0.5, alignItems: 'center' }}>
                      <Typography variant="caption" sx={{ width: 78, flexShrink: 0 }}>
                        {kind === 'fabricant' ? 'Fabricants' : kind === 'reference' ? 'Références' : 'Autres'}
                      </Typography>
                      {items.map((t, i) => (
                        <Chip
                          key={`${t.text}-${i}`}
                          size="small"
                          color={kind === 'fabricant' ? 'secondary' : kind === 'reference' ? 'primary' : 'default'}
                          variant={kind === 'autre' ? 'outlined' : 'filled'}
                          label={`${t.text} · ${t.face}`}
                          onClick={kind === 'reference' ? () => setReference(t.text) : undefined}
                        />
                      ))}
                    </Stack>
                  );
                })}
              </Stack>
              <Box
                component="pre"
                sx={{ m: 0, mt: 1, p: 1, bgcolor: 'grey.100', borderRadius: 1, fontSize: 11, maxHeight: 120, overflow: 'auto' }}
              >
                {JSON.stringify({ fabricants: id.fabricants, references: id.references, textes: id.texts }, null, 2)}
              </Box>
            </Box>
            <Box>
              <Typography variant="overline" color="text.secondary">
                Cotes de l’ébauche — {result.found ? `trouvées (${result.catalog?.method === 'dom' ? 'pages publiques' : 'API'})` : 'introuvables'}
              </Typography>
              <Typography variant="body2">
                {dims && Object.keys(dims).length
                  ? [
                      dims.keyLengthMm && `longueur ${dims.keyLengthMm} mm`,
                      dims.bladeLengthMm && `lame ${dims.bladeLengthMm} mm`,
                      dims.bladeWidthMm && `largeur de lame ${dims.bladeWidthMm} mm`,
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : result.catalog?.message ?? 'Aucune référence à rechercher.'}
              </Typography>
              {result.catalog?.sources.map((s) => (
                <Link key={s.url} href={s.url} target="_blank" rel="noopener" variant="caption" sx={{ display: 'block' }}>
                  {s.title || s.url}
                </Link>
              ))}
            </Box>
            <Alert severity={result.found ? 'success' : 'warning'}>
              {result.message}
              {(['recto', 'verso'] as const).map((f) => {
                const face = result.faces[f];
                const d = face.blank?.dimensions;
                return face.scale?.mmPerPx && d?.lengthMm ? (
                  <Typography key={f} variant="body2">
                    {f === 'recto' ? 'Recto' : 'Verso'} : clé {d.lengthMm} mm · lame {d.bladeLengthMm} × {d.bladeWidthMm} mm
                    {face.pose ? ` · caméra ${face.pose.distanceMm} mm, ${face.pose.tiltDeg}°` : ''}
                  </Typography>
                ) : null;
              })}
            </Alert>
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          Fermer
        </Button>
        {result ? (
          <>
            <Button onClick={() => void run()} disabled={busy}>
              Relancer
            </Button>
            <Button variant="contained" onClick={() => recto && verso && onApply(result, recto, verso)}>
              {result.found ? 'Ouvrir recto / verso avec les repères' : 'Ouvrir et saisir l’échelle'}
            </Button>
          </>
        ) : (
          <Button variant="contained" onClick={() => void run()} disabled={!recto || !verso || busy}>
            Analyser
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
