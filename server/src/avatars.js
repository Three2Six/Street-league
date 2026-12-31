export const STANDARD_AVATARS = ['🚗', '🚙', '🏎️', '🛻', '🏍️', '🚘', '🚕', '🚐'];

// Only selectable by users.founder === true — anyone who signed up while the beta was open.
export const FOUNDER_AVATARS = ['👻', '🐌'];

export const ALL_AVATARS = [...STANDARD_AVATARS, ...FOUNDER_AVATARS];

// Top-down car avatars, stored as "car:<type>:<paint>". Keep in step with client/src/carIcons.js.
export const CAR_TYPES = ['sports', 'muscle', 'jdm', 'truck', 'suv', 'moto'];
export const PAINTS = ['#e10600', '#1e5eff', '#f5f5f5', '#1a1a1a', '#9aa0a6', '#ffcc00', '#ff6a00', '#18a558', '#7b2ff7', '#ff4fa3'];

export function isValidAvatar(avatar) {
  if (ALL_AVATARS.includes(avatar)) return true;
  const m = /^car:([a-z]+):(#[0-9a-f]{6})$/.exec(avatar || '');
  return Boolean(m && CAR_TYPES.includes(m[1]) && PAINTS.includes(m[2]));
}
