import { Tag, cx } from '../../components/ui';
import type { InningsScorecard, InningsSummary } from '../../lib/api-types';
import { dismissalText, formatDecimal, formatOvers, runRate } from '../../lib/format';
import { Link } from '../../lib/router';

const th = 'px-3 py-2 text-right text-[11px] font-semibold tracking-wider text-ink-muted uppercase';
const td = 'tabular px-3 py-2.5 text-right text-ink-secondary';

function PlayerLink({ id, name }: { id: string; name: string }) {
  return (
    <Link to={`/players/${id}`} className="font-medium text-ink hover:text-pitch-300 hover:underline">
      {name}
    </Link>
  );
}

export function inningsTitle(summary: InningsSummary, index: number, all: InningsSummary[]): string {
  if (summary.isSuperOver) {
    const superOvers = all.filter((i) => i.isSuperOver);
    const n = superOvers.indexOf(summary) + 1;
    return `Super over${superOvers.length > 2 ? ` ${Math.ceil(n / 2)}` : ''} · ${summary.battingTeam}`;
  }
  return `${index + 1 === 1 ? '1st' : '2nd'} innings · ${summary.battingTeam}`;
}

/** Batting and bowling tables for one innings. Tables scroll inside their card on small screens. */
export function InningsCard({
  id,
  title,
  summary,
  card,
}: {
  id: string;
  title: string;
  summary: InningsSummary;
  card: InningsScorecard;
}) {
  const extras = summary.extras;
  const extrasParts = [
    extras.wides && `w ${extras.wides}`,
    extras.noballs && `nb ${extras.noballs}`,
    extras.byes && `b ${extras.byes}`,
    extras.legbyes && `lb ${extras.legbyes}`,
    extras.penalty && `pen ${extras.penalty}`,
  ].filter(Boolean);

  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="overflow-hidden rounded-lg border border-line bg-surface-900">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface-800/50 px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id={`${id}-heading`} className="font-display text-lg font-semibold tracking-wide text-ink uppercase">
            {title}
          </h2>
          {summary.isSuperOver && <Tag tone="trophy">Excluded from player statistics</Tag>}
        </div>
        <p className="tabular font-display text-2xl font-semibold text-ink">
          {summary.runs}/{summary.wickets}
          <span className="ml-2 text-sm font-normal text-ink-muted">({formatOvers(summary.legalBalls)} ov)</span>
        </p>
      </header>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <caption className="sr-only">Batting, {title}</caption>
          <thead className="border-b border-line">
            <tr>
              <th scope="col" className={cx(th, 'text-left')}>
                Batter
              </th>
              <th scope="col" className={th}>R</th>
              <th scope="col" className={th}>B</th>
              <th scope="col" className={th}>4s</th>
              <th scope="col" className={th}>6s</th>
              <th scope="col" className={th}>SR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {card.batting.map((b) => (
              <tr key={b.player.id}>
                <td className="px-3 py-2.5 sm:pl-5">
                  <PlayerLink {...b.player} />
                  <span className="mt-0.5 block text-xs text-ink-muted">
                    {b.dismissal
                      ? dismissalText(b.dismissal.kind, b.dismissal.bowler?.name ?? null)
                      : b.notOutNote ?? 'not out'}
                  </span>
                </td>
                <td className={cx(td, 'font-semibold text-ink')}>
                  {b.runs}
                  {!b.dismissal && <span className="text-ink-muted">*</span>}
                </td>
                <td className={td}>{b.balls}</td>
                <td className={td}>{b.fours}</td>
                <td className={td}>{b.sixes}</td>
                <td className={td}>{formatDecimal(b.strikeRate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dl className="grid gap-x-6 gap-y-1 border-t border-line px-4 py-3 text-sm sm:grid-cols-2 sm:px-5">
        <div className="flex gap-2">
          <dt className="text-ink-muted">Extras</dt>
          <dd className="tabular text-ink-secondary">
            {extras.total}
            {extrasParts.length > 0 && <span className="text-ink-muted"> ({extrasParts.join(', ')})</span>}
          </dd>
        </div>
        <div className="flex gap-2">
          <dt className="text-ink-muted">Run rate</dt>
          <dd className="tabular text-ink-secondary">{runRate(summary.runs, summary.legalBalls)}</dd>
        </div>
        {card.didNotBat.length > 0 && (
          <div className="flex gap-2 sm:col-span-2">
            <dt className="shrink-0 text-ink-muted">Did not bat</dt>
            <dd className="text-ink-secondary">
              {card.didNotBat.map((p, i) => (
                <span key={p.id}>
                  {i > 0 && ', '}
                  <PlayerLink {...p} />
                </span>
              ))}
            </dd>
          </div>
        )}
      </dl>

      <div className="overflow-x-auto border-t border-line">
        <table className="w-full min-w-[560px] text-sm">
          <caption className="sr-only">Bowling, {title}</caption>
          <thead className="border-b border-line">
            <tr>
              <th scope="col" className={cx(th, 'text-left')}>
                Bowler
              </th>
              <th scope="col" className={th}>O</th>
              <th scope="col" className={th}>M</th>
              <th scope="col" className={th}>R</th>
              <th scope="col" className={th}>W</th>
              <th scope="col" className={th}>Econ</th>
              <th scope="col" className={th}>Dots</th>
              <th scope="col" className={th} title="Wides / no-balls (deliveries)">
                Wd/Nb
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {card.bowling.map((b) => (
              <tr key={b.player.id}>
                <td className="px-3 py-2.5 sm:pl-5">
                  <PlayerLink {...b.player} />
                </td>
                <td className={td}>{formatOvers(b.legalBalls)}</td>
                <td className={td}>{b.maidens}</td>
                <td className={td}>{b.runs}</td>
                <td className={cx(td, 'font-semibold text-ink')}>{b.wickets}</td>
                <td className={td}>{formatDecimal(b.economy)}</td>
                <td className={td}>{b.dotBalls}</td>
                <td className={td}>
                  {b.wides}/{b.noballs}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
