import { Panel } from '../../components/ui';
import type { InningsSummary } from '../../lib/api-types';
import { formatOvers, formatPercent, runRate } from '../../lib/format';

const PHASES: Array<{ key: 'powerplay' | 'middle' | 'death'; label: string; overs: string }> = [
  { key: 'powerplay', label: 'Powerplay', overs: 'Overs 1–6' },
  { key: 'middle', label: 'Middle', overs: 'Overs 7–15' },
  { key: 'death', label: 'Death', overs: 'Overs 16–20' },
];

/** Phase-by-phase comparison of the two main innings. Values are computed from deliveries. */
export function MatchInsights({ innings }: { innings: InningsSummary[] }) {
  const main = innings.filter((i) => !i.isSuperOver);
  if (main.length === 0) return null;

  return (
    <Panel title="Match statistics" subtitle="Computed from the ball-by-ball record. Super overs excluded." flush>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <caption className="sr-only">Phase-by-phase runs and wickets</caption>
          <thead className="border-b border-line">
            <tr>
              <th scope="col" className="px-4 py-2 text-left text-[11px] font-semibold tracking-wider text-ink-muted uppercase sm:pl-5">
                Phase
              </th>
              {main.map((i) => (
                <th key={i.innings} scope="col" className="px-4 py-2 text-right text-[11px] font-semibold tracking-wider text-ink-muted uppercase">
                  {i.battingTeam}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {PHASES.map((phase) => (
              <tr key={phase.key}>
                <th scope="row" className="px-4 py-3 text-left font-normal sm:pl-5">
                  <span className="block font-medium text-ink">{phase.label}</span>
                  <span className="text-xs text-ink-muted">{phase.overs}</span>
                </th>
                {main.map((i) => {
                  const p = i.phases.find((x) => x.phase === phase.key);
                  return (
                    <td key={i.innings} className="tabular px-4 py-3 text-right">
                      {p ? (
                        <>
                          <span className="font-semibold text-ink">
                            {p.runs}/{p.wickets}
                          </span>
                          <span className="block text-xs text-ink-muted">
                            {formatOvers(p.legalBalls)} ov · RR {runRate(p.runs, p.legalBalls)}
                          </span>
                        </>
                      ) : (
                        <span className="text-ink-muted">Not reached</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
            {[
              { label: 'Fours / sixes', value: (i: InningsSummary) => `${i.fours} / ${i.sixes}` },
              { label: 'Dot balls', value: (i: InningsSummary) => `${i.dotBalls} (${formatPercent(i.legalBalls ? (i.dotBalls / i.legalBalls) * 100 : null)})` },
              { label: 'Extras', value: (i: InningsSummary) => String(i.extras.total) },
              { label: 'Run rate', value: (i: InningsSummary) => runRate(i.runs, i.legalBalls) },
            ].map((row) => (
              <tr key={row.label}>
                <th scope="row" className="px-4 py-3 text-left font-medium text-ink sm:pl-5">
                  {row.label}
                </th>
                {main.map((i) => (
                  <td key={i.innings} className="tabular px-4 py-3 text-right text-ink-secondary">
                    {row.value(i)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
