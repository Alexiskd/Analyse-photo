import { Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, FormGroup, Typography } from '@mui/material';
import { AFFICHAGE_DEFAUT, type Affichage } from '../types';

/** Outils et sous-outils, regroupés comme dans la visionneuse. */
const GROUPES: Array<{ titre: string; items: Array<{ k: keyof Affichage; label: string; sous?: boolean }> }> = [
  {
    titre: 'Échelle X,Y',
    items: [
      { k: 'axeX', label: 'Axe X (butée → pointe)' },
      { k: 'axeY', label: 'Axe Y (hauteur de la lame)' },
      { k: 'graduations', label: 'Graduations', sous: true },
      { k: 'pointe', label: 'Repère de pointe', sous: true },
    ],
  },
  { titre: 'Butée', items: [{ k: 'butee', label: 'Repère Butée' }] },
  {
    titre: 'Barres de la lame',
    items: [
      { k: 'barresLame', label: 'Côté haut lame / côté bas lame' },
      { k: 'libellesBarres', label: 'Libellés et écart', sous: true },
    ],
  },
  {
    titre: 'Repères de creux',
    items: [
      { k: 'reperesCreux', label: 'Traits des repères' },
      { k: 'pointsCreux', label: 'Points roses des creux', sous: true },
      { k: 'profondeurs', label: 'Numéros et profondeurs (mm)', sous: true },
    ],
  },
  { titre: 'Profils', items: [{ k: 'nuage', label: 'Nuage de repères (profil dense)' }, { k: 'profilTaille', label: 'Profil de taille' }] },
];

/** Paramètres composante : l'utilisateur choisit l'affichage de chaque outil et sous-outil (affichage seulement). */
export function ParametresAffichage({ open, value, onChange, onClose }: { open: boolean; value: Affichage; onChange: (a: Affichage) => void; onClose: () => void }) {
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Paramètres d’affichage</DialogTitle>
      <DialogContent dividers>
        {GROUPES.map((g) => (
          <FormGroup key={g.titre} sx={{ mb: 1.5 }}>
            <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
              {g.titre}
            </Typography>
            {g.items.map((it) => (
              <FormControlLabel
                key={it.k}
                sx={{ pl: it.sous ? 3 : 0 }}
                control={<Checkbox size="small" checked={value[it.k]} onChange={(e) => onChange({ ...value, [it.k]: e.target.checked })} />}
                label={it.label}
              />
            ))}
          </FormGroup>
        ))}
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onChange(AFFICHAGE_DEFAUT)}>Par défaut</Button>
        <Button variant="contained" onClick={onClose}>
          Fermer
        </Button>
      </DialogActions>
    </Dialog>
  );
}
