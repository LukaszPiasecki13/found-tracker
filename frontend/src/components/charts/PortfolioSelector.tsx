import React from 'react';
import {
  Checkbox,
  FormControlLabel,
  FormGroup,
  MenuItem,
  Paper,
  TextField,
  Typography,
} from '@mui/material';

import { BENCHMARKS, MAX_BENCHMARKS, MAX_POCKETS } from '../../lib/chartSelection';
import type { Pocket } from '../../types/api';

interface PortfolioSelectorProps {
  pockets: Pocket[];
  selectedIds: number[];
  /** A portfolio keeps one color: the same on its checkbox and on every chart line. */
  colorById: ReadonlyMap<number, string>;
  onToggle: (id: number) => void;
}

export const PortfolioSelector: React.FC<PortfolioSelectorProps> = ({
  pockets,
  selectedIds,
  colorById,
  onToggle,
}) => (
  <Paper sx={{ p: 2, mb: 3 }}>
    <Typography variant="subtitle2" gutterBottom>
      Wybierz portfele do porównania (do {MAX_POCKETS})
    </Typography>
    <FormGroup row>
      {pockets.map((pocket) => {
        const color = colorById.get(pocket.id);
        const isSelected = selectedIds.includes(pocket.id);
        return (
          <FormControlLabel
            key={pocket.id}
            control={
              <Checkbox
                checked={isSelected}
                onChange={() => onToggle(pocket.id)}
                disabled={!isSelected && selectedIds.length >= MAX_POCKETS}
                sx={{ color, '&.Mui-checked': { color } }}
              />
            }
            label={pocket.name}
          />
        );
      })}
    </FormGroup>
  </Paper>
);

export const ACCOUNT_VIEW = 'account';

interface ViewSelectorProps {
  pockets: Pocket[];
  /** `ACCOUNT_VIEW` or the id of a portfolio, as a string. */
  value: string;
  onChange: (value: string) => void;
}

/** Exactly one view at a time: the whole account or a single portfolio. */
export const ViewSelector: React.FC<ViewSelectorProps> = ({ pockets, value, onChange }) => (
  <Paper sx={{ p: 2, mb: 3 }}>
    <TextField
      select
      size="small"
      label="Widok"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      sx={{ minWidth: 260 }}
    >
      <MenuItem value={ACCOUNT_VIEW}>Całe konto</MenuItem>
      {pockets.map((pocket) => (
        <MenuItem key={pocket.id} value={String(pocket.id)}>
          {pocket.name} ({pocket.base_currency.code})
        </MenuItem>
      ))}
    </TextField>
  </Paper>
);

interface BenchmarkSelectorProps {
  selected: string[];
  onToggle: (key: string) => void;
}

export const BenchmarkSelector: React.FC<BenchmarkSelectorProps> = ({ selected, onToggle }) => (
  <Paper sx={{ p: 2, mb: 3 }}>
    <Typography variant="subtitle2" gutterBottom>
      Wybierz benchmarki (max {MAX_BENCHMARKS}):
    </Typography>
    <FormGroup row>
      {Object.entries(BENCHMARKS).map(([key, { label }]) => {
        const isSelected = selected.includes(key);
        return (
          <FormControlLabel
            key={key}
            control={
              <Checkbox
                checked={isSelected}
                onChange={() => onToggle(key)}
                disabled={!isSelected && selected.length >= MAX_BENCHMARKS}
              />
            }
            label={label}
          />
        );
      })}
    </FormGroup>
  </Paper>
);
