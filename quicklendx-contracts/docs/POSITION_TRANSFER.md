# Position Transfer

An investor who holds an active funded position may offer it to one named,
verified investor. The transfer uses a two-step offer and acceptance flow.

## State machine

1. The current holder offers the position to a named buyer at a positive price
   with a future expiry.
2. The seller may cancel the pending offer.
3. The named buyer accepts. The buyer must authenticate, pass KYC and freeze
   checks, remain within available capacity, and provide allowance sufficient
   for the purchase price.

Acceptance is rejected for expiry, cancellation, self-transfer, non-Active
status, an open dispute, unverified/frozen buyer, or insufficient capacity.

On acceptance, payment moves from buyer to seller and `Invoice.investor`,
`Investment.investor`, and `Escrow.investor` are rewritten to the buyer.
The investment's insurance coverage remains attached to the investment and
therefore carries over to the new holder. Settlement and partial payments use
the rewritten invoice owner, so future payouts go to the buyer.
