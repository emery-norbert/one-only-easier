import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import crypto from 'crypto';
import type { Express, Request } from 'express';
import {
  createSessionForUser,
  getAgentPermissions,
  getClientIp,
  hashPassword,
  logLoginActivity,
  parseDeviceLabel,
  recordSecurityEventAndNotifyAdmin,
  requireAuth,
  requireRoles,
  setSessionCookie,
  verifyGoogleIdToken,
  verifyPassword,
  type AuthedRequest,
} from './auth.ts';
import { db, generateId } from './db.ts';
import { isUserOnline } from './ws.ts';

function resolveWebAuthnContext(req: Request): { rpID: string; expectedOrigins: string[] } {
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  const hostHeader = typeof req.headers['x-forwarded-host'] === 'string'
    ? req.headers['x-forwarded-host'].split(',')[0].trim()
    : typeof req.headers.host === 'string'
    ? req.headers.host
    : 'localhost:3000';

  let rpID = hostHeader.split(':')[0] || 'localhost';
  const expectedOrigins: string[] = [];

  if (originHeader && /^https?:\/\//i.test(originHeader)) {
    try {
      const u = new URL(originHeader);
      rpID = u.hostname;
      expectedOrigins.push(u.origin);
    } catch {
      // ignore malformed origin
    }
  }
  const proto = req.headers['x-forwarded-proto'] === 'https' || req.secure ? 'https' : 'http';
  expectedOrigins.push(`${proto}://${hostHeader}`);
  if (rpID === 'localhost') {
    expectedOrigins.push('http://localhost:3000', 'https://localhost:3000');
  }

  return { rpID, expectedOrigins: Array.from(new Set(expectedOrigins)) };
}

function hashRecoveryCode(code: string, userId: string): string {
  const normalized = code.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  return crypto.scryptSync(normalized, `oao_rec_${userId}`, 32).toString('hex');
}

