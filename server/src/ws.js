import { WebSocketServer } from 'ws';
import { verifyToken } from './middleware/auth.js';
import { pool } from './db.js';
import { hasActiveAccess } from './access.js';
import { distanceMeters } from './utils/geo.js';

// Push-to-talk: short voice clips relayed live to nearby drivers or a cruise group. Clips are
// passed straight through and never saved, so they don't touch the database's storage.
const PTT_RADIUS_METERS = 10 * 1609.344; // 10 miles
const PTT_MAX_BASE64 = 600_000; // ~450 KB, far more than 15 s of compressed voice
const PTT_MIN_GAP_MS = 3_000;
const PTT_MIME = /^audio\/(webm|mp4|ogg|mpeg|aac|x-m4a)(;\s*codecs=[a-z0-9.]+)?$/i;
const lastPttAt = new Map(); // userId -> ms

// userId -> Set<WebSocket>
const clients = new Map();

export function initWs(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', async (ws, req) => {
    const url = new URL(req.url, 'http://localhost');
    const token = url.searchParams.get('token');
    let payload;
    try {
      payload = verifyToken(token);
    } catch {
      ws.close(4001, 'Invalid token');
      return;
    }

    const userId = payload.sub;
    const nickname = payload.nickname;

    const { rows: accessRows } = await pool.query('SELECT paid_at, trial_ends_at FROM users WHERE id = $1', [userId]);
    if (!accessRows[0] || !hasActiveAccess(accessRows[0])) {
      ws.close(4002, 'Trial expired');
      return;
    }

    if (!clients.has(userId)) clients.set(userId, new Set());
    clients.get(userId).add(ws);

    // Snapshot of everyone currently online so a new client can render the map immediately.
    const { rows } = await pool.query(
      `SELECT ll.user_id AS id, u.nickname, u.avatar, ll.lat, ll.lng, ll.heading, ll.speed_mps, ll.updated_at
       FROM live_locations ll JOIN users u ON u.id = ll.user_id
       WHERE u.visible`
    );
    send(ws, 'presence:snapshot', rows);

    ws.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      if (msg.type === 'location') {
        const lat = Number(msg.lat);
        const lng = Number(msg.lng);
        const heading = msg.heading == null ? null : Number(msg.heading);
        const speedMps = msg.speed == null ? null : Number(msg.speed);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

        // Off the grid: don't track or broadcast position while the user has visibility off.
        // Fetched fresh (not from the JWT) so a mid-session avatar change shows up immediately.
        const { rows: urows } = await pool.query('SELECT visible, avatar FROM users WHERE id = $1', [userId]);
        if (!urows[0]?.visible) return;

        await pool.query(
          `INSERT INTO live_locations (user_id, lat, lng, heading, speed_mps, updated_at)
           VALUES ($1, $2, $3, $4, $5, now())
           ON CONFLICT (user_id) DO UPDATE SET lat = $2, lng = $3, heading = $4, speed_mps = $5, updated_at = now()`,
          [userId, lat, lng, heading, Number.isFinite(speedMps) ? speedMps : null]
        );
        broadcast('presence:update', {
          id: userId,
          nickname,
          avatar: urows[0].avatar,
          lat,
          lng,
          heading,
          speed_mps: Number.isFinite(speedMps) ? speedMps : null,
          updated_at: new Date().toISOString(),
        });
      }

      if (msg.type === 'ptt') {
        const audio = typeof msg.audio === 'string' ? msg.audio : '';
        const mime = typeof msg.mime === 'string' ? msg.mime : '';
        if (!audio || audio.length > PTT_MAX_BASE64 || !/^[A-Za-z0-9+/=]+$/.test(audio) || !PTT_MIME.test(mime)) return;
        const now = Date.now();
        if (now - (lastPttAt.get(userId) || 0) < PTT_MIN_GAP_MS) return;
        lastPttAt.set(userId, now);

        let recipientIds = [];
        let target = 'nearby';
        let cruiseName = null;
        if (msg.target === 'cruise' && Number.isInteger(Number(msg.cruiseId))) {
          const cruiseId = Number(msg.cruiseId);
          const { rows: c } = await pool.query(
            `SELECT c.name, c.creator_id,
                    EXISTS(SELECT 1 FROM cruise_rsvps r WHERE r.cruise_id = c.id AND r.user_id = $2) AS going
             FROM cruises c WHERE c.id = $1`,
            [cruiseId, userId]
          );
          if (!c[0] || !(c[0].going || c[0].creator_id === userId)) return; // only the cruise's own crew
          const { rows: crew } = await pool.query('SELECT user_id FROM cruise_rsvps WHERE cruise_id = $1', [cruiseId]);
          recipientIds = [...new Set([...crew.map((r) => r.user_id), c[0].creator_id].filter(Boolean))];
          target = 'cruise';
          cruiseName = c[0].name;
        } else {
          const { rows: me } = await pool.query('SELECT lat, lng FROM live_locations WHERE user_id = $1', [userId]);
          if (!me[0]) return; // need a position to know who's nearby
          const { rows: nearby } = await pool.query(
            `SELECT ll.user_id AS id, ll.lat, ll.lng FROM live_locations ll JOIN users u ON u.id = ll.user_id
             WHERE u.visible AND ll.user_id != $1`,
            [userId]
          );
          recipientIds = nearby.filter((u) => distanceMeters(me[0].lat, me[0].lng, u.lat, u.lng) <= PTT_RADIUS_METERS).map((u) => u.id);
        }
        recipientIds = recipientIds.filter((id) => id !== userId);
        broadcastTo(recipientIds, 'ptt:clip', { from: userId, nickname, audio, mime, target, cruiseName });
        send(ws, 'ptt:sent', { target, heardBy: recipientIds.length });
        return;
      }

      if (msg.type === 'chat') {
        const channel = typeof msg.channel === 'string' && msg.channel ? msg.channel.slice(0, 64) : 'global';
        const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, 500) : '';
        if (!text) return;
        const { rows } = await pool.query(
          `INSERT INTO messages (sender_id, channel, text) VALUES ($1, $2, $3)
           RETURNING id, channel, text, created_at`,
          [userId, channel, text]
        );
        broadcast('chat:message', { ...rows[0], sender_id: userId, nickname });
      }
    });

    ws.on('close', async () => {
      const set = clients.get(userId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          clients.delete(userId);
          await pool.query('DELETE FROM live_locations WHERE user_id = $1', [userId]);
          broadcast('presence:leave', { id: userId });
        }
      }
    });
  });

  return wss;
}

function send(ws, type, payload) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type, payload }));
}

// True while at least one user has the app open. Background jobs check this so the database
// can go to sleep when nobody is using the app (the free Neon plan only allows so many awake
// hours a month).
export function hasOnlineUsers() {
  return clients.size > 0;
}

export function isUserOnline(userId) {
  return clients.has(userId);
}

export function broadcast(type, payload) {
  for (const set of clients.values()) {
    for (const ws of set) send(ws, type, payload);
  }
}

// Deliver only to specific users — e.g. an SOS alert should reach drivers within its radius,
// not everyone logged in everywhere.
export function broadcastTo(userIds, type, payload) {
  for (const userId of userIds) {
    const set = clients.get(userId);
    if (!set) continue;
    for (const ws of set) send(ws, type, payload);
  }
}
