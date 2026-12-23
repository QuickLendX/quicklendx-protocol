# Position Transfer

An investor who holds an active funded position may offer it to one named,
verified investor. The transfer uses a two-step offer and acceptance flow.

## State machine

1. The current holder calls `offer_position(investment_id, buyer, price, expires_at)`.
   The position must be `Active`, the caller must be the recorded holder, and
   the offer must have a positive price and future expiry.
2. The offer remains pending under the investment ID. A pending offer can be
   cancelled only by the seller with `cancel_position_offer`.
3. The named buyer calls `accept_position_offer(investment_id)`. The buyer
   must authenticate, pass KYC and freeze checks, remain within available
   capacity, and provide allowance sufficient for the purchase price.

Acceptance is rejected when the offer is expired or cancelled, the investment
is no longer `Active`, a dispute is `Disputed` or `UnderReview`, or the buyer
is unverified, frozen, over-capacity, or is the same address as the seller.

On acceptance, the buyer's payment is transferred to the seller, the position
is removed from the seller's investor index and added to the buyer's index,
and `Invoice.investor`, `Investment.investor`, and `Escrow.investor` are
rewritten atomically to the buyer. Insurance coverage is kept attached to the
`Investment` unchanged, so settlement, default, and insurance claim handling
continue for the same investment and benefit the new holder.

## Edge cases

- A second offer for the same active position is rejected until the pending
  offer is cancelled or accepted.
- Acceptance is one-shot. The offer is removed after transfer or after expiry
  is observed; a second accept is rejected with `PositionOfferNotFound`.
- Expiry is checked only on acceptance or lookup; cancellation remains
  available to the seller.
- The offer price is separate from the remaining invoice principal. A buyer
  must satisfy protocol capacity for the offered price.
- Settlement and partial-payment payout code reads `Invoice.investor`, so
  funds are paid to the buyer after a successful transfer. The seller receives
  no later settlement return.
