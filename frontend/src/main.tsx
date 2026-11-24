import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { CssBaseline, ThemeProvider, createTheme } from '@mui/material';
import { frFR } from '@mui/material/locale';
import App from './App';
import './styles.css';

const theme = createTheme(
  {
    palette: {
      mode: 'light',
      primary: { main: '#1f3a5f' },
      secondary: { main: '#00b7ff' },
      background: { default: '#eef1f5' },
    },
    shape: { borderRadius: 10 },
    typography: { fontFamily: 'Roboto, "Segoe UI", Arial, sans-serif' },
  },
  frFR,
);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <App />
    </ThemeProvider>
  </StrictMode>,
);
