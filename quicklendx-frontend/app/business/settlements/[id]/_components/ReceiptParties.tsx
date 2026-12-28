import { ExplorerLink } from "../../../../components/ExplorerLink";
import { getNetworkConfig } from "../../../../lib/stellar/network";
import type { ReceiptViewModel } from "../_lib/view-model";

export function ReceiptParties({
  viewModel,
}: {
  viewModel: ReceiptViewModel;
}) {
  const network = getNetworkConfig().network;

  return (
    <section className="bg-white border border-[#E2E8F0] rounded-lg shadow-[0_1px_3px_rgba(0,0,0,0.1)] p-6">
      <h2 className="text-xs font-semibold text-[#64748B] uppercase tracking-wider mb-4">
        Settlement Details
      </h2>
      <dl className="space-y-0">
        <div className="flex justify-between items-baseline py-1.5 border-b border-[#E2E8F0]">
          <dt className="text-xs font-medium text-[#64748B] uppercase tracking-wide">
            Settled Amount
          </dt>
          <dd className="text-sm text-[#0F172A] text-right">
            <span className="font-mono font-bold text-[#0F172A]">
              {viewModel.settledAmount}
            </span>
          </dd>
        </div>
        <div className="flex justify-between items-baseline py-1.5 border-b border-[#E2E8F0]">
          <dt className="text-xs font-medium text-[#64748B] uppercase tracking-wide">
            Payer
          </dt>
          <dd className="text-sm text-[#0F172A] text-right">
            <ExplorerLink
              kind="account"
              value={viewModel.payer}
              network={network}
            />
          </dd>
        </div>
        <div className="flex justify-between items-baseline py-1.5">
          <dt className="text-xs font-medium text-[#64748B] uppercase tracking-wide">
            Recipient
          </dt>
          <dd className="text-sm text-[#0F172A] text-right">
            <ExplorerLink
              kind="account"
              value={viewModel.recipient}
              network={network}
            />
          </dd>
        </div>
      </dl>
    </section>
  );
}
