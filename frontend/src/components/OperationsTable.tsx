import React, { useCallback, useMemo, useState } from 'react';
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  createColumnHelper,
} from '@tanstack/react-table';
import type { RowData, SortingState } from '@tanstack/react-table';
import {
  Alert,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TableSortLabel,
  Paper,
  Box,
  Typography,
  Chip,
  CircularProgress,
  IconButton,
} from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import type { Operation } from '../types/api';
import { useDeleteOperation } from '../hooks/useOperations';
import { usePockets } from '../hooks/usePockets';
import { getCashDirection, getOperationTypeColor, getOperationTypeLabel } from '../lib/operations';
import { getErrorMessage } from '../lib/errors';
import { NO_VALUE, formatDate, formatNumber, formatQuantity } from '../utils/formatMoney';
import EditOperationDialog from './dialogs/EditOperationDialog';
import ConfirmDialog from './ConfirmDialog';

/** What the cells need from the component. It travels in `table.options.meta`, so the
 *  column definitions stay the same object: a column whose `cell` function is recreated
 *  makes `flexRender` remount every cell, losing focus and clicks in flight. */
interface OperationsTableMeta {
  pocketNames: ReadonlyMap<number, string>;
  isDeleting: boolean;
  onEdit: (operation: Operation) => void;
  onDelete: (operation: Operation) => void;
}

declare module '@tanstack/react-table' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the generic must match the library's declaration
  interface TableMeta<TData extends RowData> {
    operations?: OperationsTableMeta;
  }
}

interface OperationsTableProps {
  operations: Operation[];
  isLoading?: boolean;
  error?: unknown;
  /** Adds the portfolio column (the all-operations view). */
  showPocket?: boolean;
}

const columnHelper = createColumnHelper<Operation>();

const AMOUNT_COLORS = { in: 'success.main', out: 'error.main', none: 'text.primary' } as const;
const AMOUNT_SIGNS = { in: '+', out: '−', none: '' } as const;

/** Amount with the sign of its cash effect: a fee or a buy takes cash, a dividend adds it. */
const AmountCell: React.FC<{ operation: Operation }> = ({ operation }) => {
  const direction = getCashDirection(operation.operation_type);
  const formatted = formatNumber(operation.amount);
  return (
    <Typography variant="body2" fontWeight="bold" color={AMOUNT_COLORS[direction]}>
      {formatted === NO_VALUE ? formatted : `${AMOUNT_SIGNS[direction]}${formatted}`}
    </Typography>
  );
};

const buildColumns = (showPocket: boolean) => [
  columnHelper.accessor('operation_date', {
    header: 'Data',
    cell: (info) => formatDate(info.getValue()),
  }),
  columnHelper.accessor('operation_type', {
    header: 'Typ',
    cell: (info) => (
      <Chip
        label={getOperationTypeLabel(info.getValue())}
        size="small"
        color={getOperationTypeColor(info.getValue())}
      />
    ),
  }),
  ...(showPocket
    ? [
        // The name is looked up in `cell` (through the meta), not in an accessor: the table
        // caches accessor values per row, so a name read before the portfolios loaded
        // would stay empty.
        columnHelper.accessor('portfolio_id', {
          id: 'pocket',
          header: 'Portfel',
          cell: (info) =>
            info.table.options.meta?.operations?.pocketNames.get(info.getValue()) ?? NO_VALUE,
        }),
      ]
    : []),
  columnHelper.accessor((row) => row.asset?.ticker ?? '', {
    id: 'ticker',
    header: 'Ticker',
    cell: (info) => {
      const asset = info.row.original.asset;
      if (!asset) return NO_VALUE;
      return (
        <Box>
          <Typography variant="body2" fontWeight="bold">
            {asset.ticker}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {asset.name}
          </Typography>
        </Box>
      );
    },
  }),
  columnHelper.accessor('quantity', {
    header: 'Ilość',
    cell: (info) => formatQuantity(info.getValue()),
  }),
  columnHelper.accessor('price', {
    header: 'Cena',
    cell: (info) => formatNumber(info.getValue()),
  }),
  columnHelper.accessor('fee', {
    header: 'Prowizja',
    cell: (info) => formatNumber(info.getValue()),
  }),
  columnHelper.accessor('amount', {
    header: 'Kwota',
    cell: (info) => <AmountCell operation={info.row.original} />,
  }),
  columnHelper.accessor('notes', {
    header: 'Notatki',
    enableSorting: false,
    cell: (info) => (
      <Typography variant="caption" color="text.secondary">
        {info.getValue() || NO_VALUE}
      </Typography>
    ),
  }),
  columnHelper.display({
    id: 'actions',
    header: 'Akcje',
    cell: (info) => {
      const meta = info.table.options.meta?.operations;
      return (
        <Box display="flex">
          <IconButton
            size="small"
            aria-label="Edytuj operację"
            onClick={() => meta?.onEdit(info.row.original)}
            disabled={meta?.isDeleting}
          >
            <EditIcon fontSize="small" />
          </IconButton>
          <IconButton
            size="small"
            aria-label="Usuń operację"
            onClick={() => meta?.onDelete(info.row.original)}
            disabled={meta?.isDeleting}
          >
            <DeleteIcon fontSize="small" />
          </IconButton>
        </Box>
      );
    },
  }),
];

