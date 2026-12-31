import { useEffect, useState } from 'react';
import { api } from '../api.js';

const MAX_LENGTH = 280;

// The note box that opens when you tap "Leave a note" on another driver's car.
export function LeaveNoteModal({ driver, onClose }) {
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const send = async () => {
    if (!body.trim()) return setError('Write something first.');
    setSending(true);
    setError('');
    try {
      await api('/notes', { method: 'POST', body: { to_user_id: driver.id, body: body.trim() } });
      setSent(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        {sent ? (
          <>
            <h3>📬 Note left for {driver.nickname}</h3>
            <p className="muted">They'll see it next time they check their mailbox.</p>
            <div className="modal-actions">
              <button onClick={onClose}>Done</button>
            </div>
          </>
        ) : (
          <>
            <h3>Leave a note for {driver.nickname}</h3>
            <p className="muted">Only {driver.nickname} can read it. Your nickname shows with it.</p>
            {error && <div className="error-banner">{error}</div>}
            <textarea
              className="note-input"
              placeholder="Clean ride! Saw you on Atlantic Ave."
              value={body}
              onChange={(e) => setBody(e.target.value)}
              maxLength={MAX_LENGTH}
              rows={4}
              autoFocus
            />
            <div className="muted note-count">{body.length}/{MAX_LENGTH}</div>
            <div className="modal-actions">
              <button disabled={sending} onClick={send}>{sending ? 'Sending…' : 'Leave note'}</button>
              <button className="secondary" onClick={onClose}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// Your own mailbox: the notes people left on your car, plus block, report, delete and the off switch.
export function NotesInbox({ onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = () =>
    api('/notes')
      .then(setData)
      .catch((err) => setError(err.message));

  useEffect(() => {
    load().then(() => api('/notes/read-all', { method: 'POST' }).catch(() => {}));
  }, []);

  const act = async (fn) => {
    try {
      await fn();
      await load();
    } catch (err) {
      window.alert(err.message);
    }
  };

  const remove = (note) => act(() => api(`/notes/${note.id}`, { method: 'DELETE' }));
  const report = (note) => {
    if (!window.confirm('Report this note? It will be removed from your mailbox and saved for review.')) return;
    act(() => api(`/notes/${note.id}/report`, { method: 'POST' }));
  };
  const block = (note) => {
    if (!window.confirm(`Block ${note.from_nickname}? They won't be able to leave you notes, and their notes will be hidden.`)) return;
    act(() => api('/notes/block', { method: 'POST', body: { user_id: note.from_user_id } }));
  };
  const unblock = (b) => act(() => api(`/notes/block/${b.user_id}`, { method: 'DELETE' }));
  const toggle = () => act(() => api('/notes/settings', { method: 'PATCH', body: { enabled: !data.notes_enabled } }));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal notes-inbox" onClick={(e) => e.stopPropagation()}>
        <h3>📬 Notes on your car</h3>
        {error && <div className="error-banner">{error}</div>}
        {!data && !error && <p className="muted">Loading…</p>}
        {data && (
          <>
            <label className="notes-toggle">
              <input type="checkbox" checked={data.notes_enabled} onChange={toggle} /> Let drivers leave me notes
            </label>
            {data.notes.length === 0 && <p className="muted">No notes yet.</p>}
            <div className="notes-list">
              {data.notes.map((n) => (
                <div key={n.id} className={`note-item ${n.read_at ? '' : 'note-unread'}`}>
                  <div className="note-meta">
                    <strong>{n.from_nickname || 'A driver'}</strong>
                    <span className="muted">{new Date(n.created_at).toLocaleString()}</span>
                  </div>
                  <p>{n.body}</p>
                  <div className="note-actions">
                    <button className="secondary" onClick={() => remove(n)}>Delete</button>
                    <button className="secondary" onClick={() => report(n)}>Report</button>
                    {n.from_user_id && (
                      <button className="secondary" onClick={() => block(n)}>Block</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
            {data.blocked.length > 0 && (
              <div className="notes-blocked">
                <div className="muted">Blocked drivers</div>
                {data.blocked.map((b) => (
                  <div key={b.user_id} className="note-meta">
                    <span>{b.nickname}</span>
                    <button className="secondary" onClick={() => unblock(b)}>Unblock</button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
        <div className="modal-actions">
          <button onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
