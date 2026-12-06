import { GoogleGenAI, Type } from '@google/genai';
import crypto from 'crypto';
import type { Express } from 'express';
import fs from 'fs';
import path from 'path';
import {
  canUserAccessChat,
  canUserAccessFinancials,
  getAgentPermissions,
  hashPassword,
  recordSecurityEventAndNotifyAdmin,
  requireAuth,
  requireRoles,
  requireStaffOrPermission,
  sanitizeJobCardForUser,
  verifyPassword,
  type AuthedRequest,
} from './auth.ts';
import { db, generateId } from './db.ts';
import { broadcastChatEvent, broadcastToUsers, getOnlineUserIds, isUserOnline } from './ws.ts';

const PUBLIC_MEDIA_DIR = path.resolve(process.cwd(), 'data', 'public-media');

const ALLOWED_AVATAR_MIMES: Record<string, { ext: string; mime: string }> = {
  'image/png': { ext: 'png', mime: 'image/png' },
  'image/jpeg': { ext: 'jpg', mime: 'image/jpeg' },
  'image/jpg': { ext: 'jpg', mime: 'image/jpeg' },
  'image/webp': { ext: 'webp', mime: 'image/webp' },
};

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function registerMessagingRoutes(app: Express): void {
  fs.mkdirSync(PUBLIC_MEDIA_DIR, { recursive: true });

  // ==========================================================================
  // PRESENCE SNAPSHOT & QUICK MESSAGE RECIPIENT SELECTOR (Change 01 & 03)
  // ==========================================================================

  app.get('/api/presence', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'client') {
      const onlineIds = getOnlineUserIds(user.company_id);
      const hasReceptionOnline = onlineIds.some((uid) => {
        const row = db.prepare('SELECT role FROM users WHERE id = ?').get(uid) as { role: string } | undefined;
        return row?.role === 'receptionist' || row?.role === 'manager';
      });
      res.json({ onlineUserIds: [], receptionOnline: hasReceptionOnline });
      return;
    }
    res.json({ onlineUserIds: getOnlineUserIds(user.company_id) });
  });

  app.get('/api/recipients', requireAuth, requireStaffOrPermission(['receptionist', 'manager'], 'customer_management', 'view'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const rows = db
      .prepare(
        `SELECT u.id, u.name, u.email, u.phone, u.avatar_url, u.role, u.is_available,
                u.last_seen_at, u.last_login_at, u.created_at,
                wc.name AS worker_category_name,
                CASE
                  WHEN u.role = 'client' THEN (
                    SELECT c.id FROM chats c
                    WHERE c.company_id = u.company_id AND c.chat_type = 'client_reception' AND c.client_id = u.id
                    ORDER BY c.last_message_at DESC LIMIT 1
                  )
                  ELSE (
                    SELECT c.id FROM chats c
                    JOIN chat_participants cp1 ON cp1.chat_id = c.id AND cp1.user_id = ?
                    JOIN chat_participants cp2 ON cp2.chat_id = c.id AND cp2.user_id = u.id
                    WHERE c.company_id = u.company_id AND c.chat_type = 'workmate'
                      AND COALESCE(c.is_private_job, 0) = 0
                      AND COALESCE(c.is_default_group, 0) = 0
                      AND COALESCE(c.is_archived, 0) = 0
                      AND NOT EXISTS (
                        SELECT 1 FROM chat_participants cp3
                        JOIN users u3 ON u3.id = cp3.user_id
                        WHERE cp3.chat_id = c.id AND u3.role != 'manager' AND u3.id NOT IN (?, u.id)
                      )
                    ORDER BY c.last_message_at DESC LIMIT 1
                  )
                END AS existing_chat_id,
                COALESCE(
                  (SELECT MAX(c.last_message_at) FROM chats c WHERE c.client_id = u.id AND c.company_id = u.company_id),
                  u.last_seen_at,
                  u.last_login_at,
                  u.created_at
                ) AS last_activity_at
         FROM users u
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE u.company_id = ? AND u.id != ? AND u.deleted_at IS NULL AND u.is_locked = 0
         ORDER BY last_activity_at DESC, u.name ASC`
      )
      .all(user.id, user.id, user.company_id, user.id) as Array<Record<string, unknown> & { id: string }>;

    const recipients = rows.map((r) => ({
      ...r,
      is_online: isUserOnline(user.company_id, r.id),
    }));
    res.json({ recipients });
  });

  app.post('/api/chats/open-direct', requireAuth, requireStaffOrPermission(['receptionist', 'manager'], 'customer_management', 'view'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { recipientId } = req.body || {};
    if (!recipientId) {
      res.status(400).json({ error: 'Please select a valid recipient.' });
      return;
    }

    const target = db
      .prepare(
        `SELECT id, company_id, name, role, is_locked, deleted_at
         FROM users WHERE id = ? AND company_id = ? AND deleted_at IS NULL`
      )
      .get(String(recipientId), user.company_id) as
      | { id: string; company_id: string; name: string; role: string; is_locked: number }
      | undefined;

    if (!target) {
      res.status(404).json({ error: 'Selected recipient was not found.' });
      return;
    }
    if (target.id === user.id) {
      res.status(400).json({ error: 'Select another team member or customer.' });
      return;
    }

    const now = Date.now();
    if (target.role === 'client') {
      let chat = db
        .prepare(
          `SELECT c.*, u.name AS client_name, u.phone AS client_phone, u.email AS client_email, u.avatar_url AS client_avatar_url
           FROM chats c
           LEFT JOIN users u ON u.id = c.client_id
           WHERE c.company_id = ? AND c.chat_type = 'client_reception' AND c.client_id = ?
           ORDER BY c.last_message_at DESC LIMIT 1`
        )
        .get(user.company_id, target.id) as Record<string, unknown> | undefined;

      if (!chat) {
        const chatId = generateId('cht');
        db.prepare(`
          INSERT INTO chats (id, company_id, chat_type, title, client_id, last_message_at, created_at)
          VALUES (?, ?, 'client_reception', ?, ?, ?, ?)
        `).run(chatId, user.company_id, `${target.name} — Reception Desk`, target.id, now, now);

        chat = db
          .prepare(
            `SELECT c.*, u.name AS client_name, u.phone AS client_phone, u.email AS client_email, u.avatar_url AS client_avatar_url
             FROM chats c LEFT JOIN users u ON u.id = c.client_id WHERE c.id = ?`
          )
          .get(chatId) as Record<string, unknown>;

        const recAndMgr = (
          db
            .prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist','manager') AND deleted_at IS NULL")
            .all(user.company_id) as { id: string }[]
        ).map((x) => x.id);
        broadcastToUsers(user.company_id, [...recAndMgr, target.id], 'chat:created', { chat });
      }
      res.json({ chat });
      return;
    }

    // Staff-to-staff direct workmate thread (reuses existing direct thread if present)
    const existingWorkmate = db
      .prepare(
        `SELECT c.* FROM chats c
         JOIN chat_participants cp1 ON cp1.chat_id = c.id AND cp1.user_id = ?
         JOIN chat_participants cp2 ON cp2.chat_id = c.id AND cp2.user_id = ?
         WHERE c.company_id = ? AND c.chat_type = 'workmate'
           AND COALESCE(c.is_private_job, 0) = 0
           AND COALESCE(c.is_default_group, 0) = 0
           AND COALESCE(c.is_archived, 0) = 0
           AND NOT EXISTS (
             SELECT 1 FROM chat_participants cp3
             JOIN users u3 ON u3.id = cp3.user_id
             WHERE cp3.chat_id = c.id AND u3.role != 'manager' AND u3.id NOT IN (?, ?)
           )
         ORDER BY c.last_message_at DESC LIMIT 1`
      )
      .get(user.id, target.id, user.company_id, user.id, target.id) as Record<string, unknown> | undefined;

    if (existingWorkmate) {
      res.json({ chat: existingWorkmate });
      return;
    }

    const chatId = generateId('cht');
    const title = `${user.name.split(' ')[0]} & ${target.name.split(' ')[0]}`;
    const managers = db
      .prepare("SELECT id FROM users WHERE company_id = ? AND role = 'manager' AND deleted_at IS NULL")
      .all(user.company_id) as { id: string }[];
    const participantIds = new Set<string>([user.id, target.id, ...managers.map((m) => m.id)]);

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO chats (id, company_id, chat_type, title, is_private_job, created_by_id, last_message_at, created_at)
        VALUES (?, ?, 'workmate', ?, 0, ?, ?, ?)
      `).run(chatId, user.company_id, title, user.id, now, now);

      const addP = db.prepare(
        'INSERT OR IGNORE INTO chat_participants (chat_id, user_id, joined_at, participant_role) VALUES (?, ?, ?, ?)'
      );
      for (const pid of participantIds) {
        addP.run(chatId, pid, now, pid === user.id ? 'admin' : 'member');
      }
    });
    tx();

    const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
    broadcastToUsers(user.company_id, Array.from(participantIds), 'chat:created', { chat });
    res.json({ chat });
  });

  // ==========================================================================
  // WORKMATE GROUP CHAT ADMINISTRATION (Manager-Only Rules - Change 03.1)
  // ==========================================================================

  app.get('/api/chats/:chatId/participants', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (!canUserAccessChat(user, req.params.chatId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const chat = db.prepare('SELECT id, is_default_group, chat_type FROM chats WHERE id = ?').get(req.params.chatId) as
      | { id: string; is_default_group: number; chat_type: string }
      | undefined;
    if (!chat || chat.chat_type === 'client_reception') {
      res.json({ participants: [] });
      return;
    }
    const rows = db
      .prepare(
        `SELECT u.id, u.name, u.role, u.avatar_url, wc.name AS worker_category_name, cp.participant_role, cp.joined_at
         FROM chat_participants cp
         JOIN users u ON u.id = cp.user_id
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE cp.chat_id = ? AND u.deleted_at IS NULL
         ORDER BY u.role ASC, u.name ASC`
      )
      .all(req.params.chatId) as Array<Record<string, unknown> & { id: string }>;

    res.json({
      participants: rows.map((r) => ({ ...r, is_online: isUserOnline(user.company_id, r.id) })),
    });
  });

  app.post('/api/manager/groups', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { title, memberIds, setAsDefault, allowWorkerPosts } = req.body || {};
    const cleanTitle = typeof title === 'string' ? title.trim() : '';
    if (cleanTitle.length < 2) {
      res.status(400).json({ error: 'Group name must be at least 2 characters.' });
      return;
    }

    const chatId = generateId('grp');
    const now = Date.now();
    const isDefault = setAsDefault === true ? 1 : 0;
    const workerPosts = allowWorkerPosts === false ? 0 : 1;

    const selectedIds = new Set<string>([user.id]);
    if (isDefault === 1) {
      const allStaff = db
        .prepare("SELECT id FROM users WHERE company_id = ? AND role != 'client' AND deleted_at IS NULL")
        .all(user.company_id) as { id: string }[];
      for (const s of allStaff) selectedIds.add(s.id);
    } else if (Array.isArray(memberIds)) {
      for (const mid of memberIds) {
        const staff = db
          .prepare("SELECT id FROM users WHERE id = ? AND company_id = ? AND role != 'client' AND deleted_at IS NULL")
          .get(String(mid), user.company_id) as { id: string } | undefined;
        if (staff) selectedIds.add(staff.id);
      }
    }

    const tx = db.transaction(() => {
      if (isDefault === 1) {
        db.prepare('UPDATE chats SET is_default_group = 0 WHERE company_id = ?').run(user.company_id);
      }
      db.prepare(`
        INSERT INTO chats (
          id, company_id, chat_type, title, is_private_job, is_default_group,
          allow_worker_posts, created_by_id, last_message_at, created_at
        ) VALUES (?, ?, 'workmate', ?, 0, ?, ?, ?, ?, ?)
      `).run(chatId, user.company_id, cleanTitle, isDefault, workerPosts, user.id, now, now);

      const addP = db.prepare(
        'INSERT OR IGNORE INTO chat_participants (chat_id, user_id, joined_at, participant_role) VALUES (?, ?, ?, ?)'
      );
      for (const pid of selectedIds) {
        addP.run(chatId, pid, now, pid === user.id ? 'admin' : 'member');
      }

      db.prepare(`
        INSERT INTO messages (
          id, company_id, chat_id, sender_id, sender_name, sender_role, message_type, body, delivered_at, created_at
        ) VALUES (?, ?, ?, ?, ?, 'manager', 'system_notice', ?, ?, ?)
      `).run(
        generateId('msg'),
        user.company_id,
        chatId,
        user.id,
        user.name,
        `Group "${cleanTitle}" created by ${user.name}.${isDefault ? ' Designated as default team hub.' : ''}`,
        now,
        now
      );
    });

    tx();
    const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
    broadcastToUsers(user.company_id, Array.from(selectedIds), 'chat:created', { chat });
    res.json({ chat });
  });

  app.patch('/api/manager/groups/:chatId', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const existing = db
      .prepare("SELECT * FROM chats WHERE id = ? AND company_id = ? AND chat_type = 'workmate'")
      .get(req.params.chatId, user.company_id) as
      | { id: string; title: string; is_default_group: number; is_archived: number; allow_worker_posts: number }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Workmate group chat not found.' });
      return;
    }

    const { title, memberIds, setAsDefault, isArchived, allowWorkerPosts } = req.body || {};
    const now = Date.now();

    if (isArchived === true && existing.is_default_group === 1) {
      const otherDefault = db
        .prepare("SELECT id FROM chats WHERE company_id = ? AND id != ? AND is_default_group = 1 AND is_archived = 0")
        .get(user.company_id, existing.id);
      if (!otherDefault) {
        res.status(400).json({ error: 'Designate another active group as the default team hub before archiving this one.' });
        return;
      }
    }

    const tx = db.transaction(() => {
      if (setAsDefault === true) {
        db.prepare('UPDATE chats SET is_default_group = 0 WHERE company_id = ?').run(user.company_id);
      }

      db.prepare(`
        UPDATE chats SET
          title = COALESCE(?, title),
          is_default_group = COALESCE(?, is_default_group),
          is_archived = COALESCE(?, is_archived),
          archived_at = CASE WHEN ? = 1 THEN ? WHEN ? = 0 THEN NULL ELSE archived_at END,
          allow_worker_posts = COALESCE(?, allow_worker_posts)
        WHERE id = ?
      `).run(
        typeof title === 'string' && title.trim().length >= 2 ? title.trim() : null,
        setAsDefault === true ? 1 : setAsDefault === false ? 0 : null,
        typeof isArchived === 'boolean' ? (isArchived ? 1 : 0) : null,
        isArchived === true ? 1 : 0,
        now,
        isArchived === false ? 0 : 1,
        typeof allowWorkerPosts === 'boolean' ? (allowWorkerPosts ? 1 : 0) : null,
        existing.id
      );

      if (Array.isArray(memberIds)) {
        const cleanSet = new Set<string>([user.id]);
        for (const mid of memberIds) {
          const valid = db
            .prepare("SELECT id FROM users WHERE id = ? AND company_id = ? AND role != 'client' AND deleted_at IS NULL")
            .get(String(mid), user.company_id) as { id: string } | undefined;
          if (valid) cleanSet.add(valid.id);
        }
        db.prepare('DELETE FROM chat_participants WHERE chat_id = ?').run(existing.id);
        const addP = db.prepare(
          'INSERT OR IGNORE INTO chat_participants (chat_id, user_id, joined_at, participant_role) VALUES (?, ?, ?, ?)'
        );
        for (const pid of cleanSet) {
          addP.run(existing.id, pid, now, pid === user.id ? 'admin' : 'member');
        }
      }
    });

    tx();
    const updated = db.prepare('SELECT * FROM chats WHERE id = ?').get(existing.id);
    const staffIds = (
      db.prepare("SELECT id FROM users WHERE company_id = ? AND role != 'client' AND deleted_at IS NULL").all(user.company_id) as {
        id: string;
      }[]
    ).map((x) => x.id);
    broadcastToUsers(user.company_id, staffIds, 'chat:updated', { chat: updated });
    res.json({ chat: updated });
  });

  app.delete('/api/manager/groups/:chatId', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const existing = db
      .prepare("SELECT id, is_default_group, is_private_job FROM chats WHERE id = ? AND company_id = ? AND chat_type = 'workmate'")
      .get(req.params.chatId, user.company_id) as
      | { id: string; is_default_group: number; is_private_job: number }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Group chat not found.' });
      return;
    }
    if (existing.is_default_group === 1) {
      res.status(400).json({ error: 'Designate a replacement default group chat before archiving this team hub.' });
      return;
    }

    const now = Date.now();
    // Preserve full message & audit history by archiving rather than wiping audit logs
    db.prepare('UPDATE chats SET is_archived = 1, archived_at = ? WHERE id = ?').run(now, existing.id);
    const staffIds = (
      db.prepare("SELECT id FROM users WHERE company_id = ? AND role != 'client' AND deleted_at IS NULL").all(user.company_id) as {
        id: string;
      }[]
    ).map((x) => x.id);
    broadcastToUsers(user.company_id, staffIds, 'chat:archived', { chatId: existing.id });
    res.json({ ok: true, archivedAt: now });
  });

  // ==========================================================================
  // ACCOUNT PROFILE, PREFERENCES, THEME, AVATAR & PASSWORD (With Admin Alerts)
  // ==========================================================================

  app.get('/api/account/profile', requireAuth, (req: AuthedRequest, res) => {
    res.json({ user: req.authUser });
  });

  app.patch('/api/account/profile', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const {
      name,
      email,
      phone,
      preferredLanguage,
      themePreference,
      notifyEmail,
      notifySound,
      notifyJobUpdates,
    } = req.body || {};

    let cleanEmail: string | null | undefined = undefined;
    if (email !== undefined) {
      const trimmed = String(email || '').trim().toLowerCase();
      if (!trimmed) {
        res.status(400).json({ error: 'Email address cannot be empty.' });
        return;
      }
      const conflict = db
        .prepare('SELECT id FROM users WHERE company_id = ? AND lower(email) = ? AND id != ? AND deleted_at IS NULL')
        .get(user.company_id, trimmed, user.id);
      if (conflict) {
        res.status(409).json({ error: 'This email address is already in use by another account.' });
        return;
      }
      cleanEmail = trimmed;
    }

    const cleanName = name !== undefined ? String(name).trim() : undefined;
    if (cleanName !== undefined && cleanName.length < 2) {
      res.status(400).json({ error: 'Full name must be at least 2 characters.' });
      return;
    }

    const cleanLang = preferredLanguage === 'rw' ? 'rw' : preferredLanguage === 'en' ? 'en' : null;
    const cleanTheme = themePreference === 'light' ? 'light' : themePreference === 'dark' ? 'dark' : null;

    db.prepare(`
      UPDATE users SET
        name = COALESCE(?, name),
        email = COALESCE(?, email),
        phone = CASE WHEN ? THEN ? ELSE phone END,
        preferred_language = COALESCE(?, preferred_language),
        theme_preference = COALESCE(?, theme_preference),
        notify_email = COALESCE(?, notify_email),
        notify_sound = COALESCE(?, notify_sound),
        notify_job_updates = COALESCE(?, notify_job_updates)
      WHERE id = ?
    `).run(
      cleanName ?? null,
      cleanEmail ?? null,
      phone !== undefined ? 1 : 0,
      phone !== undefined ? (String(phone).trim() || null) : null,
      cleanLang,
      cleanTheme,
      notifyEmail !== undefined ? (notifyEmail ? 1 : 0) : null,
      notifySound !== undefined ? (notifySound ? 1 : 0) : null,
      notifyJobUpdates !== undefined ? (notifyJobUpdates ? 1 : 0) : null,
      user.id
    );

    const updated = db
      .prepare(
        `SELECT u.id, u.company_id, u.name, u.email, u.phone, u.auth_provider, u.role,
                u.worker_category_id, wc.name AS worker_category_name, u.desk_focus,
                u.is_available, u.is_locked, u.avatar_url, u.preferred_language,
                u.theme_preference, u.notify_email, u.notify_sound, u.notify_job_updates
         FROM users u
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE u.id = ?`
      )
      .get(user.id) as Record<string, unknown>;

    if (user.role === 'agent') {
      updated.agent_permissions = getAgentPermissions(user.id, user.company_id);
    }

    // Notify Admin if core identity fields (name, email, phone) changed
    const changedFields: string[] = [];
    if (cleanName && cleanName !== user.name) changedFields.push(`name (${user.name} -> ${cleanName})`);
    if (cleanEmail && cleanEmail !== user.email) changedFields.push(`email (${user.email || 'none'} -> ${cleanEmail})`);
    if (phone !== undefined && (String(phone).trim() || null) !== (user.phone || null)) changedFields.push('phone');

    if (changedFields.length > 0) {
      recordSecurityEventAndNotifyAdmin({
        companyId: user.company_id,
        actorId: user.id,
        targetUserId: user.id,
        eventType: 'profile_updated',
        title: `Profile Updated: ${updated.name}`,
        summary: `${updated.name} (${user.role}) updated ${changedFields.join(', ')}.`,
        details: { changedFields },
        req,
      });
    }

    res.json({ user: updated });
  });

  app.post('/api/account/avatar', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { mimeType, dataBase64, dataUrl } = req.body || {};

    let resolvedMime = typeof mimeType === 'string' ? mimeType.trim().toLowerCase() : '';
    let rawPayload = typeof dataBase64 === 'string' ? dataBase64 : '';

    if (typeof dataUrl === 'string' && dataUrl.startsWith('data:')) {
      const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl);
      if (match) {
        resolvedMime = resolvedMime || match[1].toLowerCase();
        rawPayload = rawPayload || match[2];
      }
    }

    if (!resolvedMime || !rawPayload) {
      res.status(400).json({ error: 'Profile photo mimeType and image data are required.' });
      return;
    }

    const spec = ALLOWED_AVATAR_MIMES[resolvedMime];
    if (!spec) {
      res.status(400).json({ error: 'Only PNG, JPG, and WebP profile photos are supported.' });
      return;
    }

    const rawBase64 = rawPayload.includes(',') ? rawPayload.split(',')[1] : rawPayload;
    const buffer = Buffer.from(rawBase64, 'base64');
    if (buffer.length === 0 || buffer.length > 5 * 1024 * 1024) {
      res.status(400).json({ error: 'Profile photo must be between 1 byte and 5 MB.' });
      return;
    }

    const fileName = `avatar_${crypto.randomUUID()}.${spec.ext}`;
    const dest = path.resolve(PUBLIC_MEDIA_DIR, fileName);
    if (!dest.startsWith(PUBLIC_MEDIA_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid upload path.' });
      return;
    }

    fs.writeFileSync(dest, buffer);
    const avatarUrl = `/api/public/media/${fileName}`;
    db.prepare('UPDATE users SET avatar_url = ? WHERE id = ?').run(avatarUrl, user.id);

    const updated = db
      .prepare(
        `SELECT u.id, u.company_id, u.name, u.email, u.phone, u.auth_provider, u.role,
                u.worker_category_id, wc.name AS worker_category_name, u.desk_focus,
                u.is_available, u.is_locked, u.avatar_url, u.preferred_language,
                u.theme_preference, u.notify_email, u.notify_sound, u.notify_job_updates
         FROM users u
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE u.id = ?`
      )
      .get(user.id) as Record<string, unknown>;

    if (user.role === 'agent') {
      updated.agent_permissions = getAgentPermissions(user.id, user.company_id);
    }

    res.json({ avatarUrl, user: updated });
  });

  app.post('/api/account/password', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { currentPassword, newPassword } = req.body || {};
    if (!newPassword || String(newPassword).length < 6) {
      res.status(400).json({ error: 'New password must be at least 6 characters.' });
      return;
    }

    const row = db
      .prepare('SELECT password_hash, auth_provider FROM users WHERE id = ?')
      .get(user.id) as { password_hash: string | null; auth_provider: string } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    if (row.password_hash) {
      if (!currentPassword || !verifyPassword(String(currentPassword), row.password_hash)) {
        res.status(403).json({ error: 'Current password is incorrect.' });
        return;
      }
    }

    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
      hashPassword(String(newPassword)),
      user.id
    );

    recordSecurityEventAndNotifyAdmin({
      companyId: user.company_id,
      actorId: user.id,
      targetUserId: user.id,
      eventType: 'password_changed',
      title: `Password Changed: ${user.name}`,
      summary: `${user.name} (${user.role}) updated their account password.`,
      req,
    });

    res.json({ ok: true, message: 'Password updated successfully.' });
  });

  // ==========================================================================
  // CLIENT DIRECT MESSAGING (Contact Us / Chat with Our Team without an Order)
  // ==========================================================================

  app.post('/api/chats/direct', requireAuth, requireRoles('client'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { subject, initialMessage, lang } = req.body || {};
    const isRw = lang === 'rw' || user.preferred_language === 'rw';
    const now = Date.now();

    const priorChatsCount = db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM chats WHERE company_id = ? AND client_id = ? AND chat_type = 'client_reception'`
      )
      .get(user.company_id, user.id) as { cnt: number };
    const isFirstTimeClient = priorChatsCount.cnt === 0;

    const chat = db
      .prepare(
        `SELECT * FROM chats
         WHERE company_id = ? AND client_id = ? AND chat_type = 'client_reception' AND catalog_item_id IS NULL
         ORDER BY last_message_at DESC LIMIT 1`
      )
      .get(user.company_id, user.id) as Record<string, unknown> | undefined;

    let chatId: string;
    const cleanSubject = typeof subject === 'string' && subject.trim() ? subject.trim().slice(0, 90) : '';
    const cleanInitMsg = typeof initialMessage === 'string' ? initialMessage.trim() : '';

    const tx = db.transaction(() => {
      let createdNew = false;
      if (!chat) {
        createdNew = true;
        chatId = generateId('cht');
        const title = cleanSubject ? `${user.name} — ${cleanSubject}` : `${user.name} — Direct Inquiry`;
        db.prepare(`
          INSERT INTO chats (
            id, company_id, chat_type, title, client_id, catalog_item_id,
            first_client_message_at, last_message_at, created_at
          ) VALUES (?, ?, 'client_reception', ?, ?, NULL, ?, ?, ?)
        `).run(chatId, user.company_id, title, user.id, now, now, now);
      } else {
        chatId = String(chat.id);
        db.prepare('UPDATE chats SET last_message_at = ? WHERE id = ?').run(now, chatId);
      }

      if (cleanInitMsg) {
        db.prepare(`
          INSERT INTO messages (
            id, company_id, chat_id, sender_id, sender_name, sender_role,
            message_type, body, delivered_at, created_at
          ) VALUES (?, ?, ?, ?, ?, 'client', 'text', ?, ?, ?)
        `).run(generateId('msg'), user.company_id, chatId, user.id, user.name, cleanInitMsg, now, now);
      }

      if (isFirstTimeClient || createdNew) {
        db.prepare(`
          INSERT INTO messages (
            id, company_id, chat_id, sender_id, sender_name, sender_role,
            message_type, body, delivered_at, created_at
          ) VALUES (?, ?, ?, NULL, 'Reception Desk', 'receptionist', 'system_notice', ?, ?, ?)
        `).run(
          generateId('msg'),
          user.company_id,
          chatId,
          isRw
            ? 'Murakaza neza kuri ONE AND ONLY DESIGNERS GROUP LTD! Andika ikibazo cyawe cyangwa igitekerezo — reception yacu iragusubiza hano.'
            : 'Welcome to ONE AND ONLY DESIGNERS GROUP LTD! Send us a message, photo, or voice note and our reception team will assist you right here.',
          now + 1,
          now + 1
        );
      }

      const receptionists = db
        .prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist', 'manager') AND deleted_at IS NULL")
        .all(user.company_id) as { id: string }[];

      const insertNotif = db.prepare(`
        INSERT INTO notifications (id, company_id, user_id, kind, title, body, link_chat_id, created_at)
        VALUES (?, ?, ?, 'direct_client_chat', ?, ?, ?, ?)
      `);
      for (const r of receptionists) {
        insertNotif.run(
          generateId('ntf'),
          user.company_id,
          r.id,
          `Direct Inquiry: ${user.name}`,
          cleanInitMsg || cleanSubject || 'Started a direct chat with reception.',
          chatId,
          now
        );
      }
    });

    tx();

    const updatedChat = db
      .prepare(
        `SELECT c.*, u.name AS client_name, u.phone AS client_phone, u.email AS client_email, u.avatar_url AS client_avatar_url
         FROM chats c
         LEFT JOIN users u ON u.id = c.client_id
         WHERE c.id = ?`
      )
      .get(chatId!);

    const receptionAndManagerIds = (
      db
        .prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist', 'manager') AND deleted_at IS NULL")
        .all(user.company_id) as { id: string }[]
    ).map((r) => r.id);

    broadcastToUsers(user.company_id, [...receptionAndManagerIds, user.id], 'chat:created', {
      chat: updatedChat,
    });
    broadcastToUsers(user.company_id, receptionAndManagerIds, 'notification:new', {
      title: `Direct Inquiry: ${user.name}`,
    });

    const recentMessages = db
      .prepare('SELECT * FROM messages WHERE chat_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 2')
      .all(chatId!);
    for (const m of recentMessages.reverse()) {
      broadcastChatEvent(user.company_id, chatId!, 'message:new', { message: m });
    }

    res.json({ chat: updatedChat, isFirstTimeClient });
  });

  // ==========================================================================
  // MESSAGE DELIVERY & PER-USER / GROUP READ RECEIPTS (Change 03.3)
  // ==========================================================================

  app.post('/api/chats/:chatId/read', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const chatId = req.params.chatId;

    if (!canUserAccessChat(user, chatId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const chat = db
      .prepare('SELECT id, chat_type, is_private_job, is_default_group FROM chats WHERE id = ?')
      .get(chatId) as { id: string; chat_type: string; is_private_job: number; is_default_group: number } | undefined;
    if (!chat) {
      res.status(404).json({ error: 'Chat not found.' });
      return;
    }

    const now = Date.now();
    const unreadMsgs = db
      .prepare(
        `SELECT id, sender_id, created_at
         FROM messages
         WHERE chat_id = ? AND deleted_at IS NULL AND (sender_id IS NULL OR sender_id != ?)`
      )
      .all(chatId, user.id) as Array<{ id: string; sender_id: string | null; created_at: number }>;

    const isGroupChat =
      chat.chat_type === 'workmate' &&
      chat.is_private_job !== 1 &&
      (chat.is_default_group === 1 ||
        (
          db.prepare('SELECT COUNT(*) AS cnt FROM chat_participants WHERE chat_id = ?').get(chatId) as {
            cnt: number;
          }
        ).cnt > 2);

    const activeParticipantIds = isGroupChat
      ? (
          db
            .prepare(
              `SELECT cp.user_id FROM chat_participants cp
               JOIN users u ON u.id = cp.user_id
               WHERE cp.chat_id = ? AND u.deleted_at IS NULL AND u.is_locked = 0`
            )
            .all(chatId) as { user_id: string }[]
        ).map((x) => x.user_id)
      : [];

    let updatedCount = 0;
    const fullyReadIds: string[] = [];

    const tx = db.transaction(() => {
      const upsertReceipt = db.prepare(`
        INSERT INTO message_read_receipts (message_id, user_id, delivered_at, read_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(message_id, user_id) DO UPDATE SET
          delivered_at = COALESCE(message_read_receipts.delivered_at, excluded.delivered_at),
          read_at = COALESCE(message_read_receipts.read_at, excluded.read_at)
      `);

      for (const m of unreadMsgs) {
        const existingReceipt = db
          .prepare('SELECT read_at FROM message_read_receipts WHERE message_id = ? AND user_id = ?')
          .get(m.id, user.id) as { read_at: number | null } | undefined;

        if (!existingReceipt || !existingReceipt.read_at) {
          updatedCount++;
        }
        upsertReceipt.run(m.id, user.id, m.created_at, now);

        if (!isGroupChat) {
          db.prepare(
            'UPDATE messages SET read_at = COALESCE(read_at, ?), delivered_at = COALESCE(delivered_at, created_at) WHERE id = ?'
          ).run(now, m.id);
          fullyReadIds.push(m.id);
        } else {
          // For group chats, mark scalar messages.read_at ONLY when every active group recipient (excluding sender) has read
          const otherRecipients = activeParticipantIds.filter((pid) => pid !== m.sender_id);
          if (otherRecipients.length > 0) {
            const readCountRow = db
              .prepare(
                `SELECT COUNT(*) AS cnt FROM message_read_receipts
                 WHERE message_id = ? AND read_at IS NOT NULL AND user_id != COALESCE(?, '')`
              )
              .get(m.id, m.sender_id || '') as { cnt: number };
            if (readCountRow.cnt >= otherRecipients.length) {
              db.prepare('UPDATE messages SET read_at = COALESCE(read_at, ?) WHERE id = ?').run(now, m.id);
              fullyReadIds.push(m.id);
            }
          }
        }
      }
    });

    tx();

    if (updatedCount > 0 || fullyReadIds.length > 0) {
      broadcastChatEvent(user.company_id, chatId, 'chat:read', {
        readerId: user.id,
        readerName: user.name,
        readAt: now,
        isGroupChat,
        fullyReadMessageIds: fullyReadIds,
      });
    }

    res.json({ ok: true, updated: updatedCount, readAt: now, fullyReadMessageIds: fullyReadIds });
  });

  app.get('/api/messages/:messageId/receipts', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const msg = db
      .prepare('SELECT id, chat_id, sender_id, company_id FROM messages WHERE id = ? AND company_id = ? AND deleted_at IS NULL')
      .get(req.params.messageId, user.company_id) as
      | { id: string; chat_id: string; sender_id: string | null; company_id: string }
      | undefined;

    if (!msg) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    if (!canUserAccessChat(user, msg.chat_id)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (user.role === 'client') {
      res.json({ receipts: [] });
      return;
    }

    const receipts = db
      .prepare(
        `SELECT u.id AS user_id, u.name AS user_name, u.role AS user_role, u.avatar_url,
                r.delivered_at, r.read_at
         FROM chat_participants cp
         JOIN users u ON u.id = cp.user_id
         LEFT JOIN message_read_receipts r ON r.message_id = ? AND r.user_id = u.id
         WHERE cp.chat_id = ? AND u.deleted_at IS NULL AND u.id != COALESCE(?, '')
         ORDER BY r.read_at DESC NULLS LAST, u.name ASC`
      )
      .all(msg.id, msg.chat_id, msg.sender_id || '');

    res.json({ receipts });
  });

  // ==========================================================================
  // AI CHAT SUMMARIZATION — STRICTLY STAFF ONLY (Never accessible to clients)
  // ==========================================================================

  app.post(
    '/api/chats/:chatId/summarize',
    requireAuth,
    requireRoles('receptionist', 'manager', 'worker', 'agent'),
    async (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const chatId = req.params.chatId;

      if (!canUserAccessChat(user, chatId)) {
        res.status(403).json({ error: 'You do not have permission to summarize this conversation.' });
        return;
      }

      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'Gemini AI summarization requires GEMINI_API_KEY configured in server environment secrets.',
        });
        return;
      }

      const chat = db
        .prepare(
          `SELECT c.*, u.name AS client_name, ci.title_en AS item_title_en
           FROM chats c
           LEFT JOIN users u ON u.id = c.client_id
           LEFT JOIN catalog_items ci ON ci.id = c.catalog_item_id
           WHERE c.id = ?`
        )
        .get(chatId) as
        | {
            id: string;
            title: string;
            chat_type: string;
            client_name: string | null;
            item_title_en: string | null;
            job_card_id: string | null;
          }
        | undefined;

      if (!chat) {
        res.status(404).json({ error: 'Chat not found.' });
        return;
      }

      const rows = db
        .prepare(
          `SELECT sender_name, sender_role, message_type, body, audio_duration_sec, attachment_ids_json, job_card_id, created_at
           FROM messages
           WHERE chat_id = ? AND deleted_at IS NULL
           ORDER BY created_at DESC
           LIMIT 60`
        )
        .all(chatId) as Array<{
        sender_name: string;
        sender_role: string;
        message_type: string;
        body: string;
        audio_duration_sec: number | null;
        attachment_ids_json: string;
        job_card_id: string | null;
        created_at: number;
      }>;

      if (rows.length === 0) {
        res.json({
          summary: {
            shortSummary: 'This conversation has no messages yet.',
            mainRequirements: [],
            instructionsAndDeadlines: [],
            pendingQuestions: [],
            urgencyLevel: 'low',
            generatedAt: Date.now(),
          },
        });
        return;
      }

      const getAttNames = db.prepare('SELECT original_name, mime_type FROM attachments WHERE id = ?');
      const getJob = db.prepare(
        'SELECT job_number, job_title, status, job_date, due_time, size_spec, description, is_urgent, agreed_price_rwf, balance_rwf FROM job_cards WHERE id = ?'
      );

      const transcriptLines = rows.reverse().map((m) => {
        const ts = new Date(m.created_at).toISOString().slice(0, 16).replace('T', ' ');
        let line = `[${ts}] ${m.sender_name} (${m.sender_role}, ${m.message_type}): ${m.body || ''}`;
        if (m.message_type === 'voice_note') {
          line += ` [Voice note ${Math.round(m.audio_duration_sec || 0)}s]`;
        }
        const attIds: string[] = JSON.parse(m.attachment_ids_json || '[]');
        if (attIds.length > 0) {
          const attNames = attIds
            .map((id) => getAttNames.get(id) as { original_name: string; mime_type: string } | undefined)
            .filter(Boolean)
            .map((a) => `${a!.original_name} (${a!.mime_type})`);
          if (attNames.length > 0) {
            line += ` [Attachments: ${attNames.join(', ')}]`;
          }
        }
        if (m.job_card_id) {
          const rawJob = getJob.get(m.job_card_id) as Record<string, unknown> | undefined;
          if (rawJob) {
            const safeJob = sanitizeJobCardForUser(rawJob, user);
            line += ` [JobCard: ${JSON.stringify(safeJob)}]`;
          }
        }
        return line;
      });

      const prompt = `You are an internal operations assistant for ONE AND ONLY DESIGNERS GROUP LTD (a graphic design, large-format print, photography, and cinematography studio in Nyamasheke, Rwanda).
Analyze the conversation transcript below for staff member ${user.name} (${user.role}).
Note: Messages may be in English or Kinyarwanda. Return the structured summary in clear English (preserving specific Kinyarwanda terms, sizes, quantities, names, and deadlines accurately).
${!canUserAccessFinancials(user) ? 'IMPORTANT: Never infer or include any financial/payment pricing details for this staff account.' : ''}

Conversation Title: ${chat.title}
${chat.client_name ? `Client: ${chat.client_name}` : ''}
${chat.item_title_en ? `Catalog Service: ${chat.item_title_en}` : ''}

Transcript:
${transcriptLines.join('\n')}`;

      try {
        const callGemini = () =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: prompt,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  shortSummary: {
                    type: Type.STRING,
                    description: 'A crisp 1-3 sentence executive summary of the conversation and current status.',
                  },
                  mainRequirements: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description: 'Key client deliverables, dimensions, quantities, formats, or shoot details requested.',
                  },
                  instructionsAndDeadlines: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description: 'Important production instructions, delivery preferences, dates, and deadlines.',
                  },
                  pendingQuestions: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description: 'Open questions, missing files, unconfirmed approvals, or unresolved blockers.',
                  },
                  urgencyLevel: {
                    type: Type.STRING,
                    description: 'One of: low, normal, high',
                  },
                },
                required: [
                  'shortSummary',
                  'mainRequirements',
                  'instructionsAndDeadlines',
                  'pendingQuestions',
                  'urgencyLevel',
                ],
              },
            },
          });

        let response;
        try {
          response = await callGemini();
        } catch (firstErr) {
          const msg = firstErr instanceof Error ? firstErr.message : '';
          if (/503|UNAVAILABLE|429|high demand/i.test(msg)) {
            await new Promise((resolve) => setTimeout(resolve, 900));
            response = await callGemini();
          } else {
            throw firstErr;
          }
        }

        const parsed = JSON.parse(response.text || '{}') as {
          shortSummary?: string;
          mainRequirements?: string[];
          instructionsAndDeadlines?: string[];
          pendingQuestions?: string[];
          urgencyLevel?: string;
        };

        res.json({
          summary: {
            shortSummary: parsed.shortSummary || 'Conversation summarized.',
            mainRequirements: Array.isArray(parsed.mainRequirements) ? parsed.mainRequirements : [],
            instructionsAndDeadlines: Array.isArray(parsed.instructionsAndDeadlines)
              ? parsed.instructionsAndDeadlines
              : [],
            pendingQuestions: Array.isArray(parsed.pendingQuestions) ? parsed.pendingQuestions : [],
            urgencyLevel:
              parsed.urgencyLevel === 'high' || parsed.urgencyLevel === 'low' ? parsed.urgencyLevel : 'normal',
            generatedAt: Date.now(),
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI summarization failed.';
        const friendly = /503|UNAVAILABLE|high demand/i.test(msg)
          ? 'AI summarization service is temporarily busy. Please try again in a few seconds.'
          : `AI summarization error: ${msg}`;
        res.status(/503|UNAVAILABLE/i.test(msg) ? 503 : 502).json({ error: friendly });
      }
    }
  );
}
