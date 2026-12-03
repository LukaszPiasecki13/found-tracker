import type { ImportRow } from '../../types/api';

export interface ImportSummary {
  /** Rows of the file that will be recorded (the opening balance not counted). */
  toSave: number;
  duplicates: number;
  /** Rows skipped because they fall before the portfolio's start date. */
  skippedBeforeStart: number;
  /** Rows that book the opening balance and will be recorded. */
  opening: number;
}

export const OPENING_REF_PREFIX = 'opening:';

/** Whether a row books the portfolio's opening balance rather than a row of the file. */
export const isOpeningRow = (row: ImportRow): boolean =>
  row.payload.external_ref?.startsWith(OPENING_REF_PREFIX) ?? false;

export function summarizeImportRows(rows: ImportRow[]): ImportSummary {
  const summary: ImportSummary = { toSave: 0, duplicates: 0, skippedBeforeStart: 0, opening: 0 };
  for (const row of rows) {
    if (row.row_status === 'duplicate') {
      summary.duplicates += 1;
    } else if (row.row_status === 'skip' && row.payload.skip_reason === 'before_start_date') {
      summary.skippedBeforeStart += 1;
    } else if (row.row_status === 'ok') {
      if (isOpeningRow(row)) {
        summary.opening += 1;
      } else {
        summary.toSave += 1;
      }
    }
  }
  return summary;
}
