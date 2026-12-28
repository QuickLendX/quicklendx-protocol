import type { HTMLAttributes } from "react";
import { formatTokenAmount } from "../lib/format/amount";

export interface TokenAmountProps extends Omit<
  HTMLAttributes<HTMLSpanElement>,
  "children" | "title"
> {
  amount: string | bigint;
  decimals: number;
  currency?: string;
  grouping?: boolean;
  minFractionDigits?: number;
}

export function TokenAmount({
  amount,
  decimals,
  currency,
  grouping = true,
  minFractionDigits = 0,
  ...props
}: TokenAmountProps) {
  const formatted = formatTokenAmount(amount, {
    decimals,
    currency,
    grouping,
    minFractionDigits,
  });
  const fullPrecision = formatTokenAmount(amount, {
    decimals,
    currency,
    grouping: false,
    minFractionDigits: decimals,
  });

  return (
    <span {...props} title={fullPrecision} aria-label={fullPrecision}>
      {formatted}
    </span>
  );
}
