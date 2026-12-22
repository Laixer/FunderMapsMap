// The drawing rules (rules.json, themes.ts) are MapLibre expressions. The 2D map hands them to MapLibre; here they are
// worked out per building for the 3D colours, the legend and the counts, by the same rules of the style specification.
// Only the operators the rules use: another one is an error at once, not a wrong colour. e2e/rules.mjs holds every rule
// against the style specification's own evaluator, for every value it names.
type Props = Record<string, unknown>;

/** the value of an expression for a building; a colour between two of a gradient comes from `mix` (t from 0 to 1) */
export function evaluate(e: unknown, p: Props, mix: (from: unknown, to: unknown, t: number) => unknown): unknown {
  if (!Array.isArray(e)) return e;
  const [op, ...a] = e;
  const at = (x: unknown) => evaluate(x, p, mix);
  switch (op) {
    case 'get': return p[a[0]] ?? null;
    case 'has': return p[a[0]] !== undefined;
    case '==': return at(a[0]) === at(a[1]);
    case '!=': return at(a[0]) !== at(a[1]);
    case 'all': return a.every((x) => at(x) === true);
    case 'any': return a.some((x) => at(x) === true);
    case 'case': case 'match': {
      // pairs of a test (or the values to match) and an answer, then the answer for the rest
      const v = op === 'match' ? at(a[0]) : null;
      for (let i = op === 'match' ? 1 : 0; i < a.length - 1; i += 2) {
        if (op === 'case' ? at(a[i]) === true : Array.isArray(a[i]) ? a[i].includes(v) : a[i] === v) return at(a[i + 1]);
      }
      return at(a[a.length - 1]);
    }
    case 'interpolate': {
      // ['linear'], the value, then its stops: a value and a colour each
      const v = at(a[1]);
      if (a[0][0] !== 'linear') break;
      if (typeof v !== 'number') return null;
      let i = 2;
      while (i + 2 < a.length && v >= a[i + 2]) i += 2;
      return i + 2 < a.length && v > a[i] ? mix(at(a[i + 1]), at(a[i + 3]), (v - a[i]) / (a[i + 2] - a[i])) : at(a[i + 1]);
    }
  }
  throw new Error(`a drawing rule uses ${JSON.stringify(e).slice(0, 60)}`);
}
