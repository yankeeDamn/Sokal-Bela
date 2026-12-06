'use strict';
// One-time password reset tokens. The token is 32 random bytes; only its SHA-256
// hash is stored. A token works once, expires, and issuing a new one cancels the old.
const crypto = require('node:crypto');
const a = require('./auth-core');
const EMAIL_MINUTES = 60, ADMIN_MINUTES = 120;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{40,64}$/;

async function issue(db, { userId, source, createdBy = null }) {
  const minutes = source === 'admin' ? ADMIN_MINUTES : EMAIL_MINUTES;
  const token = crypto.randomBytes(32).toString('base64url');
  await db.query('UPDATE password_resets SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL', [userId]);
  const r = await db.query(
    "INSERT INTO password_resets(user_id,token_hash,source,created_by,expires_at) VALUES($1,$2,$3,$4,NOW() + ($5 * INTERVAL '1 minute')) RETURNING expires_at",
    [userId, a.sha256(token), source, createdBy, minutes]);
  return { token, expiresAt: r.rows[0].expires_at, minutes };
}

// Sets the new password, burns the token and signs the user out everywhere.
// Returns { id, phone, source } or null when the token is unknown, used or expired.
async function consume(pool, token, newPassword) {
  if (!TOKEN_PATTERN.test(String(token))) return null;
  const hash = await a.hashPassword(newPassword);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const r = await client.query(
      "SELECT p.id AS reset_id,p.source,u.id::text AS id,u.phone FROM password_resets p JOIN users u ON u.id=p.user_id " +
      "WHERE p.token_hash=$1 AND p.used_at IS NULL AND p.expires_at > NOW() AND u.status='active' FOR UPDATE OF p", [a.sha256(token)]);
    if (!r.rowCount) { await client.query('ROLLBACK'); return null; }
    const row = r.rows[0];
    await client.query('UPDATE users SET password_hash=$2 WHERE id=$1', [row.id, hash]);
    await client.query('UPDATE password_resets SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL', [row.id]);
    await client.query('DELETE FROM user_sessions WHERE user_id=$1', [row.id]);
    await client.query('COMMIT');
    return { id: row.id, phone: row.phone, source: row.source };
  } catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
  finally { client.release(); }
}
module.exports = { issue, consume, EMAIL_MINUTES, ADMIN_MINUTES };
