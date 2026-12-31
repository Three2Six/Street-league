// Top-down car icons for the live map. A driver's avatar is either an emoji (older choice, and the
// founder-only ghost and snail) or a car stored as "car:<type>:<paint>", e.g. "car:jdm:#1e5eff".
// Every car is drawn pointing up (north) and rotated on the map to the way the driver is heading.

export const CAR_TYPES = [
  { id: 'sports', label: 'Sports car' },
  { id: 'muscle', label: 'Muscle car' },
  { id: 'jdm', label: 'JDM' },
  { id: 'truck', label: 'Truck' },
  { id: 'suv', label: 'SUV' },
  { id: 'moto', label: 'Motorcycle' },
];

// Keep in step with server/src/avatars.js — the server only accepts these paints.
export const PAINTS = [
  { hex: '#e10600', label: 'Red' },
  { hex: '#1e5eff', label: 'Blue' },
  { hex: '#f5f5f5', label: 'White' },
  { hex: '#1a1a1a', label: 'Black' },
  { hex: '#9aa0a6', label: 'Silver' },
  { hex: '#ffcc00', label: 'Yellow' },
  { hex: '#ff6a00', label: 'Orange' },
  { hex: '#18a558', label: 'Green' },
  { hex: '#7b2ff7', label: 'Purple' },
  { hex: '#ff4fa3', label: 'Pink' },
];

const TYPE_IDS = new Set(CAR_TYPES.map((c) => c.id));
const PAINT_HEXES = new Set(PAINTS.map((p) => p.hex));

export function carAvatar(type, paint) {
  return `car:${type}:${paint}`;
}

