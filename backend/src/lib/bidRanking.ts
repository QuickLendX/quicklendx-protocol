export interface BidRankingFields {
  bid_id: string;
  bid_amount: string;
  expected_return: string;
  timestamp: number;
}

/**
 * Orders bids by the contract ranking: profit, expected return, bid amount,
 * newer timestamp, then bid_id. The first-ranked bid sorts before the rest.
 */
export function compareBidsForRanking(
  a: BidRankingFields,
  b: BidRankingFields,
): number {
  const profitA = BigInt(a.expected_return) - BigInt(a.bid_amount);
  const profitB = BigInt(b.expected_return) - BigInt(b.bid_amount);
  if (profitA !== profitB) return profitA > profitB ? -1 : 1;

  const expectedReturnA = BigInt(a.expected_return);
  const expectedReturnB = BigInt(b.expected_return);
  if (expectedReturnA !== expectedReturnB) {
    return expectedReturnA > expectedReturnB ? -1 : 1;
  }

  const bidAmountA = BigInt(a.bid_amount);
  const bidAmountB = BigInt(b.bid_amount);
  if (bidAmountA !== bidAmountB) return bidAmountA > bidAmountB ? -1 : 1;

  if (a.timestamp !== b.timestamp) return a.timestamp > b.timestamp ? -1 : 1;
  if (a.bid_id < b.bid_id) return -1;
  if (a.bid_id > b.bid_id) return 1;
  return 0;
}
