'use client';

export type SortOption<K extends string> = { id: K; label: string };

/**
 * The search box with a Sort menu beside it, shared by the Decisions and Projects tabs so the
 * two look and behave the same on every screen size. Keep sort labels short (one or two words):
 * the menu is as wide as its longest label, and on phones that width comes out of the search box.
 */
export default function SearchSortBar<K extends string>({
  query,
  onQuery,
  placeholder,
  searchLabel,
  sort,
  sorts,
  onSort,
  sortLabel,
}: {
  query: string;
  onQuery: (q: string) => void;
  placeholder: string;
  searchLabel: string;
  sort: K;
  sorts: SortOption<K>[];
  onSort: (k: K) => void;
  sortLabel: string;
}) {
  return (
    <div className="pj-toolbar">
      <input
        className="items-search"
        type="search"
        placeholder={placeholder}
        aria-label={searchLabel}
        autoComplete="off"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
      />
      <label className="pj-sort">
        <span>Sort</span>
        <select value={sort} aria-label={sortLabel} onChange={(e) => onSort(e.target.value as K)}>
          {sorts.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