const OperationsTable: React.FC<OperationsTableProps> = ({
  operations,
  isLoading,
  error,
  showPocket = false,
}) => {
  // Newest first: the list is used to check what was just booked.
  const [sorting, setSorting] = useState<SortingState>([{ id: 'operation_date', desc: true }]);
  const [editingOperation, setEditingOperation] = useState<Operation | null>(null);
  const [deletingOperation, setDeletingOperation] = useState<Operation | null>(null);
  const deleteOperationMutation = useDeleteOperation();
  const { data: pockets } = usePockets();
  const isDeleting = deleteOperationMutation.isPending;

  const pocketNames = useMemo(
    () => new Map((pockets ?? []).map((pocket) => [pocket.id, pocket.name])),
    [pockets]
  );

  const { mutate: deleteOperation } = deleteOperationMutation;
  const confirmDelete = useCallback(() => {
    if (!deletingOperation) return;
    deleteOperation(deletingOperation.id, { onSettled: () => setDeletingOperation(null) });
  }, [deleteOperation, deletingOperation]);

  const columns = useMemo(() => buildColumns(showPocket), [showPocket]);

  const table = useReactTable({
    data: operations,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    meta: {
      operations: {
        pocketNames,
        isDeleting,
        onEdit: setEditingOperation,
        onDelete: setDeletingOperation,
      },
    },
  });

  if (isLoading) {
    return (
      <Box display="flex" justifyContent="center" p={4}>
        <CircularProgress aria-label="Ładowanie operacji" />
      </Box>
    );
  }

  if (error) {
    return <Alert severity="error">Nie udało się wczytać operacji: {getErrorMessage(error)}</Alert>;
  }

  if (operations.length === 0) {
    return (
      <Paper sx={{ p: 4, textAlign: 'center' }}>
        <Typography color="text.secondary">Brak operacji</Typography>
      </Paper>
    );
  }

  return (
    <>
      <TableContainer component={Paper}>
        <Table>
          <TableHead>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const sorted = header.column.getIsSorted();
                  const label = flexRender(header.column.columnDef.header, header.getContext());
                  return (
                    <TableCell
                      key={header.id}
                      sx={{ fontWeight: 'bold' }}
                      sortDirection={sorted || false}
                    >
                      {header.column.getCanSort() ? (
                        <TableSortLabel
                          active={!!sorted}
                          direction={sorted || 'asc'}
                          onClick={header.column.getToggleSortingHandler()}
                        >
                          {label}
                        </TableSortLabel>
                      ) : (
                        label
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableHead>
          <TableBody>
            {table.getRowModel().rows.map((row) => (
              <TableRow key={row.id} hover>
                {row.getVisibleCells().map((cell) => (
                  <TableCell key={cell.id}>
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>

      {editingOperation && (
        <EditOperationDialog
          operation={editingOperation}
          onClose={() => setEditingOperation(null)}
        />
      )}

      <ConfirmDialog
        open={deletingOperation !== null}
        title="Usuń operację"
        message="Czy na pewno chcesz usunąć tę operację? Spowoduje to cofnięcie jej efektów."
        isPending={isDeleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeletingOperation(null)}
      />
    </>
  );
};

export default OperationsTable;
