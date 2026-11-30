import { describe, expect, it } from 'vitest';

import { toggleSelection } from './chartSelection';

describe('toggleSelection', () => {
  it('adds and removes an item', () => {
    expect(toggleSelection([1, 2], 3, 4)).toEqual([1, 2, 3]);
    expect(toggleSelection([1, 2], 2, 4)).toEqual([1]);
    expect(toggleSelection<number>([], 1, 4)).toEqual([1]);
  });

  it('does not grow past the maximum', () => {
    const full = [1, 2, 3, 4];
    expect(toggleSelection(full, 5, 4)).toEqual(full);
  });

  it('removes from a full list', () => {
    expect(toggleSelection([1, 2, 3, 4], 3, 4)).toEqual([1, 2, 4]);
  });
});
