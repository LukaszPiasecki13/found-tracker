import { describe, expect, it } from 'vitest';
import { summarizeImportRows } from './importSummary';
import type { ImportRow, ImportRowPayload, ImportRowStatus } from '../../types/api';

const row = (
  status: ImportRowStatus,
  payload: ImportRowPayload = {},
  rowNumber = 1
): ImportRow => ({
  id: null,
  row_number: rowNumber,
  row_status: status,
  message: null,
  payload,
  asset_id: null,
  operation_id: null,
});

describe('summarizeImportRows', () => {
  it('counts the four groups of rows', () => {
    const summary = summarizeImportRows([
      row('ok'),
      row('ok'),
      row('ok', { external_ref: 'opening:2024-01-04:cash' }, -2),
      row('duplicate'),
      row('skip', { skip_reason: 'before_start_date' }),
      row('skip', { skip_reason: 'before_start_date' }),
      row('skip'),
    ]);

    expect(summary).toEqual({ toSave: 2, duplicates: 1, skippedBeforeStart: 2, opening: 1 });
  });

  it('counts an opening row that is not ok as a duplicate, not as an opening', () => {
    const summary = summarizeImportRows([
      row('duplicate', { external_ref: 'opening:2024-01-04:cash' }, -1),
    ]);

    expect(summary).toEqual({ toSave: 0, duplicates: 1, skippedBeforeStart: 0, opening: 0 });
  });

  it('is all zeros for no rows', () => {
    expect(summarizeImportRows([])).toEqual({
      toSave: 0,
      duplicates: 0,
      skippedBeforeStart: 0,
      opening: 0,
    });
  });
});
