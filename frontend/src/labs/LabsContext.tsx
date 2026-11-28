import { createContext, useContext, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { fxNow } from './mock/data';
import type { Ccy } from './mock/data';

interface LabsState {
  dark: boolean;
  setDark: (v: boolean) => void;
  privacy: boolean;
  setPrivacy: (v: boolean) => void;
  displayCcy: Ccy;
  setDisplayCcy: (c: Ccy) => void;
  paletteOpen: boolean;
  setPaletteOpen: (v: boolean) => void;
}

const Ctx = createContext<LabsState | null>(null);

function readBool(key: string, fallback: boolean) {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : v === '1';
  } catch {
    return fallback;
  }
}
function writeBool(key: string, v: boolean) {
  try {
    localStorage.setItem(key, v ? '1' : '0');
  } catch {
    /* ignore */
  }
}

export function LabsProvider({ children }: { children: ReactNode }) {
  const [dark, setDarkState] = useState(() => readBool('labs.dark', false));
  const [privacy, setPrivacyState] = useState(() => readBool('labs.privacy', false));
  const [displayCcy, setDisplayCcy] = useState<Ccy>('PLN');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const value = useMemo<LabsState>(
    () => ({
      dark,
      setDark: (v) => {
        setDarkState(v);
        writeBool('labs.dark', v);
      },
      privacy,
      setPrivacy: (v) => {
        setPrivacyState(v);
        writeBool('labs.privacy', v);
      },
      displayCcy,
      setDisplayCcy,
      paletteOpen,
      setPaletteOpen,
    }),
    [dark, privacy, displayCcy, paletteOpen]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useLabs(): LabsState {
  const c = useContext(Ctx);
  if (!c) throw new Error('useLabs outside LabsProvider');
  return c;
}

const SYMBOL: Record<Ccy, string> = { PLN: 'zł', EUR: '€', USD: '$' };

/** Money formatting that respects privacy mode and the display currency. Input is always PLN. */
// eslint-disable-next-line react-refresh/only-export-components
export function useFmt() {
  const { privacy, displayCcy } = useLabs();
  return useMemo(() => {
    const conv = (pln: number) => pln / fxNow(displayCcy);
    const money = (pln: number | null | undefined, opts: { decimals?: number; sign?: boolean; raw?: boolean } = {}) => {
      if (pln == null || !isFinite(pln)) return '—';
      if (privacy && !opts.raw) return '••••• ' + SYMBOL[displayCcy];
      const v = conv(pln);
      const s = new Intl.NumberFormat('pl-PL', {
        minimumFractionDigits: opts.decimals ?? 0,
        maximumFractionDigits: opts.decimals ?? 0,
      }).format(v);
      return `${opts.sign && v > 0 ? '+' : ''}${s} ${SYMBOL[displayCcy]}`;
    };
    const local = (v: number, ccy: Ccy, decimals = 2) =>
      privacy
        ? '••••• ' + SYMBOL[ccy]
        : `${new Intl.NumberFormat('pl-PL', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(v)} ${SYMBOL[ccy]}`;
    const pct = (v: number | null | undefined, decimals = 2) =>
      v == null || !isFinite(v) ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(decimals).replace('.', ',')}%`;
    const compact = (pln: number) => {
      if (privacy) return '•••';
      const v = conv(pln);
      return new Intl.NumberFormat('pl-PL', { notation: 'compact', maximumFractionDigits: 1 }).format(v);
    };
    const qty = (v: number) => (privacy ? '•••' : new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 4 }).format(v));
    return { money, local, pct, compact, qty, ccy: displayCcy, symbol: SYMBOL[displayCcy], conv };
  }, [privacy, displayCcy]);
}

// eslint-disable-next-line react-refresh/only-export-components
export function fmtDate(iso: string) {
  return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
}
// eslint-disable-next-line react-refresh/only-export-components
export const MONTHS_PL = ['sty', 'lut', 'mar', 'kwi', 'maj', 'cze', 'lip', 'sie', 'wrz', 'paź', 'lis', 'gru'];
