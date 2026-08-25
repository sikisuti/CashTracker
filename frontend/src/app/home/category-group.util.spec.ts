import { groupByCategory } from './category-group.util';

describe('groupByCategory', () => {
  interface Row {
    id: number;
    category: string | null;
  }

  const group = (rows: Row[]) => groupByCategory(rows, (row) => row.category);

  /** Compact shape to assert on: the category name against the ids left under it. */
  const shape = (rows: Row[]) =>
    group(rows).map(({ category, rows: grouped }) => [category, grouped.map((row) => row.id)]);

  it('should gather the rows of a category under one group', () => {
    expect(
      shape([
        { id: 1, category: 'Élelmiszer' },
        { id: 2, category: 'Lakás' },
        { id: 3, category: 'Élelmiszer' },
      ]),
    ).toEqual([
      ['Élelmiszer', [1, 3]],
      ['Lakás', [2]],
    ]);
  });

  /** The point of grouping here: every row stays on show, nothing is summed into a total. */
  it('should keep every row rather than aggregating them', () => {
    const rows: Row[] = [
      { id: 1, category: 'Élelmiszer' },
      { id: 2, category: 'Élelmiszer' },
      { id: 3, category: 'Élelmiszer' },
    ];

    const groups = group(rows);

    expect(groups).toHaveLength(1);
    expect(groups[0].rows).toEqual(rows);
  });

  it('should keep the incoming order of the rows within a group', () => {
    expect(
      shape([
        { id: 9, category: 'Élelmiszer' },
        { id: 4, category: 'Élelmiszer' },
        { id: 7, category: 'Élelmiszer' },
      ]),
    ).toEqual([['Élelmiszer', [9, 4, 7]]]);
  });

  /** Hungarian collation, not code points: "Élelmiszer" sorts under E, ahead of "Fizetés". */
  it('should order the groups by Hungarian collation', () => {
    expect(
      shape([
        { id: 1, category: 'Fizetés' },
        { id: 2, category: 'Zsebpénz' },
        { id: 3, category: 'Élelmiszer' },
      ]).map(([category]) => category),
    ).toEqual(['Élelmiszer', 'Fizetés', 'Zsebpénz']);
  });

  it('should put the uncategorised rows last, however they sort by name', () => {
    expect(
      shape([
        { id: 1, category: null },
        { id: 2, category: 'Autó' },
        { id: 3, category: null },
      ]),
    ).toEqual([
      ['Autó', [2]],
      [null, [1, 3]],
    ]);
  });

  /** Corrections carry a plain string, so a blank one must not head a group of its own. */
  it('should count a blank category as no category', () => {
    expect(
      shape([
        { id: 1, category: '' },
        { id: 2, category: '   ' },
        { id: 3, category: null },
      ]),
    ).toEqual([[null, [1, 2, 3]]]);
  });

  it('should return nothing for no rows', () => {
    expect(group([])).toEqual([]);
  });
});
