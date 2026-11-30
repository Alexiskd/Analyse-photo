import type { ReactNode } from 'react';
import { Box, Chip, Typography } from '@mui/material';

/** Briques visuelles communes des résultats (Repères profondeur, Profil dense) : section, tuiles chiffrées, tableau. */

/** Section avec titre accentué, pastilles à droite et contenu. */
export function Section({ title, chips, children }: { title: string; chips?: Array<{ label: string; tone?: 'ok' | 'info' | 'accent' }>; children: ReactNode }) {
  const tones = {
    ok: { bgcolor: '#e7f6ec', color: '#1b7a3a' },
    info: { bgcolor: '#e6f1fb', color: '#1f5f96' },
    accent: { bgcolor: '#fdeedd', color: '#b35a00' },
  } as const;
  return (
    <Box sx={{ mx: 1.25, my: 1.25, border: 1, borderColor: '#e2e8f0', borderRadius: 2.5, bgcolor: '#fff', overflow: 'hidden', boxShadow: '0 1px 2px rgba(15,23,42,.05)' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', px: 1.5, py: 1, borderBottom: 1, borderColor: '#eef2f6', background: 'linear-gradient(90deg,#f8fafc,#fff)' }}>
        <Box sx={{ width: 4, height: 16, borderRadius: 2, bgcolor: '#1f3a5f' }} />
        <Typography sx={{ fontSize: 13.5, fontWeight: 700, color: '#0f172a', flex: 1, minWidth: 0 }}>{title}</Typography>
        {chips?.map((c) => (
          <Chip key={c.label} size="small" label={c.label} sx={{ height: 22, fontSize: 11.5, fontWeight: 600, ...(c.tone ? tones[c.tone] : { bgcolor: '#f1f5f9', color: '#334155' }) }} />
        ))}
      </Box>
      {children}
    </Box>
  );
}

/** Grille de tuiles chiffrées. */
export function KpiGrid({ children }: { children: ReactNode }) {
  return <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(118px, 1fr))', gap: 0.75, p: 1.25 }}>{children}</Box>;
}

/** Tuile : libellé discret, valeur en gras (chiffres tabulaires), précision éventuelle. */
export function Kpi({ label, value, sub, strong }: { label: string; value: ReactNode; sub?: ReactNode; strong?: boolean }) {
  return (
    <Box sx={{ px: 1, py: 0.75, borderRadius: 1.5, bgcolor: strong ? '#eef4fb' : '#f8fafc', border: 1, borderColor: strong ? '#cfe0f3' : '#eef2f6' }}>
      <Typography sx={{ fontSize: 10.5, letterSpacing: 0.3, textTransform: 'uppercase', color: '#64748b', fontWeight: 600, lineHeight: 1.3 }}>{label}</Typography>
      <Typography sx={{ fontSize: 14, fontWeight: 700, color: strong ? '#1f3a5f' : '#0f172a', fontVariantNumeric: 'tabular-nums', lineHeight: 1.35 }}>{value}</Typography>
      {sub && <Typography sx={{ fontSize: 11, color: '#64748b', fontVariantNumeric: 'tabular-nums' }}>{sub}</Typography>}
    </Box>
  );
}

/** Style des tableaux de résultats : en-tête teinté, lignes alternées, chiffres tabulaires. */
export const tableSx = {
  '& th': { bgcolor: '#f1f5f9', color: '#475569', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.3, py: 0.6, px: 1.25, borderBottom: '1px solid #e2e8f0' },
  '& td': { fontSize: 12.5, py: 0.5, px: 1.25, fontVariantNumeric: 'tabular-nums', borderBottom: '1px solid #f1f5f9' },
  '& tbody tr:nth-of-type(even) td': { bgcolor: '#fbfcfd' },
  '& tbody tr:last-of-type td': { borderBottom: 0 },
} as const;

/** Sous-titre interne d'une section. */
export function SubTitle({ children }: { children: ReactNode }) {
  return <Typography sx={{ px: 1.5, pt: 1.25, pb: 0.5, fontSize: 12, fontWeight: 700, color: '#334155' }}>{children}</Typography>;
}

/** Note de bas de section. */
export function Note({ children, tone }: { children: ReactNode; tone?: 'warn' | 'info' }) {
  const color = tone === 'warn' ? '#b45309' : tone === 'info' ? '#1f5f96' : '#64748b';
  return <Typography sx={{ display: 'block', px: 1.5, py: 1, fontSize: 11.5, lineHeight: 1.45, color, borderTop: 1, borderColor: '#f1f5f9' }}>{children}</Typography>;
}
