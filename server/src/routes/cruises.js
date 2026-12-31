import { Router } from 'express';
import { pool } from '../db.js';
import { requireActive as requireAuth } from '../middleware/auth.js';
import { broadcast } from '../ws.js';

const router = Router();
const MAX_ROUTE_POINTS = 50;

// Meets are RSVP-only: the meet spot, parking info, details and route are only sent to the host
// and to drivers who RSVP'd. This happens server-side, so the details never reach anyone else's
// phone at all. Everyone can still see the name, time, host and how many are going.
function shapeCruise(row, userId) {
  const revealed = row.creator_id === userId || Boolean(row.my_rsvp);
  const { meet_lat, meet_lng, route, parking, description, ...rest } = row;
  return {
    ...rest,
    revealed,
    meet_lat: revealed ? meet_lat : null,
    meet_lng: revealed ? meet_lng : null,
    route: revealed ? route : null,
    parking: revealed ? parking : null,
    description: revealed ? description : null,
  };
}

function validateRoute(route) {
  if (route == null) return null;
  if (!Array.isArray(route) || route.length > MAX_ROUTE_POINTS) return undefined; // undefined = invalid
  const cleaned = [];
  for (const p of route) {
    const lat = Number(p?.lat);
    const lng = Number(p?.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return undefined;
    cleaned.push({ lat, lng });
  }
  return cleaned;
}

router.get('/', requireAuth, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT c.id, c.creator_id, u.nickname AS creator_nickname, c.name, c.description,
            c.meet_lat, c.meet_lng, c.route, c.parking, c.starts_at, c.status, c.created_at,
            (SELECT count(*) FROM cruise_rsvps r WHERE r.cruise_id = c.id) AS rsvp_count,
            EXISTS(SELECT 1 FROM cruise_rsvps r WHERE r.cruise_id = c.id AND r.user_id = $1) AS my_rsvp
     FROM cruises c LEFT JOIN users u ON u.id = c.creator_id
     WHERE c.status = 'scheduled' AND c.starts_at > now() - interval '3 hours'
     ORDER BY c.starts_at ASC`,
    [req.userId]
  );
  res.json({ cruises: rows.map((r) => shapeCruise(r, req.userId)) });
});

router.get('/:id', requireAuth, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT c.id, c.creator_id, u.nickname AS creator_nickname, c.name, c.description,
            c.meet_lat, c.meet_lng, c.route, c.parking, c.starts_at, c.status, c.created_at,
            (SELECT count(*) FROM cruise_rsvps r WHERE r.cruise_id = c.id) AS rsvp_count,
            EXISTS(SELECT 1 FROM cruise_rsvps r WHERE r.cruise_id = c.id AND r.user_id = $2) AS my_rsvp
     FROM cruises c LEFT JOIN users u ON u.id = c.creator_id WHERE c.id = $1`,
    [Number(req.params.id), req.userId]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Meet not found' });
  res.json({ cruise: shapeCruise(rows[0], req.userId) });
});

router.post('/', requireAuth, async (req, res) => {
  const { name, description, parking, meet_lat, meet_lng, starts_at, route } = req.body || {};
  if (!name || typeof name !== 'string') return res.status(400).json({ error: 'name is required' });
  const lat = Number(meet_lat);
  const lng = Number(meet_lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ error: 'meet_lat and meet_lng are required numbers' });
  }
  const startsAtDate = new Date(starts_at);
  if (Number.isNaN(startsAtDate.getTime()) || startsAtDate.getTime() <= Date.now()) {
    return res.status(400).json({ error: 'starts_at must be a valid future date/time' });
  }
  const cleanedRoute = validateRoute(route);
  if (cleanedRoute === undefined) {
    return res.status(400).json({ error: `route must be an array of at most ${MAX_ROUTE_POINTS} {lat, lng} points` });
  }

  const { rows } = await pool.query(
    `INSERT INTO cruises (creator_id, name, description, meet_lat, meet_lng, route, starts_at, parking)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, creator_id, name, description, meet_lat, meet_lng, route, parking, starts_at, status, created_at`,
    [
      req.userId,
      String(name).slice(0, 80),
      description ? String(description).slice(0, 500) : null,
      lat,
      lng,
      cleanedRoute ? JSON.stringify(cleanedRoute) : null,
      startsAtDate,
      parking ? String(parking).slice(0, 300) : null,
    ]
  );
  const cruise = { ...rows[0], creator_nickname: req.nickname, rsvp_count: 0, my_rsvp: false };
  broadcast('cruise:new', { id: cruise.id });
  res.status(201).json({ cruise: shapeCruise(cruise, req.userId) });
});

router.post('/:id/rsvp', requireAuth, async (req, res) => {
  const cruiseId = Number(req.params.id);
  const going = Boolean(req.body?.going);
  const { rows } = await pool.query(`SELECT status FROM cruises WHERE id = $1`, [cruiseId]);
  if (!rows[0]) return res.status(404).json({ error: 'Meet not found' });
  if (rows[0].status !== 'scheduled') return res.status(409).json({ error: 'This meet is no longer scheduled' });

  if (going) {
    await pool.query(
      `INSERT INTO cruise_rsvps (cruise_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [cruiseId, req.userId]
    );
  } else {
    await pool.query(`DELETE FROM cruise_rsvps WHERE cruise_id = $1 AND user_id = $2`, [cruiseId, req.userId]);
  }

  broadcast('cruise:update', { id: cruiseId });
  res.json({ ok: true, going });
});

export default router;
