import { useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import { api } from '../api.js';
import { useWs } from '../context/WsContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useLocation } from '../context/LocationContext.jsx';
import { DEVICES, isBluetoothSupported } from '../telemetry/devices.js';
import { distanceMiles, mpsToMph } from '../geo.js';
import PageBackground from '../components/PageBackground.jsx';
import { LeaveNoteModal, NotesInbox } from '../components/CarNotes.jsx';
import { useCoDriver } from '../hooks/useCoDriver.js';
import { showDistance } from '../codriver.js';
import { bearingDegrees, directionsUrl, isAhead, sosAlarm, speak, unlockAudio, vibrate, warningChime } from '../alerts.js';

const DEFAULT_CENTER = [30.2672, -97.7431]; // Austin, TX — used until we know where the user is
const REPORT_TYPES = [
  { type: 'cop', emoji: '🚓', label: 'Police' },
  { type: 'construction', emoji: '🚧', label: 'Construction' },
  { type: 'debris', emoji: '⚠️', label: 'Debris' },
  { type: 'crash', emoji: '💥', label: 'Crash' },
];
const REPORT_EMOJI = Object.fromEntries(REPORT_TYPES.map((r) => [r.type, r.emoji]));
const REPORT_LABEL = Object.fromEntries(REPORT_TYPES.map((r) => [r.type, r.label]));

const WARN_MILES = 0.5; // heads-up distance for a report ahead
const PASSING_MILES = 0.1; // about 500 ft: close enough to ask "still there?"
const ALERTS_KEY = 'psl-alerts-on';

function divIcon(html, className) {
  return L.divIcon({ html, className, iconSize: [32, 32], iconAnchor: [16, 16] });
}

function RecenterOnce({ position }) {
  const map = useMap();
  const done = useRef(false);
  useEffect(() => {
    if (position && !done.current) {
      map.setView(position, 14);
      done.current = true;
    }
  }, [position, map]);
  return null;
}

function ClickToSetLocation({ enabled, onPick }) {
  useMapEvents({
    click(e) {
      if (enabled) onPick(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

function FlyTo({ target }) {
  const map = useMap();
  useEffect(() => {
    if (target) map.flyTo(target, 15);
  }, [target, map]);
  return null;
}

export default function MapPage() {
  const { user } = useAuth();
  const { connected, subscribe } = useWs();
  const { position: myPosition, heading, speedMps, manualMode, setManualMode, manualSetPosition, geoError } = useLocation();
  const [others, setOthers] = useState({}); // id -> {id, nickname, lat, lng, heading, updated_at}
  const [reports, setReports] = useState({}); // id -> report
  const [pendingReportType, setPendingReportType] = useState(null);
  const [actionError, setActionError] = useState('');
  const [sosAlerts, setSosAlerts] = useState({}); // id -> alert
  const [sosModalOpen, setSosModalOpen] = useState(false);
  // Car notes: a driver whose car you tapped to leave a note, your mailbox, and its unread count.
  // New notes only update the count; nothing pops up or speaks, so it's safe while driving.
  const [noteFor, setNoteFor] = useState(null);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [unreadNotes, setUnreadNotes] = useState(0);
  const [sosMessage, setSosMessage] = useState('');
  const [sosSending, setSosSending] = useState(false);
  const [flyTarget, setFlyTarget] = useState(null);
  const [alertsOn, setAlertsOn] = useState(() => localStorage.getItem(ALERTS_KEY) !== 'off');
  const alertsOnRef = useRef(alertsOn);
  const [aheadWarning, setAheadWarning] = useState(null); // { report, miles }
  const [stillThere, setStillThere] = useState(null); // report being asked about
  const warnedRef = useRef(new Set()); // report ids already announced
  const askedRef = useRef(new Set()); // report ids already asked "still there?"
  const myPositionRef = useRef(myPosition);
  myPositionRef.current = myPosition;

  // Co-driver mode
  const codriver = useCoDriver({ position: myPosition, speedMps, voiceOnRef: alertsOnRef });
  const [codriverOpen, setCodriverOpen] = useState(false);
  const [pickingDestination, setPickingDestination] = useState(false);
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeResults, setPlaceResults] = useState([]);
  const [placeSearching, setPlaceSearching] = useState(false);

  const openCodriver = () => {
    unlockAudio();
    setPlaceQuery('');
    setPlaceResults([]);
    codriver.setError('');
    setCodriverOpen(true);
  };

  const searchPlaces = async (e) => {
    e?.preventDefault();
    if (!placeQuery.trim()) return;
    setPlaceSearching(true);
    codriver.setError('');
    try {
      setPlaceResults(await codriver.search(placeQuery.trim()));
    } catch (err) {
      codriver.setError(err.message);
    } finally {
      setPlaceSearching(false);
    }
  };

  const goTo = async (lat, lng) => {
    setPickingDestination(false);
    const ok = await codriver.start([lat, lng]);
    if (ok) setCodriverOpen(false);
    else setCodriverOpen(true);
  };

  useEffect(() => {
    alertsOnRef.current = alertsOn;
    localStorage.setItem(ALERTS_KEY, alertsOn ? 'on' : 'off');
  }, [alertsOn]);

  // Phones only allow sound after a tap, so unlock it on the first tap anywhere on this page.
  useEffect(() => {
    const onTap = () => unlockAudio();
    window.addEventListener('pointerdown', onTap, { once: true });
    return () => window.removeEventListener('pointerdown', onTap);
  }, []);

  const toggleAlerts = () => {
    unlockAudio();
    setAlertsOn((on) => {
      if (!on) speak('Alerts on');
      return !on;
    });
  };

  // Meets this driver RSVP'd to (or hosts). The server only sends the spot to those drivers.
  const [meets, setMeets] = useState([]);
  useEffect(() => {
    const loadMeets = () =>
      api('/cruises')
        .then(({ cruises }) => setMeets(cruises.filter((c) => c.revealed && c.meet_lat != null)))
        .catch(() => {});
    loadMeets();
    const unsubs = [subscribe('cruise:new', loadMeets), subscribe('cruise:update', loadMeets)];
    return () => unsubs.forEach((fn) => fn());
  }, [subscribe]);

  useEffect(() => {
    api('/notes/count')
      .then(({ unread }) => setUnreadNotes(unread))
      .catch(() => {});
    return subscribe('notes:count', ({ unread }) => setUnreadNotes(unread));
  }, [subscribe]);

  useEffect(() => {
    api('/reports')
      .then(({ reports }) => setReports(Object.fromEntries(reports.map((r) => [r.id, r]))))
      .catch(() => {});
    api('/sos')
      .then(({ alerts }) => setSosAlerts(Object.fromEntries(alerts.map((a) => [a.id, a]))))
      .catch(() => {});
  }, []);

  useEffect(() => {
    const unsubs = [
      subscribe('presence:snapshot', (list) => {
        setOthers(Object.fromEntries(list.filter((u) => u.id !== user.id).map((u) => [u.id, u])));
      }),
      subscribe('presence:update', (u) => {
        if (u.id === user.id) return;
        setOthers((prev) => ({ ...prev, [u.id]: u }));
      }),
      subscribe('presence:leave', ({ id }) => {
        setOthers((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }),
      subscribe('report:new', (r) => setReports((prev) => ({ ...prev, [r.id]: r }))),
      subscribe('report:confirmed', (r) => setReports((prev) => (prev[r.id] ? { ...prev, [r.id]: { ...prev[r.id], ...r } } : prev))),
      subscribe('report:removed', ({ id }) =>
        setReports((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        })
      ),
      subscribe('sos:new', (a) => {
        setSosAlerts((prev) => ({ ...prev, [a.id]: a }));
        if (a.user_id === user.id) return;
        vibrate([600, 200, 600, 200, 600]);
        if (alertsOnRef.current) {
          sosAlarm();
          const pos = myPositionRef.current;
          const miles = pos ? distanceMiles(pos[0], pos[1], a.lat, a.lng) : null;
          setTimeout(
            () => speak(`S O S. ${a.nickname} needs help${miles != null ? `, ${miles.toFixed(1)} miles away` : ''}.`),
            3200
          );
        }
      }),
      subscribe('sos:resolved', ({ id }) =>
        setSosAlerts((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        })
      ),
    ];
    return () => unsubs.forEach((fn) => fn());
  }, [subscribe, user.id]);

  const othersList = useMemo(() => Object.values(others), [others]);
  const reportsList = useMemo(() => Object.values(reports), [reports]);
  const speedMphRaw = mpsToMph(speedMps);
  const speedMph = speedMphRaw == null ? null : Math.round(speedMphRaw);
  const sosList = useMemo(() => Object.values(sosAlerts), [sosAlerts]);
  const mySos = useMemo(() => sosList.find((a) => a.user_id === user.id), [sosList, user.id]);
  const othersSos = useMemo(() => sosList.filter((a) => a.user_id !== user.id), [sosList, user.id]);

  // Heads-up warnings and "still there?" checks as the driver gets close to a report.
  useEffect(() => {
    if (!myPosition) return;
    const [lat, lng] = myPosition;
    for (const r of reportsList) {
      const miles = distanceMiles(lat, lng, r.lat, r.lng);
      const label = REPORT_LABEL[r.type] || 'Hazard';

      if (miles <= WARN_MILES && !warnedRef.current.has(r.id) && isAhead(heading, bearingDegrees(lat, lng, r.lat, r.lng))) {
        warnedRef.current.add(r.id);
        setAheadWarning({ report: r, miles });
        if (alertsOnRef.current) {
          warningChime();
          speak(miles < 0.2 ? `${label} reported just ahead.` : `${label} reported ahead, ${miles.toFixed(1)} miles.`);
        }
      }

      const mine = r.reported_by && r.reported_by === user.nickname;
      if (miles <= PASSING_MILES && !mine && !askedRef.current.has(r.id)) {
        askedRef.current.add(r.id);
        setStillThere(r);
      }
    }
  }, [myPosition, heading, reportsList, user.nickname]);

  // Warnings clear themselves so they don't cover the map.
  useEffect(() => {
    if (!aheadWarning) return undefined;
    const t = setTimeout(() => setAheadWarning(null), 10_000);
    return () => clearTimeout(t);
  }, [aheadWarning]);

  useEffect(() => {
    if (!stillThere) return undefined;
    const t = setTimeout(() => setStillThere(null), 25_000);
    return () => clearTimeout(t);
  }, [stillThere]);

  // Drop the banners if the report they're about disappears.
  useEffect(() => {
    if (aheadWarning && !reports[aheadWarning.report.id]) setAheadWarning(null);
    if (stillThere && !reports[stillThere.id]) setStillThere(null);
  }, [reports, aheadWarning, stillThere]);

  const answerStillThere = async (yes) => {
    const r = stillThere;
    setStillThere(null);
    if (!r) return;
    try {
      await api(`/reports/${r.id}/${yes ? 'confirm' : 'gone'}`, { method: 'POST' });
    } catch {
      // Already answered, or the report just expired: nothing for the driver to do.
    }
  };

  const startReport = (type) => {
    if (!myPosition) {
      setActionError('We need your position first — click the map or enable location to drop a report.');
      return;
    }
    setPendingReportType(type);
  };

  const confirmReportHere = async () => {
    if (!pendingReportType || !myPosition) return;
    const description = window.prompt(`Add a note about this ${pendingReportType} (optional):`, '') || undefined;
    try {
      await api('/reports', { method: 'POST', body: { type: pendingReportType, lat: myPosition[0], lng: myPosition[1], description } });
    } catch (err) {
      setActionError(err.message);
    } finally {
      setPendingReportType(null);
    }
  };

  const confirmReport = async (id) => {
    try {
      await api(`/reports/${id}/confirm`, { method: 'POST' });
    } catch (err) {
      setActionError(err.message);
    }
  };

  const openSosModal = () => {
    if (!myPosition) {
      setActionError('We need your position first — click the map or enable location before sending an SOS.');
      return;
    }
    setSosMessage('');
    setSosModalOpen(true);
  };

  const sendSos = async () => {
    if (!myPosition) return;
    setSosSending(true);
    try {
      const { alert } = await api('/sos', {
        method: 'POST',
        body: { lat: myPosition[0], lng: myPosition[1], message: sosMessage.trim() || undefined },
      });
      setSosAlerts((prev) => ({ ...prev, [alert.id]: alert }));
      setSosModalOpen(false);
    } catch (err) {
      setActionError(err.message);
    } finally {
      setSosSending(false);
    }
  };

  const resolveSos = async () => {
    if (!mySos) return;
    try {
      await api(`/sos/${mySos.id}/resolve`, { method: 'POST' });
      setSosAlerts((prev) => {
        const next = { ...prev };
        delete next[mySos.id];
        return next;
      });
    } catch (err) {
      setActionError(err.message);
    }
  };

  return (
    <div className="map-page">
      <PageBackground image="/backgrounds/map-nav.png" dim="light" />
      <div className="banner-stack">
        {(geoError || actionError) && <div className="banner">{actionError || geoError}</div>}
        {codriver.active && (
          <div className="banner codriver-banner">
            <span className="codriver-call">
              🧭 {codriver.nextCall ? `${showDistance(codriver.nextCall.meters)} · ${codriver.nextCall.text}` : 'Follow the road'}
            </span>
            {codriver.metersLeft != null && <span className="muted">{showDistance(codriver.metersLeft)} to go</span>}
            <button className="secondary" onClick={codriver.stop}>Stop</button>
          </div>
        )}
        {pickingDestination && (
          <div className="banner warning">
            Tap the map where you want to go.{' '}
            <button className="secondary" onClick={() => setPickingDestination(false)}>Cancel</button>
          </div>
        )}
        {aheadWarning && (
          <div className="banner ahead-banner" onClick={() => setAheadWarning(null)}>
            {REPORT_EMOJI[aheadWarning.report.type] || '❗'} {REPORT_LABEL[aheadWarning.report.type] || 'Hazard'} reported ahead —{' '}
            {aheadWarning.miles < 0.2 ? 'just ahead' : `${aheadWarning.miles.toFixed(1)} mi`}
          </div>
        )}
        {stillThere && (
          <div className="banner still-there-banner">
            <span>
              Is the {REPORT_EMOJI[stillThere.type] || '❗'} {(REPORT_LABEL[stillThere.type] || 'hazard').toLowerCase()} still there?
            </span>
            <button onClick={() => answerStillThere(true)}>Yes</button>
            <button className="secondary" onClick={() => answerStillThere(false)}>No, it's gone</button>
          </div>
        )}
        {!connected && <div className="banner warning">Reconnecting to live updates…</div>}
        {!user.visible && <div className="banner warning">You're off the grid — nobody else can see you on the map.</div>}

        {othersSos.map((a) => {
          const miles = myPosition ? distanceMiles(myPosition[0], myPosition[1], a.lat, a.lng).toFixed(1) : null;
          return (
            <div key={a.id} className="banner sos-banner" onClick={() => setFlyTarget([a.lat, a.lng])}>
              <span>
                🆘 {a.nickname} needs help{miles ? ` — ${miles} mi away` : ''}{a.message ? `: "${a.message}"` : ''} (tap to view)
              </span>
              <a
                className="sos-directions-button"
                href={directionsUrl(a.lat, a.lng)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
              >
                Directions
              </a>
            </div>
          );
        })}
        {mySos && (
          <div className="banner sos-banner sos-banner-mine">
            🆘 Your SOS is active — drivers nearby were notified.
            <button className="sos-resolve-button" onClick={resolveSos}>I'm OK — resolve</button>
          </div>
        )}
      </div>

      <MapContainer center={myPosition || DEFAULT_CENTER} zoom={myPosition ? 14 : 11} className="map-container">
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <RecenterOnce position={myPosition} />
        <ClickToSetLocation enabled={manualMode && !pickingDestination} onPick={manualSetPosition} />
        <ClickToSetLocation enabled={pickingDestination} onPick={goTo} />
        {codriver.route && (
          <Polyline positions={codriver.route.coords} pathOptions={{ color: '#ff3b3b', weight: 6, opacity: 0.85 }} />
        )}
        {codriver.destination && (
          <Marker position={codriver.destination} icon={divIcon('🏁', 'marker-emoji')}>
            <Popup>Finish</Popup>
          </Marker>
        )}
        <FlyTo target={flyTarget} />

        {myPosition && (
          <Marker position={myPosition} icon={divIcon(user.avatar || '🚗', 'marker-emoji marker-self')}>
            <Popup>
              <div className="report-popup">
                <strong>You ({user.nickname})</strong>
                <button onClick={() => setInboxOpen(true)}>📬 Notes{unreadNotes > 0 ? ` (${unreadNotes})` : ''}</button>
              </div>
            </Popup>
          </Marker>
        )}

        {othersList.map((u) => (
          <Marker key={u.id} position={[u.lat, u.lng]} icon={divIcon(u.avatar || '🚙', 'marker-emoji')}>
            <Popup>
              <div className="report-popup">
                <strong>{u.nickname}</strong>
                <button onClick={() => setNoteFor({ id: u.id, nickname: u.nickname })}>📝 Leave a note</button>
              </div>
            </Popup>
          </Marker>
        ))}

        {reportsList.map((r) => (
          <Marker key={r.id} position={[r.lat, r.lng]} icon={divIcon(REPORT_EMOJI[r.type] || '❗', 'marker-emoji marker-report')}>
            <Popup>
              <div className="report-popup">
                <strong>{r.type}</strong>
                {r.reported_by && <div className="muted">reported by {r.reported_by}</div>}
                {r.description && <p>{r.description}</p>}
                <div className="muted">{r.confirms} confirmation{r.confirms === 1 ? '' : 's'}</div>
                <button onClick={() => confirmReport(r.id)}>Still there 👍</button>
              </div>
            </Popup>
          </Marker>
        ))}

        {meets.map((m) => (
          <Marker key={`meet-${m.id}`} position={[m.meet_lat, m.meet_lng]} icon={divIcon('📍', 'marker-emoji')}>
            <Popup>
              <div className="report-popup">
                <strong>{m.name}</strong>
                <div className="muted">{new Date(m.starts_at).toLocaleString()} · {m.rsvp_count} going</div>
                {m.parking && (
                  <p>
                    <strong>Parking:</strong> {m.parking}
                  </p>
                )}
                {m.description && <p>{m.description}</p>}
                <a className="sos-directions-button" href={directionsUrl(m.meet_lat, m.meet_lng)} target="_blank" rel="noopener noreferrer">
                  Directions
                </a>
              </div>
            </Popup>
          </Marker>
        ))}

        {sosList.map((a) => (
          <Marker key={a.id} position={[a.lat, a.lng]} icon={divIcon('🆘', 'marker-emoji marker-sos')}>
            <Popup>
              <div className="report-popup">
                <strong>{a.user_id === user.id ? 'Your SOS' : `${a.nickname} needs help`}</strong>
                {a.message && <p>{a.message}</p>}
                <div className="muted">sent {new Date(a.created_at).toLocaleTimeString()}</div>
                {a.user_id === user.id ? (
                  <button onClick={resolveSos}>I'm OK — resolve</button>
                ) : (
                  <a className="sos-directions-button" href={directionsUrl(a.lat, a.lng)} target="_blank" rel="noopener noreferrer">
                    Directions
                  </a>
                )}
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>

      <button className="sos-fab" onClick={openSosModal} title="Alert drivers within 10 miles that you need help">
        🆘 SOS
      </button>
      <button className="notes-fab" onClick={() => setInboxOpen(true)} title="Notes drivers left on your car">
        📬{unreadNotes > 0 ? ` ${unreadNotes}` : ''}
      </button>

      <div className="map-toolbar">
        <div className="toolbar-left">
          <button className={`toggle-button ${manualMode ? 'active' : ''}`} onClick={() => setManualMode((m) => !m)}>
            {manualMode ? 'Manual position: on (click map)' : 'Use GPS'}
          </button>
          <button
            className={`toggle-button ${codriver.active ? 'active' : ''}`}
            onClick={codriver.active ? codriver.stop : openCodriver}
            title="Rally-style turn-by-turn voice calls"
          >
            {codriver.active ? '🧭 Stop co-driver' : '🧭 Co-driver'}
          </button>
          <button className={`toggle-button ${alertsOn ? 'active' : ''}`} onClick={toggleAlerts} title="Sound and voice warnings">
            {alertsOn ? '🔊 Alerts on' : '🔇 Alerts off'}
          </button>
          {speedMph != null && <span className="speed-badge">{speedMph} mph</span>}
          <div className="device-buttons">
            {isBluetoothSupported() ? (
              DEVICES.map((d) => (
                <button key={d.id} disabled title="Coming soon — needs the device's official Bluetooth protocol spec">
                  🔌 Connect {d.label}
                </button>
              ))
            ) : (
              <span className="muted device-unsupported" title="Web Bluetooth isn't available in this browser (this is normal on iPhone/Safari)">
                Draggy/RaceBox: not supported in this browser
              </span>
            )}
          </div>
        </div>
        <div className="report-buttons">
          {REPORT_TYPES.map((r) => (
            <button key={r.type} onClick={() => startReport(r.type)} title={`Report ${r.label}`}>
              {r.emoji} {r.label}
            </button>
          ))}
        </div>
      </div>

      {pendingReportType && (
        <div className="modal-backdrop" onClick={() => setPendingReportType(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Drop a {pendingReportType} report at your current position?</h3>
            <div className="modal-actions">
              <button onClick={confirmReportHere}>Drop it</button>
              <button className="secondary" onClick={() => setPendingReportType(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {codriverOpen && (
        <div className="modal-backdrop" onClick={() => setCodriverOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>🧭 Co-driver: where to?</h3>
            <p className="muted">
              Calls each turn out loud: light (up to 30°), medium (31–60°), hard (61° and up). Keep your eyes on the road and
              obey all traffic laws.
            </p>
            <form onSubmit={searchPlaces} className="codriver-search">
              <input placeholder="Address or place" value={placeQuery} onChange={(e) => setPlaceQuery(e.target.value)} />
              <button type="submit" disabled={placeSearching || codriver.loading}>
                {placeSearching ? 'Searching…' : 'Search'}
              </button>
            </form>
            {placeResults.length > 0 && (
              <div className="codriver-results">
                {placeResults.map((p, i) => (
                  <button key={i} className="secondary" disabled={codriver.loading} onClick={() => goTo(p.lat, p.lng)}>
                    {p.label}
                  </button>
                ))}
              </div>
            )}
            {codriver.error && <div className="banner">{codriver.error}</div>}
            <div className="modal-actions">
              <button
                className="secondary"
                onClick={() => {
                  setCodriverOpen(false);
                  setPickingDestination(true);
                }}
              >
                Tap the map instead
              </button>
              <button className="secondary" onClick={() => setCodriverOpen(false)}>Cancel</button>
            </div>
            {codriver.loading && <p className="muted">Finding a route…</p>}
          </div>
        </div>
      )}

      {noteFor && <LeaveNoteModal driver={noteFor} onClose={() => setNoteFor(null)} />}
      {inboxOpen && <NotesInbox onClose={() => setInboxOpen(false)} />}

      {sosModalOpen && (
        <div className="modal-backdrop" onClick={() => setSosModalOpen(false)}>
          <div className="modal modal-sos" onClick={(e) => e.stopPropagation()}>
            <h3>🆘 Send an SOS?</h3>
            <p className="muted">
              This notifies every Project Street League driver within 10 miles of your current position, right now, that you need help.
            </p>
            <input
              placeholder="What's going on? (optional)"
              value={sosMessage}
              onChange={(e) => setSosMessage(e.target.value)}
              maxLength={200}
            />
            <div className="modal-actions">
              <button className="sos-confirm-button" disabled={sosSending} onClick={sendSos}>
                {sosSending ? 'Sending…' : 'Send SOS'}
              </button>
              <button className="secondary" onClick={() => setSosModalOpen(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
