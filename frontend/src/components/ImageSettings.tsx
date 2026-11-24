import { Button, Dialog, DialogActions, DialogContent, DialogTitle, Slider, Typography } from '@mui/material';

interface Props {
  brightness: number;
  contrast: number;
  onChange: (brightness: number, contrast: number) => void;
  onClose: () => void;
}

export function ImageSettings({ brightness, contrast, onChange, onClose }: Props) {
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Réglages visuels — original conservé</DialogTitle>
      <DialogContent>
        <Typography gutterBottom>Luminosité : {brightness.toFixed(0)}</Typography>
        <Slider min={-100} max={100} step={1} value={brightness} onChange={(_, v) => onChange(v as number, contrast)} />
        <Typography gutterBottom sx={{ mt: 2 }}>
          Contraste : {contrast.toFixed(2)}
        </Typography>
        <Slider min={0.5} max={2} step={0.01} value={contrast} onChange={(_, v) => onChange(brightness, v as number)} />
      </DialogContent>
      <DialogActions>
        <Button onClick={() => onChange(0, 1)}>Réinitialiser</Button>
        <Button variant="contained" onClick={onClose}>
          Fermer
        </Button>
      </DialogActions>
    </Dialog>
  );
}
