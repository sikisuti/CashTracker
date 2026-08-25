import { sortByCategory } from './category-sort.util';

describe('sortByCategory', () => {
  interface Row {
    id: number;
    category: string | null;
  }

  const sort = (rows: Row[]) => sortByCategory(rows, (row) => row.category);

  /** Compact shape to assert on: the ids in the order they come back. */
  const ids = (rows: Row[]) => sort(rows).map((row) => row.id);

  it('should bring the rows of one category together', () => {
    expect(
      ids([
        { id: 1, category: 'Élelmiszer' },
        { id: 2, category: 'Lakás' },
        { id: 3, category: 'Élelmiszer' },
      ]),
    ).toEqual([1, 3, 2]);
  });

  /** Sorted, not grouped: every row comes back on its own, nothing is gathered or summed. */
  it('should return every row exactly once', () => {
    const rows: Row[] = [
      { id: 1, category: 'Élelmiszer' },
      { id: 2, category: 'Élelmiszer' },
      { id: 3, category: 'Élelmiszer' },
    ];

    expect(sort(rows)).toEqual(rows);
  });

  it('should keep the incoming order of the rows within a category', () => {
    expect(
      ids([
        { id: 9, category: 'Élelmiszer' },
        { id: 4, category: 'Lakás' },
        { id: 7, category: 'Élelmiszer' },
        { id: 2, category: 'Élelmiszer' },
      ]),
    ).toEqual([9, 7, 2, 4]);
  });

  /** Hungarian collation, not code points: "Élelmiszer" sorts under E, ahead of "Fizetés". */
  it('should order the categories by Hungarian collation', () => {
    expect(
      sort([
        { id: 1, category: 'Fizetés' },
        { id: 2, category: 'Zsebpénz' },
        { id: 3, category: 'Élelmiszer' },
      ]).map((row) => row.category),
    ).toEqual(['Élelmiszer', 'Fizetés', 'Zsebpénz']);
  });

  it('should put the uncategorised rows last, however they sort by name', () => {
    expect(
      ids([
        { id: 1, category: null },
        { id: 2, category: 'Autó' },
        { id: 3, category: null },
      ]),
    ).toEqual([2, 1, 3]);
  });

  /** Corrections carry a plain string, so a blank one must not sort ahead of every real name. */
  it('should count a blank category as no category', () => {
    expect(
      ids([
        { id: 1, category: '' },
        { id: 2, category: 'Autó' },
        { id: 3, category: '   ' },
      ]),
    ).toEqual([2, 1, 3]);
  });

  /** The panel holds the array that came off the wire; sorting must not reorder it underneath. */
  it('should leave the given array untouched', () => {
    const rows: Row[] = [
      { id: 1, category: 'Lakás' },
      { id: 2, category: 'Autó' },
    ];

    sort(rows);

    expect(rows.map((row) => row.id)).toEqual([1, 2]);
  });

  it('should return nothing for no rows', () => {
    expect(sort([])).toEqual([]);
  });
});
