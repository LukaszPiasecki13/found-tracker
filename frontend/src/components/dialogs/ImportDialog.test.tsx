import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ImportDialog from './ImportDialog';
import { importService } from '../../services/importService';
import type { ImportPreview } from '../../types/api';
import { renderWithProviders } from '../../test/render';

vi.mock('../../services/importService');

const preview = (existingBatchPortfolioId: number): ImportPreview => ({
  parser_id: 'bos',
  filename: 'history.csv',
  sha256: 'hash',
  existing_batch_id: 8,
  existing_batch_portfolio_id: existingBatchPortfolioId,
  rows: [],
  reconciliation: null,
});

describe('ImportDialog', () => {
  beforeEach(() => {
    vi.mocked(importService.getImports).mockResolvedValue([]);
  });

  it('explains that an already imported file belongs to another portfolio', async () => {
    vi.mocked(importService.previewImport).mockResolvedValue(preview(2));
    renderWithProviders(<ImportDialog open onClose={vi.fn()} pocketId={1} />);

    await userEvent.upload(
      screen.getByLabelText(/Przeciągnij plik tutaj/),
      new File(['csv'], 'history.csv', { type: 'text/csv' })
    );

    expect(
      await screen.findByText(
        'Plik został już zatwierdzony w innym portfelu. Aby użyć go tutaj, cofnij tamten import w portfelu, w którym go wykonano.'
      )
    ).toBeInTheDocument();
  });
});
