// Co-driver mode: turns a route into rally-style calls.
//
// Turn sizes use John's bands:  1–30° light,  31–60° medium,  61°+ hard.
// Bends under 8° are treated as straight and not called, so the co-driver doesn't chatter.

import { bearingDegrees } from './alerts.js';
import { distanceMiles } from './geo.js';

const M_PER_MILE = 1609.344;
const STRAIGHT_UNDER_DEG = 8;

export function distMeters(a, b) {
  return distanceMiles(a[0], a[1], b[0], b[1]) * M_PER_MILE;
}

export function bandFor(absDeg) {
  if (absDeg <= 30) return 'light';
  if (absDeg <= 60) return 'medium';
  return 'hard';
}

// Walks along the route from idx by about `meters` (backward with dir = -1) and returns that point.
function walk(coords, idx, meters, dir) {
  let gone = 0;
  let i = idx;
  while (i + dir >= 0 && i + dir < coords.length) {
    gone += distMeters(coords[i], coords[i + dir]);
    i += dir;
    if (gone >= meters) break;
  }
  return i === idx ? null : coords[i];
}

// Signed turn angle at a route point: positive = right, negative = left.
export function turnAngle(coords, idx) {
  const before = walk(coords, idx, 25, -1);
  const after = walk(coords, idx, 25, 1);
  if (!before || !after) return 0;
  const p = coords[idx];
  const inB = bearingDegrees(before[0], before[1], p[0], p[1]);
  const outB = bearingDegrees(p[0], p[1], after[0], after[1]);
  return ((outB - inB + 540) % 360) - 180;
}

// What the co-driver says for one route step (OpenRouteService step types), or null for nothing.
function callFor(step, angle) {
  const abs = Math.abs(angle);
  const dir = angle > 0 ? 'Right' : 'Left';
  switch (step.type) {
    case 11: // depart
    case 8: // leave roundabout (already called on the way in)
      return null;
    case 10:
      return 'Finish';
    case 9:
      return 'U-turn';
    case 7:
      return step.exit_number ? `Roundabout, exit ${step.exit_number}` : 'Roundabout';
    case 12:
      return abs < STRAIGHT_UNDER_DEG ? 'Keep left' : `Keep left, ${bandFor(abs)}`;
    case 13:
      return abs < STRAIGHT_UNDER_DEG ? 'Keep right' : `Keep right, ${bandFor(abs)}`;
    default:
      if (abs < STRAIGHT_UNDER_DEG) return null;
      return `${dir} ${bandFor(abs)}`;
  }
}

// Builds the list of calls along a route.
// Returns { coords, cum (meters along the route at each point), maneuvers: [{ idx, text, angle }] }.
export function buildRoute(coords, steps) {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + distMeters(coords[i - 1], coords[i]));

  const maneuvers = [];
  for (const step of steps) {
    const idx = step.type === 10 ? coords.length - 1 : step.way_points?.[0];
    if (idx == null || idx < 0 || idx >= coords.length) continue;
    const angle = step.type === 10 ? 0 : turnAngle(coords, idx);
    const text = callFor(step, angle);
    if (text) maneuvers.push({ idx, text, angle: Math.round(angle) });
  }
  return { coords, cum, maneuvers };
}

// Finds the route point nearest to the driver, searching a little behind and well ahead of the
// last known spot so a nearby road that loops back doesn't confuse it.
export function nearestIndex(coords, pos, fromIdx = 0) {
  const start = Math.max(0, fromIdx - 10);
  const end = Math.min(coords.length, fromIdx + 400);
  let best = start;
  let bestD = Infinity;
  for (let i = start; i < end; i++) {
    const d = distMeters(coords[i], pos);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return { idx: best, meters: bestD };
}

// "300 feet", "0.4 miles": how a co-driver says a distance.
export function sayDistance(meters) {
  const feet = meters * 3.28084;
  if (feet < 1000) return `${Math.max(50, Math.round(feet / 50) * 50)} feet`;
  return `${(meters / M_PER_MILE).toFixed(1)} miles`;
}

// Short version for the screen: "300 ft", "0.4 mi".
export function showDistance(meters) {
  const feet = meters * 3.28084;
  if (feet < 1000) return `${Math.max(50, Math.round(feet / 50) * 50)} ft`;
  return `${(meters / M_PER_MILE).toFixed(1)} mi`;
}
