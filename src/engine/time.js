export const EPS = 1e-9;

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function approx(a, b, tolerance = 1e-7) {
  return Math.abs(a - b) <= tolerance;
}

export function pointInRect(point, rect) {
  return (
    point.x >= rect.x - EPS &&
    point.x <= rect.x + rect.w + EPS &&
    point.y >= rect.y - EPS &&
    point.y <= rect.y + rect.h + EPS
  );
}

export function pointInCircle(point, circle) {
  const dx = point.x - circle.cx;
  const dy = point.y - circle.cy;
  return dx * dx + dy * dy <= circle.r * circle.r + EPS;
}

export function fieldContains(field, point) {
  if (field.shape === 'circle') return pointInCircle(point, field);
  return pointInRect(point, field);
}

export function activeFields(fields, point) {
  return fields.filter((field) => field.enabled !== false && fieldContains(field, point));
}

export function combineRates(fields, policy = 'dominant') {
  const rates = fields.map((field) => Number(field.rate));
  if (rates.length === 0) {
    return { rate: 1, policy, factors: [], rule: 'outside-normal' };
  }

  if (policy === 'multiply') {
    const rate = rates.reduce((product, rate) => product * rate, 1);
    return {
      rate,
      policy,
      rule: 'stackable-product',
      factors: fields.map((field) => ({
        fieldId: field.id,
        name: field.name,
        rate: field.rate,
      })),
    };
  }

  const slowest = Math.min(...rates);
  const source = fields.find((field) => Number(field.rate) === slowest);
  return {
    rate: slowest,
    policy: 'dominant',
    rule: 'slowest-domain-covers',
    factors: fields.map((field) => ({
      fieldId: field.id,
      name: field.name,
      rate: field.rate,
      dominates: approx(Number(field.rate), slowest),
    })),
    dominantFieldId: source?.id ?? null,
  };
}

export function rateAt(point, fields, policy = 'dominant') {
  return combineRates(activeFields(fields, point), policy).rate;
}

function rectParameterIntervals(p0, p1, rect) {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  let lo = 0;
  let hi = 1;

  const axes = [
    { start: p0.x, delta: dx, min: rect.x, max: rect.x + rect.w },
    { start: p0.y, delta: dy, min: rect.y, max: rect.y + rect.h },
  ];

  for (const axis of axes) {
    if (Math.abs(axis.delta) < EPS) {
      if (axis.start < axis.min - EPS || axis.start > axis.max + EPS) return [];
      continue;
    }
    const a = (axis.min - axis.start) / axis.delta;
    const b = (axis.max - axis.start) / axis.delta;
    lo = Math.max(lo, Math.min(a, b));
    hi = Math.min(hi, Math.max(a, b));
    if (lo > hi + EPS) return [];
  }

  return [[clamp(lo, 0, 1), clamp(hi, 0, 1)]];
}

function circleParameterIntervals(p0, p1, circle) {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const ox = p0.x - circle.cx;
  const oy = p0.y - circle.cy;
  const a = dx * dx + dy * dy;
  const b = 2 * (ox * dx + oy * dy);
  const c = ox * ox + oy * oy - circle.r * circle.r;

  if (a < EPS) {
    return c <= EPS ? [[0, 1]] : [];
  }

  const discriminant = b * b - 4 * a * c;
  if (discriminant < -EPS) return [];
  const root = Math.sqrt(Math.max(0, discriminant));
  const t1 = (-b - root) / (2 * a);
  const t2 = (-b + root) / (2 * a);
  const lo = clamp(Math.min(t1, t2), 0, 1);
  const hi = clamp(Math.max(t1, t2), 0, 1);
  if (hi < 0 || lo > 1 || lo > hi + EPS) return [];
  return [[lo, hi]];
}

export function fieldParameterIntervals(field, p0, p1) {
  if (field.shape === 'circle') return circleParameterIntervals(p0, p1, field);
  return rectParameterIntervals(p0, p1, field);
}

export function pointAtLine(p0, p1, t) {
  return {
    x: p0.x + (p1.x - p0.x) * t,
    y: p0.y + (p1.y - p0.y) * t,
  };
}

export function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function polylineLength(points) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += distance(points[i - 1], points[i]);
  return total;
}

export function pointAtDistance(points, targetDistance) {
  let remaining = Math.max(0, targetDistance);
  for (let i = 1; i < points.length; i += 1) {
    const segmentLength = distance(points[i - 1], points[i]);
    if (remaining <= segmentLength) {
      const t = segmentLength === 0 ? 0 : remaining / segmentLength;
      return { point: pointAtLine(points[i - 1], points[i], t), segmentIndex: i - 1, t };
    }
    remaining -= segmentLength;
  }
  const last = points[points.length - 1];
  return { point: { x: last.x, y: last.y }, segmentIndex: points.length - 2, t: 1 };
}

function uniqueSorted(values) {
  return [...new Set(values.map((value) => Number(value.toFixed(10))))].sort((a, b) => a - b);
}

