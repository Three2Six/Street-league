import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { speak } from '../alerts.js';
import { buildRoute, distMeters, nearestIndex, sayDistance } from '../codriver.js';

const NOW_CALL_METERS = 45; // "Right hard" right at the turn
const CHAIN_METERS = 120; // two turns this close are called together: "Right hard into left light"
const OFF_ROUTE_METERS = 60;
const REROUTE_GAP_MS = 20_000;

// How early the first call comes: at least ~500 ft, or about 8 seconds ahead at speed.
function earlyCallMeters(speedMps) {
  return Math.max(160, (speedMps || 0) * 8);
}

export function useCoDriver({ position, speedMps, voiceOnRef }) {
  const [route, setRoute] = useState(null); // { coords, cum, maneuvers }
  const [destination, setDestination] = useState(null); // [lat, lng]
  const [nextCall, setNextCall] = useState(null); // { text, meters }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const progressRef = useRef(0); // nearest route point index
  const saidEarlyRef = useRef(new Set());
  const saidNowRef = useRef(new Set());
  const offCountRef = useRef(0);
  const lastRerouteRef = useRef(0);
  const positionRef = useRef(position);
  positionRef.current = position;

  const say = useCallback(
    (text) => {
      if (voiceOnRef.current) speak(text);
    },
    [voiceOnRef]
  );

  const fetchRoute = useCallback(async (from, to) => {
    const data = await api('/nav/route', { method: 'POST', body: { from, to } });
    if (!data.coordinates?.length) throw new Error("Couldn't find a route there.");
    progressRef.current = 0;
    saidEarlyRef.current = new Set();
    saidNowRef.current = new Set();
    offCountRef.current = 0;
    return buildRoute(data.coordinates, data.steps || []);
  }, []);

  const start = useCallback(
    async (to) => {
      const from = positionRef.current;
      if (!from) {
        setError('We need your position first: turn on location or set it on the map.');
        return false;
      }
      setLoading(true);
      setError('');
      try {
        const r = await fetchRoute(from, to);
        setRoute(r);
        setDestination(to);
        const first = r.maneuvers[0];
        say(first ? `Co-driver on. First call, ${first.text.toLowerCase()}.` : 'Co-driver on.');
        return true;
      } catch (err) {
        setError(err.message);
        return false;
      } finally {
        setLoading(false);
      }
    },
    [fetchRoute, say]
  );

  const stop = useCallback(() => {
    setRoute(null);
    setDestination(null);
    setNextCall(null);
    setError('');
  }, []);

  const search = useCallback(async (q) => {
    const pos = positionRef.current;
    const params = new URLSearchParams({ q });
    if (pos) {
      params.set('lat', String(pos[0]));
      params.set('lng', String(pos[1]));
    }
    const { results } = await api(`/nav/search?${params}`);
    return results || [];
  }, []);

  // Follow the driver along the route and make the calls.
  useEffect(() => {
    if (!route || !position) return;
    const { coords, cum, maneuvers } = route;

    const { idx, meters: offBy } = nearestIndex(coords, position, progressRef.current);

    // Off the route? After two readings in a row, ask for a new route (not too often).
    if (offBy > OFF_ROUTE_METERS) {
      offCountRef.current += 1;
      const now = Date.now();
      if (offCountRef.current >= 2 && now - lastRerouteRef.current > REROUTE_GAP_MS && destination) {
        lastRerouteRef.current = now;
        say('Rerouting.');
        fetchRoute(position, destination)
          .then(setRoute)
          .catch((err) => setError(err.message));
      }
      return;
    }
    offCountRef.current = 0;
    progressRef.current = Math.max(progressRef.current, idx);

    const along = cum[progressRef.current] + 0; // meters driven along the route
    const i = maneuvers.findIndex((m) => cum[m.idx] > along - 5 && !saidNowRef.current.has(m.idx));
    if (i === -1) {
      setNextCall(null);
      return;
    }
    const m = maneuvers[i];
    const remaining = Math.max(0, cum[m.idx] - along);
    setNextCall({ text: m.text, meters: remaining });

    const next = maneuvers[i + 1];
    const chain = next && cum[next.idx] - cum[m.idx] <= CHAIN_METERS ? ` into ${next.text.toLowerCase()}` : '';

    if (remaining <= NOW_CALL_METERS) {
      saidNowRef.current.add(m.idx);
      saidEarlyRef.current.add(m.idx);
      if (m.text === 'Finish') {
        say('Finish. You have arrived.');
        setTimeout(stop, 4000);
      } else {
        say(`${m.text}${chain}.`);
        if (chain) saidEarlyRef.current.add(next.idx); // already heard about it
      }
      return;
    }

    if (remaining <= earlyCallMeters(speedMps) && !saidEarlyRef.current.has(m.idx)) {
      saidEarlyRef.current.add(m.idx);
      say(`${sayDistance(remaining)}, ${m.text.toLowerCase()}${chain}.`);
    }
  }, [route, position, speedMps, destination, fetchRoute, say, stop]);

  // Distance left to the finish, for the screen.
  const metersLeft =
    route && position ? Math.max(0, route.cum[route.cum.length - 1] - route.cum[progressRef.current]) : null;

  return {
    active: Boolean(route),
    route,
    destination,
    nextCall,
    metersLeft,
    loading,
    error,
    setError,
    start,
    stop,
    search,
    distMeters,
  };
}
