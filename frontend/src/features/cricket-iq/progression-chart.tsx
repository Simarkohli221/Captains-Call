import { useLayoutEffect, useRef, useState } from 'react';
import { formatTimestampDate } from '../../lib/format';
import type { ProgressionPoint } from './types';

/**
 * Score progression: a dot per evaluated decision (its reasoning score) and a
 * line for the Cricket IQ recalculated after each one (from the minimum sample
 * onwards). Inline SVG, no chart library. A data table follows for screen
 * readers and for exact values.
 */
const H = 200;
const PAD = { top: 12, right: 16, bottom: 28, left: 34 };

/** Width of the element in CSS pixels, so the SVG is drawn 1:1 and its labels stay legible at any size. */
function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(Math.max(240, Math.round(el.getBoundingClientRect().width)));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

export function ProgressionChart({ points, minimum }: { points: ProgressionPoint[]; minimum: number }) {
  const [wrapperRef, W] = useWidth(640);
  const n = points.length;
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const x = (i: number) => PAD.left + (n === 1 ? plotW / 2 : (i * plotW) / (n - 1));
  const y = (v: number) => PAD.top + plotH - (v / 100) * plotH;
  const iqPoints = points.map((p, i) => ({ p, i })).filter(({ p }) => p.cricketIq !== null);
  const iqPath = iqPoints.map(({ p, i }, k) => `${k === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.cricketIq!).toFixed(1)}`).join(' ');

  return (
    <figure className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-ink-secondary" aria-hidden>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-full bg-trophy-400" /> Reasoning score of each decision
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded bg-pitch-400" /> Cricket IQ after that decision
        </span>
      </div>
      <div ref={wrapperRef} className="w-full min-w-0 overflow-hidden">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block max-w-full" role="img" aria-label={`Score progression over ${n} evaluated decisions`}>
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} className="stroke-line" strokeDasharray={v === 0 ? undefined : '3 4'} />
            <text x={PAD.left - 8} y={y(v) + 4} textAnchor="end" className="fill-ink-muted text-[11px]">
              {v}
            </text>
          </g>
        ))}
        {points.map((p, i) => (
          <text key={p.decisionId} x={x(i)} y={H - 8} textAnchor="middle" className="fill-ink-muted text-[11px]">
            {p.index}
          </text>
        ))}
        {iqPath && <path d={iqPath} fill="none" className="stroke-pitch-400" strokeWidth={2.5} strokeLinejoin="round" />}
        {iqPoints.map(({ p, i }) => (
          <circle key={`iq-${p.decisionId}`} cx={x(i)} cy={y(p.cricketIq!)} r={3.5} className="fill-pitch-400" />
        ))}
        {points.map((p, i) => (
          <circle key={`s-${p.decisionId}`} cx={x(i)} cy={y(p.score)} r={5} className="fill-trophy-400 stroke-surface-900" strokeWidth={2}>
            <title>{`#${p.index} ${p.label}: score ${p.score}${p.cricketIq !== null ? `, Cricket IQ ${p.cricketIq}` : ''}`}</title>
          </circle>
        ))}
      </svg>
      </div>
      <figcaption className="text-xs text-ink-muted">
        Decisions in the order they were evaluated. The Cricket IQ line starts at decision {minimum}, the minimum needed.
      </figcaption>
      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-pitch-300 hover:underline">Show the numbers</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[22rem] text-left text-xs">
            <thead className="text-ink-muted">
              <tr className="border-b border-line">
                <th scope="col" className="py-1.5 pr-3 font-semibold">#</th>
                <th scope="col" className="py-1.5 pr-3 font-semibold">Decision</th>
                <th scope="col" className="py-1.5 pr-3 text-right font-semibold">Score</th>
                <th scope="col" className="py-1.5 pr-3 text-right font-semibold">Running average</th>
                <th scope="col" className="py-1.5 text-right font-semibold">Cricket IQ</th>
              </tr>
            </thead>
            <tbody className="text-ink-secondary">
              {points.map((p) => (
                <tr key={p.decisionId} className="border-b border-line/60 last:border-0">
                  <td className="tabular py-1.5 pr-3">{p.index}</td>
                  <td className="py-1.5 pr-3">
                    {p.label}
                    <span className="block text-ink-muted">{formatTimestampDate(p.evaluatedAt)}</span>
                  </td>
                  <td className="tabular py-1.5 pr-3 text-right text-ink">{p.score}</td>
                  <td className="tabular py-1.5 pr-3 text-right">{p.runningMean.toFixed(1)}</td>
                  <td className="tabular py-1.5 text-right text-ink">{p.cricketIq ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
