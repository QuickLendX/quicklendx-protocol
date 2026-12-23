import Link from "next/link";
import Image from "next/image";
import { getNetworkConfig } from "./lib/stellar/network";

const TESTNET_CONTRACT_ID =
  "CDA2HTKRANXYZ7HK4VG6G5IK67YM7DK44KDRTQ4C6NQIQLFKTPBBCGXK";

const STELLAR_EXPERT_CONTRACT_URL =
  `https://stellar.expert/explorer/testnet/contract/${TESTNET_CONTRACT_ID}`;

const TRUST_SIGNALS = [
  {
    title: "On-chain audit trail",
    body: "Bids, escrow, settlement, and disputes are recorded on-chain.",
  },
  {
    title: "Fee transparency",
    body: "Review fee breakdowns before signing.",
  },
  {
    title: "Data freshness",
    body: "Last synced timestamp is shown before you act on invoice data.",
  },
  {
    title: "Role-based privacy",
    body: "Business and investor views keep sensitive details separated.",
  },
  {
    title: "Risk disclosure",
    body: "Returns are estimates. You could lose funds.",
  },
  {
    title: "Terminal-state clarity",
    body: "Default, dispute, and settlement states are shown explicitly.",
  },
] as const;

export default function Home() {
  const { network } = getNetworkConfig();
  const networkLabel = network === "public" ? "Stellar Public" : "Stellar Soroban Testnet";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white/90">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <Link href="/" className="flex items-center gap-3">
            <Image
              src="/quicklendx.png"
              alt="QuickLendX"
              width={36}
              height={36}
              className="h-9 w-9 rounded-md"
              priority
            />
            <span className="text-lg font-semibold tracking-tight text-slate-950">QuickLendX</span>
          </Link>

          <nav aria-label="Primary" className="flex flex-wrap items-center gap-3 text-sm font-medium text-slate-700">
            <Link href="/business/invoices" className="rounded-md px-2 py-2 hover:text-slate-950">
              Business
            </Link>
            <Link href="/invest" className="rounded-md px-2 py-2 hover:text-slate-950">
              Investor
            </Link>
            <Link
              href="https://github.com/QuickLendX/quicklendx-protocol"
              className="rounded-md px-2 py-2 hover:text-slate-950"
            >
              Docs
            </Link>
            <Link
              href="/invest"
              className="inline-flex min-h-12 items-center justify-center rounded-md bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
            >
              Launch app
            </Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:px-6 lg:grid-cols-[1.4fr_1fr] lg:py-16">
          <div>
            <p className="mb-4 text-sm font-semibold uppercase tracking-[0.18em] text-blue-700">
              Transparent invoice financing
            </p>
            <h1 className="max-w-3xl text-4xl font-semibold tracking-tight text-slate-950 sm:text-5xl">
              Invoice financing with on-chain transparency
            </h1>
            <p className="mt-5 max-w-2xl text-lg leading-8 text-slate-700">
              QuickLendX connects businesses seeking invoice liquidity with investors who
              review invoice status, fees, and Expected Yield before bidding.
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link
                href="/business/invoices"
                className="inline-flex min-h-12 items-center justify-center rounded-md bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700"
              >
                Start as business
              </Link>
              <Link
                href="/invest"
                className="inline-flex min-h-12 items-center justify-center rounded-md border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-900 hover:bg-slate-50"
              >
                Explore investing
              </Link>
              <Link
                href="https://github.com/QuickLendX/quicklendx-protocol/tree/main/docs"
                className="inline-flex min-h-12 items-center justify-center rounded-md px-2 py-3 text-sm font-semibold text-blue-700 underline decoration-slate-300 underline-offset-4 hover:text-blue-800"
              >
                View protocol docs
              </Link>
            </div>
          </div>

          <aside className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-xl font-semibold text-slate-950">Protocol visibility</h2>
            <dl className="mt-5 space-y-4 text-sm">
              <div>
                <dt className="font-medium text-slate-500">Network</dt>
                <dd className="mt-1 text-slate-900">{networkLabel}</dd>
              </div>
              <div className="mt-4">
                <Link
                  href="/invest"
                  className="inline-block text-xs font-semibold text-indigo-700 hover:text-indigo-900 underline"
                >
                  Invest →
                </Link>
              </div>
              <div>
                <dt className="font-medium text-slate-500">Activity</dt>
                <dd className="mt-1 text-slate-900">
                  Bids, escrow, settlement, and disputes recorded on-chain
                </dd>
              </div>
              <div>
                <dt className="font-medium text-slate-500">Data freshness</dt>
                <dd className="mt-1 text-slate-900">
                  Static page snapshot. Live data screens show their own last-synced timestamp.
                </dd>
              </div>
              <div>
                <dt className="font-medium text-slate-500">Contract</dt>
                <dd className="mt-1 break-all font-mono text-xs text-slate-800">
                  {TESTNET_CONTRACT_ID}
                </dd>
                <a
                  href={STELLAR_EXPERT_CONTRACT_URL}
                  className="mt-2 inline-flex text-sm font-medium text-blue-700 underline decoration-slate-300 underline-offset-4 hover:text-blue-800"
                  target="_blank"
                  rel="noreferrer"
                >
                  View contract on Stellar Expert
                </a>
              </div>
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                <dt className="font-medium text-amber-900">Risk</dt>
                <dd className="mt-1 text-amber-900">
                  Smart contract, default, liquidity, and operational risks apply
                </dd>
              </div>
            </dl>
          </aside>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-6 sm:px-6" aria-labelledby="role-paths">
          <div className="grid gap-6 lg:grid-cols-2">
            <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <p className="text-sm font-semibold uppercase tracking-[0.14em] text-blue-700">Business path</p>
              <h2 id="role-paths" className="mt-2 text-2xl font-semibold text-slate-950">
                For businesses
              </h2>
              <p className="mt-3 text-slate-700">
                Upload invoices, compare bids, and track funding, settlement, and dispute
                status from a dedicated business dashboard.
              </p>
              <ul className="mt-5 space-y-2 text-sm text-slate-700">
                <li>Invoice pipeline from upload to settlement</li>
                <li>Bid counts and funding progress at a glance</li>
                <li>Net payout and fee breakdown before action</li>
                <li>Dispute and default states surfaced early</li>
              </ul>
              <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                <Link
                  href="/business/invoices"
                  className="inline-flex min-h-12 items-center justify-center rounded-md bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700"
                >
                  Upload invoice
                </Link>
                <Link
                  href="/business/invoices"
                  className="inline-flex min-h-12 items-center justify-center rounded-md border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-900 hover:bg-slate-50"
                >
                  View business flow
                </Link>
              </div>
            </article>

            <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
              <p className="text-sm font-semibold uppercase tracking-[0.14em] text-teal-700">Investor path</p>
              <h2 className="mt-2 text-2xl font-semibold text-slate-950">
                For investors
              </h2>
              <p className="mt-3 text-slate-700">
                Browse invoice opportunities, review fees and Expected Yield, and place bids
                with risk context before signing.
              </p>
              <ul className="mt-5 space-y-2 text-sm text-slate-700">
                <li>Expected Yield clearly labeled as an estimate</li>
                <li>Invoice status and due-date context</li>
                <li>Fees shown before wallet signing</li>
                <li>On-chain audit trail after confirmation</li>
              </ul>
              <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                <Link
                  href="/invest"
                  className="inline-flex min-h-12 items-center justify-center rounded-md bg-blue-600 px-5 py-3 text-sm font-semibold text-white hover:bg-blue-700"
                >
                  Browse invoices
                </Link>
                <Link
                  href="/invest"
                  className="inline-flex min-h-12 items-center justify-center rounded-md border border-slate-300 bg-white px-5 py-3 text-sm font-semibold text-slate-900 hover:bg-slate-50"
                >
                  Review investor risks
                </Link>
              </div>
            </article>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
          <h2 className="text-2xl font-semibold text-slate-950">Why teams use QuickLendX</h2>
          <p className="mt-3 max-w-3xl text-slate-700">
            QuickLendX surfaces the information needed to review an invoice financing decision before taking action.
          </p>
          <div className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {TRUST_SIGNALS.map((signal) => (
              <div key={signal.title} className="rounded-xl border border-slate-200 bg-white p-5">
                <h3 className="text-base font-semibold text-slate-950">{signal.title}</h3>
                <p className="mt-2 text-sm leading-6 text-slate-700">{signal.body}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
          <p className="max-w-4xl text-sm leading-6 text-slate-700">
            <span className="font-semibold text-slate-950">Risk:</span> Returns are estimates. You could lose funds. Smart contract, default,
            liquidity, and operational risks apply.
          </p>
          <p className="mt-3 text-sm text-slate-500">
            QuickLendX provides transparent invoice financing workflows. Review invoice status, fees, and risk context before signing.
          </p>
        </div>
      </footer>
    </div>
  );
}
