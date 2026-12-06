import { Tag } from '../../components/ui';
import { formatOvers } from '../../lib/format';
import type { PressureLevel, Situation } from './types';

const PRESSURE_LABEL: Record<PressureLevel, string> = {
  high: 'High pressure',
  medium: 'Medium pressure',
  low: 'Low pressure',
};

export function PressureTag({ level, rule }: { level: PressureLevel; rule: string }) {
  return (
    <span title={rule}>
      <Tag tone={level === 'high' ? 'trophy' : level === 'medium' ? 'neutral' : 'outline'}>{PRESSURE_LABEL[level]}</Tag>
    </span>
  );
}

export function phaseLabel(situation: Situation): string {
  return situation.phase === 'death' ? 'Death overs' : 'Middle overs';
}

export function inningsLabel(situation: Situation): string {
  return situation.innings === 1 ? '1st innings' : '2nd innings · chase';
}

/** The two facts that frame a challenge: phase of the innings and pressure. The competition is shown as text. */
export function ChallengeTags({ situation }: { situation: Situation }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Tag tone="pitch">{phaseLabel(situation)}</Tag>
      <PressureTag level={situation.pressure.level} rule={situation.pressure.rule} />
    </div>
  );
}

/** "110/4" plus "after 16 overs". */
export function scoreLine(situation: Situation): { score: string; overs: string } {
  return {
    score: `${situation.score}/${situation.wickets}`,
    overs: `after ${formatOvers(situation.oversCompleted * 6)} ov`,
  };
}