export function registerSecurityRoutes(app: Express): void {
  // ==========================================================================
  // SELF-SERVICE SESSIONS, CONNECTED GOOGLE & AUTH METHODS (Change 04.7)
  // ==========================================================================

  app.get('/api/account/auth-methods', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const row = db
      .prepare('SELECT email, auth_provider, firebase_uid, password_hash FROM users WHERE id = ?')
      .get(user.id) as
      | { email: string | null; auth_provider: string; firebase_uid: string | null; password_hash: string | null }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const passkeyCount = (
      db.prepare('SELECT COUNT(*) AS cnt FROM webauthn_credentials WHERE user_id = ?').get(user.id) as { cnt: number }
    ).cnt;
    const backupCodesRemaining =
      user.role === 'manager'
        ? (
            db
              .prepare('SELECT COUNT(*) AS cnt FROM manager_recovery_codes WHERE user_id = ? AND used_at IS NULL')
              .get(user.id) as { cnt: number }
          ).cnt
        : 0;

    res.json({
      authProvider: row.auth_provider,
      hasPassword: !!row.password_hash,
      googleLinked: !!row.firebase_uid,
      email: row.email,
      passkeyCount,
      backupCodesRemaining,
    });
  });

  app.get('/api/account/sessions', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const now = Date.now();
    const rows = db
      .prepare(
        `SELECT id, token_hash, device_info, ip_address, user_agent, last_active_at, created_at, expires_at
         FROM sessions WHERE user_id = ? AND expires_at > ?
         ORDER BY COALESCE(last_active_at, created_at) DESC`
      )
      .all(user.id, now) as Array<{
      id: string;
      token_hash: string;
      device_info: string | null;
      ip_address: string | null;
      user_agent: string | null;
      last_active_at: number | null;
      created_at: number;
      expires_at: number;
    }>;

    res.json({
      sessions: rows.map((s) => ({
        id: s.id,
        device_info: s.device_info || parseDeviceLabel(s.user_agent || undefined),
        ip_address: s.ip_address || 'Unknown',
        last_active_at: s.last_active_at || s.created_at,
        created_at: s.created_at,
        expires_at: s.expires_at,
        is_current: req.sessionTokenHash ? s.token_hash === req.sessionTokenHash : false,
      })),
    });
  });

  app.delete('/api/account/sessions/:sessionId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const sess = db
      .prepare('SELECT id, token_hash, device_info FROM sessions WHERE id = ? AND user_id = ?')
      .get(req.params.sessionId, user.id) as { id: string; token_hash: string; device_info: string | null } | undefined;

    if (!sess) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    if (req.sessionTokenHash && sess.token_hash === req.sessionTokenHash) {
      res.status(400).json({ error: 'Use Log Out to close your current active session.' });
      return;
    }

    db.prepare('DELETE FROM sessions WHERE id = ?').run(sess.id);
    recordSecurityEventAndNotifyAdmin({
      companyId: user.company_id,
      actorId: user.id,
      targetUserId: user.id,
      eventType: 'session_revoked',
      title: `Device Session Revoked: ${user.name}`,
      summary: `${user.name} signed out another device session (${sess.device_info || 'Device'}).`,
      req,
    });
    res.json({ ok: true });
  });

  app.post('/api/account/sessions/revoke-others', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const currentHash = req.sessionTokenHash || '';
    const info = db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(user.id, currentHash);

    if (info.changes > 0) {
      recordSecurityEventAndNotifyAdmin({
        companyId: user.company_id,
        actorId: user.id,
        targetUserId: user.id,
        eventType: 'sessions_revoked_other',
        title: `All Other Devices Signed Out: ${user.name}`,
        summary: `${user.name} revoked ${info.changes} other active session(s).`,
        req,
      });
    }
    res.json({ ok: true, revokedCount: info.changes });
  });

  app.post('/api/account/google-link', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { idToken, currentPassword } = req.body || {};
    if (!idToken || typeof idToken !== 'string') {
      res.status(400).json({ error: 'Verified Google ID token is required.' });
      return;
    }

    const row = db
      .prepare('SELECT id, email, password_hash, firebase_uid FROM users WHERE id = ?')
      .get(user.id) as
      | { id: string; email: string | null; password_hash: string | null; firebase_uid: string | null }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    // Reauthentication guard when account has a password hash
    if (row.password_hash) {
      if (!currentPassword || !verifyPassword(String(currentPassword), row.password_hash)) {
        res.status(403).json({ error: 'Enter your current password to link or change your Google account.' });
        return;
      }
    }

    try {
      const decoded = await verifyGoogleIdToken(idToken);
      const googleEmail = decoded.email?.toLowerCase();
      if (!googleEmail) {
        res.status(400).json({ error: 'Selected Google account has no verified email address.' });
        return;
      }

      const duplicateUid = db
        .prepare('SELECT id FROM users WHERE company_id = ? AND firebase_uid = ? AND id != ? AND deleted_at IS NULL')
        .get(user.company_id, decoded.uid, user.id);
      if (duplicateUid) {
        res.status(409).json({ error: 'This Google account is already linked to another user account.' });
        return;
      }

      const emailConflict = db
        .prepare('SELECT id FROM users WHERE company_id = ? AND lower(email) = ? AND id != ? AND deleted_at IS NULL')
        .get(user.company_id, googleEmail, user.id);
      if (emailConflict) {
        res.status(409).json({ error: 'Another user account already uses this Google email address.' });
        return;
      }

      const actionLabel = row.firebase_uid ? 'google_account_changed' : 'google_account_linked';
      db.prepare('UPDATE users SET firebase_uid = ?, email = COALESCE(email, ?) WHERE id = ?').run(
        decoded.uid,
        googleEmail,
        user.id
      );

      recordSecurityEventAndNotifyAdmin({
        companyId: user.company_id,
        actorId: user.id,
        targetUserId: user.id,
        eventType: actionLabel,
        title: `Google Sign-In ${row.firebase_uid ? 'Changed' : 'Linked'}: ${user.name}`,
        summary: `${user.name} (${user.role}) ${row.firebase_uid ? 'changed connected Google account to' : 'linked Google account'} ${googleEmail}.`,
        details: { googleEmail },
        req,
      });

      const updatedUser = db
        .prepare(
          `SELECT u.id, u.company_id, u.name, u.email, u.phone, u.auth_provider, u.role,
                  u.worker_category_id, wc.name AS worker_category_name, u.desk_focus, u.is_available, u.is_locked,
                  u.avatar_url, u.preferred_language, u.theme_preference, u.notify_email, u.notify_sound, u.notify_job_updates
           FROM users u LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id WHERE u.id = ?`
        )
        .get(user.id);

      res.json({ ok: true, googleEmail, user: updatedUser, message: `Google account (${googleEmail}) linked.` });
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Google verification failed.' });
    }
  });

  app.post('/api/account/google-unlink', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const row = db
      .prepare('SELECT password_hash, firebase_uid FROM users WHERE id = ?')
      .get(user.id) as { password_hash: string | null; firebase_uid: string | null } | undefined;

    if (!row?.firebase_uid) {
      res.status(400).json({ error: 'No Google account is linked to this profile.' });
      return;
    }
    if (!row.password_hash) {
      res.status(400).json({ error: 'Set an account password first before unlinking Google Sign-In so you are not locked out.' });
      return;
    }

    db.prepare('UPDATE users SET firebase_uid = NULL WHERE id = ?').run(user.id);
    recordSecurityEventAndNotifyAdmin({
      companyId: user.company_id,
      actorId: user.id,
      targetUserId: user.id,
      eventType: 'google_account_unlinked',
      title: `Google Unlinked: ${user.name}`,
      summary: `${user.name} unlinked Google Sign-In (password sign-in remains active).`,
      req,
    });

    const updatedUser = db
      .prepare(
        `SELECT u.id, u.company_id, u.name, u.email, u.phone, u.auth_provider, u.role,
                u.worker_category_id, wc.name AS worker_category_name, u.desk_focus, u.is_available, u.is_locked,
                u.avatar_url, u.preferred_language, u.theme_preference, u.notify_email, u.notify_sound, u.notify_job_updates
         FROM users u LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id WHERE u.id = ?`
      )
      .get(user.id);

    res.json({ ok: true, user: updatedUser });
  });

  // ==========================================================================
  // MANAGER ACCOUNTS, ACTIVE SESSIONS & LOGIN ACTIVITY MONITOR (Change 04.5 & 04.8)
  // ==========================================================================

  app.get('/api/manager/accounts', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const now = Date.now();
    const rows = db
      .prepare(
        `SELECT u.id, u.name, u.email, u.phone, u.role, u.auth_provider, u.avatar_url,
                u.worker_category_id, wc.name AS worker_category_name, u.desk_focus,
                u.is_available, u.is_locked, u.created_at, u.last_seen_at, u.last_login_at,
                u.last_failed_login_at, u.failed_login_count,
                CASE WHEN u.password_hash IS NOT NULL THEN 1 ELSE 0 END AS has_password,
                CASE WHEN u.firebase_uid IS NOT NULL THEN 1 ELSE 0 END AS has_google,
                cb.name AS created_by_name,
                ab.name AS approved_by_name,
                (SELECT COUNT(*) FROM sessions s WHERE s.user_id = u.id AND s.expires_at > ?) AS active_sessions_count,
                (SELECT COUNT(*) FROM login_activity_logs l WHERE l.user_id = u.id AND l.success = 1) AS total_logins,
                (SELECT COUNT(*) FROM login_activity_logs l WHERE l.user_id = u.id AND l.success = 0) AS failed_logins
         FROM users u
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         LEFT JOIN users cb ON cb.id = u.created_by_id
         LEFT JOIN users ab ON ab.id = u.approved_by_id
         WHERE u.company_id = ? AND u.deleted_at IS NULL
         ORDER BY u.role ASC, u.created_at DESC`
      )
      .all(now, user.company_id) as Array<Record<string, unknown> & { id: string }>;

    res.json({
      accounts: rows.map((r) => ({
        ...r,
        is_online: isUserOnline(user.company_id, r.id),
      })),
    });
  });

  app.get('/api/manager/accounts/:userId/activity', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const targetId = req.params.userId;
    const now = Date.now();

    const account = db
      .prepare(
        `SELECT u.id, u.name, u.email, u.phone, u.role, u.auth_provider, u.is_locked,
                u.created_at, u.last_seen_at, u.last_login_at, u.failed_login_count,
                wc.name AS worker_category_name, u.desk_focus
         FROM users u LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE u.id = ? AND u.company_id = ? AND u.deleted_at IS NULL`
      )
      .get(targetId, user.company_id) as Record<string, unknown> | undefined;

    if (!account) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const sessions = db
      .prepare(
        `SELECT id, device_info, ip_address, user_agent, last_active_at, created_at, expires_at
         FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY COALESCE(last_active_at, created_at) DESC`
      )
      .all(targetId, now);

    const loginLogs = db
      .prepare(
        `SELECT * FROM login_activity_logs WHERE company_id = ? AND (user_id = ? OR lower(email) = lower(?))
         ORDER BY created_at DESC LIMIT 60`
      )
      .all(user.company_id, targetId, String(account.email || ''));

    const securityLogs = db
      .prepare(
        `SELECT s.*, actor.name AS actor_name
         FROM security_audit_logs s
         LEFT JOIN users actor ON actor.id = s.actor_id
         WHERE s.company_id = ? AND (s.target_user_id = ? OR s.actor_id = ?)
         ORDER BY s.created_at DESC LIMIT 60`
      )
      .all(user.company_id, targetId, targetId);

    res.json({
      account: { ...account, is_online: isUserOnline(user.company_id, targetId) },
      sessions,
      loginLogs,
      securityLogs,
    });
  });

  app.get('/api/manager/security-events', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const loginLogs = db
      .prepare(
        `SELECT l.*, u.name AS user_name, u.role AS user_role
         FROM login_activity_logs l
         LEFT JOIN users u ON u.id = l.user_id
         WHERE l.company_id = ?
         ORDER BY l.created_at DESC LIMIT 120`
      )
      .all(user.company_id);

    const securityLogs = db
      .prepare(
        `SELECT s.*, actor.name AS actor_name, target.name AS target_name
         FROM security_audit_logs s
         LEFT JOIN users actor ON actor.id = s.actor_id
         LEFT JOIN users target ON target.id = s.target_user_id
         WHERE s.company_id = ?
         ORDER BY s.created_at DESC LIMIT 120`
      )
      .all(user.company_id);

    res.json({ loginLogs, securityLogs });
  });

  app.post('/api/manager/sessions/:sessionId/revoke', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const sess = db
      .prepare(
        `SELECT s.id, s.user_id, s.token_hash, s.device_info, u.name AS target_name
         FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.id = ? AND s.company_id = ?`
      )
      .get(req.params.sessionId, user.company_id) as
      | { id: string; user_id: string; token_hash: string; device_info: string | null; target_name: string }
      | undefined;

    if (!sess) {
      res.status(404).json({ error: 'Active session not found.' });
      return;
    }
    if (req.sessionTokenHash && sess.token_hash === req.sessionTokenHash) {
      res.status(400).json({ error: 'Cannot revoke your own current session from this action.' });
      return;
    }

    db.prepare('DELETE FROM sessions WHERE id = ?').run(sess.id);
    recordSecurityEventAndNotifyAdmin({
      companyId: user.company_id,
      actorId: user.id,
      targetUserId: sess.user_id,
      eventType: 'admin_session_revoked',
      title: `Session Terminated: ${sess.target_name}`,
      summary: `${user.name} terminated an active session (${sess.device_info || 'Device'}) for ${sess.target_name}.`,
      req,
    });
    res.json({ ok: true });
  });

  // ==========================================================================
  // MANAGER PASSKEYS (Real FIDO2/WebAuthn), ONE-TIME RECOVERY CODES & EMERGENCY RECOVERY (Change 04.9)
  // ==========================================================================

  app.get('/api/security/passkeys', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const passkeys = db
      .prepare(
        `SELECT id, device_label, last_used_at, created_at
         FROM webauthn_credentials WHERE user_id = ? ORDER BY created_at DESC`
      )
      .all(user.id);
    res.json({ passkeys });
  });

  app.post('/api/security/passkeys/register-options', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const row = db
      .prepare('SELECT id, name, email, password_hash FROM users WHERE id = ?')
      .get(user.id) as { id: string; name: string; email: string | null; password_hash: string | null } | undefined;
    if (!row) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    if (row.password_hash && req.body?.currentPassword !== undefined) {
      if (!verifyPassword(String(req.body.currentPassword), row.password_hash)) {
        res.status(403).json({ error: 'Current password verification failed.' });
        return;
      }
    }

    const { rpID } = resolveWebAuthnContext(req);
    const existing = db
      .prepare('SELECT credential_id, transports_json FROM webauthn_credentials WHERE user_id = ?')
      .all(user.id) as Array<{ credential_id: string; transports_json: string }>;

    const options = await generateRegistrationOptions({
      rpName: 'ONE AND ONLY DESIGNERS GROUP LTD',
      rpID,
      userName: row.email || row.name,
      userDisplayName: row.name,
      attestationType: 'none',
      excludeCredentials: existing.map((c) => ({
        id: c.credential_id,
        transports: JSON.parse(c.transports_json || '[]'),
      })),
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'preferred',
      },
    });

    const now = Date.now();
    db.prepare('DELETE FROM webauthn_challenges WHERE expires_at < ?').run(now);
    db.prepare(`
      INSERT INTO webauthn_challenges (id, user_id, challenge, kind, expires_at, created_at)
      VALUES (?, ?, ?, 'register', ?, ?)
    `).run(generateId('wch'), user.id, options.challenge, now + 5 * 60 * 1000, now);

    res.json({ options });
  });

  app.post('/api/security/passkeys/register-verify', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { response, deviceLabel } = req.body || {};
    if (!response) {
      res.status(400).json({ error: 'Passkey registration response is required.' });
      return;
    }

    const challengeRow = db
      .prepare(
        `SELECT id, challenge FROM webauthn_challenges
         WHERE user_id = ? AND kind = 'register' AND expires_at > ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(user.id, Date.now()) as { id: string; challenge: string } | undefined;

    if (!challengeRow) {
      res.status(400).json({ error: 'Passkey registration challenge expired. Please try again.' });
      return;
    }

    const { rpID, expectedOrigins } = resolveWebAuthnContext(req);
    try {
      const verification = await verifyRegistrationResponse({
        response: response as RegistrationResponseJSON,
        expectedChallenge: challengeRow.challenge,
        expectedOrigin: expectedOrigins,
        expectedRPID: rpID,
      });

      if (!verification.verified || !verification.registrationInfo) {
        res.status(400).json({ error: 'Passkey verification failed.' });
        return;
      }

      const { credential } = verification.registrationInfo;
      const publicKeyB64 = Buffer.from(credential.publicKey).toString('base64url');
      const id = generateId('pkey');
      const now = Date.now();

      db.prepare(`
        INSERT INTO webauthn_credentials (
          id, user_id, company_id, credential_id, public_key, counter, transports_json, device_label, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        user.id,
        user.company_id,
        credential.id,
        publicKeyB64,
        credential.counter,
        JSON.stringify(credential.transports || []),
        typeof deviceLabel === 'string' && deviceLabel.trim()
          ? deviceLabel.trim().slice(0, 80)
          : parseDeviceLabel(typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined),
        now
      );

      db.prepare('DELETE FROM webauthn_challenges WHERE id = ?').run(challengeRow.id);

      recordSecurityEventAndNotifyAdmin({
        companyId: user.company_id,
        actorId: user.id,
        targetUserId: user.id,
        eventType: 'passkey_registered',
        title: `Passkey Added: ${user.name}`,
        summary: `${user.name} (${user.role}) registered a biometric/device passkey.`,
        req,
      });

      res.json({ ok: true, id });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Passkey registration error.' });
    }
  });

  app.delete('/api/security/passkeys/:credId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const existing = db
      .prepare('SELECT id, device_label FROM webauthn_credentials WHERE id = ? AND user_id = ?')
      .get(req.params.credId, user.id) as { id: string; device_label: string | null } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Passkey not found.' });
      return;
    }

    db.prepare('DELETE FROM webauthn_credentials WHERE id = ?').run(existing.id);
    recordSecurityEventAndNotifyAdmin({
      companyId: user.company_id,
      actorId: user.id,
      targetUserId: user.id,
      eventType: 'passkey_removed',
      title: `Passkey Removed: ${user.name}`,
      summary: `${user.name} removed device passkey (${existing.device_label || 'Passkey'}).`,
      req,
    });
    res.json({ ok: true });
  });

  app.post('/api/auth/passkey/login-options', async (req, res) => {
    const { email, expectedPortal } = req.body || {};
    const company = db.prepare('SELECT id FROM companies LIMIT 1').get() as { id: string } | undefined;
    if (!company) {
      res.status(500).json({ error: 'Company not initialized.' });
      return;
    }

    let userFilterSql = "u.company_id = ? AND u.deleted_at IS NULL AND u.is_locked = 0";
    const params: unknown[] = [company.id];

    if (expectedPortal === 'admin') {
      userFilterSql += " AND u.role = 'manager'";
    }
    if (email && typeof email === 'string' && email.trim()) {
      userFilterSql += ' AND lower(u.email) = ?';
      params.push(email.trim().toLowerCase());
    }

    const creds = db
      .prepare(
        `SELECT wc.credential_id, wc.transports_json, wc.user_id
         FROM webauthn_credentials wc
         JOIN users u ON u.id = wc.user_id
         WHERE ${userFilterSql}`
      )
      .all(...params) as Array<{ credential_id: string; transports_json: string; user_id: string }>;

    if (creds.length === 0) {
      res.status(404).json({ error: 'No registered device passkeys found for this account.' });
      return;
    }

    const { rpID } = resolveWebAuthnContext(req);
    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: 'preferred',
      allowCredentials: creds.map((c) => ({
        id: c.credential_id,
        transports: JSON.parse(c.transports_json || '[]'),
      })),
    });

    const now = Date.now();
    const challengeId = generateId('wch');
    db.prepare(`
      INSERT INTO webauthn_challenges (id, user_id, challenge, kind, expires_at, created_at)
      VALUES (?, ?, ?, 'login', ?, ?)
    `).run(challengeId, creds.length === 1 ? creds[0].user_id : null, options.challenge, now + 5 * 60 * 1000, now);

    res.json({ options, challengeId });
  });

  app.post('/api/auth/passkey/login-verify', async (req, res) => {
    const { challengeId, response, expectedPortal } = req.body || {};
    if (!challengeId || !response?.id) {
      res.status(400).json({ error: 'Passkey challengeId and response are required.' });
      return;
    }

    const ch = db
      .prepare("SELECT * FROM webauthn_challenges WHERE id = ? AND kind = 'login' AND expires_at > ?")
      .get(String(challengeId), Date.now()) as { id: string; challenge: string } | undefined;
    if (!ch) {
      res.status(400).json({ error: 'Passkey sign-in request expired. Please try again.' });
      return;
    }

    const cred = db
      .prepare('SELECT * FROM webauthn_credentials WHERE credential_id = ?')
      .get(String(response.id)) as
      | {
          id: string;
          user_id: string;
          company_id: string;
          credential_id: string;
          public_key: string;
          counter: number;
          transports_json: string;
        }
      | undefined;

    if (!cred) {
      res.status(401).json({ error: 'Passkey credential is not recognized.' });
      return;
    }

    const userRow = db
      .prepare(
        `SELECT u.*, wc.name AS worker_category_name
         FROM users u LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE u.id = ? AND u.deleted_at IS NULL`
      )
      .get(cred.user_id) as (Record<string, unknown> & { id: string; company_id: string; email: string | null; is_locked: number; role: string }) | undefined;

    if (!userRow || userRow.is_locked === 1) {
      res.status(403).json({ error: 'Account unavailable or locked.' });
      return;
    }
    if (expectedPortal === 'admin' && userRow.role !== 'manager') {
      res.status(403).json({ error: 'Only Admin accounts can use Admin Passkey sign-in.' });
      return;
    }

    const { rpID, expectedOrigins } = resolveWebAuthnContext(req);
    try {
      const verification = await verifyAuthenticationResponse({
        response: response as AuthenticationResponseJSON,
        expectedChallenge: ch.challenge,
        expectedOrigin: expectedOrigins,
        expectedRPID: rpID,
        credential: {
          id: cred.credential_id,
          publicKey: new Uint8Array(Buffer.from(cred.public_key, 'base64url')),
          counter: cred.counter,
          transports: JSON.parse(cred.transports_json || '[]'),
        },
      });

      if (!verification.verified) {
        logLoginActivity({
          companyId: userRow.company_id,
          userId: userRow.id,
          email: userRow.email,
          portal: expectedPortal || userRow.role,
          authMethod: 'passkey',
          success: false,
          failureReason: 'Passkey cryptographic verification failed',
          req,
        });
        res.status(401).json({ error: 'Passkey verification failed.' });
        return;
      }

      const now = Date.now();
      db.prepare('UPDATE webauthn_credentials SET counter = ?, last_used_at = ? WHERE id = ?').run(
        verification.authenticationInfo.newCounter,
        now,
        cred.id
      );
      db.prepare('DELETE FROM webauthn_challenges WHERE id = ?').run(ch.id);

      const keepSignedIn = req.body?.keepSignedIn !== false;
      const token = createSessionForUser(userRow.id, userRow.company_id, req, keepSignedIn);
      setSessionCookie(res, req, token, keepSignedIn);
      logLoginActivity({
        companyId: userRow.company_id,
        userId: userRow.id,
        email: userRow.email,
        portal: expectedPortal || userRow.role,
        authMethod: 'passkey',
        success: true,
        req,
      });

      const { password_hash: _ph, ...safeUser } = userRow;
      if (userRow.role === 'agent') {
        (safeUser as Record<string, unknown>).agent_permissions = getAgentPermissions(userRow.id, userRow.company_id);
      }
      res.json({ token, user: safeUser });
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Passkey authentication failed.' });
    }
  });

  // One-Time Backup Recovery Codes (Manager only)
  app.post('/api/security/recovery-codes/generate', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { currentPassword } = req.body || {};
    const row = db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get(user.id) as { password_hash: string | null } | undefined;

    if (row?.password_hash) {
      if (!currentPassword || !verifyPassword(String(currentPassword), row.password_hash)) {
        res.status(403).json({ error: 'Enter your current password to generate new backup recovery codes.' });
        return;
      }
    }

    const plainCodes: string[] = [];
    const now = Date.now();
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM manager_recovery_codes WHERE user_id = ?').run(user.id);
      const insert = db.prepare(
        'INSERT INTO manager_recovery_codes (id, user_id, code_hash, created_at) VALUES (?, ?, ?, ?)'
      );
      for (let i = 0; i < 8; i++) {
        const part1 = crypto.randomBytes(2).toString('hex').toUpperCase();
        const part2 = crypto.randomBytes(2).toString('hex').toUpperCase();
        const code = `${part1}-${part2}`;
        plainCodes.push(code);
        insert.run(generateId('rcd'), user.id, hashRecoveryCode(code, user.id), now);
      }
    });
    tx();

    recordSecurityEventAndNotifyAdmin({
      companyId: user.company_id,
      actorId: user.id,
      targetUserId: user.id,
      eventType: 'recovery_codes_generated',
      title: `Backup Recovery Codes Rotated: ${user.name}`,
      summary: `${user.name} generated 8 new single-use Admin backup recovery codes (previous codes invalidated).`,
      req,
    });

    res.json({ codes: plainCodes });
  });

  app.post('/api/auth/recovery-code-login', (req, res) => {
    const { email, code, newPassword } = req.body || {};
    if (!email || !code) {
      res.status(400).json({ error: 'Admin email and one-time recovery code are required.' });
      return;
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const userRow = db
      .prepare(
        `SELECT u.*, wc.name AS worker_category_name
         FROM users u LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE lower(u.email) = ? AND u.role = 'manager' AND u.deleted_at IS NULL LIMIT 1`
      )
      .get(cleanEmail) as
      | (Record<string, unknown> & { id: string; company_id: string; email: string | null; is_locked: number; name: string })
      | undefined;

    if (!userRow) {
      res.status(401).json({ error: 'Invalid Admin email or recovery code.' });
      return;
    }

    const candidateHash = hashRecoveryCode(String(code), userRow.id);
    const activeCodes = db
      .prepare('SELECT id, code_hash FROM manager_recovery_codes WHERE user_id = ? AND used_at IS NULL')
      .all(userRow.id) as Array<{ id: string; code_hash: string }>;

    const matched = activeCodes.find((c) => {
      const a = Buffer.from(c.code_hash, 'hex');
      const b = Buffer.from(candidateHash, 'hex');
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    });

    if (!matched) {
      logLoginActivity({
        companyId: userRow.company_id,
        userId: userRow.id,
        email: cleanEmail,
        portal: 'admin',
        authMethod: 'recovery_code',
        success: false,
        failureReason: 'Invalid or already used recovery code',
        req,
      });
      recordSecurityEventAndNotifyAdmin({
        companyId: userRow.company_id,
        targetUserId: userRow.id,
        eventType: 'recovery_attempt_failed',
        title: `Failed Recovery Attempt: ${userRow.name}`,
        summary: `An invalid recovery code was entered for Admin account ${cleanEmail} from ${getClientIp(req)}.`,
        req,
      });
      res.status(401).json({ error: 'Invalid or already used recovery code.' });
      return;
    }

    const now = Date.now();
    const tx = db.transaction(() => {
      db.prepare('UPDATE manager_recovery_codes SET used_at = ? WHERE id = ?').run(now, matched.id);
      if (newPassword && String(newPassword).length >= 6) {
        db.prepare('UPDATE users SET password_hash = ?, is_locked = 0 WHERE id = ?').run(
          hashPassword(String(newPassword)),
          userRow.id
        );
      }
    });
    tx();

    const keepSignedIn = req.body?.keepSignedIn !== false;
    const token = createSessionForUser(userRow.id, userRow.company_id, req, keepSignedIn);
    setSessionCookie(res, req, token, keepSignedIn);
    logLoginActivity({
      companyId: userRow.company_id,
      userId: userRow.id,
      email: cleanEmail,
      portal: 'admin',
      authMethod: 'recovery_code',
      success: true,
      req,
    });
    recordSecurityEventAndNotifyAdmin({
      companyId: userRow.company_id,
      actorId: userRow.id,
      targetUserId: userRow.id,
      eventType: 'recovery_code_used',
      title: `Emergency Backup Code Used: ${userRow.name}`,
      summary: `Single-use recovery code redeemed for ${cleanEmail}${newPassword ? ' and password reset' : ''}.`,
      req,
    });

    const { password_hash: _ph, ...safeUser } = userRow;
    res.json({ token, user: safeUser });
  });

  // Verified Google / Email Recovery for Admin (strict identity match — zero backdoors)
  app.post('/api/auth/admin-google-recovery', async (req, res) => {
    const { idToken } = req.body || {};
    if (!idToken || typeof idToken !== 'string') {
      res.status(400).json({ error: 'Verified Google ID token is required.' });
      return;
    }
    try {
      const decoded = await verifyGoogleIdToken(idToken);
      const email = decoded.email?.toLowerCase();
      if (!email) {
        res.status(400).json({ error: 'Verified Google email not found.' });
        return;
      }

      const managerRow = db
        .prepare(
          `SELECT u.*, wc.name AS worker_category_name
           FROM users u LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
           WHERE (u.firebase_uid = ? OR lower(u.email) = ?) AND u.role = 'manager' AND u.deleted_at IS NULL LIMIT 1`
        )
        .get(decoded.uid, email) as
        | (Record<string, unknown> & { id: string; company_id: string; email: string | null; name: string; firebase_uid: string | null })
        | undefined;

      if (!managerRow) {
        res.status(403).json({
          error: 'This Google email does not match any verified System Manager account.',
        });
        return;
      }

      // Bind firebase_uid if matched by verified email and not yet bound
      if (!managerRow.firebase_uid) {
        db.prepare('UPDATE users SET firebase_uid = ? WHERE id = ?').run(decoded.uid, managerRow.id);
      }

      const token = createSessionForUser(managerRow.id, managerRow.company_id, req, true);
      setSessionCookie(res, req, token, true);
      logLoginActivity({
        companyId: managerRow.company_id,
        userId: managerRow.id,
        email,
        portal: 'admin',
        authMethod: 'google_recovery',
        success: true,
        req,
      });
      recordSecurityEventAndNotifyAdmin({
        companyId: managerRow.company_id,
        actorId: managerRow.id,
        targetUserId: managerRow.id,
        eventType: 'admin_google_recovery',
        title: `Admin Recovered via Verified Google: ${managerRow.name}`,
        summary: `System Manager ${managerRow.name} signed in via verified Google account (${email}).`,
        req,
      });

      const { password_hash: _ph, ...safeUser } = managerRow;
      res.json({ token, user: safeUser });
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Google verification failed.' });
    }
  });
}
