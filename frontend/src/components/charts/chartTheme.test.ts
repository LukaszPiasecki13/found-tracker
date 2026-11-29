import { describe, expect, it } from 'vitest';
import { sliceLabelPosition, tooltipValue } from './chartTheme';

describe('sliceLabelPosition', () => {
  const slice = { cx: 100, cy: 100, midAngle: 90, innerRadius: 0, outerRadius: 80, percent: 0.4 };

  it('labels a slice of a full pie (innerRadius 0)', () => {
    // The old check `!innerRadius` hid every label of a non-donut pie.
    const position = sliceLabelPosition(slice);
    expect(position?.text).toBe('40%');
    expect(position?.x).toBeCloseTo(100);
    expect(position?.y).toBeCloseTo(60);
  });

  it('labels a slice centered at angle 0', () => {
    expect(sliceLabelPosition({ ...slice, midAngle: 0 })?.x).toBeCloseTo(140);
  });

  it('skips tiny slices and incomplete input', () => {
    expect(sliceLabelPosition({ ...slice, percent: 0.01 })).toBeNull();
    expect(sliceLabelPosition({ ...slice, cx: undefined })).toBeNull();
  });
});

describe('tooltipValue', () => {
  it('formats numbers with the currency and shows gaps as a dash', () => {
    expect(tooltipValue(1234.5, 'PLN').replace(/\s/g, ' ')).toBe('1234,50 PLN');
    expect(tooltipValue(null, 'PLN')).toBe('—');
    expect(tooltipValue(undefined)).toBe('—');
  });

  it('puts a percent sign on percent series, whatever the currency', () => {
    expect(tooltipValue(0.336, undefined, true)).toBe('0,34%');
    expect(tooltipValue(-12.5, 'PLN', true)).toBe('-12,50%');
    expect(tooltipValue(null, undefined, true)).toBe('—');
  });
});
