import type { Express } from 'express';
import {
  canUserAccessFinancials,
  getDefaultAgentPermissions,
  getKigaliDateString,
  hasAgentPermission,
  hashPassword,
  ensureUserInDefaultGroup,
  recordSecurityEventAndNotifyAdmin,
  requireAuth,
  requireRoles,
  requireStaffOrPermission,
  sanitizeJobCardForUser,
  type AgentPermissionSet,
  type AuthUser,
  type AuthedRequest,
} from './auth.ts';
import { db, generateId } from './db.ts';
import { broadcastChatEvent, broadcastToStaff, broadcastToUsers, isUserOnline } from './ws.ts';

export function logActivity(params: {
  companyId: string;
  entityType: string;
  entityId: string;
  action: string;
  summary: string;
  user?: Pick<AuthUser, 'id' | 'name' | 'role'> | null;
  metadata?: Record<string, unknown>;
}): void {
  try {
    db.prepare(`
      INSERT INTO activity_logs (
        id, company_id, entity_type, entity_id, action, summary,
        actor_id, actor_name, actor_role, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      generateId('act'),
      params.companyId,
      params.entityType,
      params.entityId,
      params.action,
      params.summary,
      params.user?.id || null,
      params.user?.name || 'System',
      params.user?.role || 'system',
      params.metadata ? JSON.stringify(params.metadata) : null,
      Date.now()
    );
  } catch {
    // non-fatal audit log write
  }
}

function isPhotographerUser(user: Pick<AuthUser, 'role' | 'worker_category_id' | 'worker_category_name'>): boolean {
  if (user.role !== 'worker') return false;
  return (
    user.worker_category_id === 'cat_photographer' ||
    (user.worker_category_name || '').toLowerCase().includes('photo')
  );
}

function formatKigaliIsoMinute(ts = Date.now()): string {
  return new Date(ts).toLocaleString('sv-SE', { timeZone: 'Africa/Kigali' }).slice(0, 16).replace(' ', 'T');
}

function hydratePhotoTask(row: Record<string, unknown>) {
  const attIds: string[] = (() => {
    try {
      return JSON.parse(String(row.delivered_attachment_ids_json || '[]'));
    } catch {
      return [];
    }
  })();
  const getAtt = db.prepare(
    'SELECT id, original_name, mime_type, size_bytes, attachment_kind, download_token, expires_at FROM attachments WHERE id = ?'
  );
  const attachments = attIds.map((id) => getAtt.get(id)).filter(Boolean);
  const nowKigaliIso = formatKigaliIsoMinute();
  const expected = String(row.expected_delivery_datetime || '');
  const isOverdue = Boolean(row.status !== 'Delivered' && expected && expected < nowKigaliIso);
  return {
    ...row,
    attachments,
    delivered_attachments: attachments,
    is_overdue: isOverdue,
  };
}

export function registerV2Routes(app: Express): void {
  // ============================================================================
  // 1. ACTIVE PHOTOGRAPHERS ONLY (Strictly no Graphic Designers)
  // ============================================================================

  app.get(
    '/api/staff/photographers',
    requireAuth,
    requireStaffOrPermission(['receptionist', 'manager', 'worker'], 'studio_management', 'view'),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const rows = db
        .prepare(
          `SELECT u.id, u.name, u.email, u.phone, u.avatar_url, u.is_available, u.last_seen_at,
                  wc.id AS worker_category_id, wc.name AS worker_category_name, wc.job_card_template
           FROM users u
           JOIN worker_categories wc ON wc.id = u.worker_category_id
           WHERE u.company_id = ?
             AND u.role = 'worker'
             AND u.deleted_at IS NULL
             AND u.is_locked = 0
             AND (wc.job_card_template = 'photography' OR lower(wc.name) LIKE '%photo%')
           ORDER BY u.name ASC`
        )
        .all(user.company_id) as Array<Record<string, unknown> & { id: string }>;

      res.json({
        photographers: rows.map((p) => ({
          ...p,
          is_online: isUserOnline(user.company_id, p.id),
        })),
      });
    }
  );

  // ============================================================================
  // 2. PHOTO EDITING QUEUE, UNDELIVERED PHOTOS & RECEPTION-ONLY DELIVERY
  // ============================================================================

  app.get('/api/photo-tasks', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const allowed =
      user.role === 'manager' ||
      user.role === 'receptionist' ||
      isPhotographerUser(user) ||
      (user.role === 'agent' && hasAgentPermission(user, 'studio_management', 'view'));

    if (!allowed) {
      res.status(403).json({ error: 'Only authorized Photographers, Receptionists, Manager, or Studio Agents can access Undelivered Photos.' });
      return;
    }

    const { status, photographerId, date, startDate, endDate, search, overdueOnly } = req.query;
    const conds: string[] = ['pt.company_id = ?', 'st.is_reversed = 0'];
    const params: unknown[] = [user.company_id];

    if (status === 'undelivered') {
      conds.push("pt.status != 'Delivered'");
    } else if (typeof status === 'string' && status.trim() && status !== 'all') {
      conds.push('pt.status = ?');
      params.push(status.trim());
    }

    if (photographerId === 'unassigned') {
      conds.push('pt.claimed_by_id IS NULL');
    } else if (typeof photographerId === 'string' && photographerId.trim() && photographerId !== 'all') {
      conds.push('(pt.photographer_id = ? OR pt.claimed_by_id = ?)');
      params.push(photographerId.trim(), photographerId.trim());
    }

    if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      conds.push('substr(pt.session_datetime, 1, 10) = ?');
      params.push(date);
    } else {
      if (typeof startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
        conds.push('substr(pt.session_datetime, 1, 10) >= ?');
        params.push(startDate);
      }
      if (typeof endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
        conds.push('substr(pt.session_datetime, 1, 10) <= ?');
        params.push(endDate);
      }
    }

    if (typeof search === 'string' && search.trim()) {
      const like = `%${search.trim().toLowerCase()}%`;
      conds.push(
        "(lower(pt.client_name) LIKE ? OR lower(pt.tx_ref) LIKE ? OR lower(pt.service_type) LIKE ? OR lower(COALESCE(p.name,'')) LIKE ? OR lower(COALESCE(pt.client_phone,'')) LIKE ?)"
      );
      params.push(like, like, like, like, like);
    }

    const rows = db
      .prepare(
        `SELECT pt.*,
                p.name AS photographer_name,
                c.name AS claimed_by_name,
                comp.name AS completed_by_name,
                del.name AS delivered_by_name,
                st.agreed_price_rwf, st.amount_paid_rwf, st.balance_rwf, st.payment_method,
                st.payment_status, st.notes AS session_notes
         FROM photo_tasks pt
         JOIN studio_transactions st ON st.id = pt.studio_transaction_id
         LEFT JOIN users p ON p.id = pt.photographer_id
         LEFT JOIN users c ON c.id = pt.claimed_by_id
         LEFT JOIN users comp ON comp.id = pt.completed_by_id
         LEFT JOIN users del ON del.id = pt.delivered_by_id
         WHERE ${conds.join(' AND ')}
         ORDER BY CASE WHEN pt.status = 'Delivered' THEN 1 ELSE 0 END ASC,
                  pt.expected_delivery_datetime ASC,
                  pt.created_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const hideFinancials = !canUserAccessFinancials(user);
    let tasks = rows.map((r) => {
      const hydrated = hydratePhotoTask(r);
      if (hideFinancials) {
        const {
          agreed_price_rwf: _a,
          amount_paid_rwf: _p,
          balance_rwf: _b,
          payment_method: _pm,
          ...safe
        } = hydrated as Record<string, unknown>;
        return safe;
      }
      return hydrated;
    });

    if (overdueOnly === '1') {
      tasks = tasks.filter((t) => Boolean((t as { is_overdue?: boolean }).is_overdue));
    }

    const undeliveredCount = tasks.filter((t) => (t as { status?: string }).status !== 'Delivered').length;
    const overdueCount = tasks.filter((t) => Boolean((t as { is_overdue?: boolean }).is_overdue)).length;

    res.json({
      tasks,
      counts: {
        total: tasks.length,
        undelivered: undeliveredCount,
        overdue: overdueCount,
      },
    });
  });

  app.post('/api/photo-tasks/:taskId/claim', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const allowed =
      user.role === 'manager' ||
      user.role === 'receptionist' ||
      isPhotographerUser(user) ||
      (user.role === 'agent' && hasAgentPermission(user, 'studio_management', 'edit'));

    if (!allowed) {
      res.status(403).json({ error: 'Only authorized photographers or supervisors can claim a photo task.' });
      return;
    }

    const targetId =
      user.role === 'manager' || user.role === 'receptionist'
        ? String(req.body?.photographerId || user.id)
        : user.id;

    const existing = db
      .prepare('SELECT * FROM photo_tasks WHERE id = ? AND company_id = ?')
      .get(req.params.taskId, user.company_id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Photo editing task not found.' });
      return;
    }

    const now = Date.now();
    const info = db
      .prepare(
        `UPDATE photo_tasks
         SET claimed_by_id = ?,
             photographer_id = COALESCE(photographer_id, ?),
             status = CASE WHEN status = 'Pending Editing' THEN 'Editing' ELSE status END,
             updated_at = ?
         WHERE id = ? AND company_id = ? AND (claimed_by_id IS NULL OR claimed_by_id = ? OR ? IN ('manager','receptionist'))`
      )
      .run(targetId, targetId, now, req.params.taskId, user.company_id, user.id, user.role);

    if (info.changes === 0) {
      res.status(409).json({ error: 'This photo session has already been claimed by another photographer.' });
      return;
    }

    logActivity({
      companyId: user.company_id,
      entityType: 'photo_task',
      entityId: String(existing.id),
      action: 'claim',
      summary: `${user.name} claimed photo task ${existing.tx_ref} (${existing.client_name})`,
      user,
    });

    const updated = db.prepare('SELECT * FROM photo_tasks WHERE id = ?').get(existing.id) as Record<string, unknown>;
    const hydrated = hydratePhotoTask(updated);
    broadcastToStaff(user.company_id, 'photo_task:updated', () => ({ task: hydrated }));
    res.json({ task: hydrated });
  });

  app.patch('/api/photo-tasks/:taskId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const allowed =
      user.role === 'manager' ||
      user.role === 'receptionist' ||
      isPhotographerUser(user) ||
      (user.role === 'agent' && hasAgentPermission(user, 'studio_management', 'edit'));

    if (!allowed) {
      res.status(403).json({ error: 'Permission denied.' });
      return;
    }

    const existing = db
      .prepare('SELECT * FROM photo_tasks WHERE id = ? AND company_id = ?')
      .get(req.params.taskId, user.company_id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Photo task not found.' });
      return;
    }

    const { status, photographerId, uploadLinkUrl, expectedDeliveryDatetime, photosToDeliver, attachmentIds, completionNotes } =
      req.body || {};

    if (status === 'Delivered') {
      res.status(403).json({
        error: 'Final customer delivery must be performed by an authorized Receptionist via the Deliver action.',
      });
      return;
    }

    const validNonDeliveryStatuses = ['Pending Editing', 'Editing', 'Editing Completed', 'Awaiting Upload', 'Ready for Delivery'];
    const nextStatus = validNonDeliveryStatuses.includes(status) ? status : String(existing.status);

    let nextPhotographerId = existing.photographer_id as string | null;
    let nextClaimedById = existing.claimed_by_id as string | null;
    if (photographerId && (user.role === 'manager' || user.role === 'receptionist' || hasAgentPermission(user, 'studio_management', 'assign'))) {
      const pRow = db
        .prepare(
          `SELECT u.id, u.name FROM users u
           JOIN worker_categories wc ON wc.id = u.worker_category_id
           WHERE u.id = ? AND u.company_id = ? AND u.role = 'worker' AND u.deleted_at IS NULL
             AND (wc.job_card_template = 'photography' OR lower(wc.name) LIKE '%photo%')`
        )
        .get(String(photographerId), user.company_id) as { id: string; name: string } | undefined;
      if (!pRow) {
        res.status(400).json({ error: 'Reassigned employee must be an active Photographer.' });
        return;
      }
      nextPhotographerId = pRow.id;
      nextClaimedById = pRow.id;
    }

    const mergedAtts: string[] = Array.isArray(attachmentIds)
      ? attachmentIds.slice(0, 60).map(String)
      : (() => {
          try {
            return JSON.parse(String(existing.delivered_attachment_ids_json || '[]'));
          } catch {
            return [];
          }
        })();

    const now = Date.now();
    db.prepare(`
      UPDATE photo_tasks SET
        status = ?,
        photographer_id = ?,
        claimed_by_id = ?,
        upload_link_url = CASE WHEN ? THEN ? ELSE upload_link_url END,
        expected_delivery_datetime = COALESCE(NULLIF(?, ''), expected_delivery_datetime),
        photos_to_deliver = COALESCE(?, photos_to_deliver),
        delivered_attachment_ids_json = ?,
        completion_notes = COALESCE(NULLIF(?, ''), completion_notes),
        updated_at = ?
      WHERE id = ?
    `).run(
      nextStatus,
      nextPhotographerId,
      nextClaimedById,
      uploadLinkUrl !== undefined ? 1 : 0,
      uploadLinkUrl ? String(uploadLinkUrl).trim().slice(0, 500) : null,
      expectedDeliveryDatetime ? String(expectedDeliveryDatetime).trim() : '',
      photosToDeliver !== undefined && photosToDeliver !== null && photosToDeliver !== ''
        ? Math.max(0, Math.floor(Number(photosToDeliver)))
        : null,
      JSON.stringify(mergedAtts),
      completionNotes ? String(completionNotes).trim() : '',
      now,
      existing.id
    );

    const updated = db.prepare('SELECT * FROM photo_tasks WHERE id = ?').get(existing.id) as Record<string, unknown>;
    const hydrated = hydratePhotoTask(updated);
    broadcastToStaff(user.company_id, 'photo_task:updated', () => ({ task: hydrated }));
    res.json({ task: hydrated });
  });

  app.post('/api/photo-tasks/:taskId/complete', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const allowed =
      isPhotographerUser(user) ||
      user.role === 'manager' ||
      (user.role === 'agent' && hasAgentPermission(user, 'studio_management', 'edit'));

    if (!allowed) {
      res.status(403).json({ error: 'Only authorized Photographers or Manager can submit editing completion.' });
      return;
    }

    const existing = db
      .prepare('SELECT * FROM photo_tasks WHERE id = ? AND company_id = ?')
      .get(req.params.taskId, user.company_id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Photo task not found.' });
      return;
    }

    // Prevent duplicate completion notifications / events
    if (['Editing Completed', 'Ready for Delivery', 'Delivered'].includes(String(existing.status))) {
      res.status(409).json({
        error: `Editing for ${existing.tx_ref} is already marked "${existing.status}". Duplicate completion prevented.`,
      });
      return;
    }

    const { completionNotes, attachmentIds, uploadLinkUrl, photosReady } = req.body || {};
    const cleanNotes = typeof completionNotes === 'string' ? completionNotes.trim() : '';
    const cleanLink = typeof uploadLinkUrl === 'string' && uploadLinkUrl.trim() ? uploadLinkUrl.trim().slice(0, 500) : null;
    const prevAtts: string[] = (() => {
      try {
        return JSON.parse(String(existing.delivered_attachment_ids_json || '[]'));
      } catch {
        return [];
      }
    })();
    const attIds: string[] = Array.isArray(attachmentIds) && attachmentIds.length > 0
      ? attachmentIds.slice(0, 60).map(String)
      : prevAtts;

    const nextStatus = attIds.length > 0 || cleanLink || existing.upload_link_url ? 'Ready for Delivery' : 'Editing Completed';
    const now = Date.now();
    const notifyUserIds: string[] = [];

    const tx = db.transaction(() => {
      db.prepare(`
        UPDATE photo_tasks SET
          status = ?,
          photographer_id = COALESCE(photographer_id, ?),
          claimed_by_id = COALESCE(claimed_by_id, ?),
          completed_by_id = ?,
          editing_completed_at = ?,
          completion_notes = COALESCE(NULLIF(?, ''), completion_notes),
          upload_link_url = COALESCE(?, upload_link_url),
          delivered_attachment_ids_json = ?,
          photos_to_deliver = COALESCE(?, photos_to_deliver),
          updated_at = ?
        WHERE id = ?
      `).run(
        nextStatus,
        user.id,
        user.id,
        user.id,
        now,
        cleanNotes,
        cleanLink,
        JSON.stringify(attIds),
        photosReady !== undefined && photosReady !== '' ? Math.max(0, Math.floor(Number(photosReady))) : null,
        now,
        existing.id
      );

      if (photosReady !== undefined && photosReady !== '') {
        db.prepare('UPDATE studio_transactions SET photos_to_deliver = ?, updated_at = ? WHERE id = ?').run(
          Math.max(0, Math.floor(Number(photosReady))),
          now,
          existing.studio_transaction_id
        );
      }

      const targets = db
        .prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist', 'manager') AND deleted_at IS NULL")
        .all(user.company_id) as { id: string }[];
      const insertNotif = db.prepare(`
        INSERT INTO notifications (id, company_id, user_id, kind, title, body, link_job_id, created_at)
        VALUES (?, ?, ?, 'photo_task_completed', ?, ?, ?, ?)
      `);
      for (const t of targets) {
        notifyUserIds.push(t.id);
        insertNotif.run(
          generateId('ntf'),
          user.company_id,
          t.id,
          `Photos Edited & Submitted: ${existing.tx_ref}`,
          `${user.name} completed editing for ${existing.client_name} (${nextStatus}). Reception may now release final delivery to the customer.`,
          String(existing.id),
          now
        );
      }
    });

    tx();

    logActivity({
      companyId: user.company_id,
      entityType: 'photo_task',
      entityId: String(existing.id),
      action: 'editing_completed',
      summary: `${user.name} completed editing for ${existing.tx_ref} (${existing.client_name}) — submitted to Reception`,
      user,
      metadata: { nextStatus, attachmentsCount: attIds.length },
    });

    const updated = db.prepare('SELECT * FROM photo_tasks WHERE id = ?').get(existing.id) as Record<string, unknown>;
    const hydrated = hydratePhotoTask(updated);
    broadcastToStaff(user.company_id, 'photo_task:updated', () => ({ task: hydrated }));
    if (notifyUserIds.length > 0) {
      broadcastToUsers(user.company_id, notifyUserIds, 'notification:new', {
        kind: 'photo_task_completed',
        title: `Photos Edited & Submitted: ${existing.tx_ref}`,
      });
    }
    res.json({ task: hydrated });
  });

  // STRICT SECTION 03.6 ENFORCEMENT: ONLY Receptionist (or Reception-authorized Agent with 'deliver') can release final delivery to customer
  app.post('/api/photo-tasks/:taskId/deliver', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const canDeliver =
      user.role === 'receptionist' ||
      (user.role === 'agent' && hasAgentPermission(user, 'studio_management', 'deliver'));

    if (!canDeliver) {
      res.status(403).json({
        error:
          'ONLY authorized Receptionists may perform the final delivery action to the customer. Photographers and Managers cannot bypass the Reception delivery workflow.',
      });
      return;
    }

    const existing = db
      .prepare('SELECT * FROM photo_tasks WHERE id = ? AND company_id = ?')
      .get(req.params.taskId, user.company_id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Photo task not found.' });
      return;
    }
    if (existing.status === 'Delivered') {
      res.status(409).json({ error: `${existing.tx_ref} has already been marked Delivered.` });
      return;
    }

    const { deliveryMethod, attachmentIds, uploadLinkUrl, deliveryNotes, photosDeliveredCount } = req.body || {};
    const validMethods = ['physical_disk', 'physical_flash', 'physical_other', 'digital_link', 'other'];
    const method = validMethods.includes(deliveryMethod) ? deliveryMethod : 'physical_flash';
    const cleanNotes = typeof deliveryNotes === 'string' ? deliveryNotes.trim() : '';
    const cleanLink =
      typeof uploadLinkUrl === 'string' && uploadLinkUrl.trim()
        ? uploadLinkUrl.trim().slice(0, 500)
        : (existing.upload_link_url as string | null);

    const existingAtts: string[] = (() => {
      try {
        return JSON.parse(String(existing.delivered_attachment_ids_json || '[]'));
      } catch {
        return [];
      }
    })();
    const finalAttIds: string[] =
      Array.isArray(attachmentIds) && attachmentIds.length > 0
        ? attachmentIds.slice(0, 60).map(String)
        : existingAtts;

    if (method === 'digital_link' && finalAttIds.length === 0 && !cleanLink) {
      res.status(400).json({ error: 'Attach the completed photo files or provide a verified download link for Digital Delivery.' });
      return;
    }

    const now = Date.now();
    const deliveredPhotosNum =
      photosDeliveredCount !== undefined && photosDeliveredCount !== ''
        ? Math.max(0, Math.floor(Number(photosDeliveredCount)))
        : Number(existing.photos_to_deliver ?? existing.photos_captured ?? 0);

    let deliveryChatId: string | null = existing.reception_chat_id ? String(existing.reception_chat_id) : null;
    let postedMsgId: string | null = null;

    const tx = db.transaction(() => {
      db.prepare(`
        UPDATE photo_tasks SET
          status = 'Delivered',
          delivery_method = ?,
          delivery_notes = ?,
          upload_link_url = COALESCE(?, upload_link_url),
          delivered_attachment_ids_json = ?,
          delivered_at = ?,
          delivered_by_id = ?,
          updated_at = ?
        WHERE id = ?
      `).run(method, cleanNotes || null, cleanLink || null, JSON.stringify(finalAttIds), now, user.id, now, existing.id);

      db.prepare(`
        UPDATE studio_transactions SET
          photos_delivered = ?,
          updated_at = ?
        WHERE id = ?
      `).run(deliveredPhotosNum, now, existing.studio_transaction_id);

      // If digital delivery & customer account exists, post 3-month final_delivery link into customer conversation
      if (existing.client_id) {
        if (!deliveryChatId) {
          const foundChat = db
            .prepare(
              `SELECT id FROM chats WHERE company_id = ? AND chat_type = 'client_reception' AND client_id = ?
               ORDER BY last_message_at DESC LIMIT 1`
            )
            .get(user.company_id, String(existing.client_id)) as { id: string } | undefined;
          if (foundChat) {
            deliveryChatId = foundChat.id;
          } else if (method === 'digital_link') {
            deliveryChatId = generateId('cht');
            db.prepare(`
              INSERT INTO chats (id, company_id, chat_type, title, client_id, last_message_at, created_at)
              VALUES (?, ?, 'client_reception', ?, ?, ?, ?)
            `).run(deliveryChatId, user.company_id, `${existing.client_name} — Photo Delivery`, existing.client_id, now, now);
          }
        }

        if (deliveryChatId) {
          db.prepare('UPDATE photo_tasks SET reception_chat_id = ? WHERE id = ?').run(deliveryChatId, existing.id);
          if (method === 'digital_link' || finalAttIds.length > 0) {
            postedMsgId = generateId('msg');
            const methodLabel = method.replace('_', ' ').toUpperCase();
            const msgBody = `✓ Final Photography Delivery (${existing.tx_ref} · ${existing.service_type}, ${methodLabel}): ${deliveredPhotosNum} photos ready.${cleanLink ? ` Download Link: ${cleanLink}` : ''}${cleanNotes ? ` Note: ${cleanNotes}` : ' Files stored securely for 3 months.'}`;
            db.prepare(`
              INSERT INTO messages (
                id, company_id, chat_id, sender_id, sender_name, sender_role,
                message_type, body, attachment_ids_json, delivered_at, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, 'final_delivery', ?, ?, ?, ?)
            `).run(
              postedMsgId,
              user.company_id,
              deliveryChatId,
              user.id,
              user.name,
              user.role,
              msgBody,
              JSON.stringify(finalAttIds),
              now,
              now
            );
            db.prepare('UPDATE chats SET last_message_at = ? WHERE id = ?').run(now, deliveryChatId);

            // Attach final_delivery attachments to this customer chat so customer download passes access checks
            if (finalAttIds.length > 0) {
              const updAtt = db.prepare(
                "UPDATE attachments SET chat_id = COALESCE(chat_id, ?), attachment_kind = 'final_delivery' WHERE id = ? AND company_id = ?"
              );
              for (const aid of finalAttIds) {
                updAtt.run(deliveryChatId, aid, user.company_id);
              }
            }
          }

          db.prepare(`
            INSERT INTO notifications (id, company_id, user_id, kind, title, body, link_chat_id, created_at)
            VALUES (?, ?, ?, 'final_delivery', ?, ?, ?, ?)
          `).run(
            generateId('ntf'),
            user.company_id,
            String(existing.client_id),
            `Your Photos Are Ready (${existing.tx_ref})`,
            `Delivered by ${user.name} (${method === 'digital_link' ? '3-month secure download link' : method.replace('_', ' ')}).`,
            deliveryChatId,
            now
          );
        }
      }
    });

    tx();

    logActivity({
      companyId: user.company_id,
      entityType: 'photo_task',
      entityId: String(existing.id),
      action: 'delivered',
      summary: `Receptionist ${user.name} delivered ${existing.tx_ref} (${existing.client_name}) via ${method}`,
      user,
      metadata: { method, deliveredPhotosNum },
    });

    const updated = db.prepare('SELECT * FROM photo_tasks WHERE id = ?').get(existing.id) as Record<string, unknown>;
    const hydrated = hydratePhotoTask(updated);
    broadcastToStaff(user.company_id, 'photo_task:updated', () => ({ task: hydrated }));
    if (deliveryChatId && postedMsgId) {
      const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(postedMsgId);
      if (msg) {
        const getAtt = db.prepare(
          'SELECT id, original_name, mime_type, size_bytes, attachment_kind, download_token, expires_at FROM attachments WHERE id = ?'
        );
        const atts = finalAttIds.map((id) => getAtt.get(id)).filter(Boolean);
        broadcastChatEvent(user.company_id, deliveryChatId, 'message:new', { message: { ...msg, attachments: atts } });
      }
    }
    if (existing.client_id) {
      broadcastToUsers(user.company_id, [String(existing.client_id)], 'notification:new', {
        kind: 'final_delivery',
        title: `Your Photos Are Ready (${existing.tx_ref})`,
        chatId: deliveryChatId,
      });
    }
    res.json({ task: hydrated });
  });

  // ============================================================================
  // 3. BALANCE DUE MANAGEMENT & HISTORICAL PAYMENTS (Sections 04 & 05)
  // ============================================================================

  app.get(
    '/api/balances/due',
    requireAuth,
    requireStaffOrPermission(['receptionist', 'manager'], 'financial_management', 'view'),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const deptFilter = typeof req.query.department === 'string' ? req.query.department : 'all';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      const includeSettled = req.query.includeSettled === '1';

      const items: Array<Record<string, unknown>> = [];

      // 1) Studio Photography balances
      if (deptFilter === 'all' || deptFilter === 'studio') {
        const stRows = db
          .prepare(
            `SELECT st.*, p.name AS staff_name, pt.status AS photo_task_status
             FROM studio_transactions st
             LEFT JOIN users p ON p.id = st.photographer_id
             LEFT JOIN photo_tasks pt ON pt.studio_transaction_id = st.id
             WHERE st.company_id = ? AND st.is_reversed = 0`
          )
          .all(user.company_id) as Array<Record<string, unknown>>;

        for (const r of stRows) {
          const bal = Number(r.balance_rwf || 0);
          if (!includeSettled && bal <= 0) continue;
          const dueDt = (r.expected_delivery_datetime as string) || `${r.tx_date}T17:00`;
          const nowIso = formatKigaliIsoMinute();
          items.push({
            source_type: 'studio_transaction',
            source_id: r.id,
            source_ref: r.tx_ref,
            department: 'studio',
            client_id: r.client_id || null,
            client_name: r.client_name,
            client_phone: r.client_phone || null,
            service_title: r.service_type,
            order_date: r.tx_date,
            due_datetime: dueDt,
            is_overdue: bal > 0 && dueDt < nowIso,
            workflow_status: r.photo_task_status || r.status,
            staff_name: r.staff_name || null,
            agreed_rwf: Number(r.agreed_price_rwf || 0),
            paid_rwf: Number(r.amount_paid_rwf || 0),
            balance_rwf: bal,
            payment_status: Number(r.agreed_price_rwf || 0) <= 0 ? 'price_pending' : bal <= 0 ? 'paid' : Number(r.amount_paid_rwf || 0) > 0 ? 'partial' : 'unpaid',
          });
        }
      }

      // 2) Graphic Design & Print Job Cards (unique by job_card.id, never duplicated)
      if (deptFilter === 'all' || deptFilter === 'design') {
        const jobRows = db
          .prepare(
            `SELECT j.*, w.name AS staff_name
             FROM job_cards j
             LEFT JOIN users w ON w.id = j.assigned_worker_id
             WHERE j.company_id = ? AND j.card_type IN ('design', 'custom') AND j.status != 'Rejected'`
          )
          .all(user.company_id) as Array<Record<string, unknown>>;

        const todayKigali = getKigaliDateString();
        for (const j of jobRows) {
          const bal = Number(j.balance_rwf || 0);
          const agreed = Number(j.agreed_price_rwf || 0);
          if (!includeSettled && bal <= 0 && agreed > 0) continue;
          if (!includeSettled && agreed === 0 && bal === 0) continue;
          const dl = String(j.deadline_date || j.job_date || '');
          items.push({
            source_type: 'job_card',
            source_id: j.id,
            source_ref: j.job_number,
            department: 'design',
            client_id: j.client_id || null,
            client_name: j.client_name,
            client_phone: j.client_phone || null,
            service_title: j.job_title,
            order_date: j.job_date,
            due_datetime: dl || null,
            is_overdue: bal > 0 && Boolean(dl && dl < todayKigali),
            workflow_status: j.status,
            staff_name: j.staff_name || null,
            chat_id: j.chat_id || null,
            agreed_rwf: agreed,
            paid_rwf: Number(j.amount_paid_rwf || 0),
            balance_rwf: bal,
            payment_status: agreed <= 0 ? 'price_pending' : bal <= 0 ? 'paid' : Number(j.amount_paid_rwf || 0) > 0 ? 'partial' : 'unpaid',
          });
        }
      }

      // 3) Other Services customer balances
      if (deptFilter === 'all' || deptFilter === 'other') {
        const otherRows = db
          .prepare(
            `SELECT * FROM other_service_transactions
             WHERE company_id = ? AND is_reversed = 0 AND is_expense_only = 0`
          )
          .all(user.company_id) as Array<Record<string, unknown>>;

        const todayKigali = getKigaliDateString();
        for (const o of otherRows) {
          const bal = Number(o.customer_balance_rwf || 0);
          if (!includeSettled && bal <= 0) continue;
          items.push({
            source_type: 'other_service',
            source_id: o.id,
            source_ref: o.tx_ref,
            department: 'other',
            client_id: o.client_id || null,
            client_name: o.client_name || 'Walk-In Customer',
            client_phone: o.client_phone || null,
            service_title: o.service_description,
            order_date: o.work_date,
            due_datetime: o.work_date || null,
            is_overdue: bal > 0 && String(o.work_date || '') < todayKigali,
            workflow_status: o.contractor_name ? `Contractor: ${o.contractor_name}` : 'Recorded',
            staff_name: o.contractor_name || null,
            agreed_rwf: Number(o.agreed_customer_rwf || 0),
            paid_rwf: Number(o.customer_paid_rwf || 0),
            balance_rwf: bal,
            payment_status: Number(o.agreed_customer_rwf || 0) <= 0 ? 'price_pending' : bal <= 0 ? 'paid' : Number(o.customer_paid_rwf || 0) > 0 ? 'partial' : 'unpaid',
          });
        }
      }

      const clientChats = db
        .prepare("SELECT id, client_id FROM chats WHERE company_id = ? AND chat_type = 'client_reception' AND client_id IS NOT NULL ORDER BY last_message_at DESC")
        .all(user.company_id) as Array<{ id: string; client_id: string }>;
      const chatByClient = new Map<string, string>();
      for (const ch of clientChats) {
        if (!chatByClient.has(ch.client_id)) chatByClient.set(ch.client_id, ch.id);
      }

      const paymentsRows = db
        .prepare(
          `SELECT cp.*, u.name AS recorded_by_name
           FROM customer_payments cp
           LEFT JOIN users u ON u.id = cp.recorded_by_id
           WHERE cp.company_id = ? AND cp.is_voided = 0
           ORDER BY cp.created_at DESC`
        )
        .all(user.company_id) as Array<Record<string, unknown>>;

      const paymentsBySource = new Map<string, Array<Record<string, unknown>>>();
      for (const p of paymentsRows) {
        const key = `${p.source_type}:${p.source_id}`;
        const list = paymentsBySource.get(key) || [];
        list.push(p);
        paymentsBySource.set(key, list);
      }

      let filtered: Array<Record<string, unknown>> = items.map((it) => ({
        ...it,
        chat_id: it.chat_id || (it.client_id ? chatByClient.get(String(it.client_id)) || null : null),
        payments: paymentsBySource.get(`${it.source_type}:${it.source_id}`) || [],
      }));

      if (search) {
        filtered = filtered.filter((it) =>
          `${it.source_ref} ${it.client_name} ${it.client_phone || ''} ${it.service_title}`
            .toLowerCase()
            .includes(search)
        );
      }

      filtered.sort((a, b) => Number(b.balance_rwf) - Number(a.balance_rwf));

      // Group per customer
      const custMap = new Map<
        string,
        {
          customer_key: string;
          client_id: string | null;
          client_name: string;
          client_phone: string | null;
          total_agreed_rwf: number;
          total_paid_rwf: number;
          total_balance_rwf: number;
          items_count: number;
          items: Array<Record<string, unknown>>;
        }
      >();

      for (const it of filtered) {
        const key = it.client_id
          ? `id:${it.client_id}`
          : `name:${String(it.client_name || 'Customer').toLowerCase().trim()}`;
        const group = custMap.get(key) || {
          customer_key: key,
          client_id: (it.client_id as string) || null,
          client_name: String(it.client_name || 'Customer'),
          client_phone: (it.client_phone as string) || null,
          total_agreed_rwf: 0,
          total_paid_rwf: 0,
          total_balance_rwf: 0,
          items_count: 0,
          items: [],
        };
        group.total_agreed_rwf += Number(it.agreed_rwf || 0);
        group.total_paid_rwf += Number(it.paid_rwf || 0);
        group.total_balance_rwf += Number(it.balance_rwf || 0);
        group.items_count += 1;
        group.items.push(it);
        if (!group.client_phone && it.client_phone) {
          group.client_phone = String(it.client_phone);
        }
        custMap.set(key, group);
      }

      const customers = Array.from(custMap.values()).sort((a, b) => b.total_balance_rwf - a.total_balance_rwf);

      const totals = {
        totalDueRwf: filtered.reduce((s, i) => s + Number(i.balance_rwf || 0), 0),
        studioDueRwf: filtered.filter((i) => i.department === 'studio').reduce((s, i) => s + Number(i.balance_rwf || 0), 0),
        designDueRwf: filtered.filter((i) => i.department === 'design').reduce((s, i) => s + Number(i.balance_rwf || 0), 0),
        otherDueRwf: filtered.filter((i) => i.department === 'other').reduce((s, i) => s + Number(i.balance_rwf || 0), 0),
        customersCount: customers.length,
        itemsCount: filtered.length,
      };

      res.json({ totals, items: filtered, customers });
    }
  );

  app.post(
    '/api/customer-payments',
    requireAuth,
    requireStaffOrPermission(['receptionist', 'manager'], 'financial_management', 'record_payment'),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const {
        sourceType,
        sourceId,
        amountRwf,
        agreedAmountRwf,
        paymentMethod,
        paymentReference,
        notes,
        paymentDate,
      } = req.body || {};

      if (!['studio_transaction', 'job_card', 'other_service'].includes(sourceType) || !sourceId) {
        res.status(400).json({ error: 'Valid sourceType and sourceId are required.' });
        return;
      }

      const amt = Math.max(0, Math.round(Number(amountRwf || 0)));
      const nextAgreedOverride =
        agreedAmountRwf !== undefined && agreedAmountRwf !== '' && agreedAmountRwf !== null
          ? Math.max(0, Math.round(Number(agreedAmountRwf)))
          : null;

      if (amt <= 0 && nextAgreedOverride === null) {
        res.status(400).json({ error: 'Provide a positive payment amount (RWF) or agreed price.' });
        return;
      }

      const method = ['cash', 'momo', 'airtel', 'bank'].includes(paymentMethod) ? paymentMethod : 'cash';
      const cleanRef = typeof paymentReference === 'string' ? paymentReference.trim() : '';
      const kigaliToday = getKigaliDateString();
      const resolvedPayDate =
        user.role === 'manager' && typeof paymentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(paymentDate)
          ? paymentDate
          : kigaliToday;
      const now = Date.now();
      const resolvedPayDatetime = formatKigaliIsoMinute(now);

      let record: Record<string, unknown> | undefined;
      let sourceRef = '';
      let clientId: string | null = null;
      let clientName = '';
      let clientPhone: string | null = null;
      let department: 'studio' | 'design' | 'other' = 'design';
      let finalAgreed = 0;
      let finalPaid = 0;
      let finalBalance = 0;

      if (sourceType === 'studio_transaction') {
        record = db
          .prepare('SELECT * FROM studio_transactions WHERE id = ? AND company_id = ? AND is_reversed = 0')
          .get(String(sourceId), user.company_id) as Record<string, unknown> | undefined;
        if (!record) {
          res.status(404).json({ error: 'Studio transaction not found.' });
          return;
        }
        sourceRef = String(record.tx_ref);
        clientId = record.client_id ? String(record.client_id) : null;
        clientName = String(record.client_name);
        clientPhone = record.client_phone ? String(record.client_phone) : null;
        department = 'studio';
        finalAgreed = nextAgreedOverride !== null ? nextAgreedOverride : Number(record.agreed_price_rwf || 0);
        finalPaid = Number(record.amount_paid_rwf || 0) + amt;
        finalBalance = Math.max(0, finalAgreed - finalPaid);
      } else if (sourceType === 'job_card') {
        record = db
          .prepare('SELECT * FROM job_cards WHERE id = ? AND company_id = ?')
          .get(String(sourceId), user.company_id) as Record<string, unknown> | undefined;
        if (!record) {
          res.status(404).json({ error: 'Job Card not found.' });
          return;
        }
        sourceRef = String(record.job_number);
        clientId = record.client_id ? String(record.client_id) : null;
        clientName = String(record.client_name);
        clientPhone = record.client_phone ? String(record.client_phone) : null;
        department = record.card_type === 'photography' ? 'studio' : 'design';
        finalAgreed = nextAgreedOverride !== null ? nextAgreedOverride : Number(record.agreed_price_rwf || 0);
        finalPaid = Number(record.amount_paid_rwf || 0) + amt;
        finalBalance = Math.max(0, finalAgreed - finalPaid);
      } else {
        record = db
          .prepare('SELECT * FROM other_service_transactions WHERE id = ? AND company_id = ? AND is_reversed = 0')
          .get(String(sourceId), user.company_id) as Record<string, unknown> | undefined;
        if (!record) {
          res.status(404).json({ error: 'Other Service record not found.' });
          return;
        }
        sourceRef = String(record.tx_ref);
        clientId = record.client_id ? String(record.client_id) : null;
        clientName = String(record.client_name || 'Walk-In Customer');
        clientPhone = record.client_phone ? String(record.client_phone) : null;
        department = 'other';
        finalAgreed = nextAgreedOverride !== null ? nextAgreedOverride : Number(record.agreed_customer_rwf || 0);
        finalPaid = Number(record.customer_paid_rwf || 0) + amt;
        finalBalance = Math.max(0, finalAgreed - finalPaid);
      }

      const paymentStatus =
        finalAgreed <= 0 ? 'price_pending' : finalBalance <= 0 ? 'paid' : finalPaid > 0 ? 'partial' : 'unpaid';
      const cpayId = generateId('cpay');

      const tx = db.transaction(() => {
        if (sourceType === 'studio_transaction') {
          db.prepare(`
            UPDATE studio_transactions
            SET agreed_price_rwf = ?, amount_paid_rwf = ?, balance_rwf = ?,
                status = ?, payment_status = ?, updated_at = ?
            WHERE id = ?
          `).run(
            finalAgreed,
            finalPaid,
            finalBalance,
            finalBalance === 0 ? 'paid' : finalPaid > 0 ? 'partial' : 'unpaid',
            paymentStatus,
            now,
            sourceId
          );
        } else if (sourceType === 'job_card') {
          db.prepare(`
            UPDATE job_cards
            SET agreed_price_rwf = ?, amount_paid_rwf = ?, balance_rwf = ?,
                payment_status = ?, edited_at = ?
            WHERE id = ?
          `).run(finalAgreed, finalPaid, finalBalance, paymentStatus, now, sourceId);

          if (amt > 0) {
            db.prepare(`
              INSERT INTO payments (
                id, company_id, job_card_id, provider, transaction_ref, amount_rwf,
                verification_source, status, verified_by_id, verified_at, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, 'manual', 'verified', ?, ?, ?)
            `).run(
              generateId('pay'),
              user.company_id,
              String(sourceId),
              method,
              cleanRef || `COL-${String(now).slice(-6)}`,
              amt,
              user.id,
              now,
              now
            );
          }
        } else {
          db.prepare(`
            UPDATE other_service_transactions
            SET agreed_customer_rwf = ?, customer_paid_rwf = ?, customer_balance_rwf = ?,
                customer_payment_method = COALESCE(customer_payment_method, ?), updated_at = ?
            WHERE id = ?
          `).run(finalAgreed, finalPaid, finalBalance, method, now, sourceId);
        }

        if (amt > 0) {
          db.prepare(`
            INSERT INTO customer_payments (
              id, company_id, source_type, source_id, source_ref, client_id, client_name, client_phone,
              department, agreed_amount_rwf, amount_rwf, payment_method, payment_reference,
              payment_date, payment_datetime, recorded_by_id, notes, is_voided, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
          `).run(
            cpayId,
            user.company_id,
            sourceType,
            String(sourceId),
            sourceRef,
            clientId,
            clientName,
            clientPhone,
            department,
            finalAgreed,
            amt,
            method,
            cleanRef || null,
            resolvedPayDate,
            resolvedPayDatetime,
            user.id,
            notes ? String(notes).trim() : null,
            now
          );
        }
      });

      tx();

      logActivity({
        companyId: user.company_id,
        entityType: sourceType,
        entityId: String(sourceId),
        action: 'payment_recorded',
        summary: `${user.name} recorded ${amt.toLocaleString()} RWF (${method}) on ${sourceRef} for ${clientName}. Remaining balance: ${finalBalance.toLocaleString()} RWF.`,
        user,
        metadata: { amountRwf: amt, paymentMethod: method, paymentDate: resolvedPayDate, balanceRwf: finalBalance },
      });

      broadcastToStaff(user.company_id, 'balance:updated', () => ({
        sourceType,
        sourceId,
        department,
        balanceRwf: finalBalance,
      }));
      broadcastToStaff(user.company_id, 'report:updated', () => ({
        reportDate: resolvedPayDate,
        department,
      }));

      res.json({
        ok: true,
        paymentId: cpayId,
        sourceRef,
        agreedAmountRwf: finalAgreed,
        amountPaidRwf: finalPaid,
        balanceRwf: finalBalance,
        paymentStatus,
      });
    }
  );

  // ============================================================================
  // 4. CONTRACTOR CATEGORIES, CONTRACTORS, OTHER SERVICES & PAYABLES (Sec 17)
  // ============================================================================

  app.get(
    '/api/contractor-categories',
    requireAuth,
    requireStaffOrPermission(['receptionist', 'manager'], 'financial_management', 'view'),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const categories = db
        .prepare('SELECT * FROM contractor_categories WHERE company_id = ? ORDER BY name ASC')
        .all(user.company_id);
      res.json({ categories });
    }
  );

  app.post('/api/contractor-categories', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { name, description } = req.body || {};
    if (!name || String(name).trim().length < 2) {
      res.status(400).json({ error: 'Category name is required.' });
      return;
    }
    const id = generateId('ccat');
    try {
      db.prepare(`
        INSERT INTO contractor_categories (id, company_id, name, description, is_active, created_at)
        VALUES (?, ?, ?, ?, 1, ?)
      `).run(id, user.company_id, String(name).trim(), description ? String(description).trim() : null, Date.now());
      res.json({ category: db.prepare('SELECT * FROM contractor_categories WHERE id = ?').get(id) });
    } catch {
      res.status(409).json({ error: 'This contractor category already exists.' });
    }
  });

  app.patch('/api/contractor-categories/:id', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { name, description, isActive } = req.body || {};
    db.prepare(`
      UPDATE contractor_categories SET
        name = COALESCE(NULLIF(?, ''), name),
        description = COALESCE(?, description),
        is_active = COALESCE(?, is_active)
      WHERE id = ? AND company_id = ?
    `).run(
      name ? String(name).trim() : '',
      description !== undefined ? String(description).trim() : null,
      typeof isActive === 'boolean' ? (isActive ? 1 : 0) : null,
      req.params.id,
      user.company_id
    );
    res.json({ category: db.prepare('SELECT * FROM contractor_categories WHERE id = ?').get(req.params.id) });
  });

  app.get(
    '/api/contractors',
    requireAuth,
    requireStaffOrPermission(['receptionist', 'manager'], 'financial_management', 'view'),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const activeOnly = req.query.activeOnly === '1';
      const rows = db
        .prepare(
          `SELECT c.*, cc.name AS category_name,
                  (SELECT COUNT(*) FROM other_service_transactions ost WHERE ost.contractor_id = c.id AND ost.is_reversed = 0) AS total_jobs,
                  (SELECT COALESCE(SUM(ost.agreed_contractor_fee_rwf), 0) FROM other_service_transactions ost WHERE ost.contractor_id = c.id AND ost.is_reversed = 0) AS total_fees_rwf,
                  (SELECT COALESCE(SUM(ost.contractor_paid_rwf), 0) FROM other_service_transactions ost WHERE ost.contractor_id = c.id AND ost.is_reversed = 0) AS total_paid_rwf,
                  (SELECT COALESCE(SUM(ost.contractor_balance_rwf), 0) FROM other_service_transactions ost WHERE ost.contractor_id = c.id AND ost.is_reversed = 0) AS total_payable_rwf
           FROM contractors c
           LEFT JOIN contractor_categories cc ON cc.id = c.category_id
           WHERE c.company_id = ? ${activeOnly ? 'AND c.is_active = 1' : ''}
           ORDER BY c.is_active DESC, c.name ASC`
        )
        .all(user.company_id);
      res.json({ contractors: rows });
    }
  );

  app.post('/api/contractors', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const {
      name,
      phone,
      altContact,
      categoryId,
      specialization,
      servicesProvided,
      location,
      workingArrangements,
      notes,
    } = req.body || {};

    if (!name || !phone || !specialization || !servicesProvided) {
      res.status(400).json({ error: 'Name, phone, specialization, and services provided are required.' });
      return;
    }

    const id = generateId('ctr');
    const now = Date.now();
    db.prepare(`
      INSERT INTO contractors (
        id, company_id, name, phone, alt_contact, category_id, specialization,
        services_provided, location, working_arrangements, notes, is_active, created_by_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(
      id,
      user.company_id,
      String(name).trim(),
      String(phone).trim(),
      altContact ? String(altContact).trim() : null,
      categoryId ? String(categoryId).trim() : null,
      String(specialization).trim(),
      String(servicesProvided).trim(),
      location ? String(location).trim() : null,
      workingArrangements ? String(workingArrangements).trim() : null,
      notes ? String(notes).trim() : null,
      user.id,
      now,
      now
    );

    const contractor = db.prepare('SELECT * FROM contractors WHERE id = ?').get(id);
    logActivity({
      companyId: user.company_id,
      entityType: 'contractor',
      entityId: id,
      action: 'created',
      summary: `${user.name} registered contractor ${String(name).trim()} (${String(specialization).trim()})`,
      user,
    });
    res.json({ contractor });
  });

  app.patch('/api/contractors/:id', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const existing = db
      .prepare('SELECT * FROM contractors WHERE id = ? AND company_id = ?')
      .get(req.params.id, user.company_id);
    if (!existing) {
      res.status(404).json({ error: 'Contractor not found.' });
      return;
    }

    const {
      name,
      phone,
      altContact,
      categoryId,
      specialization,
      servicesProvided,
      location,
      workingArrangements,
      notes,
      isActive,
    } = req.body || {};

    db.prepare(`
      UPDATE contractors SET
        name = COALESCE(NULLIF(?, ''), name),
        phone = COALESCE(NULLIF(?, ''), phone),
        alt_contact = CASE WHEN ? THEN ? ELSE alt_contact END,
        category_id = COALESCE(?, category_id),
        specialization = COALESCE(NULLIF(?, ''), specialization),
        services_provided = COALESCE(NULLIF(?, ''), services_provided),
        location = CASE WHEN ? THEN ? ELSE location END,
        working_arrangements = CASE WHEN ? THEN ? ELSE working_arrangements END,
        notes = CASE WHEN ? THEN ? ELSE notes END,
        is_active = COALESCE(?, is_active),
        updated_at = ?
      WHERE id = ?
    `).run(
      name ? String(name).trim() : '',
      phone ? String(phone).trim() : '',
      altContact !== undefined ? 1 : 0,
      altContact ? String(altContact).trim() : null,
      categoryId ?? null,
      specialization ? String(specialization).trim() : '',
      servicesProvided ? String(servicesProvided).trim() : '',
      location !== undefined ? 1 : 0,
      location ? String(location).trim() : null,
      workingArrangements !== undefined ? 1 : 0,
      workingArrangements ? String(workingArrangements).trim() : null,
      notes !== undefined ? 1 : 0,
      notes ? String(notes).trim() : null,
      typeof isActive === 'boolean' ? (isActive ? 1 : 0) : null,
      Date.now(),
      req.params.id
    );

    res.json({ contractor: db.prepare('SELECT * FROM contractors WHERE id = ?').get(req.params.id) });
  });

  app.get(
    '/api/contractors/:id/history',
    requireAuth,
    requireStaffOrPermission(['receptionist', 'manager'], 'financial_management', 'view'),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const contractor = db
        .prepare(
          `SELECT c.*, cc.name AS category_name
           FROM contractors c LEFT JOIN contractor_categories cc ON cc.id = c.category_id
           WHERE c.id = ? AND c.company_id = ?`
        )
        .get(req.params.id, user.company_id);

      if (!contractor) {
        res.status(404).json({ error: 'Contractor not found.' });
        return;
      }

      const startDate = typeof req.query.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.startDate) ? req.query.startDate : '2020-01-01';
      const endDate = typeof req.query.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.endDate) ? req.query.endDate : getKigaliDateString();

      const transactions = db
        .prepare(
          `SELECT * FROM other_service_transactions
           WHERE company_id = ? AND contractor_id = ? AND is_reversed = 0
             AND work_date >= ? AND work_date <= ?
           ORDER BY work_date DESC, created_at DESC`
        )
        .all(user.company_id, req.params.id, startDate, endDate) as Array<Record<string, unknown>>;

      const payments = db
        .prepare(
          `SELECT cp.*, ost.tx_ref, ost.service_description
           FROM contractor_payments cp
           JOIN other_service_transactions ost ON ost.id = cp.other_service_id
           WHERE cp.company_id = ? AND cp.contractor_id = ? AND cp.is_voided = 0
             AND cp.payment_date >= ? AND cp.payment_date <= ?
           ORDER BY cp.payment_date DESC, cp.created_at DESC`
        )
        .all(user.company_id, req.params.id, startDate, endDate);

      const summary = {
        totalTransactions: transactions.length,
        totalAgreedFeeRwf: transactions.reduce((s, t) => s + Number(t.agreed_contractor_fee_rwf || 0), 0),
        totalPaidRwf: transactions.reduce((s, t) => s + Number(t.contractor_paid_rwf || 0), 0),
        totalBalancePayableRwf: transactions.reduce((s, t) => s + Number(t.contractor_balance_rwf || 0), 0),
        totalCustomerAgreedRwf: transactions.reduce((s, t) => s + Number(t.agreed_customer_rwf || 0), 0),
        totalCustomerPaidRwf: transactions.reduce((s, t) => s + Number(t.customer_paid_rwf || 0), 0),
      };

      res.json({ contractor, summary, transactions, payments });
    }
  );

  app.get(
    '/api/other-services',
    requireAuth,
    requireStaffOrPermission(['receptionist', 'manager'], 'financial_management', 'view'),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const { date, startDate, endDate, contractorId, search } = req.query;
      const conds: string[] = ['ost.company_id = ?'];
      const params: unknown[] = [user.company_id];

      if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
        conds.push('ost.work_date = ?');
        params.push(date);
      } else {
        if (typeof startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
          conds.push('ost.work_date >= ?');
          params.push(startDate);
        }
        if (typeof endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
          conds.push('ost.work_date <= ?');
          params.push(endDate);
        }
      }
      if (typeof contractorId === 'string' && contractorId.trim()) {
        conds.push('ost.contractor_id = ?');
        params.push(contractorId.trim());
      }
      if (typeof search === 'string' && search.trim()) {
        const like = `%${search.trim().toLowerCase()}%`;
        conds.push(
          "(lower(ost.tx_ref) LIKE ? OR lower(COALESCE(ost.client_name,'')) LIKE ? OR lower(ost.contractor_name) LIKE ? OR lower(ost.service_description) LIKE ?)"
        );
        params.push(like, like, like, like);
      }

      const rows = db
        .prepare(
          `SELECT ost.*, u.name AS recorded_by_name, c.specialization AS registered_specialization
           FROM other_service_transactions ost
           LEFT JOIN users u ON u.id = ost.recorded_by_id
           LEFT JOIN contractors c ON c.id = ost.contractor_id
           WHERE ${conds.join(' AND ')}
           ORDER BY ost.work_date DESC, ost.created_at DESC`
        )
        .all(...params) as Array<Record<string, unknown>>;

      const transactions = rows.map((r) => {
        const agreedCust = Number(r.agreed_customer_rwf || 0);
        const custPaid = Number(r.customer_paid_rwf || 0);
        const agreedFee = Number(r.agreed_contractor_fee_rwf || 0);
        const contractorPaid = Number(r.contractor_paid_rwf || 0);
        const otherExp = Number(r.other_expenses_rwf || 0);
        return {
          ...r,
          expected_margin_rwf: agreedCust - agreedFee,
          net_cash_contribution_rwf: custPaid - contractorPaid - otherExp,
        };
      });

      res.json({ transactions, kigaliToday: getKigaliDateString() });
    }
  );

  app.post(
    '/api/other-services',
    requireAuth,
    requireStaffOrPermission(['receptionist', 'manager'], 'financial_management', 'create'),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const {
        workDate,
        clientId,
        clientName,
        clientPhone,
        serviceDescription,
        isExpenseOnly,
        contractorId,
        contractorType,
        contractorName,
        contractorPhone,
        contractorSpecialization,
        agreedCustomerRwf,
        customerPaidRwf,
        customerPaymentMethod,
        customerPaymentRef,
        agreedContractorFeeRwf,
        contractorPaidRwf,
        contractorPaymentMethod,
        contractorPaymentRef,
        otherExpensesRwf,
        notes,
      } = req.body || {};

      const resolvedDate =
        typeof workDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(workDate) ? workDate : getKigaliDateString();
      const kigaliToday = getKigaliDateString();

      if (user.role === 'receptionist' && resolvedDate !== kigaliToday) {
        res.status(403).json({
          error: `Other Services records for ${resolvedDate} are locked after the Africa/Kigali business day ended. Only System Manager can authorize historical entries.`,
        });
        return;
      }

      if (!serviceDescription || String(serviceDescription).trim().length < 2) {
        res.status(400).json({ error: 'Service description is required.' });
        return;
      }

      const expenseOnly = Boolean(isExpenseOnly);
      let resolvedContractorId: string | null = null;
      let resolvedContractorType: 'registered' | 'unregistered' = contractorType === 'registered' ? 'registered' : 'unregistered';
      let resolvedContractorName = typeof contractorName === 'string' ? contractorName.trim() : '';
      let resolvedContractorPhone = typeof contractorPhone === 'string' ? contractorPhone.trim() : null;
      let resolvedSpec = typeof contractorSpecialization === 'string' ? contractorSpecialization.trim() : null;

      if (contractorId) {
        const reg = db
          .prepare('SELECT id, name, phone, specialization FROM contractors WHERE id = ? AND company_id = ?')
          .get(String(contractorId), user.company_id) as
          | { id: string; name: string; phone: string; specialization: string }
          | undefined;
        if (!reg) {
          res.status(404).json({ error: 'Selected registered contractor was not found.' });
          return;
        }
        resolvedContractorId = reg.id;
        resolvedContractorType = 'registered';
        resolvedContractorName = reg.name;
        resolvedContractorPhone = reg.phone;
        resolvedSpec = reg.specialization;
      } else if (!resolvedContractorName) {
        resolvedContractorName = expenseOnly ? 'Operational Expense' : 'External Contractor';
      }

      const agreedCust = expenseOnly ? 0 : Math.max(0, Math.round(Number(agreedCustomerRwf || 0)));
      const paidCust = expenseOnly ? 0 : Math.max(0, Math.round(Number(customerPaidRwf || 0)));
      const balCust = Math.max(0, agreedCust - paidCust);

      const agreedFee = Math.max(0, Math.round(Number(agreedContractorFeeRwf || 0)));
      const paidContractor = Math.max(0, Math.round(Number(contractorPaidRwf || 0)));
      const balContractor = Math.max(0, agreedFee - paidContractor);
      const otherExp = Math.max(0, Math.round(Number(otherExpensesRwf || 0)));

      const custMethod = ['cash', 'momo', 'airtel', 'bank'].includes(customerPaymentMethod) ? customerPaymentMethod : 'cash';
      const ctrMethod = ['cash', 'momo', 'airtel', 'bank'].includes(contractorPaymentMethod) ? contractorPaymentMethod : 'cash';

      const cntRow = db
        .prepare('SELECT COUNT(*) AS cnt FROM other_service_transactions WHERE company_id = ?')
        .get(user.company_id) as { cnt: number };
      const txRef = `OTH-${resolvedDate.replace(/-/g, '')}-${String(cntRow.cnt + 101).padStart(3, '0')}`;
      const id = generateId('oth');
      const now = Date.now();
      const nowIso = formatKigaliIsoMinute(now);

      const tx = db.transaction(() => {
        db.prepare(`
          INSERT INTO other_service_transactions (
            id, company_id, tx_ref, work_date, client_id, client_name, client_phone, service_description,
            is_expense_only, contractor_id, contractor_type, contractor_name, contractor_phone, contractor_specialization,
            agreed_customer_rwf, customer_paid_rwf, customer_balance_rwf, customer_payment_method,
            agreed_contractor_fee_rwf, contractor_paid_rwf, contractor_balance_rwf, contractor_payment_method,
            other_expenses_rwf, notes, recorded_by_id, is_reversed, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
        `).run(
          id,
          user.company_id,
          txRef,
          resolvedDate,
          clientId || null,
          clientName ? String(clientName).trim() : null,
          clientPhone ? String(clientPhone).trim() : null,
          String(serviceDescription).trim(),
          expenseOnly ? 1 : 0,
          resolvedContractorId,
          resolvedContractorType,
          resolvedContractorName,
          resolvedContractorPhone,
          resolvedSpec,
          agreedCust,
          paidCust,
          balCust,
          paidCust > 0 ? custMethod : null,
          agreedFee,
          paidContractor,
          balContractor,
          paidContractor > 0 ? ctrMethod : null,
          otherExp,
          notes ? String(notes).trim() : null,
          user.id,
          now,
          now
        );

        if (paidCust > 0 && !expenseOnly) {
          db.prepare(`
            INSERT INTO customer_payments (
              id, company_id, source_type, source_id, source_ref, client_id, client_name, client_phone,
              department, agreed_amount_rwf, amount_rwf, payment_method, payment_reference,
              payment_date, payment_datetime, recorded_by_id, notes, is_voided, created_at
            ) VALUES (?, ?, 'other_service', ?, ?, ?, ?, ?, 'other', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
          `).run(
            generateId('cpay'),
            user.company_id,
            id,
            txRef,
            clientId || null,
            clientName ? String(clientName).trim() : 'Walk-In Customer',
            clientPhone ? String(clientPhone).trim() : null,
            agreedCust,
            paidCust,
            custMethod,
            customerPaymentRef ? String(customerPaymentRef).trim() : null,
            resolvedDate,
            nowIso,
            user.id,
            'Initial customer payment (Other Services)',
            now
          );
        }

        if (paidContractor > 0) {
          db.prepare(`
            INSERT INTO contractor_payments (
              id, company_id, other_service_id, contractor_id, contractor_name,
              amount_rwf, payment_method, payment_reference, payment_date, payment_datetime,
              recorded_by_id, notes, is_voided, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
          `).run(
            generateId('ctrp'),
            user.company_id,
            id,
            resolvedContractorId,
            resolvedContractorName,
            paidContractor,
            ctrMethod,
            contractorPaymentRef ? String(contractorPaymentRef).trim() : null,
            resolvedDate,
            nowIso,
            user.id,
            'Initial contractor payout',
            now
          );
        }
      });

      tx();

      logActivity({
        companyId: user.company_id,
        entityType: 'other_service',
        entityId: id,
        action: 'created',
        summary: `${user.name} recorded Other Service ${txRef}: ${String(serviceDescription).trim()} (${resolvedContractorName})`,
        user,
      });

      const created = db.prepare('SELECT * FROM other_service_transactions WHERE id = ?').get(id) as Record<string, unknown>;
      broadcastToStaff(user.company_id, 'other_service:created', () => ({ transaction: created }));
      broadcastToStaff(user.company_id, 'report:updated', () => ({ reportDate: resolvedDate, department: 'other' }));
      broadcastToStaff(user.company_id, 'balance:updated', () => ({ sourceType: 'other_service', sourceId: id }));
      res.json({
        transaction: {
          ...created,
          expected_margin_rwf: agreedCust - agreedFee,
          net_cash_contribution_rwf: paidCust - paidContractor - otherExp,
        },
      });
    }
  );

  app.post('/api/other-services/:id/convert-contractor', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const existing = db
      .prepare('SELECT * FROM other_service_transactions WHERE id = ? AND company_id = ?')
      .get(req.params.id, user.company_id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Other Service transaction not found.' });
      return;
    }

    const contractorId = generateId('ctr');
    const now = Date.now();
    const name = String(req.body?.name || existing.contractor_name || 'Contractor').trim();
    const phone = String(req.body?.phone || existing.contractor_phone || 'N/A').trim();
    const spec = String(req.body?.specialization || existing.contractor_specialization || 'General Subcontractor').trim();
    const services = String(req.body?.servicesProvided || existing.service_description || 'External services').trim();

    db.transaction(() => {
      db.prepare(`
        INSERT INTO contractors (
          id, company_id, name, phone, category_id, specialization, services_provided, is_active, created_by_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
      `).run(contractorId, user.company_id, name, phone, req.body?.categoryId || null, spec, services, user.id, now, now);

      db.prepare(
        "UPDATE other_service_transactions SET contractor_id = ?, contractor_type = 'registered', contractor_name = ?, contractor_phone = ?, contractor_specialization = ?, updated_at = ? WHERE id = ?"
      ).run(contractorId, name, phone, spec, now, existing.id);

      db.prepare('UPDATE contractor_payments SET contractor_id = ? WHERE other_service_id = ?').run(contractorId, existing.id);
    })();

    res.json({
      ok: true,
      contractor: db.prepare('SELECT * FROM contractors WHERE id = ?').get(contractorId),
    });
  });

  app.get(
    '/api/contractor-payables',
    requireAuth,
    requireStaffOrPermission(['receptionist', 'manager'], 'financial_management', 'view'),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const rows = db
        .prepare(
          `SELECT ost.*, c.phone AS registered_phone
           FROM other_service_transactions ost
           LEFT JOIN contractors c ON c.id = ost.contractor_id
           WHERE ost.company_id = ? AND ost.is_reversed = 0 AND ost.contractor_balance_rwf > 0
           ORDER BY ost.contractor_balance_rwf DESC, ost.work_date ASC`
        )
        .all(user.company_id) as Array<Record<string, unknown>>;

      const totalPayableRwf = rows.reduce((s, r) => s + Number(r.contractor_balance_rwf || 0), 0);
      res.json({ payables: rows, totalPayableRwf });
    }
  );

  app.post(
    '/api/contractor-payables/:id/pay',
    requireAuth,
    requireStaffOrPermission(['receptionist', 'manager'], 'financial_management', 'record_payment'),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const existing = db
        .prepare('SELECT * FROM other_service_transactions WHERE id = ? AND company_id = ? AND is_reversed = 0')
        .get(req.params.id, user.company_id) as Record<string, unknown> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Other Service transaction not found.' });
        return;
      }

      const amt = Math.max(0, Math.round(Number(req.body?.amountRwf || 0)));
      if (amt <= 0) {
        res.status(400).json({ error: 'Payment amount must be a positive RWF figure.' });
        return;
      }
      const method = ['cash', 'momo', 'airtel', 'bank'].includes(req.body?.paymentMethod) ? req.body.paymentMethod : 'cash';
      const ref = typeof req.body?.paymentReference === 'string' ? req.body.paymentReference.trim() : '';
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
      const today = getKigaliDateString();
      const now = Date.now();
      const nowIso = formatKigaliIsoMinute(now);

      const nextPaid = Number(existing.contractor_paid_rwf || 0) + amt;
      const nextBal = Math.max(0, Number(existing.agreed_contractor_fee_rwf || 0) - nextPaid);

      db.transaction(() => {
        db.prepare(`
          UPDATE other_service_transactions
          SET contractor_paid_rwf = ?, contractor_balance_rwf = ?, contractor_payment_method = COALESCE(contractor_payment_method, ?), updated_at = ?
          WHERE id = ?
        `).run(nextPaid, nextBal, method, now, existing.id);

        db.prepare(`
          INSERT INTO contractor_payments (
            id, company_id, other_service_id, contractor_id, contractor_name,
            amount_rwf, payment_method, payment_reference, payment_date, payment_datetime,
            recorded_by_id, notes, is_voided, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        `).run(
          generateId('ctrp'),
          user.company_id,
          String(existing.id),
          existing.contractor_id || null,
          String(existing.contractor_name),
          amt,
          method,
          ref || null,
          today,
          nowIso,
          user.id,
          notes || 'Contractor balance payout',
          now
        );
      })();

      logActivity({
        companyId: user.company_id,
        entityType: 'contractor_payable',
        entityId: String(existing.id),
        action: 'payout',
        summary: `${user.name} paid ${amt.toLocaleString()} RWF to contractor ${existing.contractor_name} (${existing.tx_ref}). Balance: ${nextBal.toLocaleString()} RWF.`,
        user,
      });

      broadcastToStaff(user.company_id, 'contractor:updated', () => ({ id: existing.id, contractorBalanceRwf: nextBal }));
      broadcastToStaff(user.company_id, 'report:updated', () => ({ reportDate: today, department: 'other' }));
      res.json({ ok: true, contractorPaidRwf: nextPaid, contractorBalanceRwf: nextBal });
    }
  );

  // ============================================================================
  // 5. REAL STAFF DIRECTORY, WORKMATE CHAT DEDUPLICATION, TODAY, REMINDERS, SEARCH
  // ============================================================================

  app.get('/api/workmates/directory', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'client') {
      res.status(403).json({ error: 'Customers cannot access the internal staff directory.' });
      return;
    }

    const { role, categoryId, availableOnly, search } = req.query;
    const rows = db
      .prepare(
        `SELECT u.id, u.name, u.email, u.phone, u.avatar_url, u.role, u.worker_category_id,
                wc.name AS worker_category_name, wc.job_card_template, u.desk_focus,
                u.is_available, u.last_seen_at,
                (
                  SELECT c.id FROM chats c
                  JOIN chat_participants cp1 ON cp1.chat_id = c.id AND cp1.user_id = ?
                  JOIN chat_participants cp2 ON cp2.chat_id = c.id AND cp2.user_id = u.id
                  WHERE c.company_id = u.company_id
                    AND c.chat_type = 'workmate'
                    AND COALESCE(c.is_private_job, 0) = 0
                    AND COALESCE(c.is_default_group, 0) = 0
                    AND COALESCE(c.is_archived, 0) = 0
                  ORDER BY c.last_message_at DESC LIMIT 1
                ) AS existing_chat_id
         FROM users u
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE u.company_id = ?
           AND u.id != ?
           AND u.role IN ('worker', 'receptionist', 'manager', 'agent')
           AND u.deleted_at IS NULL
           AND u.is_locked = 0
           AND lower(COALESCE(u.email, '')) NOT LIKE 'qa_%'
           AND lower(COALESCE(u.email, '')) NOT LIKE 'demo_test_%'
           AND lower(COALESCE(u.name, '')) NOT LIKE 'qa %'
         ORDER BY u.role ASC, u.name ASC`
      )
      .all(user.id, user.company_id, user.id) as Array<Record<string, unknown> & { id: string }>;

    let staff = rows.map((r) => {
      const roleLabel =
        r.role === 'manager'
          ? 'System Manager'
          : r.role === 'receptionist'
          ? 'Receptionist'
          : r.role === 'agent'
          ? 'Agent'
          : r.worker_category_name
          ? String(r.worker_category_name)
          : 'Staff';
      const department =
        r.role === 'receptionist'
          ? 'Service Department'
          : r.job_card_template === 'photography' || (roleLabel || '').toLowerCase().includes('photo')
          ? 'Cinematography & Photography'
          : r.role === 'worker'
          ? 'Designing & Print'
          : r.role === 'agent'
          ? 'Operations Support'
          : 'Management';
      return {
        ...r,
        role_label: roleLabel,
        department_label: department,
        is_online: isUserOnline(user.company_id, r.id),
      };
    });

    if (typeof role === 'string' && role.trim() && role !== 'all') {
      staff = staff.filter((s) => (s as { role?: string }).role === role.trim());
    }
    if (typeof categoryId === 'string' && categoryId.trim() && categoryId !== 'all') {
      staff = staff.filter((s) => (s as { worker_category_id?: string }).worker_category_id === categoryId.trim());
    }
    if (availableOnly === '1') {
      staff = staff.filter((s) => Boolean((s as { is_available?: number }).is_available));
    }
    if (typeof search === 'string' && search.trim()) {
      const q = search.trim().toLowerCase();
      staff = staff.filter((s) =>
        `${(s as { name?: string }).name} ${s.role_label} ${s.department_label} ${(s as { email?: string }).email || ''}`
          .toLowerCase()
          .includes(q)
      );
    }

    res.json({ staff });
  });

  app.get('/api/today', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'client') {
      res.status(403).json({ error: 'Staff view only.' });
      return;
    }

    const today = getKigaliDateString();
    const nowIso = formatKigaliIsoMinute();

    const urgentJobs = (
      user.role === 'worker'
        ? db
            .prepare(
              `SELECT j.*, w.name AS assigned_worker_name
               FROM job_cards j LEFT JOIN users w ON w.id = j.assigned_worker_id
               WHERE j.company_id = ? AND j.assigned_worker_id = ?
                 AND j.status NOT IN ('Approved', 'Finished', 'Printed', 'Delivered', 'Rejected')
               ORDER BY j.is_urgent DESC, COALESCE(j.deadline_date, j.job_date) ASC LIMIT 12`
            )
            .all(user.company_id, user.id)
        : db
            .prepare(
              `SELECT j.*, w.name AS assigned_worker_name
               FROM job_cards j LEFT JOIN users w ON w.id = j.assigned_worker_id
               WHERE j.company_id = ?
                 AND j.status NOT IN ('Approved', 'Finished', 'Printed', 'Delivered', 'Rejected')
               ORDER BY j.is_urgent DESC, COALESCE(j.deadline_date, j.job_date) ASC LIMIT 15`
            )
            .all(user.company_id)
    ).map((j) => sanitizeJobCardForUser(j as Record<string, unknown>, user));

    const overdueJobs = urgentJobs.filter((j) => {
      const d = String(j.deadline_date || j.job_date || '');
      return d && d < today;
    });

    const awaitingApproval =
      user.role === 'manager' || user.role === 'receptionist' || (user.role === 'agent' && hasAgentPermission(user, 'job_card_management', 'approve'))
        ? db
            .prepare(
              `SELECT j.*, w.name AS assigned_worker_name
               FROM job_cards j LEFT JOIN users w ON w.id = j.assigned_worker_id
               WHERE j.company_id = ? AND j.status IN ('Awaiting Approval', 'Client review')
               ORDER BY j.finished_at DESC LIMIT 12`
            )
            .all(user.company_id)
            .map((j) => sanitizeJobCardForUser(j as Record<string, unknown>, user))
        : [];

    const canSeePhotos =
      user.role === 'manager' ||
      user.role === 'receptionist' ||
      isPhotographerUser(user) ||
      (user.role === 'agent' && hasAgentPermission(user, 'studio_management', 'view'));

    const undeliveredPhotos = canSeePhotos
      ? (
          db
            .prepare(
              `SELECT pt.*, p.name AS photographer_name
               FROM photo_tasks pt
               JOIN studio_transactions st ON st.id = pt.studio_transaction_id
               LEFT JOIN users p ON p.id = pt.photographer_id
               WHERE pt.company_id = ? AND st.is_reversed = 0 AND pt.status != 'Delivered'
               ORDER BY pt.expected_delivery_datetime ASC LIMIT 15`
            )
            .all(user.company_id) as Array<Record<string, unknown>>
        ).map(hydratePhotoTask)
      : [];

    const unreadClientThreads =
      user.role === 'manager' || user.role === 'receptionist' || (user.role === 'agent' && hasAgentPermission(user, 'customer_management', 'view'))
        ? db
            .prepare(
              `SELECT c.*, u.name AS client_name,
                      (SELECT COUNT(*) FROM messages m WHERE m.chat_id = c.id AND m.deleted_at IS NULL AND m.sender_role = 'client' AND m.read_at IS NULL) AS unread_count
               FROM chats c
               LEFT JOIN users u ON u.id = c.client_id
               WHERE c.company_id = ? AND c.chat_type = 'client_reception'
                 AND EXISTS (SELECT 1 FROM messages m WHERE m.chat_id = c.id AND m.deleted_at IS NULL AND m.sender_role = 'client' AND m.read_at IS NULL)
               ORDER BY c.last_message_at DESC LIMIT 10`
            )
            .all(user.company_id)
        : [];

    const balancesDue = canUserAccessFinancials(user)
      ? db
          .prepare(
            `SELECT 'studio_transaction' AS source_type, id AS source_id, tx_ref AS source_ref, client_name, balance_rwf, tx_date AS order_date
             FROM studio_transactions WHERE company_id = ? AND is_reversed = 0 AND balance_rwf > 0
             UNION ALL
             SELECT 'job_card' AS source_type, id AS source_id, job_number AS source_ref, client_name, balance_rwf, job_date AS order_date
             FROM job_cards WHERE company_id = ? AND card_type != 'photography' AND status != 'Rejected' AND balance_rwf > 0
             ORDER BY balance_rwf DESC LIMIT 10`
          )
          .all(user.company_id, user.company_id)
      : [];

    const studioDue = canUserAccessFinancials(user)
      ? (db.prepare('SELECT COALESCE(SUM(balance_rwf), 0) AS s FROM studio_transactions WHERE company_id = ? AND is_reversed = 0 AND balance_rwf > 0').get(user.company_id) as { s: number }).s
      : 0;
    const designDue = canUserAccessFinancials(user)
      ? (db.prepare("SELECT COALESCE(SUM(balance_rwf), 0) AS s FROM job_cards WHERE company_id = ? AND card_type != 'photography' AND status != 'Rejected' AND balance_rwf > 0").get(user.company_id) as { s: number }).s
      : 0;
    const otherDue = canUserAccessFinancials(user)
      ? (db.prepare('SELECT COALESCE(SUM(customer_balance_rwf), 0) AS s FROM other_service_transactions WHERE company_id = ? AND is_reversed = 0 AND is_expense_only = 0 AND customer_balance_rwf > 0').get(user.company_id) as { s: number }).s
      : 0;
    const ctrPayables = canUserAccessFinancials(user)
      ? (db.prepare('SELECT COALESCE(SUM(contractor_balance_rwf), 0) AS s FROM other_service_transactions WHERE company_id = ? AND is_reversed = 0 AND contractor_balance_rwf > 0').get(user.company_id) as { s: number }).s
      : 0;

    res.json({
      kigaliToday: today,
      nowIso,
      counts: {
        urgentJobs: urgentJobs.filter((j) => Number(j.is_urgent) === 1).length,
        overdueJobs: overdueJobs.length,
        awaitingApproval: awaitingApproval.length,
        undeliveredPhotos: undeliveredPhotos.length,
        overduePhotos: undeliveredPhotos.filter((p) => Boolean((p as { is_overdue?: boolean }).is_overdue)).length,
        unreadClientThreads: unreadClientThreads.length,
        totalCustomerBalancesDueRwf: studioDue + designDue + otherDue,
        contractorPayablesRwf: ctrPayables,
      },
      urgentJobs,
      overdueJobs,
      awaitingApproval,
      undeliveredPhotos,
      unreadClientThreads,
      balancesDue,
    });
  });

  app.post('/api/reminders/run', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'client') {
      res.status(403).json({ error: 'Staff access only.' });
      return;
    }

    const today = getKigaliDateString();
    const now = Date.now();
    const company = db
      .prepare('SELECT reminder_lead_hours FROM companies WHERE id = ?')
      .get(user.company_id) as { reminder_lead_hours: number } | undefined;
    const leadHours = Math.max(1, Number(company?.reminder_lead_hours || 4));
    const soonIso = formatKigaliIsoMinute(now + leadHours * 3600000);
    const nowIso = formatKigaliIsoMinute(now);

    let createdCount = 0;
    const insertRem = db.prepare(
      'INSERT OR IGNORE INTO reminder_logs (id, company_id, reminder_key, target_user_id, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    const insertNotif = db.prepare(`
      INSERT INTO notifications (id, company_id, user_id, kind, title, body, link_chat_id, link_job_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const pushReminder = (key: string, targetId: string, kind: string, title: string, body: string, chatId: string | null, jobId: string | null) => {
      const info = insertRem.run(generateId('rem'), user.company_id, key, targetId, now);
      if (info.changes > 0) {
        insertNotif.run(generateId('ntf'), user.company_id, targetId, kind, title, body, chatId, jobId, now);
        createdCount++;
        broadcastToUsers(user.company_id, [targetId], 'notification:new', { kind, title, body });
      }
    };

    // 1. Overdue & upcoming Photo Tasks
    const photoRows = db
      .prepare(
        `SELECT pt.*, st.is_reversed FROM photo_tasks pt
         JOIN studio_transactions st ON st.id = pt.studio_transaction_id
         WHERE pt.company_id = ? AND st.is_reversed = 0 AND pt.status != 'Delivered'`
      )
      .all(user.company_id) as Array<Record<string, unknown>>;

    const supervisors = (
      db.prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist','manager') AND deleted_at IS NULL").all(user.company_id) as { id: string }[]
    ).map((x) => x.id);

    for (const pt of photoRows) {
      const exp = String(pt.expected_delivery_datetime || '');
      if (!exp) continue;
      if (exp < nowIso) {
        const key = `photo_overdue:${pt.id}:${today}`;
        const targets = new Set<string>([...supervisors, ...(pt.photographer_id ? [String(pt.photographer_id)] : [])]);
        for (const tid of targets) {
          pushReminder(
            key,
            tid,
            'reminder_overdue',
            `Overdue Photo Delivery: ${pt.tx_ref}`,
            `${pt.client_name} (${pt.service_type}) was due at ${exp.replace('T', ' ')} · Status: ${pt.status}`,
            null,
            String(pt.id)
          );
        }
      } else if (exp <= soonIso && pt.photographer_id) {
        pushReminder(
          `photo_soon:${pt.id}:${today}`,
          String(pt.photographer_id),
          'reminder_deadline',
          `Upcoming Photo Deadline: ${pt.tx_ref}`,
          `${pt.client_name} deadline is ${exp.replace('T', ' ')} (within ${leadHours}h).`,
          null,
          String(pt.id)
        );
      }
    }

    // 2. Overdue Job Cards
    const openJobs = db
      .prepare(
        `SELECT * FROM job_cards
         WHERE company_id = ? AND status NOT IN ('Approved', 'Finished', 'Printed', 'Delivered', 'Rejected')`
      )
      .all(user.company_id) as Array<Record<string, unknown>>;
    for (const j of openJobs) {
      const dl = String(j.deadline_date || j.job_date || '');
      if (dl && dl < today) {
        const key = `job_overdue:${j.id}:${today}`;
        const targets = new Set<string>([...supervisors, ...(j.assigned_worker_id ? [String(j.assigned_worker_id)] : [])]);
        for (const tid of targets) {
          pushReminder(
            key,
            tid,
            'reminder_overdue',
            `Overdue Job Card: ${j.job_number}`,
            `"${j.job_title}" for ${j.client_name} was due ${dl}.`,
            j.workmate_chat_id ? String(j.workmate_chat_id) : null,
            String(j.id)
          );
        }
      }
    }

    res.json({ ok: true, remindersSent: createdCount });
  });

  app.get('/api/search', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) {
      res.json({ results: {} });
      return;
    }
    const like = `%${q.toLowerCase()}%`;

    if (user.role === 'client') {
      const chats = db
        .prepare("SELECT id, title, last_message_at FROM chats WHERE company_id = ? AND client_id = ? AND lower(title) LIKE ? LIMIT 10")
        .all(user.company_id, user.id, like);
      const jobs = db
        .prepare("SELECT id, job_number, job_title, status, job_date FROM job_cards WHERE company_id = ? AND client_id = ? AND (lower(job_title) LIKE ? OR lower(job_number) LIKE ?) LIMIT 10")
        .all(user.company_id, user.id, like, like);
      res.json({ results: { chats, jobs } });
      return;
    }

    const canSeeCustomers = user.role === 'manager' || user.role === 'receptionist' || hasAgentPermission(user, 'customer_management', 'view');
    const canSeeFin = canUserAccessFinancials(user);

    const clients = canSeeCustomers
      ? db
          .prepare("SELECT id, name, phone, email FROM users WHERE company_id = ? AND role = 'client' AND deleted_at IS NULL AND (lower(name) LIKE ? OR lower(COALESCE(phone,'')) LIKE ? OR lower(COALESCE(email,'')) LIKE ?) LIMIT 10")
          .all(user.company_id, like, like, like)
      : [];

    const staff = db
      .prepare("SELECT id, name, role, email FROM users WHERE company_id = ? AND role != 'client' AND deleted_at IS NULL AND is_locked = 0 AND (lower(name) LIKE ? OR lower(COALESCE(email,'')) LIKE ?) LIMIT 10")
      .all(user.company_id, like, like);

    const jobsRaw =
      user.role === 'worker'
        ? db
            .prepare("SELECT id, job_number, client_name, job_title, status, job_date, agreed_price_rwf, amount_paid_rwf, balance_rwf FROM job_cards WHERE company_id = ? AND assigned_worker_id = ? AND (lower(job_number) LIKE ? OR lower(job_title) LIKE ? OR lower(client_name) LIKE ?) LIMIT 12")
            .all(user.company_id, user.id, like, like, like)
        : db
            .prepare("SELECT id, job_number, client_name, job_title, status, job_date, agreed_price_rwf, amount_paid_rwf, balance_rwf FROM job_cards WHERE company_id = ? AND (lower(job_number) LIKE ? OR lower(job_title) LIKE ? OR lower(client_name) LIKE ?) LIMIT 12")
            .all(user.company_id, like, like, like);

    const jobs = (jobsRaw as Array<Record<string, unknown>>).map((j) => sanitizeJobCardForUser(j, user));

    const studioTransactions = canSeeFin
      ? db
          .prepare("SELECT id, tx_ref, client_name, service_type, tx_date, agreed_price_rwf, balance_rwf FROM studio_transactions WHERE company_id = ? AND is_reversed = 0 AND (lower(tx_ref) LIKE ? OR lower(client_name) LIKE ? OR lower(service_type) LIKE ?) LIMIT 12")
          .all(user.company_id, like, like, like)
      : [];

    const photoTasks =
      user.role === 'manager' || user.role === 'receptionist' || isPhotographerUser(user) || hasAgentPermission(user, 'studio_management', 'view')
        ? db
            .prepare("SELECT id, tx_ref, client_name, service_type, status, expected_delivery_datetime FROM photo_tasks WHERE company_id = ? AND (lower(tx_ref) LIKE ? OR lower(client_name) LIKE ? OR lower(service_type) LIKE ?) LIMIT 12")
            .all(user.company_id, like, like, like)
        : [];

    const contractors = canSeeFin
      ? db
          .prepare("SELECT id, name, phone, specialization FROM contractors WHERE company_id = ? AND (lower(name) LIKE ? OR lower(specialization) LIKE ?) LIMIT 10")
          .all(user.company_id, like, like)
      : [];

    const otherServices = canSeeFin
      ? db
          .prepare("SELECT id, tx_ref, client_name, contractor_name, service_description, work_date FROM other_service_transactions WHERE company_id = ? AND is_reversed = 0 AND (lower(tx_ref) LIKE ? OR lower(COALESCE(client_name,'')) LIKE ? OR lower(contractor_name) LIKE ? OR lower(service_description) LIKE ?) LIMIT 10")
          .all(user.company_id, like, like, like, like)
      : [];

    res.json({
      results: {
        clients,
        staff,
        jobs,
        studioTransactions,
        photoTasks,
        contractors,
        otherServices,
      },
    });
  });

  // ============================================================================
  // 6. TEMPLATES, SINGLE NOTIFICATION READ, ACTIVITY TIMELINE, WEBSITE VERSIONS
  // ============================================================================

  app.get('/api/templates', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'client') {
      res.status(403).json({ error: 'Staff access only.' });
      return;
    }
    const templates = db
      .prepare('SELECT * FROM message_templates WHERE company_id = ? AND is_active = 1 ORDER BY sort_order ASC, created_at ASC')
      .all(user.company_id);
    res.json({ templates });
  });

  app.post('/api/templates', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { category, titleEn, titleRw, bodyEn, bodyRw } = req.body || {};
    if (!titleEn || !bodyEn) {
      res.status(400).json({ error: 'Template title and English text are required.' });
      return;
    }
    const id = generateId('tpl');
    const now = Date.now();
    db.prepare(`
      INSERT INTO message_templates (id, company_id, category, title_en, title_rw, body_en, body_rw, is_active, sort_order, created_by_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, 99, ?, ?)
    `).run(
      id,
      user.company_id,
      String(category || 'General').trim(),
      String(titleEn).trim(),
      String(titleRw || titleEn).trim(),
      String(bodyEn).trim(),
      String(bodyRw || bodyEn).trim(),
      user.id,
      now
    );
    res.json({ template: db.prepare('SELECT * FROM message_templates WHERE id = ?').get(id) });
  });

  app.delete('/api/templates/:id', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    db.prepare('DELETE FROM message_templates WHERE id = ? AND company_id = ?').run(req.params.id, user.company_id);
    res.json({ ok: true });
  });

  app.post('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ? AND company_id = ?').run(
      req.params.id,
      user.id,
      user.company_id
    );
    res.json({ ok: true });
  });

  app.get('/api/activity/:entityType/:entityId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'client') {
      res.status(403).json({ error: 'Staff access only.' });
      return;
    }
    const logs = db
      .prepare(
        `SELECT * FROM activity_logs
         WHERE company_id = ? AND entity_type = ? AND entity_id = ?
         ORDER BY created_at DESC LIMIT 60`
      )
      .all(user.company_id, req.params.entityType, req.params.entityId);
    res.json({ logs });
  });

  app.get('/api/manager/website/versions', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const versions = db
      .prepare(
        `SELECT id, label, published_by_name, created_at
         FROM website_versions WHERE company_id = ?
         ORDER BY created_at DESC LIMIT 30`
      )
      .all(user.company_id);
    res.json({ versions });
  });

  app.post('/api/manager/website/versions/:id/restore', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const ver = db
      .prepare('SELECT * FROM website_versions WHERE id = ? AND company_id = ?')
      .get(req.params.id, user.company_id) as { id: string; label: string; snapshot_json: string } | undefined;
    if (!ver) {
      res.status(404).json({ error: 'Website version snapshot not found.' });
      return;
    }
    db.prepare('UPDATE companies SET website_config_json = ? WHERE id = ?').run(ver.snapshot_json, user.company_id);
    const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(user.company_id);
    let websiteConfig = null;
    try {
      websiteConfig = JSON.parse(ver.snapshot_json);
    } catch {
      websiteConfig = null;
    }
    broadcastToStaff(user.company_id, 'website:updated', () => ({ company, websiteConfig }));
    res.json({ ok: true, company, websiteConfig });
  });

  // ============================================================================
  // 7. AGENT ACCOUNTS & GRANULAR PERMISSION CONTROL CENTER (Sections 19 & 20)
  // ============================================================================

  app.get('/api/agent/me/permissions', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    res.json({ permissions: user.agent_permissions || getDefaultAgentPermissions(user.id, user.company_id) });
  });

  app.get('/api/manager/agents', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const rows = db
      .prepare(
        `SELECT u.id, u.name, u.email, u.phone, u.is_available, u.is_locked, u.last_seen_at, u.last_login_at, u.created_at,
                ap.assigned_department, ap.notes, ap.permissions_json, ap.scope_json, ap.updated_at
         FROM users u
         LEFT JOIN agent_permissions ap ON ap.user_id = u.id
         WHERE u.company_id = ? AND u.role = 'agent' AND u.deleted_at IS NULL
         ORDER BY u.created_at DESC`
      )
      .all(user.company_id) as Array<Record<string, unknown> & { id: string }>;

    const agents = rows.map((r) => {
      const defaults = getDefaultAgentPermissions(r.id, user.company_id);
      let modules = defaults.modules;
      let scope = defaults.scope;
      try {
        if (r.permissions_json) modules = { ...defaults.modules, ...JSON.parse(String(r.permissions_json)) };
        if (r.scope_json) scope = { ...defaults.scope, ...JSON.parse(String(r.scope_json)) };
      } catch {
        // fallback defaults
      }
      return {
        ...r,
        is_online: isUserOnline(user.company_id, r.id),
        agent_permissions: {
          user_id: r.id,
          company_id: user.company_id,
          assigned_department: r.assigned_department || 'all',
          notes: r.notes || '',
          modules,
          scope,
          updated_at: r.updated_at || r.created_at,
        },
      };
    });

    res.json({ agents });
  });

  app.post('/api/manager/agents', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { name, email, phone, password, assignedDepartment, notes, permissions } = req.body || {};
    if (!name || !email || !password || String(password).length < 6) {
      res.status(400).json({ error: 'Name, email, and password (min 6 chars) are required.' });
      return;
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const dup = db
      .prepare('SELECT id FROM users WHERE company_id = ? AND lower(email) = ? AND deleted_at IS NULL')
      .get(user.company_id, cleanEmail);
    if (dup) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const agentId = generateId('usr');
    const now = Date.now();
    const def = getDefaultAgentPermissions(agentId, user.company_id);
    const mergedModules = { ...def.modules, ...(permissions?.modules || {}) };
    const mergedScope = { ...def.scope, ...(permissions?.scope || {}) };
    const cleanDept = typeof assignedDepartment === 'string' && assignedDepartment.trim() ? assignedDepartment.trim() : 'all';

    db.transaction(() => {
      db.prepare(`
        INSERT INTO users (
          id, company_id, name, email, phone, password_hash, auth_provider, role,
          desk_focus, is_available, theme_preference, created_by_id, approved_by_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'password', 'agent', 'both', 1, 'dark', ?, ?, ?)
      `).run(agentId, user.company_id, String(name).trim(), cleanEmail, phone ? String(phone).trim() : null, hashPassword(String(password)), user.id, user.id, now);

      db.prepare(`
        INSERT INTO agent_permissions (
          user_id, company_id, assigned_department, notes, permissions_json, scope_json, updated_by_id, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        agentId,
        user.company_id,
        cleanDept,
        notes ? String(notes).trim() : null,
        JSON.stringify(mergedModules),
        JSON.stringify(mergedScope),
        user.id,
        now
      );

      db.prepare(`
        INSERT INTO permission_audit_logs (
          id, company_id, target_user_id, actor_id, actor_name, action, previous_json, new_json, created_at
        ) VALUES (?, ?, ?, ?, ?, 'agent_created', '{}', ?, ?)
      `).run(generateId('paud'), user.company_id, agentId, user.id, user.name, JSON.stringify({ modules: mergedModules, scope: mergedScope }), now);
    })();

    ensureUserInDefaultGroup(agentId, user.company_id, 'agent');
    recordSecurityEventAndNotifyAdmin({
      companyId: user.company_id,
      actorId: user.id,
      targetUserId: agentId,
      eventType: 'agent_created',
      title: `Agent Account Created: ${String(name).trim()}`,
      summary: `${user.name} created Agent account (${cleanEmail}) with scoped permissions.`,
      req,
    });

    res.json({ ok: true, id: agentId });
  });

  app.put('/api/manager/agents/:id/permissions', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const targetId = req.params.id;
    const target = db
      .prepare("SELECT id, name, role FROM users WHERE id = ? AND company_id = ? AND role = 'agent' AND deleted_at IS NULL")
      .get(targetId, user.company_id) as { id: string; name: string; role: string } | undefined;

    if (!target) {
      res.status(404).json({ error: 'Agent account not found.' });
      return;
    }

    const prevRow = db.prepare('SELECT * FROM agent_permissions WHERE user_id = ?').get(targetId) as Record<string, unknown> | undefined;
    const defaults = getDefaultAgentPermissions(targetId, user.company_id);
    const { assignedDepartment, notes, modules, scope } = req.body || {};

    const nextModules = { ...defaults.modules };
    for (const key of Object.keys(defaults.modules) as Array<keyof AgentPermissionSet['modules']>) {
      if (modules && modules[key]) {
        nextModules[key] = {
          enabled: Boolean(modules[key].enabled),
          actions: {
            ...defaults.modules[key].actions,
            ...(modules[key].actions || {}),
          },
        };
      }
    }

    const nextScope = {
      departments: Array.isArray(scope?.departments) ? scope.departments : defaults.scope.departments,
      allowPastReportsEdit: Boolean(scope?.allowPastReportsEdit),
    };
    const nextDept = typeof assignedDepartment === 'string' && assignedDepartment.trim() ? assignedDepartment.trim() : 'all';
    const nextNotes = notes !== undefined ? String(notes).trim() : '';
    const now = Date.now();

    db.transaction(() => {
      db.prepare(`
        INSERT INTO agent_permissions (
          user_id, company_id, assigned_department, notes, permissions_json, scope_json, updated_by_id, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          assigned_department = excluded.assigned_department,
          notes = excluded.notes,
          permissions_json = excluded.permissions_json,
          scope_json = excluded.scope_json,
          updated_by_id = excluded.updated_by_id,
          updated_at = excluded.updated_at
      `).run(
        targetId,
        user.company_id,
        nextDept,
        nextNotes || null,
        JSON.stringify(nextModules),
        JSON.stringify(nextScope),
        user.id,
        now
      );

      db.prepare(`
        INSERT INTO permission_audit_logs (
          id, company_id, target_user_id, actor_id, actor_name, action, previous_json, new_json, created_at
        ) VALUES (?, ?, ?, ?, ?, 'permissions_updated', ?, ?, ?)
      `).run(
        generateId('paud'),
        user.company_id,
        targetId,
        user.id,
        user.name,
        prevRow ? JSON.stringify({ permissions: prevRow.permissions_json, scope: prevRow.scope_json }) : '{}',
        JSON.stringify({ modules: nextModules, scope: nextScope }),
        now
      );
    })();

    const updatedSet: AgentPermissionSet = {
      user_id: targetId,
      company_id: user.company_id,
      assigned_department: nextDept,
      notes: nextNotes,
      modules: nextModules,
      scope: nextScope,
      updated_by_id: user.id,
      updated_at: now,
    };

    broadcastToUsers(user.company_id, [targetId], 'agent:permissions_updated', { permissions: updatedSet });
    res.json({ ok: true, permissions: updatedSet });
  });

  app.get('/api/manager/permission-logs', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const logs = db
      .prepare(
        `SELECT pal.*, u.name AS target_user_name, u.email AS target_user_email
         FROM permission_audit_logs pal
         LEFT JOIN users u ON u.id = pal.target_user_id
         WHERE pal.company_id = ?
         ORDER BY pal.created_at DESC LIMIT 80`
      )
      .all(user.company_id);
    res.json({ logs });
  });
}
