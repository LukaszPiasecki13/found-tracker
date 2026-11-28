import { useId } from 'react';
import type { ReactNode } from 'react';
import { Box, Card, CardContent, Chip, Stack, Typography, alpha, useTheme } from '@mui/material';
import { Lightbulb, TrendingDown, TrendingUp } from '@mui/icons-material';
import { Area, AreaChart, ResponsiveContainer } from 'recharts';

export function PageHeader({ title, subtitle, tags, actions }: { title: string; subtitle?: string; tags?: string[]; actions?: ReactNode }) {
  return (
    <Box sx={{ display: 'flex', alignItems: { md: 'flex-end' }, justifyContent: 'space-between', gap: 2, mb: 3, flexWrap: 'wrap' }}>
      <Box sx={{ minWidth: 0 }}>
        <Stack direction="row" spacing={1} sx={{ mb: 1, flexWrap: 'wrap', rowGap: 1 }}>
          <Chip label="MOCKUP" size="small" color="secondary" sx={{ fontWeight: 700, letterSpacing: '0.05em' }} />
          {tags?.map((t) => <Chip key={t} label={t} size="small" variant="outlined" />)}
        </Stack>
        <Typography variant="h4" component="h1">{title}</Typography>
        {subtitle && <Typography color="text.secondary" sx={{ mt: 0.5, maxWidth: 820 }}>{subtitle}</Typography>}
      </Box>
      {actions && <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>{actions}</Box>}
    </Box>
  );
}

/** "Why this matters" box — every mockup explains the problem it solves. */
export function IdeaNote({ children, title = 'Dlaczego to ma sens' }: { children: ReactNode; title?: string }) {
  const t = useTheme();
  return (
    <Box
      sx={{
        display: 'flex', gap: 1.5, p: 2, mb: 3, borderRadius: 2,
        bgcolor: alpha(t.palette.secondary.main, t.palette.mode === 'dark' ? 0.14 : 0.06),
        border: 1, borderColor: alpha(t.palette.secondary.main, 0.25),
      }}
    >
      <Lightbulb sx={{ color: 'secondary.main', mt: 0.25 }} />
      <Box>
        <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{title}</Typography>
        <Typography variant="body2" color="text.secondary" component="div">{children}</Typography>
      </Box>
    </Box>
  );
}

export function Panel({ title, subtitle, action, children, sx }: { title?: ReactNode; subtitle?: ReactNode; action?: ReactNode; children: ReactNode; sx?: object }) {
  return (
    <Card sx={{ height: '100%', ...sx }}>
      <CardContent sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
        {(title || action) && (
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1, mb: 2 }}>
            <Box>
              {title && <Typography variant="h6">{title}</Typography>}
              {subtitle && <Typography variant="caption" color="text.secondary">{subtitle}</Typography>}
            </Box>
            {action}
          </Box>
        )}
        <Box sx={{ flex: 1, minHeight: 0 }}>{children}</Box>
      </CardContent>
    </Card>
  );
}

export function Kpi({ label, value, delta, deltaLabel, icon, spark, color }: {
  label: string; value: ReactNode; delta?: number; deltaLabel?: string; icon?: ReactNode; spark?: number[]; color?: string;
}) {
  const t = useTheme();
  const c = color ?? t.palette.primary.main;
  const gid = `sp${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Typography variant="body2" color="text.secondary">{label}</Typography>
          {icon && <Box sx={{ color: 'text.secondary', display: 'flex' }}>{icon}</Box>}
        </Box>
        <Typography variant="h5" sx={{ mt: 1, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
        {delta != null && <Signed value={delta} label={deltaLabel} small />}
        {spark && (
          <Box sx={{ height: 40, mt: 1, mx: -1 }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={spark.map((v, i) => ({ i, v }))}>
                <defs>
                  <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={c} stopOpacity={0.35} />
                    <stop offset="100%" stopColor={c} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <Area dataKey="v" stroke={c} fill={`url(#${gid})`} strokeWidth={1.5} dot={false} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </Box>
        )}
      </CardContent>
    </Card>
  );
}

/** Sign + icon + color, never color alone. */
export function Signed({ value, label, small, children }: { value: number; label?: string; small?: boolean; children?: ReactNode }) {
  const pos = value >= 0;
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, color: pos ? 'success.main' : 'error.main', fontWeight: 600, fontSize: small ? '0.85rem' : undefined, fontVariantNumeric: 'tabular-nums' }}>
      {pos ? <TrendingUp fontSize="inherit" /> : <TrendingDown fontSize="inherit" />}
      {children ?? `${pos ? '+' : ''}${value.toFixed(2).replace('.', ',')}%`}
      {label && <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 0.5 }}>{label}</Typography>}
    </Box>
  );
}

/** Green/red diverging color for heatmaps. */
// eslint-disable-next-line react-refresh/only-export-components
export function heatColor(v: number, scale = 5, dark = false) {
  const x = Math.max(-1, Math.min(1, v / scale));
  const a = 0.12 + Math.abs(x) * 0.78;
  if (x >= 0) return dark ? `rgba(52, 211, 153, ${a})` : `rgba(22, 163, 74, ${a})`;
  return dark ? `rgba(248, 113, 113, ${a})` : `rgba(220, 38, 38, ${a})`;
}

export function Grid2({ children, cols = { xs: 1, md: 2 }, gap = 2 }: { children: ReactNode; cols?: Record<string, number>; gap?: number }) {
  const gtc = Object.fromEntries(Object.entries(cols).map(([k, n]) => [k, `repeat(${n}, minmax(0, 1fr))`]));
  return <Box sx={{ display: 'grid', gridTemplateColumns: gtc, gap }}>{children}</Box>;
}
