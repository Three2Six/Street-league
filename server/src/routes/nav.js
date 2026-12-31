import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireActive as requireAuth } from '../middleware/auth.js';

// Co-driver mode: routes and address search come from OpenRouteService (free Standard plan:
// about 2,000 routes and 1,000 searches a day for the whole app). The key lives only in the
// server's ORS_API_KEY setting on Render, never in the app people download.
const router = Router();
const ORS = 'https://api.openrouteservice.org';

// Keep one driver from using up the shared daily allowance.
const navLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 40, standardHeaders: true, legacyHeaders: false });

function keyOrFail(res) {
  const key = process.env.ORS_API_KEY;
  if (!key) {
    res.status(503).json({ error: "Co-driver mode isn't switched on yet (the route service key hasn't been added)." });
    return null;
  }
  return key;
}

function isLatLng(p) {
  return Array.isArray(p) && p.length === 2 && p.every((n) => Number.isFinite(Number(n)));
}

// POST /api/nav/route { from: [lat, lng], to: [lat, lng] }
router.post('/route', requireAuth, navLimiter, async (req, res) => {
  const key = keyOrFail(res);
  if (!key) return;
  const { from, to } = req.body || {};
  if (!isLatLng(from) || !isLatLng(to)) return res.status(400).json({ error: 'from and to must be [lat, lng]' });

  try {
    const r = await fetch(`${ORS}/v2/directions/driving-car/geojson`, {
      method: 'POST',
      headers: { Authorization: key, 'Content-Type': 'application/json', Accept: 'application/geo+json' },
      body: JSON.stringify({
        coordinates: [
          [Number(from[1]), Number(from[0])],
          [Number(to[1]), Number(to[0])],
        ],
        instructions: true,
        units: 'm',
      }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.error('Route service error', r.status, data?.error?.message || data?.error);
      const msg = r.status === 429 ? 'The route service is busy (daily limit reached). Try again later.' : "Couldn't find a route there.";
      return res.status(502).json({ error: msg });
    }
    const feature = data.features?.[0];
    if (!feature) return res.status(502).json({ error: "Couldn't find a route there." });

    const coordinates = feature.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    const steps = (feature.properties.segments || []).flatMap((seg) =>
      (seg.steps || []).map((s) => ({
        type: s.type,
        instruction: s.instruction,
        name: s.name,
        exit_number: s.exit_number,
        distance: s.distance,
        way_points: s.way_points,
      }))
    );
    res.json({
      coordinates,
      steps,
      distance: feature.properties.summary?.distance ?? null,
      duration: feature.properties.summary?.duration ?? null,
    });
  } catch (err) {
    console.error('Route request failed', err.message);
    res.status(502).json({ error: "Couldn't reach the route service. Try again in a minute." });
  }
});

// GET /api/nav/search?q=...&lat=..&lng=..  (lat/lng optional: prefer places near the driver)
router.get('/search', requireAuth, navLimiter, async (req, res) => {
  const key = keyOrFail(res);
  if (!key) return;
  const q = String(req.query.q || '').trim().slice(0, 200);
  if (!q) return res.json({ results: [] });

  const params = new URLSearchParams({ api_key: key, text: q, size: '5' });
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    params.set('focus.point.lat', String(lat));
    params.set('focus.point.lon', String(lng));
  }
  try {
    const r = await fetch(`${ORS}/geocode/search?${params}`);
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      console.error('Search service error', r.status);
      return res.status(502).json({ error: "Couldn't search for that place right now." });
    }
    const results = (data.features || []).map((f) => ({
      label: f.properties?.label,
      lat: f.geometry.coordinates[1],
      lng: f.geometry.coordinates[0],
    }));
    res.json({ results });
  } catch (err) {
    console.error('Search request failed', err.message);
    res.status(502).json({ error: "Couldn't reach the search service. Try again in a minute." });
  }
});

export default router;
