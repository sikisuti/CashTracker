/** One `category_matching_rules` row, as returned by `GET /api/category-matching-rules`. */
export interface MatchingRule {
  id: number;
  /** The category a matching comment is filed under, named as everywhere else in the API. */
  category: string;
  /** The text a transaction's comment has to contain, matched anywhere in it and case-blind. */
  keyword: string;
}

/**
 * A stored rule together with how many transactions it filed on the way in -- the ones that had no
 * category yet and whose comment contains the keyword.
 */
export interface AddedMatchingRule {
  rule: MatchingRule;
  categorised: number;
}
