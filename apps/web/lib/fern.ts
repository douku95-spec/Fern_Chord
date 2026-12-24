/**
 * One fern frond, drawn from curled (0) to open (1).
 * The stem straightens from its base while the rest stays coiled, and leaflets
 * open only on the straight part, which is how a fiddlehead unfurls.
 */
export const FROND_VIEW_BOX = "0 0 64 72";

export function frond(open: number): { stem: string; leaflets: string } {
  const straight = 0.3 + 0.7 * open;
  const length = 92 - 24 * open;
  const steps = 120;
  const points: { x: number; y: number; heading: number }[] = [];
  let x = 38 - 14 * open;
  let y = 71;
  let heading = 0;

  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    const coiled = straight < 1 ? Math.max(0, (s - straight) / (1 - straight)) : 0;
    heading = -Math.PI / 2 - 0.16 + s * (0.3 + 0.3 * open) + 4 * Math.log(1 - 0.95 * coiled);
    points.push({ x, y, heading });
    x += (Math.cos(heading) * length) / steps;
    y += (Math.sin(heading) * length) / steps;
  }

  const f = (n: number) => n.toFixed(1);
  const stem = points
    .filter((_, i) => i % 2 === 0)
    .map((p, i) => `${i ? "L" : "M"}${f(p.x)} ${f(p.y)}`)
    .join("");

  let leaflets = "";
  const pairs = 9;
  for (let k = 0; k < pairs; k++) {
    const s = 0.22 + (k / pairs) * 0.76;
    const opened = Math.min(1, Math.max(0, (straight - s) / 0.22));
    if (opened < 0.4) continue;
    const size = opened * (4 + 17 * (1 - (s - 0.2) / 0.8) ** 0.85);
    const p = points[Math.round(s * steps)]!;
    for (const side of [-1, 1]) {
      const angle = p.heading + side * (1.05 - 0.15 * s);
      const tip = { x: p.x + Math.cos(angle) * size, y: p.y + Math.sin(angle) * size };
      const bend = (offset: number) =>
        `${f(p.x + Math.cos(angle + offset) * size * 0.55)} ${f(p.y + Math.sin(angle + offset) * size * 0.55)}`;
      leaflets += `M${f(p.x)} ${f(p.y)}Q${bend(0.36)} ${f(tip.x)} ${f(tip.y)}Q${bend(-0.36)} ${f(p.x)} ${f(p.y)}Z`;
    }
  }
  return { stem, leaflets };
}
