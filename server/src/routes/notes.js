import { Router } from 'express';
import { pool } from '../db.js';
import { requireActive as requireAuth } from '../middleware/auth.js';
import { broadcastTo } from '../ws.js';

// Car notes: tap a driver's car on the map and leave a short note they read later.
// Notes are private to the car's owner. Owners can block senders, report or delete notes,
// and switch notes off. Senders are limited so nobody can flood someone's mailbox.
const router = Router();
const MAX_LENGTH = 280;
const MAX_PER_HOUR = 5; // from one sender, to anyone
const MAX_PER_HOUR_TO_ONE = 2; // from one sender, to the same driver
const NOT_TAKING_NOTES = "This driver isn't taking notes right now.";

async function unreadCount(userId) {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM car_notes n
     WHERE n.to_user_id = $1 AND n.read_at IS NULL AND n.hidden_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = $1 AND b.blocked_id = n.from_user_id)`,
    [userId]
  );
  return rows[0].n;
}

function pushCount(userId) {
  unreadCount(userId)
    .then((unread) => broadcastTo([userId], 'notes:count', { unread }))
    .catch(() => {});
}

router.get('/count', requireAuth, async (req, res) => {
  res.json({ unread: await unreadCount(req.userId) });
});

router.get('/', requireAuth, async (req, res) => {
  const [{ rows: notes }, { rows: blocked }, { rows: me }] = await Promise.all([
    pool.query(
      `SELECT n.id, n.body, n.created_at, n.read_at, n.from_user_id, u.nickname AS from_nickname
       FROM car_notes n LEFT JOIN users u ON u.id = n.from_user_id
       WHERE n.to_user_id = $1 AND n.hidden_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM user_blocks b WHERE b.blocker_id = $1 AND b.blocked_id = n.from_user_id)
       ORDER BY n.created_at DESC LIMIT 100`,
      [req.userId]
    ),
    pool.query(
      `SELECT b.blocked_id AS user_id, u.nickname FROM user_blocks b JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = $1 ORDER BY b.created_at DESC`,
      [req.userId]
    ),
    pool.query(`SELECT notes_enabled FROM users WHERE id = $1`, [req.userId]),
  ]);
  res.json({ notes, blocked, notes_enabled: me[0]?.notes_enabled ?? true });
});

router.post('/', requireAuth, async (req, res) => {
  const toUserId = Number(req.body?.to_user_id);
  const body = String(req.body?.body ?? '').trim().slice(0, MAX_LENGTH);
  if (!Number.isInteger(toUserId)) return res.status(400).json({ error: 'Pick a car to leave a note on.' });
  if (!body) return res.status(400).json({ error: 'Write something first.' });
  if (toUserId === req.userId) return res.status(400).json({ error: "You can't leave a note on your own car." });

  const { rows: target } = await pool.query(
    `SELECT u.notes_enabled,
            EXISTS(SELECT 1 FROM user_blocks b WHERE b.blocker_id = u.id AND b.blocked_id = $2) AS blocked_me
     FROM users u WHERE u.id = $1`,
    [toUserId, req.userId]
  );
  // Same answer for "notes off" and "blocked you", so nobody can tell they were blocked.
  if (!target[0] || !target[0].notes_enabled || target[0].blocked_me) {
    return res.status(403).json({ error: NOT_TAKING_NOTES });
  }

  const { rows: sent } = await pool.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE to_user_id = $2)::int AS to_one
     FROM car_notes WHERE from_user_id = $1 AND created_at > now() - interval '1 hour'`,
    [req.userId, toUserId]
  );
  if (sent[0].to_one >= MAX_PER_HOUR_TO_ONE) {
    return res.status(429).json({ error: 'You already left this driver a note. Try again later.' });
  }
  if (sent[0].total >= MAX_PER_HOUR) {
    return res.status(429).json({ error: "You've left a lot of notes this hour. Try again later." });
  }

  await pool.query(`INSERT INTO car_notes (to_user_id, from_user_id, body) VALUES ($1, $2, $3)`, [
    toUserId,
    req.userId,
    body,
  ]);
  pushCount(toUserId);
  res.status(201).json({ ok: true });
});

router.post('/read-all', requireAuth, async (req, res) => {
  await pool.query(`UPDATE car_notes SET read_at = now() WHERE to_user_id = $1 AND read_at IS NULL`, [req.userId]);
  pushCount(req.userId);
  res.json({ ok: true });
});

router.delete('/:id', requireAuth, async (req, res) => {
  await pool.query(`UPDATE car_notes SET hidden_at = now() WHERE id = $1 AND to_user_id = $2`, [
    Number(req.params.id),
    req.userId,
  ]);
  pushCount(req.userId);
  res.json({ ok: true });
});

// Reporting keeps a copy for review and removes the note from the owner's mailbox.
router.post('/:id/report', requireAuth, async (req, res) => {
  const { rows } = await pool.query(
    `UPDATE car_notes SET hidden_at = now() WHERE id = $1 AND to_user_id = $2 RETURNING id, from_user_id, body`,
    [Number(req.params.id), req.userId]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Note not found' });
  await pool.query(`INSERT INTO note_reports (note_id, reporter_id, from_user_id, body) VALUES ($1, $2, $3, $4)`, [
    rows[0].id,
    req.userId,
    rows[0].from_user_id,
    rows[0].body,
  ]);
  pushCount(req.userId);
  res.json({ ok: true });
});

router.post('/block', requireAuth, async (req, res) => {
  const blockedId = Number(req.body?.user_id);
  if (!Number.isInteger(blockedId) || blockedId === req.userId) return res.status(400).json({ error: 'Pick a driver to block.' });
  await pool.query(
    `INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [req.userId, blockedId]
  );
  pushCount(req.userId);
  res.json({ ok: true });
});

router.delete('/block/:userId', requireAuth, async (req, res) => {
  await pool.query(`DELETE FROM user_blocks WHERE blocker_id = $1 AND blocked_id = $2`, [req.userId, Number(req.params.userId)]);
  pushCount(req.userId);
  res.json({ ok: true });
});

router.patch('/settings', requireAuth, async (req, res) => {
  const enabled = Boolean(req.body?.enabled);
  await pool.query(`UPDATE users SET notes_enabled = $2 WHERE id = $1`, [req.userId, enabled]);
  res.json({ ok: true, notes_enabled: enabled });
});

export default router;
