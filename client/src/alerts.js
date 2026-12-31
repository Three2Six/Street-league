// Driving alerts: short sounds, spoken warnings and vibration.
//
// Phones (iPhone especially) only allow sound after the driver has tapped the screen once, so
// unlockAudio() is called from a tap (the "Alerts" button, or the first tap anywhere on the map).
// Everything here fails quietly: an alert that can't play must never break the map.

let ctx = null;

export function unlockAudio() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!ctx) ctx = new AudioCtx();
    if (ctx.state === 'suspended') ctx.resume();
    // iOS also needs one (silent) utterance from a tap before speech works later.
    if (window.speechSynthesis) {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      window.speechSynthesis.speak(u);
    }
  } catch {
    // ignore
  }
}

function tone(freq, startAt, duration, volume = 0.25, type = 'sine') {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, startAt);
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(volume, startAt + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + duration + 0.05);
}

// Two quick rising beeps for a road report ahead.
export function warningChime() {
  try {
    if (!ctx) return;
    const t = ctx.currentTime;
    tone(880, t, 0.15);
    tone(1175, t + 0.18, 0.2);
  } catch {
    // ignore
  }
}

// A siren-style alarm for an SOS: about 3 seconds of alternating high/low tones.
export function sosAlarm() {
  try {
    if (!ctx) return;
    const t = ctx.currentTime;
    for (let i = 0; i < 8; i++) {
      tone(i % 2 === 0 ? 960 : 640, t + i * 0.38, 0.34, 0.35, 'square');
    }
  } catch {
    // ignore
  }
}

// Short two-tone radio chirp for push-to-talk.
export function radioChirp() {
  try {
    if (!ctx) return;
    const t = ctx.currentTime;
    tone(1400, t, 0.06, 0.2, 'square');
    tone(1000, t + 0.07, 0.08, 0.2, 'square');
  } catch {
    // ignore
  }
}

export function speak(text) {
  try {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1;
    u.volume = 1;
    window.speechSynthesis.speak(u);
  } catch {
    // ignore
  }
}

export function vibrate(pattern) {
  try {
    if (navigator.vibrate) navigator.vibrate(pattern);
  } catch {
    // ignore (iPhone browsers don't vibrate from web pages)
  }
}

// Compass bearing in degrees (0 = north) from point 1 to point 2.
export function bearingDegrees(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

// True when a point is roughly in front of the driver (within 75° either side of their heading).
// With no heading (standing still, or GPS doesn't give one) everything nearby counts as ahead.
export function isAhead(heading, bearing) {
  if (heading == null || !Number.isFinite(heading)) return true;
  const diff = Math.abs(((bearing - heading + 540) % 360) - 180);
  return diff <= 75;
}

// Directions link that opens Google Maps (app or website) on any phone.
export function directionsUrl(lat, lng) {
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
}
