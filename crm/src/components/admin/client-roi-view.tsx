import { ESTIMATE_LINE, type ClientRoi } from "@/server/agency/client-roi";

// SPEC-PR-20. Server component, no client state. The estimate line sits under every block of numbers.
const usd = (cents: number) =>
  (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
const mult = (n: number) => `${n.toFixed(1)}x`;
const months = (n: number | null) =>
  n === null ? "Not within the term" : `${n} months`;

function Estimate() {
  return <p className="text-muted-foreground mt-2 text-xs">{ESTIMATE_LINE}</p>;
}

const SCENARIOS = [
  ["conservative", "Conservative"],
  ["expected", "Expected"],
  ["optimistic", "Optimistic"],
] as const;

export function ClientRoiView({ roi }: { roi: ClientRoi }) {
  if (!roi.linked)
    return (
      <section
        aria-labelledby="roi-empty"
        className="bg-card rounded-[var(--radius-card)] border p-4"
      >
        <h2 id="roi-empty" className="font-medium">
          No audit linked
        </h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Link this client to the saved audit numbers from the sales call to see
          the payback view.
        </p>
      </section>
    );
  return (
    <div className="space-y-4">
      {roi.flag && (
        <p
          role="status"
          className="rounded-[var(--radius-control)] border border-amber-500 p-3 text-sm"
        >
          Below the price floor after the ten-times check. Abdullah decides
          before this goes in a proposal.
        </p>
      )}
      <section
        aria-labelledby="roi-totals"
        className="bg-card rounded-[var(--radius-card)] border p-4"
      >
        <h2 id="roi-totals" className="font-medium">
          What the client pays
        </h2>
        <p className="mt-1 text-sm">
          {usd(roi.totals.setupCents)} setup and {usd(roi.totals.monthlyCents)}{" "}
          a month, from audit version {roi.auditVersion}.
        </p>
        <Estimate />
      </section>
      <div className="grid gap-4 sm:grid-cols-3">
        {SCENARIOS.map(([k, label]) => {
          const s = roi.scenarios[k];
          return (
            <section
              key={k}
              aria-labelledby={`roi-${k}`}
              className="bg-card rounded-[var(--radius-card)] border p-4"
            >
              <h2 id={`roi-${k}`} className="font-medium">
                {label}
              </h2>
              <dl className="mt-2 space-y-1 text-sm">
                <div>
                  <dt className="text-muted-foreground">Six-month lift</dt>
                  <dd>{usd(s.liftSixMonthCents)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Six-month cost</dt>
                  <dd>{usd(s.costSixMonthCents)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Return</dt>
                  <dd>{mult(s.multiple)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Payback</dt>
                  <dd>{months(s.paybackMonths)}</dd>
                </div>
              </dl>
              <Estimate />
            </section>
          );
        })}
      </div>
      <section
        aria-labelledby="roi-systems"
        className="bg-card rounded-[var(--radius-card)] border p-4"
      >
        <h2 id="roi-systems" className="font-medium">
          By system
        </h2>
        <div className="overflow-x-auto">
          <table className="mt-2 w-full text-left text-sm">
            <caption className="sr-only">
              Price and six-month value for each system this client has
            </caption>
            <thead>
              <tr>
                <th scope="col">System</th>
                <th scope="col">Phase</th>
                <th scope="col">Setup</th>
                <th scope="col">Monthly</th>
                <th scope="col">Six-month value</th>
              </tr>
            </thead>
            <tbody>
              {roi.systems.map((s) => (
                <tr key={s.key}>
                  <th scope="row" className="font-normal">
                    {s.name}
                  </th>
                  <td>{s.phase}</td>
                  {s.paused ? (
                    <td colSpan={3}>Paused, not in the price</td>
                  ) : !s.line ? (
                    <td colSpan={3}>No value model: not priced</td>
                  ) : (
                    <>
                      <td>{usd(s.line.setupCents)}</td>
                      <td>{usd(s.line.monthlyCents)}</td>
                      <td>
                        {s.line.hasValueModel
                          ? usd(s.line.valueSixMonthCents)
                          : "No value model: anchor price"}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Estimate />
      </section>
    </div>
  );
}
