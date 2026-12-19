import {
  columnVisibilityFeature,
  createColumnHelper,
  createExpandedRowModel,
  createSortedRowModel,
  type RowData,
  rowExpandingFeature,
  rowSelectionFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_datetime,
  sortFn_text,
  tableFeatures,
} from '@tanstack/react-table';

/** Per-column options understood by `DataTable` (the v9 `columnMeta` type slot). */
export interface DataTableColumnMeta {
  /** Card-mode label (`data-label`). Defaults to the string header. */
  label?: string;
  /** Omit the card-mode label for this cell. */
  hideLabel?: boolean;
  /** Phone cards: this value takes the whole line instead of half. */
  wide?: boolean;
  /** Class merged onto both `th` and `td`. */
  className?: string;
  headerClassName?: string;
  cellClassName?: string;
}

export const features = tableFeatures({
  rowSortingFeature,
  columnVisibilityFeature,
  rowExpandingFeature,
  rowSelectionFeature,
  sortedRowModel: createSortedRowModel(),
  expandedRowModel: createExpandedRowModel(),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    text: sortFn_text,
    basic: sortFn_basic,
    datetime: sortFn_datetime,
  },
  columnMeta: {} as DataTableColumnMeta,
});
export type DataTableFeatures = typeof features;

export const columnHelper = <TData extends RowData>() => createColumnHelper<DataTableFeatures, TData>();
