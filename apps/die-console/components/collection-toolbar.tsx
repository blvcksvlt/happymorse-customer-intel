"use client";

import { Button } from "@happymorse/design-system";

export type CollectionFilterOption = { value: string; label: string };

export default function CollectionToolbar({
  search,
  onSearch,
  placeholder,
  filterLabel,
  filter,
  onFilter,
  options,
  visible,
  total,
  selected,
  onSelectAll,
  onClear,
  ariaLabel = "Filter this collection",
}: {
  search: string;
  onSearch: (value: string) => void;
  placeholder: string;
  filterLabel: string;
  filter: string;
  onFilter: (value: string) => void;
  options: CollectionFilterOption[];
  visible: number;
  total: number;
  selected?: number;
  onSelectAll?: () => void;
  onClear?: () => void;
  ariaLabel?: string;
}) {
  const selectable = selected !== undefined && onSelectAll && onClear;
  return <div className={`die-collection-toolbar ${selectable ? "" : "die-collection-toolbar-compact"}`} role="search" aria-label={ariaLabel}>
    <label><span>Search</span><input type="search" value={search} onChange={(event) => onSearch(event.target.value)} placeholder={placeholder} /></label>
    <label><span>{filterLabel}</span><select value={filter} onChange={(event) => onFilter(event.target.value)}>{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
    <span className="die-result-count" role="status">{visible} of {total}</span>
    {selectable && <div className="die-selection-actions" aria-live="polite">
      <span>{selected ? `${selected} selected` : "0 selected"}</span>
      <Button type="button" onClick={onSelectAll} disabled={visible === 0}>Select all</Button>
      <Button type="button" onClick={onClear} disabled={selected === 0}>Clear</Button>
    </div>}
  </div>;
}
