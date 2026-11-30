import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CssBaseline, ThemeProvider, createTheme } from '@mui/material';
import { frFR } from '@mui/material/locale';
import App from './App';
import { AccesProtege } from './components/Connexion';
import './styles.css';

const theme = createTheme(
  {
    palette: {
      mode: 'light',
      primary: { main: '#1f3a5f' },
      secondary: { main: '#00b7ff' },
      background: { default: '#e9eef4' },
    },
    shape: { borderRadius: 14 },
    typography: { fontFamily: 'Inter, Roboto, "Segoe UI", Arial, sans-serif', button: { textTransform: 'none', fontWeight: 600 } },
    components: {
      MuiButton: { defaultProps: { disableElevation: true }, styleOverrides: { root: { borderRadius: 999 } } },
      MuiDialog: { styleOverrides: { paper: { borderRadius: 20 } } },
      MuiTableCell: { styleOverrides: { head: { fontWeight: 700, background: '#f8fafc' } } },
    },
  },
  frFR,
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <AccesProtege>
        <App />
      </AccesProtege>
    </ThemeProvider>
  </StrictMode>,
);
