export const MAX_POCKETS = 4;
export const MAX_BENCHMARKS = 3;

// Benchmarks: muted grays and dashed lines, to tell them apart from portfolios.
export const BENCHMARKS: Record<string, { label: string; color: string }> = {
  sp500: { label: 'S&P500', color: '#616161' },
  nasdaq: { label: 'Nasdaq-100', color: '#757575' },
  wig20: { label: 'WIG20', color: '#9e9e9e' },
};

/** Removes `item` when present, otherwise adds it unless the list already holds `max`. */
export const toggleSelection = <T>(list: readonly T[], item: T, max: number): T[] => {
  if (list.includes(item)) return list.filter((value) => value !== item);
  return list.length >= max ? [...list] : [...list, item];
};
