export function BidRowSkeleton() {
  const cols = ["Invoice", "Bid Amount", "Expires", "Status", "Position"];
  return (
    <tr
      aria-hidden="true"
      data-testid="bid-skeleton-row"
      className="animate-pulse"
    >
      {cols.map((label) => (
        <td key={label} data-label={label} className="px-4 py-4">
          <span className="block h-4 w-24 rounded bg-gray-200" />
        </td>
      ))}
    </tr>
  );
}
