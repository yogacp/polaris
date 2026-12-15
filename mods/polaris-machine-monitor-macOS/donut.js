// Geometry for the memory donut, in percent of a square box, so the ring scales with its box.
// Each segment is a closed polygon: the outer edge clockwise, then the inner edge back. A full
// ring (fraction 1) is one polygon with a zero-width seam at the top.

const TWO_PI = Math.PI * 2;
const OUTER = 50;
const STEP_RADIANS = (Math.PI * 2) / 120;

function point(angle, radius) {
  const x = Number((50 + radius * Math.cos(angle)).toFixed(3));
  const y = Number((50 + radius * Math.sin(angle)).toFixed(3));
  return [`${x}%`, `${y}%`];
}

export function donutPaths(fractions, { hole = 0.68 } = {}) {
  let start = -Math.PI / 2;
  const paths = [];
  for (const { key, tone, fraction } of fractions) {
    if (!(fraction > 0)) continue;
    const sweep = fraction * TWO_PI;
    const steps = Math.max(2, Math.ceil(sweep / STEP_RADIANS));
    const outer = [];
    const inner = [];
    for (let i = 0; i <= steps; i++) {
      const angle = start + (sweep * i) / steps;
      outer.push(point(angle, OUTER));
      inner.push(point(angle, OUTER * hole));
    }
    start += sweep;
    paths.push({ key, tone, points: [...outer, ...inner.reverse()] });
  }
  return paths;
}
