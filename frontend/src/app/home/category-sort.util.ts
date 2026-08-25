import { LOCALE } from '../locale';

/**
 * Orders rows by category name, alphabetically under `hu` collation, with the uncategorised rows
 * last -- those are a leftover to be dealt with, not a category, so they do not belong among the
 * named ones. Rows of one category keep the order they arrived in, which for transactions is the
 * order of the day: the comparator calls them equal and `sort` is stable. Nothing is gathered or
 * summed: every row comes back, once, and names its own category in a column of its own.
 *
 * A blank category counts as no category: a correction carries a plain string rather than a
 * nullable one, so an empty one would otherwise sort ahead of every real name.
 */
export function sortByCategory<T>(rows: readonly T[], categoryOf: (row: T) => string | null): T[] {
  const named = (row: T) => categoryOf(row)?.trim() || null;

  // Sorted off a copy: the arrays behind these rows are the ones the panel is holding.
  return [...rows].sort((left, right) => {
    const leftCategory = named(left);
    const rightCategory = named(right);

    if (leftCategory === rightCategory) return 0;
    if (leftCategory === null) return 1;
    if (rightCategory === null) return -1;
    return leftCategory.localeCompare(rightCategory, LOCALE);
  });
}
