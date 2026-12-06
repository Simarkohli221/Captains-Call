/**
 * Resolves an evidence "source" path against the exact evaluation context the
 * model was given. Every segment must exist; there is no list of expected
 * paths: the context object itself is the only authority.
 *
 * Grammar (whole path, no whitespace):
 *   path    := segment ("." segment)*
 *   segment := (identifier | index) ("[" index "]")*
 *   index   := "0" | [1-9][0-9]*            (array position only)
 * e.g. "situation.requiredRunRate", "alternatives.0.preMatch.deathOvers.economy",
 *      "alternatives[0].name", "selectedBowler.preMatch.vsBattersAtCrease.1.runs".
 *
 * Only own properties of plain JSON objects and in-range array positions are
 * followed, so a path can never reach prototypes ("constructor", "__proto__")
 * or anything outside the context.
 */

export type EvidencePathCheck = { ok: true } | { ok: false; reason: string };

type Step = string | number;

const INDEX = '(?:0|[1-9][0-9]*)';
const SEGMENT = new RegExp(`^([A-Za-z_][A-Za-z0-9_]*|${INDEX})((?:\\[${INDEX}\\])*)$`);

/** Splits a path into property / index steps, or null when malformed. */
export function parseEvidencePath(path: string): Step[] | null {
  if (typeof path !== 'string' || path.length === 0) return null;
  const steps: Step[] = [];
  for (const segment of path.split('.')) {
    const match = SEGMENT.exec(segment);
    if (!match) return null;
    const head = match[1]!;
    steps.push(/^\d/.test(head) ? Number(head) : head);
    for (const index of match[2]!.matchAll(/\[(\d+)\]/g)) steps.push(Number(index[1]));
  }
  return typeof steps[0] === 'string' ? steps : null;
}

const describe = (steps: Step[]) =>
  steps.reduce<string>((acc, step) => (typeof step === 'number' ? `${acc}[${step}]` : acc ? `${acc}.${step}` : step), '');

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Checks that every step of the path exists in the context. Messages name only
 * the validated segments, never raw model text.
 */
export function resolveEvidencePath(context: unknown, path: string): EvidencePathCheck {
  const steps = parseEvidencePath(path);
  if (!steps) return { ok: false, reason: 'is not a well-formed dotted path' };
  let node: unknown = context;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i]!;
    const where = i === 0 ? 'the context root' : `"${describe(steps.slice(0, i))}"`;
    if (typeof step === 'number') {
      if (!Array.isArray(node)) return { ok: false, reason: `uses an index, but ${where} is not a list` };
      if (step >= node.length) return { ok: false, reason: `index ${step} is out of range for ${where} (${node.length} items)` };
      node = node[step];
    } else {
      if (!isPlainObject(node) || !Object.hasOwn(node, step)) {
        return { ok: false, reason: `field "${step}" does not exist under ${where}` };
      }
      node = node[step];
    }
  }
  return { ok: true };
}