export function parseAvatar(avatar) {
  const m = /^car:([a-z]+):(#[0-9a-f]{6})$/i.exec(avatar || '');
  if (m && TYPE_IDS.has(m[1]) && PAINT_HEXES.has(m[2].toLowerCase())) {
    return { kind: 'car', type: m[1], paint: m[2].toLowerCase() };
  }
  return { kind: 'emoji', value: avatar || '🚗' };
}

const GLASS = '#1b2430';
const TIRE = '#111';
const LIGHT = '#fff7c2';
const TAIL = '#ff2a2a';

function wheels(xL, xR, ys, w = 5, h = 10) {
  return ys
    .map((y) => `<rect x="${xL}" y="${y}" width="${w}" height="${h}" rx="1.5" fill="${TIRE}"/><rect x="${xR}" y="${y}" width="${w}" height="${h}" rx="1.5" fill="${TIRE}"/>`)
    .join('');
}

// Returns an SVG string 40 wide x 64 tall, front of the vehicle at the top.
export function carSvg(type, paint) {
  const outline = paint === '#1a1a1a' ? '#555' : 'rgba(0,0,0,0.55)';
  let body = '';
  switch (type) {
    case 'muscle':
      body = `${wheels(4, 31, [12, 44])}
        <rect x="7" y="4" width="26" height="57" rx="6" fill="${paint}" stroke="${outline}" stroke-width="1.5"/>
        <rect x="17" y="5" width="2.5" height="55" fill="#fff" opacity="0.85"/><rect x="20.5" y="5" width="2.5" height="55" fill="#fff" opacity="0.85"/>
        <rect x="10" y="22" width="20" height="8" rx="2" fill="${GLASS}"/>
        <rect x="11" y="44" width="18" height="6" rx="2" fill="${GLASS}"/>
        <rect x="9" y="5" width="5" height="3" rx="1" fill="${LIGHT}"/><rect x="26" y="5" width="5" height="3" rx="1" fill="${LIGHT}"/>
        <rect x="9" y="57" width="6" height="2.5" fill="${TAIL}"/><rect x="25" y="57" width="6" height="2.5" fill="${TAIL}"/>`;
      break;
    case 'jdm':
      body = `${wheels(4, 31, [12, 42])}
        <path d="M12 4 Q20 1 28 4 L33 14 L33 56 Q20 60 7 56 L7 14 Z" fill="${paint}" stroke="${outline}" stroke-width="1.5"/>
        <path d="M11 20 Q20 16 29 20 L28 28 L12 28 Z" fill="${GLASS}"/>
        <rect x="12" y="44" width="16" height="6" rx="2" fill="${GLASS}"/>
        <rect x="4" y="57" width="32" height="4" rx="1.5" fill="${TIRE}"/>
        <rect x="9" y="6" width="5" height="2.5" rx="1" fill="${LIGHT}"/><rect x="26" y="6" width="5" height="2.5" rx="1" fill="${LIGHT}"/>`;
      break;
    case 'truck':
      body = `${wheels(4, 31, [10, 44])}
        <rect x="6" y="3" width="28" height="24" rx="5" fill="${paint}" stroke="${outline}" stroke-width="1.5"/>
        <rect x="9" y="12" width="22" height="7" rx="2" fill="${GLASS}"/>
        <rect x="6" y="28" width="28" height="33" rx="3" fill="${paint}" stroke="${outline}" stroke-width="1.5"/>
        <rect x="10" y="31" width="20" height="27" rx="2" fill="rgba(0,0,0,0.35)"/>
        <rect x="8" y="4" width="6" height="3" rx="1" fill="${LIGHT}"/><rect x="26" y="4" width="6" height="3" rx="1" fill="${LIGHT}"/>`;
      break;
    case 'suv':
      body = `${wheels(4, 31, [11, 45])}
        <rect x="6" y="3" width="28" height="58" rx="6" fill="${paint}" stroke="${outline}" stroke-width="1.5"/>
        <rect x="9" y="14" width="22" height="8" rx="2" fill="${GLASS}"/>
        <rect x="10" y="25" width="2" height="26" fill="#333"/><rect x="28" y="25" width="2" height="26" fill="#333"/>
        <rect x="10" y="52" width="20" height="5" rx="2" fill="${GLASS}"/>
        <rect x="8" y="4" width="6" height="3" rx="1" fill="${LIGHT}"/><rect x="26" y="4" width="6" height="3" rx="1" fill="${LIGHT}"/>`;
      break;
    case 'moto':
      body = `<rect x="17" y="2" width="6" height="12" rx="3" fill="${TIRE}"/><rect x="17" y="50" width="6" height="12" rx="3" fill="${TIRE}"/>
        <rect x="10" y="14" width="20" height="3" rx="1.5" fill="#333"/>
        <path d="M15 14 Q20 10 25 14 L25 48 Q20 52 15 48 Z" fill="${paint}" stroke="${outline}" stroke-width="1.5"/>
        <circle cx="20" cy="30" r="5" fill="${GLASS}"/>
        <rect x="18" y="5" width="4" height="2.5" rx="1" fill="${LIGHT}"/>`;
      break;
    case 'sports':
    default:
      body = `${wheels(3, 32, [12, 42])}
        <path d="M14 3 Q20 1 26 3 Q34 8 34 18 L34 52 Q34 61 20 62 Q6 61 6 52 L6 18 Q6 8 14 3 Z" fill="${paint}" stroke="${outline}" stroke-width="1.5"/>
        <path d="M11 22 Q20 17 29 22 L28 32 L12 32 Z" fill="${GLASS}"/>
        <rect x="12" y="44" width="16" height="6" rx="3" fill="${GLASS}"/>
        <path d="M9 9 L14 6 L14 9 Z" fill="${LIGHT}"/><path d="M31 9 L26 6 L26 9 Z" fill="${LIGHT}"/>
        <rect x="9" y="57" width="6" height="2" fill="${TAIL}"/><rect x="25" y="57" width="6" height="2" fill="${TAIL}"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 64" width="28" height="45">${body}</svg>`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// HTML for a map marker: the vehicle turned to the driver's heading, with their nickname under it.
export function markerHtml(avatar, heading, nickname) {
  const a = parseAvatar(avatar);
  const angle = Number.isFinite(heading) ? Math.round(heading) : 0;
  const vehicle =
    a.kind === 'car'
      ? `<div class="car-rotor" style="transform: rotate(${angle}deg)">${carSvg(a.type, a.paint)}</div>`
      : `<div class="car-emoji">${escapeHtml(a.value)}</div>`;
  const label = nickname ? `<div class="car-label">${escapeHtml(nickname)}</div>` : '';
  return `<div class="car-marker">${vehicle}${label}</div>`;
}
