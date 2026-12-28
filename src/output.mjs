// What each station is making now. Metered output takes days to be published,
// so use the standard live method: the unit's declared plan (PN), replaced by
// NESO's latest instruction (BOALF) for as long as that instruction runs.

const parsed = (r) => ({ ...r, t0: Date.parse(r.timeFrom), t1: Date.parse(r.timeTo) });

/** Level at time t from segments with a start and end level, or null if none covers t. */
export function levelAt(segments, t) {
  for (const s of segments) {
    if (s.t0 <= t && t < s.t1) return s.levelFrom + ((s.levelTo - s.levelFrom) * (t - s.t0)) / (s.t1 - s.t0);
  }
  return null;
}

/** Map of unit id -> { plan, mw, instructed } at time t. */
export function deriveUnits(plans, acceptances, t) {
  const units = new Map();
  const entry = (id) => units.get(id) ?? units.set(id, { pn: [], bo: new Map() }).get(id);
  for (const r of plans) if (r.nationalGridBmUnit) entry(r.nationalGridBmUnit).pn.push(parsed(r));
  for (const r of acceptances) {
    if (!r.nationalGridBmUnit) continue;
    const bo = entry(r.nationalGridBmUnit).bo;
    if (!bo.has(r.acceptanceNumber)) bo.set(r.acceptanceNumber, []);
    bo.get(r.acceptanceNumber).push(parsed(r));
  }
  const out = new Map();
  for (const [id, { pn, bo }] of units) {
    const plan = levelAt(pn, t);
    // The highest acceptance number is the most recent instruction.
    let told = null;
    for (const n of [...bo.keys()].sort((a, b) => b - a)) {
      told = levelAt(bo.get(n), t);
      if (told !== null) break;
    }
    if (plan === null && told === null) continue;
    out.set(id, { plan: plan ?? told, mw: told ?? plan, instructed: told !== null });
  }
  return out;
}