export function partitionLineByFields(p0, p1, fields) {
  const breaks = [0, 1];
  const intervalsByField = new Map();

  for (const field of fields) {
    if (field.enabled === false) continue;
    const intervals = fieldParameterIntervals(field, p0, p1);
    if (intervals.length === 0) continue;
    intervalsByField.set(field.id, intervals);
    for (const [lo, hi] of intervals) {
      breaks.push(lo, hi);
    }
  }

  const sortedBreaks = uniqueSorted(breaks);
  const pieces = [];

  for (let i = 0; i < sortedBreaks.length - 1; i += 1) {
    const u0 = sortedBreaks[i];
    const u1 = sortedBreaks[i + 1];
    if (u1 - u0 < 1e-10) continue;
    const mid = pointAtLine(p0, p1, (u0 + u1) / 2);
    const active = activeFields(fields, mid);
    pieces.push({
      u0,
      u1,
      from: pointAtLine(p0, p1, u0),
      to: pointAtLine(p0, p1, u1),
      length: distance(pointAtLine(p0, p1, u0), pointAtLine(p0, p1, u1)),
      fields: active,
    });
  }

  return pieces;
}

export function integrateLine(p0, p1, worldDuration, fields, policy = 'dominant', base = {}) {
  const pieces = partitionLineByFields(p0, p1, fields);
  const lineLength = distance(p0, p1);
  const segments = [];
  let worldCursor = base.worldTime ?? 0;
  let localCursor = base.localTime ?? 0;

  for (const piece of pieces) {
    const fraction = lineLength === 0 ? 0 : piece.length / lineLength;
    const pieceWorld = worldDuration * fraction;
    const synthesis = combineRates(piece.fields, policy);
    const pieceLocal = pieceWorld * synthesis.rate;
    const record = {
      id: `seg_${Math.random().toString(36).slice(2, 10)}`,
      startWorld: worldCursor,
      endWorld: worldCursor + pieceWorld,
      worldSeconds: pieceWorld,
      startLocal: localCursor,
      endLocal: localCursor + pieceLocal,
      localSeconds: pieceLocal,
      rate: synthesis.rate,
      policy,
      rule: synthesis.rule,
      fieldIds: piece.fields.map((field) => field.id),
      fieldNames: piece.fields.map((field) => field.name),
      factors: synthesis.factors,
      from: piece.from,
      to: piece.to,
      length: piece.length,
    };
    segments.push(record);
    worldCursor += pieceWorld;
    localCursor += pieceLocal;
  }

  return { segments, worldSeconds: worldDuration, localSeconds: localCursor - (base.localTime ?? 0), endLocal: localCursor };
}

export function integrateRoute(points, speed, fields, policy = 'dominant', base = {}) {
  if (points.length < 2) {
    return { segments: [], worldSeconds: 0, localSeconds: 0, endLocal: base.localTime ?? 0 };
  }
  if (!(speed > 0)) throw new Error('Route speed must be positive');

  const totalLength = polylineLength(points);
  const totalWorld = totalLength / speed;
  const segments = [];
  let worldCursor = base.worldTime ?? 0;
  let localCursor = base.localTime ?? 0;

  for (let i = 1; i < points.length; i += 1) {
    const p0 = points[i - 1];
    const p1 = points[i];
    const segmentLength = distance(p0, p1);
    const segmentWorld = segmentLength / speed;
    const result = integrateLine(p0, p1, segmentWorld, fields, policy, {
      worldTime: worldCursor,
      localTime: localCursor,
    });
    for (const segment of result.segments) {
      segment.routeSegmentIndex = i - 1;
      segments.push(segment);
    }
    worldCursor += segmentWorld;
    localCursor = result.endLocal;
  }

  return {
    segments,
    worldSeconds: totalWorld,
    localSeconds: localCursor - (base.localTime ?? 0),
    endLocal: localCursor,
    finalPosition: points[points.length - 1],
  };
}

export function consumeTimerSegments(timer, segments) {
  let remaining = timer.remaining;
  const snapshots = [];
  let expiredAt = null;

  for (const segment of segments) {
    const before = remaining;
    const expiresInside = before > EPS && before <= segment.localSeconds + EPS;
    const consumed = expiresInside ? before : Math.min(before, segment.localSeconds);
    remaining = Math.max(0, before - segment.localSeconds);
    const expiryFraction = segment.localSeconds > EPS ? consumed / segment.localSeconds : 0;
    const snapshot = {
      segmentId: segment.id,
      startWorld: segment.startWorld,
      endWorld: segment.endWorld,
      startLocal: segment.startLocal,
      endLocal: segment.endLocal,
      localSeconds: segment.localSeconds,
      remainingBefore: before,
      remainingAfter: remaining,
      rate: segment.rate,
      fieldIds: segment.fieldIds,
      expiresInside,
    };
    snapshots.push(snapshot);
    if (expiredAt === null && expiresInside) {
      expiredAt = {
        worldTime: segment.startWorld + segment.worldSeconds * expiryFraction,
        localTime: segment.startLocal + consumed,
        segmentId: segment.id,
        withinSegment: true,
      };
    }
  }

  return { remaining, snapshots, expiredAt };
}

export function formatNumber(value, digits = 2) {
  if (!Number.isFinite(value)) return '—';
  return value.toFixed(digits);
}
