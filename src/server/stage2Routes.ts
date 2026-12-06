import crypto from 'crypto';
import type { Express } from 'express';
import fs from 'fs';
import path from 'path';
import {
  canUserAccessFinancials,
  getKigaliDateString,
  getKigaliDayBoundsMs,
  hasAgentPermission,
  hashPassword,
  ensureUserInDefaultGroup,
  recordSecurityEventAndNotifyAdmin,
  requireAuth,
  requireRoles,
  requireStaffOrPermission,
  type AuthedRequest,
} from './auth.ts';
import { db, generateId } from './db.ts';
import { logActivity } from './v2Routes.ts';
import { broadcastToStaff, broadcastToUsers, isUserOnline } from './ws.ts';

const PUBLIC_MEDIA_DIR = path.resolve(process.cwd(), 'data', 'public-media');

const ALLOWED_MEDIA_MIMES: Record<string, { ext: string; mime: string }> = {
  'image/png': { ext: 'png', mime: 'image/png' },
  'image/jpeg': { ext: 'jpg', mime: 'image/jpeg' },
  'image/jpg': { ext: 'jpg', mime: 'image/jpeg' },
  'image/webp': { ext: 'webp', mime: 'image/webp' },
};

function sanitizeSafeUrl(val: unknown, allowEmpty = true): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed) return allowEmpty ? '' : '';
  if (/^(https?:\/\/|\/|tel:|mailto:)/i.test(trimmed) && !/[<>]/.test(trimmed)) {
    return trimmed.slice(0, 500);
  }
  return '';
}

function sanitizeSafeColor(val: unknown, fallback: string): string {
  if (typeof val !== 'string') return fallback;
  const t = val.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(t)) return t;
  return fallback;
}

function parseFieldDurationMinutes(startAt?: string | null, endAt?: string | null): number | null {
  if (!startAt || !endAt) return null;
  const s = startAt.trim();
  const e = endAt.trim();
  if (!s || !e) return null;

  // HH:MM format
  if (/^\d{2}:\d{2}$/.test(s) && /^\d{2}:\d{2}$/.test(e)) {
    const [sh, sm] = s.split(':').map(Number);
    const [eh, em] = e.split(':').map(Number);
    if (sh > 23 || sm > 59 || eh > 23 || em > 59) return null;
    const startMins = sh * 60 + sm;
    let endMins = eh * 60 + em;
    if (endMins <= startMins) {
      // Support overnight shoots / night work crossing midnight
      endMins += 24 * 60;
    }
    const diff = endMins - startMins;
    return diff > 0 && diff <= 24 * 60 ? diff : null;
  }

  // ISO datetime format
  const sMs = new Date(s).getTime();
  const eMs = new Date(e).getTime();
  if (isNaN(sMs) || isNaN(eMs) || eMs <= sMs) return null;
  const diff = Math.round((eMs - sMs) / 60000);
  return diff > 0 && diff <= 48 * 60 ? diff : null;
}

function hydrateFieldAttachments(row: Record<string, unknown>): Record<string, unknown> {
  const attIds: string[] = (() => {
    try {
      return JSON.parse(String(row.attachment_ids_json || '[]'));
    } catch {
      return [];
    }
  })();
  const getAtt = db.prepare(
    'SELECT id, original_name, mime_type, size_bytes, attachment_kind, download_token, expires_at FROM attachments WHERE id = ?'
  );
  const attachments = attIds.map((id) => getAtt.get(id)).filter(Boolean);
  return { ...row, attachments };
}

function resolveDateRange(
  period: string,
  customStart?: string,
  customEnd?: string
): { startDate: string; endDate: string } {
  const today = getKigaliDateString();
  const todayDate = new Date(`${today}T12:00:00Z`);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);

  if (customStart && customEnd && /^\d{4}-\d{2}-\d{2}$/.test(customStart) && /^\d{4}-\d{2}-\d{2}$/.test(customEnd)) {
    return customStart <= customEnd
      ? { startDate: customStart, endDate: customEnd }
      : { startDate: customEnd, endDate: customStart };
  }

  if (period === 'today' || period === '1d') {
    return { startDate: today, endDate: today };
  }
  if (period === 'yesterday') {
    const y = new Date(todayDate);
    y.setUTCDate(y.getUTCDate() - 1);
    const ys = fmt(y);
    return { startDate: ys, endDate: ys };
  }
  if (period === 'week' || period === '7d') {
    const w = new Date(todayDate);
    w.setUTCDate(w.getUTCDate() - 6);
    return { startDate: fmt(w), endDate: today };
  }
  if (period === 'last_week') {
    const end = new Date(todayDate);
    end.setUTCDate(end.getUTCDate() - 7);
    const start = new Date(end);
    start.setUTCDate(start.getUTCDate() - 6);
    return { startDate: fmt(start), endDate: fmt(end) };
  }
  if (period === 'month' || period === '30d') {
    const m = new Date(todayDate);
    m.setUTCDate(1);
    return { startDate: period === '30d' ? fmt(new Date(todayDate.getTime() - 29 * 86400000)) : fmt(m), endDate: today };
  }
  if (period === 'last_month') {
    const firstThisMonth = new Date(Date.UTC(todayDate.getUTCFullYear(), todayDate.getUTCMonth(), 1));
    const lastPrev = new Date(firstThisMonth.getTime() - 86400000);
    const firstPrev = new Date(Date.UTC(lastPrev.getUTCFullYear(), lastPrev.getUTCMonth(), 1));
    return { startDate: fmt(firstPrev), endDate: fmt(lastPrev) };
  }
  if (period === 'year') {
    return { startDate: `${today.slice(0, 4)}-01-01`, endDate: today };
  }
  if (period === 'all') {
    return { startDate: '2020-01-01', endDate: today };
  }

  const defStart = new Date(todayDate);
  defStart.setUTCDate(defStart.getUTCDate() - 29);
  return { startDate: fmt(defStart), endDate: today };
}

export function registerStage2Routes(app: Express): void {
  fs.mkdirSync(PUBLIC_MEDIA_DIR, { recursive: true });
  db.exec(`
    CREATE TABLE IF NOT EXISTS reception_reviews (
      id TEXT PRIMARY KEY,
      company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      receptionist_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      manager_id TEXT NOT NULL REFERENCES users(id),
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      note TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);

  // ============================================================================
  // FIELD WORK MANAGEMENT — Photographers & Graphic Designers (Change 02)
  // ============================================================================

  app.get('/api/field', requireAuth, requireRoles('worker', 'receptionist', 'manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { workerId, department, date, startDate, endDate, status, fieldStatus, search } = req.query;

    const conditions: string[] = ['f.company_id = ?'];
    const params: unknown[] = [user.company_id];

    if (user.role === 'worker') {
      conditions.push('f.worker_id = ?');
      params.push(user.id);
    } else if (typeof workerId === 'string' && workerId.trim()) {
      conditions.push('f.worker_id = ?');
      params.push(workerId.trim());
    }

    if (department === 'studio' || department === 'design') {
      conditions.push("COALESCE(f.department, 'studio') = ?");
      params.push(department);
    }
    if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
      conditions.push('f.work_date = ?');
      params.push(date);
    } else {
      if (typeof startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
        conditions.push('f.work_date >= ?');
        params.push(startDate);
      }
      if (typeof endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
        conditions.push('f.work_date <= ?');
        params.push(endDate);
      }
    }

    if (status === 'pending' || status === 'approved' || status === 'flagged') {
      conditions.push('f.status = ?');
      params.push(status);
    }
    if (typeof fieldStatus === 'string' && fieldStatus.trim()) {
      conditions.push('f.field_status = ?');
      params.push(fieldStatus.trim());
    }
    if (typeof search === 'string' && search.trim()) {
      const like = `%${search.trim().toLowerCase()}%`;
      conditions.push(
        "(lower(f.client_or_event) LIKE ? OR lower(f.location) LIKE ? OR lower(COALESCE(f.report_ref, '')) LIKE ? OR lower(u.name) LIKE ?)"
      );
      params.push(like, like, like, like);
    }

    const rows = db
      .prepare(
        `SELECT f.*, u.name AS worker_name, wc.name AS worker_category_name
         FROM field_entries f
         JOIN users u ON u.id = f.worker_id
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY f.work_date DESC, f.created_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    res.json({ entries: rows.map(hydrateFieldAttachments) });
  });

  app.post('/api/field', requireAuth, requireRoles('worker', 'manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const {
      workDate,
      location,
      clientOrEvent,
      workType,
      startAt,
      endAt,
      fieldStatus,
      imagesCaptured,
      videosCaptured,
      tasksPerformed,
      quantitySpec,
      productionDetails,
      notes,
      commentsExperience,
      attachmentIds,
    } = req.body || {};

    if (!workDate || !location || !clientOrEvent) {
      res.status(400).json({ error: 'Work date, location, and client or event name are required.' });
      return;
    }

    let durationMinutes: number | null = null;
    if (startAt || endAt) {
      if (!startAt || !endAt) {
        res.status(400).json({ error: 'Provide both Start Time and End Time to compute duration.' });
        return;
      }
      durationMinutes = parseFieldDurationMinutes(String(startAt), String(endAt));
      if (durationMinutes === null) {
        res.status(400).json({ error: 'Invalid Start / End time range.' });
        return;
      }
    }

    const workerCat = user.worker_category_id
      ? (db
          .prepare('SELECT job_card_template, name FROM worker_categories WHERE id = ?')
          .get(user.worker_category_id) as { job_card_template: string; name: string } | undefined)
      : undefined;
    const isPhotoCat =
      workerCat?.job_card_template === 'photography' ||
      (workerCat?.name || user.worker_category_name || '').toLowerCase().includes('photo');
    const resolvedDept: 'studio' | 'design' =
      user.role === 'manager' && (req.body?.department === 'design' || req.body?.department === 'studio')
        ? req.body.department
        : isPhotoCat
        ? 'studio'
        : 'design';

    const validFieldStatuses = ['Successfully Completed', 'Partially Completed', 'Not Completed'];
    const resolvedFieldStatus = validFieldStatuses.includes(fieldStatus)
      ? fieldStatus
      : 'Successfully Completed';

    const images = Math.max(0, Math.floor(Number(imagesCaptured || 0)));
    const videos = Math.max(0, Math.floor(Number(videosCaptured || 0)));
    const cleanComments =
      typeof commentsExperience === 'string' && commentsExperience.trim()
        ? commentsExperience.trim()
        : typeof notes === 'string' && notes.trim()
        ? notes.trim()
        : null;
    const attIds: string[] = Array.isArray(attachmentIds) ? attachmentIds.slice(0, 30).map(String) : [];

    const now = Date.now();
    const id = generateId('fld');
    const dayCnt = (
      db.prepare('SELECT COUNT(*) AS cnt FROM field_entries WHERE company_id = ?').get(user.company_id) as {
        cnt: number;
      }
    ).cnt;
    const reportRef = `FLD-${String(workDate).replace(/-/g, '')}-${String(dayCnt + 101).padStart(3, '0')}`;

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO field_entries (
          id, company_id, worker_id, report_ref, department, work_date, location, client_or_event,
          work_type, start_at, end_at, duration_minutes, field_status,
          images_captured, videos_captured, tasks_performed, quantity_spec, production_details,
          notes, comments_experience, attachment_ids_json, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
      `).run(
        id,
        user.company_id,
        user.id,
        reportRef,
        resolvedDept,
        String(workDate).trim(),
        String(location).trim(),
        String(clientOrEvent).trim(),
        workType ? String(workType).trim() : null,
        startAt ? String(startAt).trim() : null,
        endAt ? String(endAt).trim() : null,
        durationMinutes,
        resolvedFieldStatus,
        images,
        videos,
        tasksPerformed ? String(tasksPerformed).trim() : null,
        quantitySpec ? String(quantitySpec).trim() : null,
        productionDetails ? String(productionDetails).trim() : null,
        cleanComments,
        cleanComments,
        JSON.stringify(attIds),
        now
      );

      const targets = db
        .prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist', 'manager') AND deleted_at IS NULL")
        .all(user.company_id) as { id: string }[];
      const insertNotif = db.prepare(`
        INSERT INTO notifications (id, company_id, user_id, kind, title, body, link_chat_id, link_job_id, created_at)
        VALUES (?, ?, ?, 'field_entry', ?, ?, NULL, ?, ?)
      `);
      const metricSummary =
        resolvedDept === 'studio'
          ? `${images} photos, ${videos} videos`
          : quantitySpec
          ? `Qty: ${String(quantitySpec).trim()}`
          : workType || 'Design / Installation';
      for (const t of targets) {
        insertNotif.run(
          generateId('ntf'),
          user.company_id,
          t.id,
          `Field Report ${reportRef}: ${user.name}`,
          `${String(clientOrEvent).trim()} (${String(location).trim()}) · ${resolvedFieldStatus} · ${metricSummary}`,
          id,
          now
        );
      }
    });

    tx();

    const rawEntry = db
      .prepare(
        `SELECT f.*, u.name AS worker_name, wc.name AS worker_category_name
         FROM field_entries f
         JOIN users u ON u.id = f.worker_id
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE f.id = ?`
      )
      .get(id) as Record<string, unknown>;
    const entry = hydrateFieldAttachments(rawEntry);

    broadcastToStaff(user.company_id, 'field:created', () => ({ entry }));
    res.json({ entry });
  });

  app.patch('/api/field/:entryId', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const existing = db
      .prepare('SELECT * FROM field_entries WHERE id = ? AND company_id = ?')
      .get(req.params.entryId, user.company_id) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: 'Field entry not found.' });
      return;
    }

    const { status, imagesCaptured, videosCaptured, location, clientOrEvent, notes, managerNote } = req.body || {};
    const nextStatus = ['pending', 'approved', 'flagged'].includes(status) ? status : String(existing.status);

    db.prepare(`
      UPDATE field_entries SET
        status = ?,
        images_captured = COALESCE(?, images_captured),
        videos_captured = COALESCE(?, videos_captured),
        location = COALESCE(?, location),
        client_or_event = COALESCE(?, client_or_event),
        notes = COALESCE(?, notes),
        manager_note = COALESCE(?, manager_note)
      WHERE id = ?
    `).run(
      nextStatus,
      imagesCaptured !== undefined ? Math.max(0, Math.floor(Number(imagesCaptured))) : null,
      videosCaptured !== undefined ? Math.max(0, Math.floor(Number(videosCaptured))) : null,
      location !== undefined ? String(location).trim() : null,
      clientOrEvent !== undefined ? String(clientOrEvent).trim() : null,
      notes !== undefined ? String(notes).trim() : null,
      managerNote !== undefined ? String(managerNote).trim() : null,
      existing.id
    );

    const updatedRaw = db
      .prepare(
        `SELECT f.*, u.name AS worker_name, wc.name AS worker_category_name
         FROM field_entries f
         JOIN users u ON u.id = f.worker_id
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE f.id = ?`
      )
      .get(existing.id) as Record<string, unknown>;

    const updated = hydrateFieldAttachments(updatedRaw);
    broadcastToStaff(user.company_id, 'field:updated', () => ({ entry: updated }));
    res.json({ entry: updated });
  });

  app.delete('/api/field/:entryId', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    db.prepare('DELETE FROM field_entries WHERE id = ? AND company_id = ?').run(req.params.entryId, user.company_id);
    res.json({ ok: true });
  });

  // ============================================================================
  // STUDIO TRANSACTIONS, SAME-DAY KIGALI LOCK & DAILY REPORTS (Change 04.1-04.4)
  // ============================================================================

  app.get(
    '/api/studio-transactions',
    requireAuth,
    requireStaffOrPermission(['receptionist', 'manager'], 'studio_management', 'view'),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const { date, startDate, endDate, photographerId, paymentMethod, search } = req.query;
      const conditions: string[] = ['st.company_id = ?'];
      const params: unknown[] = [user.company_id];

      if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
        conditions.push('st.tx_date = ?');
        params.push(date);
      } else {
        if (typeof startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
          conditions.push('st.tx_date >= ?');
          params.push(startDate);
        }
        if (typeof endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
          conditions.push('st.tx_date <= ?');
          params.push(endDate);
        }
      }

      if (typeof photographerId === 'string' && photographerId.trim()) {
        conditions.push('st.photographer_id = ?');
        params.push(photographerId.trim());
      }
      if (paymentMethod === 'cash' || paymentMethod === 'momo' || paymentMethod === 'airtel' || paymentMethod === 'bank') {
        conditions.push('st.payment_method = ?');
        params.push(paymentMethod);
      }
      if (typeof search === 'string' && search.trim()) {
        const like = `%${search.trim().toLowerCase()}%`;
        conditions.push(
          "(lower(st.client_name) LIKE ? OR lower(st.tx_ref) LIKE ? OR lower(st.service_type) LIKE ? OR lower(COALESCE(st.payment_reference,'')) LIKE ? OR lower(p.name) LIKE ?)"
        );
        params.push(like, like, like, like, like);
      }

      const transactions = db
        .prepare(
          `SELECT st.*, p.name AS photographer_name, r.name AS receptionist_name,
                  pt.id AS photo_task_id, pt.status AS photo_task_status,
                  pt.delivery_method, pt.expected_delivery_datetime AS task_expected_delivery_datetime
           FROM studio_transactions st
           JOIN users p ON p.id = st.photographer_id
           LEFT JOIN users r ON r.id = st.receptionist_id
           LEFT JOIN photo_tasks pt ON pt.studio_transaction_id = st.id
           WHERE ${conditions.join(' AND ')}
           ORDER BY st.tx_date DESC, st.created_at DESC`
        )
        .all(...params);

      res.json({ transactions, kigaliToday: getKigaliDateString() });
    }
  );

  app.post(
    '/api/studio-transactions',
    requireAuth,
    requireStaffOrPermission(['receptionist', 'manager'], 'studio_management', 'create'),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const {
        txDate,
        txDatetime,
        expectedDeliveryDatetime,
        clientId,
        clientName,
        clientPhone,
        photographerId,
        serviceType,
        photosCaptured,
        photosDelivered,
        photosToDeliver,
        agreedPriceRwf,
        amountPaidRwf,
        paymentMethod,
        paymentReference,
        notes,
      } = req.body || {};

      const resolvedDate =
        typeof txDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(txDate) ? txDate : getKigaliDateString();
      const kigaliToday = getKigaliDateString();
      const canBackdate =
        user.role === 'manager' ||
        (user.role === 'agent' && Boolean(user.agent_permissions?.scope?.allowPastReportsEdit));

      if (!canBackdate && resolvedDate !== kigaliToday) {
        res.status(403).json({
          error: `Daily Studio records for ${resolvedDate} are locked after the Africa/Kigali business day ended. Request System Manager authorization for historical entries.`,
        });
        return;
      }

      if (!photographerId || !serviceType || (!clientId && (!clientName || String(clientName).trim().length < 2))) {
        res.status(400).json({ error: 'Customer name, Photographer, and Photography Service Type are required.' });
        return;
      }

      // Strict backend Photographer validation: never allow Graphic Designers in Studio Transaction photographer list
      const photographer = db
        .prepare(
          `SELECT u.id, u.name, u.role, wc.name AS category_name, wc.job_card_template
           FROM users u
           LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
           WHERE u.id = ? AND u.company_id = ? AND u.deleted_at IS NULL AND u.is_locked = 0`
        )
        .get(String(photographerId), user.company_id) as
        | { id: string; name: string; role: string; category_name: string | null; job_card_template: string | null }
        | undefined;

      const isPhotographer =
        photographer &&
        photographer.role === 'worker' &&
        (photographer.job_card_template === 'photography' ||
          (photographer.category_name || '').toLowerCase().includes('photo'));
      if (!isPhotographer) {
        res.status(400).json({ error: 'Selected employee must belong to an active Photographer account.' });
        return;
      }

      const method = ['cash', 'momo', 'airtel', 'bank'].includes(paymentMethod) ? paymentMethod : 'cash';
      const agreed = Math.max(0, Math.round(Number(agreedPriceRwf || 0)));
      const paid = Math.max(0, Math.round(Number(amountPaidRwf || 0)));
      if (isNaN(agreed) || isNaN(paid) || agreed <= 0) {
        res.status(400).json({ error: 'Agreed price must be a positive RWF amount.' });
        return;
      }
      const balance = Math.max(0, agreed - paid);
      const paymentStatus = balance === 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
      const cleanPayRef = typeof paymentReference === 'string' ? paymentReference.trim() : '';

      if (method !== 'cash' && cleanPayRef) {
        const dup = db
          .prepare(
            `SELECT id, tx_ref FROM studio_transactions
             WHERE company_id = ? AND payment_method = ? AND lower(payment_reference) = lower(?) AND is_reversed = 0 LIMIT 1`
          )
          .get(user.company_id, method, cleanPayRef) as { id: string; tx_ref: string } | undefined;
        if (dup) {
          res.status(409).json({ error: `Duplicate payment reference already recorded on ${dup.tx_ref}.` });
          return;
        }
      }

      const now = Date.now();
      let resolvedClientId: string | null = null;
      let resolvedClientName = typeof clientName === 'string' ? clientName.trim() : '';
      let resolvedClientPhone = typeof clientPhone === 'string' ? clientPhone.trim() : '';

      if (clientId) {
        const existingClient = db
          .prepare("SELECT id, name, phone FROM users WHERE id = ? AND company_id = ? AND role = 'client' AND deleted_at IS NULL")
          .get(String(clientId), user.company_id) as { id: string; name: string; phone: string | null } | undefined;
        if (!existingClient) {
          res.status(404).json({ error: 'Selected customer account was not found.' });
          return;
        }
        resolvedClientId = existingClient.id;
        resolvedClientName = existingClient.name;
        resolvedClientPhone = resolvedClientPhone || existingClient.phone || '';
      } else if (resolvedClientPhone) {
        const matched = db
          .prepare("SELECT id, name FROM users WHERE company_id = ? AND role = 'client' AND phone = ? AND deleted_at IS NULL LIMIT 1")
          .get(user.company_id, resolvedClientPhone) as { id: string; name: string } | undefined;
        if (matched) {
          resolvedClientId = matched.id;
          resolvedClientName = matched.name;
        } else {
          resolvedClientId = generateId('usr');
          db.prepare(`
            INSERT INTO users (id, company_id, name, phone, auth_provider, role, theme_preference, created_at)
            VALUES (?, ?, ?, ?, 'walkin', 'client', 'light', ?)
          `).run(resolvedClientId, user.company_id, resolvedClientName, resolvedClientPhone, now);
        }
      }

      const cntRow = db
        .prepare('SELECT COUNT(*) AS cnt FROM studio_transactions WHERE company_id = ?')
        .get(user.company_id) as { cnt: number };
      const txRef = `STX-${resolvedDate.replace(/-/g, '')}-${String(cntRow.cnt + 101).padStart(3, '0')}`;
      const id = generateId('stx');
      const taskId = generateId('ptsk');
      const resolvedDatetime =
        typeof txDatetime === 'string' && txDatetime.trim()
          ? txDatetime.trim().slice(0, 16)
          : new Date(now).toLocaleString('sv-SE', { timeZone: 'Africa/Kigali' }).slice(0, 16).replace(' ', 'T');
      const resolvedExpectedDelivery =
        typeof expectedDeliveryDatetime === 'string' && expectedDeliveryDatetime.trim()
          ? expectedDeliveryDatetime.trim().slice(0, 16)
          : new Date(now + 6 * 3600 * 1000).toLocaleString('sv-SE', { timeZone: 'Africa/Kigali' }).slice(0, 16).replace(' ', 'T');
      const capturedCount = Math.max(0, Math.floor(Number(photosCaptured || 0)));
      const toDeliverCount = Math.max(0, Math.floor(Number(photosToDeliver ?? photosDelivered ?? photosCaptured ?? 0)));
      const deliveredCount = Math.max(0, Math.floor(Number(photosDelivered || 0)));
      const cleanNotes = notes ? String(notes).trim() : null;

      const allPhotographers = db
        .prepare(
          `SELECT u.id FROM users u
           JOIN worker_categories wc ON wc.id = u.worker_category_id
           WHERE u.company_id = ? AND u.role = 'worker' AND u.deleted_at IS NULL AND u.is_locked = 0
             AND (wc.job_card_template = 'photography' OR lower(wc.name) LIKE '%photo%')`
        )
        .all(user.company_id) as Array<{ id: string }>;

      const tx = db.transaction(() => {
        db.prepare(`
          INSERT INTO studio_transactions (
            id, company_id, tx_ref, tx_date, tx_datetime, expected_delivery_datetime,
            client_id, client_name, client_phone, photographer_id, receptionist_id, service_type,
            photos_captured, photos_delivered, photos_to_deliver,
            agreed_price_rwf, amount_paid_rwf, balance_rwf, payment_method, payment_reference,
            notes, status, payment_status, is_reversed, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        `).run(
          id,
          user.company_id,
          txRef,
          resolvedDate,
          resolvedDatetime,
          resolvedExpectedDelivery,
          resolvedClientId,
          resolvedClientName,
          resolvedClientPhone || null,
          photographer.id,
          user.id,
          String(serviceType).trim(),
          capturedCount,
          deliveredCount,
          toDeliverCount,
          agreed,
          paid,
          balance,
          method,
          cleanPayRef || null,
          cleanNotes,
          paymentStatus,
          paymentStatus,
          now
        );

        db.prepare(`
          INSERT INTO photo_tasks (
            id, company_id, studio_transaction_id, tx_ref, client_id, client_name, client_phone,
            service_type, photographer_id, claimed_by_id, status,
            photos_captured, photos_to_deliver, session_datetime, expected_delivery_datetime,
            delivery_notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'Pending Editing', ?, ?, ?, ?, ?, ?, ?)
        `).run(
          taskId,
          user.company_id,
          id,
          txRef,
          resolvedClientId,
          resolvedClientName,
          resolvedClientPhone || null,
          String(serviceType).trim(),
          photographer.id,
          capturedCount,
          toDeliverCount,
          resolvedDatetime,
          resolvedExpectedDelivery,
          cleanNotes,
          now,
          now
        );

        if (paid > 0) {
          db.prepare(`
            INSERT INTO customer_payments (
              id, company_id, source_type, source_id, source_ref, department,
              client_id, client_name, client_phone, agreed_amount_rwf, amount_rwf, payment_method, payment_reference,
              payment_date, payment_datetime, recorded_by_id, notes, is_voided, created_at
            ) VALUES (?, ?, 'studio_transaction', ?, ?, 'studio', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
          `).run(
            generateId('cpay'),
            user.company_id,
            id,
            txRef,
            resolvedClientId,
            resolvedClientName,
            resolvedClientPhone || null,
            agreed,
            paid,
            method,
            cleanPayRef || null,
            resolvedDate,
            resolvedDatetime,
            user.id,
            cleanNotes,
            now
          );
        }

        const insertNotif = db.prepare(`
          INSERT INTO notifications (id, company_id, user_id, kind, category, entity_type, entity_id, title, body, link_chat_id, link_job_id, created_at)
          VALUES (?, ?, ?, 'photo_task_created', 'studio', 'photo_task', ?, ?, ?, NULL, ?, ?)
        `);
        const notifTitle = `New Photo Session Queue: ${txRef} — ${resolvedClientName}`;
        const notifBody = `Customer: ${resolvedClientName} · Session: ${resolvedDatetime.replace('T', ' ')} · Taken: ${capturedCount} / Deliver: ${toDeliverCount} · Due: ${resolvedExpectedDelivery.replace('T', ' ')} · Photographer: ${photographer.name}${cleanNotes ? ` · Notes: ${cleanNotes}` : ''}`;
        for (const p of allPhotographers) {
          insertNotif.run(generateId('ntf'), user.company_id, p.id, taskId, notifTitle, notifBody, taskId, now);
        }

        logActivity({
          companyId: user.company_id,
          entityType: 'studio_transaction',
          entityId: id,
          action: 'created',
          summary: `${txRef} recorded for ${resolvedClientName} (${String(serviceType).trim()}) · Agreed ${agreed.toLocaleString()} RWF, Paid ${paid.toLocaleString()} RWF`,
          user,
          metadata: { txRef, taskId, photographerId: photographer.id },
        });
      });

      tx();

      const created = db
        .prepare(
          `SELECT st.*, p.name AS photographer_name, r.name AS receptionist_name,
                  pt.id AS photo_task_id, pt.status AS photo_task_status, pt.delivery_method
           FROM studio_transactions st
           JOIN users p ON p.id = st.photographer_id
           LEFT JOIN users r ON r.id = st.receptionist_id
           LEFT JOIN photo_tasks pt ON pt.studio_transaction_id = st.id
           WHERE st.id = ?`
        )
        .get(id);

      const photoTask = db
        .prepare(
          `SELECT pt.*, pp.name AS photographer_name
           FROM photo_tasks pt
           LEFT JOIN users pp ON pp.id = pt.photographer_id
           WHERE pt.id = ?`
        )
        .get(taskId);

      broadcastToStaff(user.company_id, 'report:updated', () => ({ reportDate: resolvedDate, department: 'studio' }));
      broadcastToStaff(user.company_id, 'photo_task:created', () => ({ task: photoTask }));
      broadcastToStaff(user.company_id, 'balance:updated', (recipient) =>
        canUserAccessFinancials(recipient as never) ? { sourceId: id, sourceType: 'studio_transaction' } : null
      );
      if (allPhotographers.length > 0) {
        broadcastToUsers(
          user.company_id,
          allPhotographers.map((p) => p.id),
          'notification:new',
          {
            kind: 'photo_task_created',
            title: `New Photo Session Queue: ${txRef}`,
            taskId,
          }
        );
      }
      res.json({ transaction: created, photoTask });
    }
  );

  app.patch(
    '/api/studio-transactions/:txId',
    requireAuth,
    requireStaffOrPermission(['receptionist', 'manager'], 'studio_management', 'edit'),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const existing = db
        .prepare('SELECT * FROM studio_transactions WHERE id = ? AND company_id = ?')
        .get(req.params.txId, user.company_id) as Record<string, unknown> | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Studio transaction not found.' });
        return;
      }

      const kigaliToday = getKigaliDateString();
      const isHistorical = String(existing.tx_date) !== kigaliToday;
      const canEditPast =
        user.role === 'manager' ||
        (user.role === 'agent' && Boolean(user.agent_permissions?.scope?.allowPastReportsEdit));

      if (isHistorical && !canEditPast) {
        res.status(403).json({
          error: `Transaction ${existing.tx_ref} (${existing.tx_date}) is locked after the Africa/Kigali business day ended. Only System Manager can authorize historical corrections.`,
        });
        return;
      }

      const {
        serviceType,
        photosCaptured,
        photosDelivered,
        photosToDeliver,
        expectedDeliveryDatetime,
        clientPhone,
        agreedPriceRwf,
        amountPaidRwf,
        paymentMethod,
        paymentReference,
        notes,
        reverseTransaction,
        correctionReason,
      } = req.body || {};

      if (isHistorical) {
        const cleanReason = typeof correctionReason === 'string' ? correctionReason.trim() : '';
        if (cleanReason.length < 5) {
          res.status(400).json({ error: 'A clear correction reason (min 5 chars) is required for historical adjustments.' });
          return;
        }
      }

      const now = Date.now();
      const nextAgreed = agreedPriceRwf !== undefined ? Math.max(0, Math.round(Number(agreedPriceRwf))) : Number(existing.agreed_price_rwf);
      const nextPaid = amountPaidRwf !== undefined ? Math.max(0, Math.round(Number(amountPaidRwf))) : Number(existing.amount_paid_rwf);
      const nextBalance = Math.max(0, nextAgreed - nextPaid);
      const nextPaymentStatus = nextBalance === 0 ? 'paid' : nextPaid > 0 ? 'partial' : 'unpaid';
      const nextMethod = ['cash', 'momo', 'airtel', 'bank'].includes(paymentMethod)
        ? paymentMethod
        : String(existing.payment_method);

      const isElectronicHistoricalChange =
        isHistorical &&
        String(existing.payment_method) !== 'cash' &&
        (amountPaidRwf !== undefined || paymentMethod !== undefined || paymentReference !== undefined);

      const tx = db.transaction(() => {
        if (reverseTransaction || isElectronicHistoricalChange) {
          const revReason = typeof correctionReason === 'string' && correctionReason.trim()
            ? correctionReason.trim()
            : 'Manager authorized reversal/adjustment';

          db.prepare(`
            UPDATE studio_transactions SET is_reversed = 1, reversed_reason = ?, status = 'reversed', payment_status = 'reversed', updated_at = ? WHERE id = ?
          `).run(revReason, now, existing.id);

          let replacementId: string | null = null;
          if (!reverseTransaction) {
            replacementId = generateId('stx');
            const adjRef = `${existing.tx_ref}-ADJ-${String(now).slice(-3)}`;
            db.prepare(`
              INSERT INTO studio_transactions (
                id, company_id, tx_ref, tx_date, tx_datetime, expected_delivery_datetime,
                client_id, client_name, client_phone, photographer_id, receptionist_id, service_type,
                photos_captured, photos_delivered, photos_to_deliver,
                agreed_price_rwf, amount_paid_rwf, balance_rwf, payment_method, payment_reference,
                notes, status, payment_status, is_reversed, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
            `).run(
              replacementId,
              user.company_id,
              adjRef,
              existing.tx_date,
              existing.tx_datetime,
              expectedDeliveryDatetime ? String(expectedDeliveryDatetime).trim().slice(0, 16) : existing.expected_delivery_datetime,
              existing.client_id,
              existing.client_name,
              clientPhone !== undefined ? String(clientPhone).trim() || null : existing.client_phone,
              existing.photographer_id,
              user.id,
              serviceType ? String(serviceType).trim() : existing.service_type,
              photosCaptured !== undefined ? Math.max(0, Math.floor(Number(photosCaptured))) : existing.photos_captured,
              photosDelivered !== undefined ? Math.max(0, Math.floor(Number(photosDelivered))) : existing.photos_delivered,
              photosToDeliver !== undefined ? Math.max(0, Math.floor(Number(photosToDeliver))) : existing.photos_to_deliver,
              nextAgreed,
              nextPaid,
              nextBalance,
              nextMethod,
              paymentReference !== undefined ? String(paymentReference).trim() || null : existing.payment_reference,
              notes !== undefined ? String(notes).trim() || null : existing.notes,
              nextPaymentStatus,
              nextPaymentStatus,
              now
            );
            db.prepare('UPDATE photo_tasks SET studio_transaction_id = ?, tx_ref = ?, updated_at = ? WHERE studio_transaction_id = ?').run(
              replacementId,
              adjRef,
              now,
              existing.id
            );
          }

          db.prepare(`
            INSERT INTO report_correction_logs (
              id, company_id, target_type, target_id, report_date, department,
              requested_by_id, authorized_by_id, reason, previous_json, corrected_json, created_at
            ) VALUES (?, ?, 'studio_transaction', ?, ?, 'studio', ?, ?, ?, ?, ?, ?)
          `).run(
            generateId('cor'),
            user.company_id,
            String(existing.id),
            String(existing.tx_date),
            user.id,
            user.id,
            revReason,
            JSON.stringify(existing),
            JSON.stringify({ reversed: true, replacementId, nextAgreed, nextPaid, nextMethod }),
            now
          );
        } else {
          db.prepare(`
            UPDATE studio_transactions SET
              service_type = COALESCE(?, service_type),
              photos_captured = COALESCE(?, photos_captured),
              photos_delivered = COALESCE(?, photos_delivered),
              photos_to_deliver = COALESCE(?, photos_to_deliver),
              expected_delivery_datetime = COALESCE(?, expected_delivery_datetime),
              client_phone = CASE WHEN ? THEN ? ELSE client_phone END,
              agreed_price_rwf = ?,
              amount_paid_rwf = ?,
              balance_rwf = ?,
              payment_method = ?,
              payment_reference = CASE WHEN ? THEN ? ELSE payment_reference END,
              notes = CASE WHEN ? THEN ? ELSE notes END,
              status = ?,
              payment_status = ?,
              updated_at = ?
            WHERE id = ?
          `).run(
            serviceType !== undefined ? String(serviceType).trim() : null,
            photosCaptured !== undefined ? Math.max(0, Math.floor(Number(photosCaptured))) : null,
            photosDelivered !== undefined ? Math.max(0, Math.floor(Number(photosDelivered))) : null,
            photosToDeliver !== undefined ? Math.max(0, Math.floor(Number(photosToDeliver))) : null,
            expectedDeliveryDatetime ? String(expectedDeliveryDatetime).trim().slice(0, 16) : null,
            clientPhone !== undefined ? 1 : 0,
            clientPhone !== undefined ? String(clientPhone).trim() || null : null,
            nextAgreed,
            nextPaid,
            nextBalance,
            nextMethod,
            paymentReference !== undefined ? 1 : 0,
            paymentReference !== undefined ? String(paymentReference).trim() || null : null,
            notes !== undefined ? 1 : 0,
            notes !== undefined ? String(notes).trim() || null : null,
            nextPaymentStatus,
            nextPaymentStatus,
            now,
            existing.id
          );

          db.prepare(`
            UPDATE photo_tasks SET
              service_type = COALESCE(?, service_type),
              photos_captured = COALESCE(?, photos_captured),
              photos_to_deliver = COALESCE(?, photos_to_deliver),
              expected_delivery_datetime = COALESCE(?, expected_delivery_datetime),
              client_phone = CASE WHEN ? THEN ? ELSE client_phone END,
              updated_at = ?
            WHERE studio_transaction_id = ?
          `).run(
            serviceType !== undefined ? String(serviceType).trim() : null,
            photosCaptured !== undefined ? Math.max(0, Math.floor(Number(photosCaptured))) : null,
            photosToDeliver !== undefined ? Math.max(0, Math.floor(Number(photosToDeliver))) : null,
            expectedDeliveryDatetime ? String(expectedDeliveryDatetime).trim().slice(0, 16) : null,
            clientPhone !== undefined ? 1 : 0,
            clientPhone !== undefined ? String(clientPhone).trim() || null : null,
            now,
            existing.id
          );

          if (isHistorical) {
            db.prepare(`
              INSERT INTO report_correction_logs (
                id, company_id, target_type, target_id, report_date, department,
                requested_by_id, authorized_by_id, reason, previous_json, corrected_json, created_at
              ) VALUES (?, ?, 'studio_transaction', ?, ?, 'studio', ?, ?, ?, ?, ?, ?)
            `).run(
              generateId('cor'),
              user.company_id,
              String(existing.id),
              String(existing.tx_date),
              user.id,
              user.id,
              String(correctionReason).trim(),
              JSON.stringify(existing),
              JSON.stringify({ serviceType, photosCaptured, photosDelivered, photosToDeliver, nextAgreed, nextPaid, nextMethod, notes }),
              now
            );
          }
        }
        logActivity({
          companyId: user.company_id,
          entityType: 'studio_transaction',
          entityId: String(existing.id),
          action: reverseTransaction ? 'reversed' : 'updated',
          summary: `${existing.tx_ref} ${reverseTransaction ? 'reversed' : 'updated'} by ${user.name}`,
          user,
        });
      });

      tx();
      broadcastToStaff(user.company_id, 'report:updated', () => ({ reportDate: existing.tx_date, department: 'studio' }));
      broadcastToStaff(user.company_id, 'photo_task:updated', () => ({ studioTransactionId: existing.id }));
      broadcastToStaff(user.company_id, 'balance:updated', (recipient) =>
        canUserAccessFinancials(recipient as never) ? { sourceId: existing.id, sourceType: 'studio_transaction' } : null
      );
      res.json({ ok: true });
    }
  );

  app.get(
    '/api/reports',
    requireAuth,
    requireStaffOrPermission(['receptionist', 'manager'], 'reporting', 'view'),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const kigaliToday = getKigaliDateString();
      const date =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : kigaliToday;
      const endDate =
        typeof req.query.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.endDate)
          ? req.query.endDate
          : date;
      const startRange = date <= endDate ? date : endDate;
      const endRange = date <= endDate ? endDate : date;

      const department =
        req.query.department === 'studio'
          ? 'studio'
          : req.query.department === 'other'
          ? 'other'
          : 'design';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      const photographerId = typeof req.query.photographerId === 'string' ? req.query.photographerId.trim() : '';
      const paymentMethod = typeof req.query.paymentMethod === 'string' ? req.query.paymentMethod.trim() : '';

      let jobs =
        department === 'other'
          ? []
          : ((department === 'design'
              ? db
                  .prepare(
                    `SELECT j.*, w.name AS assigned_worker_name
                     FROM job_cards j
                     LEFT JOIN users w ON w.id = j.assigned_worker_id
                     WHERE j.company_id = ? AND j.card_type IN ('design', 'custom') AND j.job_date >= ? AND j.job_date <= ?
                     ORDER BY j.job_date DESC, j.created_at ASC`
                  )
                  .all(user.company_id, startRange, endRange)
              : db
                  .prepare(
                    `SELECT j.*, w.name AS assigned_worker_name
                     FROM job_cards j
                     LEFT JOIN users w ON w.id = j.assigned_worker_id
                     WHERE j.company_id = ? AND j.card_type = 'photography' AND j.job_date >= ? AND j.job_date <= ?
                     ORDER BY j.job_date DESC, j.created_at ASC`
                  )
                  .all(user.company_id, startRange, endRange)) as Array<Record<string, unknown>>);

      if (search && jobs.length > 0) {
        jobs = jobs.filter((j) =>
          `${j.job_number} ${j.client_name} ${j.job_title} ${j.assigned_worker_name || ''}`.toLowerCase().includes(search)
        );
      }

      let fieldEntries =
        department === 'studio'
          ? (db
              .prepare(
                `SELECT f.*, u.name AS worker_name, wc.name AS worker_category_name
                 FROM field_entries f
                 JOIN users u ON u.id = f.worker_id
                 LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
                 WHERE f.company_id = ? AND f.work_date >= ? AND f.work_date <= ?
                 ORDER BY f.work_date DESC, f.created_at ASC`
              )
              .all(user.company_id, startRange, endRange) as Array<Record<string, unknown>>).map(hydrateFieldAttachments)
          : [];

      if (search && fieldEntries.length > 0) {
        fieldEntries = fieldEntries.filter((f) =>
          `${f.worker_name} ${f.location} ${f.client_or_event} ${f.report_ref || ''}`.toLowerCase().includes(search)
        );
      }

      const stConds: string[] = ['st.company_id = ?', 'st.tx_date >= ?', 'st.tx_date <= ?'];
      const stParams: unknown[] = [user.company_id, startRange, endRange];
      if (photographerId) {
        stConds.push('st.photographer_id = ?');
        stParams.push(photographerId);
      }
      if (['cash', 'momo', 'airtel', 'bank'].includes(paymentMethod)) {
        stConds.push('st.payment_method = ?');
        stParams.push(paymentMethod);
      }
      if (search) {
        const like = `%${search}%`;
        stConds.push(
          "(lower(st.client_name) LIKE ? OR lower(st.tx_ref) LIKE ? OR lower(st.service_type) LIKE ? OR lower(p.name) LIKE ?)"
        );
        stParams.push(like, like, like, like);
      }

      const studioTransactions =
        department === 'studio'
          ? (db
              .prepare(
                `SELECT st.*, p.name AS photographer_name, r.name AS receptionist_name,
                        pt.id AS photo_task_id, pt.status AS photo_task_status, pt.delivery_method
                 FROM studio_transactions st
                 JOIN users p ON p.id = st.photographer_id
                 LEFT JOIN users r ON r.id = st.receptionist_id
                 LEFT JOIN photo_tasks pt ON pt.studio_transaction_id = st.id
                 WHERE ${stConds.join(' AND ')}
                 ORDER BY st.tx_date DESC, st.created_at DESC`
              )
              .all(...stParams) as Array<Record<string, unknown>>)
          : [];

      const activeTx = studioTransactions.filter((t) => Number(t.is_reversed) !== 1);
      const uniqueCustomers = new Set(
        activeTx.map((t) => (t.client_id ? String(t.client_id) : `walkin:${String(t.client_name).toLowerCase()}`))
      );
      const studioSummary = {
        customersServed: uniqueCustomers.size,
        sessionsCount: activeTx.length,
        photosCaptured: activeTx.reduce((s, t) => s + Number(t.photos_captured || 0), 0),
        photosDelivered: activeTx.reduce((s, t) => s + Number(t.photos_delivered || 0), 0),
        agreedRevenueRwf: activeTx.reduce((s, t) => s + Number(t.agreed_price_rwf || 0), 0),
        receivedRwf: activeTx.reduce((s, t) => s + Number(t.amount_paid_rwf || 0), 0),
        balanceRwf: activeTx.reduce((s, t) => s + Number(t.balance_rwf || 0), 0),
        byMethod: {
          cash: activeTx.filter((t) => t.payment_method === 'cash').reduce((s, t) => s + Number(t.amount_paid_rwf || 0), 0),
          momo: activeTx.filter((t) => t.payment_method === 'momo').reduce((s, t) => s + Number(t.amount_paid_rwf || 0), 0),
          airtel: activeTx.filter((t) => t.payment_method === 'airtel').reduce((s, t) => s + Number(t.amount_paid_rwf || 0), 0),
          bank: activeTx.filter((t) => t.payment_method === 'bank').reduce((s, t) => s + Number(t.amount_paid_rwf || 0), 0),
        },
      };

      // Other Services Transactions & Summary
      let otherServiceTransactions: Array<Record<string, unknown>> = [];
      if (department === 'other') {
        const othConds = ['o.company_id = ?', 'o.work_date >= ?', 'o.work_date <= ?', 'o.is_reversed = 0'];
        const othParams: unknown[] = [user.company_id, startRange, endRange];
        if (['cash', 'momo', 'airtel', 'bank'].includes(paymentMethod)) {
          othConds.push('o.customer_payment_method = ?');
          othParams.push(paymentMethod);
        }
        if (search) {
          const like = `%${search}%`;
          othConds.push(
            "(lower(o.service_description) LIKE ? OR lower(o.tx_ref) LIKE ? OR lower(COALESCE(o.client_name,'')) LIKE ? OR lower(COALESCE(c.name, o.contractor_name, '')) LIKE ?)"
          );
          othParams.push(like, like, like, like);
        }
        const rawOther = db
          .prepare(
            `SELECT o.*, cat.name AS category_name, COALESCE(c.name, o.contractor_name) AS resolved_contractor_name, u.name AS recorded_by_name
             FROM other_service_transactions o
             LEFT JOIN contractors c ON c.id = o.contractor_id
             LEFT JOIN contractor_categories cat ON cat.id = c.category_id
             LEFT JOIN users u ON u.id = o.recorded_by_id
             WHERE ${othConds.join(' AND ')}
             ORDER BY o.work_date DESC, o.created_at DESC`
          )
          .all(...othParams) as Array<Record<string, unknown>>;
        otherServiceTransactions = rawOther.map((o) => ({
          ...o,
          expected_margin_rwf: Number(o.agreed_customer_rwf || 0) - Number(o.agreed_contractor_fee_rwf || 0),
          net_cash_contribution_rwf:
            Number(o.customer_paid_rwf || 0) - Number(o.contractor_paid_rwf || 0) - Number(o.other_expenses_rwf || 0),
        }));
      }

      const customerReceivedOther = otherServiceTransactions.reduce((s, o) => s + Number(o.customer_paid_rwf || 0), 0);
      const contractorPayableOther = otherServiceTransactions.reduce((s, o) => s + Number(o.contractor_balance_rwf || 0), 0);
      const otherSummary = {
        transactionsCount: otherServiceTransactions.length,
        agreedCustomerRwf: otherServiceTransactions.reduce((s, o) => s + Number(o.agreed_customer_rwf || 0), 0),
        customerReceivedRwf: customerReceivedOther,
        customerBalanceRwf: otherServiceTransactions.reduce((s, o) => s + Number(o.customer_balance_rwf || 0), 0),
        agreedContractorFeeRwf: otherServiceTransactions.reduce((s, o) => s + Number(o.agreed_contractor_fee_rwf || 0), 0),
        contractorPaidRwf: otherServiceTransactions.reduce((s, o) => s + Number(o.contractor_paid_rwf || 0), 0),
        contractorPayableRwf: contractorPayableOther,
        otherExpensesRwf: otherServiceTransactions.reduce((s, o) => s + Number(o.other_expenses_rwf || 0), 0),
        expectedMarginRwf: otherServiceTransactions.reduce(
          (s, o) => s + (Number(o.agreed_customer_rwf || 0) - Number(o.agreed_contractor_fee_rwf || 0)),
          0
        ),
        netCashContributionRwf: otherServiceTransactions.reduce(
          (s, o) =>
            s + (Number(o.customer_paid_rwf || 0) - Number(o.contractor_paid_rwf || 0) - Number(o.other_expenses_rwf || 0)),
          0
        ),
      };

      // Later payments collected within this date range on earlier orders (keeps historical daily reports untouched)
      const laterPaymentsCollectedToday = db
        .prepare(
          `SELECT cp.*, u.name AS recorded_by_name
           FROM customer_payments cp
           LEFT JOIN users u ON u.id = cp.recorded_by_id
           WHERE cp.company_id = ?
             AND cp.is_voided = 0
             AND cp.department = ?
             AND cp.payment_date >= ?
             AND cp.payment_date <= ?
             AND (
               (cp.source_type = 'studio_transaction' AND EXISTS (
                 SELECT 1 FROM studio_transactions st WHERE st.id = cp.source_id AND st.tx_date < ?
               ))
               OR (cp.source_type = 'job_card' AND EXISTS (
                 SELECT 1 FROM job_cards j WHERE j.id = cp.source_id AND j.job_date < ?
               ))
               OR (cp.source_type = 'other_service' AND EXISTS (
                 SELECT 1 FROM other_service_transactions o WHERE o.id = cp.source_id AND o.work_date < ?
               ))
             )
           ORDER BY cp.created_at DESC`
        )
        .all(user.company_id, department, startRange, endRange, startRange, startRange, startRange) as Array<{ amount_rwf: number }>;

      const laterPaymentsTotalTodayRwf = laterPaymentsCollectedToday.reduce((s, p) => s + Number(p.amount_rwf || 0), 0);

      const { start: startMs } = getKigaliDayBoundsMs(startRange);
      const { end: endMs } = getKigaliDayBoundsMs(endRange);
      const verifiedPayments =
        department === 'other'
          ? []
          : db
              .prepare(
                `SELECT p.provider, SUM(p.amount_rwf) AS total
                 FROM payments p
                 JOIN job_cards j ON j.id = p.job_card_id
                 WHERE p.company_id = ? AND p.status = 'verified'
                   AND p.created_at >= ? AND p.created_at <= ?
                   AND ((? = 'design' AND j.card_type IN ('design', 'custom')) OR (? = 'studio' AND j.card_type = 'photography'))
                 GROUP BY p.provider`
              )
              .all(user.company_id, startMs, endMs, department, department) as Array<{ provider: string; total: number }>;

      const saved =
        startRange === endRange
          ? db
              .prepare(
                `SELECT dr.*, u.name AS receptionist_name
                 FROM daily_reports dr
                 LEFT JOIN users u ON u.id = dr.receptionist_id
                 WHERE dr.company_id = ? AND dr.report_date = ? AND dr.department = ?`
              )
              .get(user.company_id, startRange, department)
          : null;

      const correctionLogs = db
        .prepare(
          `SELECT rcl.*, reqU.name AS requested_by_name, authU.name AS authorized_by_name
           FROM report_correction_logs rcl
           LEFT JOIN users reqU ON reqU.id = rcl.requested_by_id
           LEFT JOIN users authU ON authU.id = rcl.authorized_by_id
           WHERE rcl.company_id = ? AND rcl.report_date >= ? AND rcl.report_date <= ? AND rcl.department = ?
           ORDER BY rcl.created_at DESC LIMIT 40`
        )
        .all(user.company_id, startRange, endRange, department);

      const canEditPast =
        user.role === 'manager' ||
        (user.role === 'agent' && Boolean(user.agent_permissions?.scope?.allowPastReportsEdit));

      res.json({
        date: startRange,
        endDate: endRange,
        kigaliToday,
        isLockedForReceptionist: !canEditPast && (startRange !== kigaliToday || endRange !== kigaliToday),
        department,
        jobs,
        fieldEntries,
        studioTransactions,
        studioSummary,
        otherServiceTransactions,
        otherSummary,
        laterPaymentsCollectedToday,
        laterPaymentsTotalTodayRwf,
        verifiedPayments,
        savedReport: saved || null,
        correctionLogs,
      });
    }
  );

  app.put(
    '/api/reports',
    requireAuth,
    requireStaffOrPermission(['receptionist', 'manager'], 'reporting', 'edit'),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const {
        reportDate,
        department,
        cashRwf,
        momoRwf,
        airtelRwf,
        bankRwf,
        expensesRwf,
        notes,
        markPdfExported,
        activitiesSummary,
        correctionReason,
      } = req.body || {};

      if (!reportDate || !['studio', 'design', 'other'].includes(department)) {
        res.status(400).json({ error: 'Valid reportDate and department (studio, design, or other) are required.' });
        return;
      }

      const kigaliToday = getKigaliDateString();
      const isHistorical = reportDate !== kigaliToday;
      const canEditPast =
        user.role === 'manager' ||
        (user.role === 'agent' && Boolean(user.agent_permissions?.scope?.allowPastReportsEdit));

      const existing = db
        .prepare('SELECT * FROM daily_reports WHERE company_id = ? AND report_date = ? AND department = ?')
        .get(user.company_id, reportDate, department) as (Record<string, unknown> & { id: string; exported_pdf_at: number | null }) | undefined;

      if (isHistorical && !canEditPast) {
        if (markPdfExported && existing) {
          db.prepare('UPDATE daily_reports SET exported_pdf_at = ? WHERE id = ?').run(Date.now(), existing.id);
          res.json({ savedReport: db.prepare('SELECT * FROM daily_reports WHERE id = ?').get(existing.id) });
          return;
        }
        res.status(403).json({
          error: `Daily report for ${reportDate} is locked after the Africa/Kigali business day ended. Only System Manager can authorize historical corrections.`,
        });
        return;
      }

      if (isHistorical && canEditPast) {
        const cleanReason = typeof correctionReason === 'string' ? correctionReason.trim() : '';
        if (!markPdfExported && cleanReason.length < 5) {
          res.status(400).json({ error: 'Provide a clear Manager correction reason (min 5 chars) to modify a locked past report.' });
          return;
        }
      }

      const now = Date.now();
      const exportedAt = markPdfExported ? now : existing?.exported_pdf_at || null;
      const summaryJson = JSON.stringify(activitiesSummary || []);
      const cleanCash = Math.max(0, Math.round(Number(cashRwf || 0)));
      const cleanMomo = Math.max(0, Math.round(Number(momoRwf || 0)));
      const cleanAirtel = Math.max(0, Math.round(Number(airtelRwf || 0)));
      const cleanBank = Math.max(0, Math.round(Number(bankRwf || 0)));
      const cleanExpenses = Math.max(0, Math.round(Number(expensesRwf || 0)));
      const cleanNotes = notes ? String(notes).trim() : null;

      const deptLabel = department === 'studio' ? 'Studio' : department === 'other' ? 'Other Services' : 'Design';

      const tx = db.transaction(() => {
        if (existing) {
          db.prepare(`
            UPDATE daily_reports SET
              receptionist_id = ?,
              activities_summary_json = ?,
              cash_rwf = ?,
              momo_rwf = ?,
              airtel_rwf = ?,
              bank_rwf = ?,
              expenses_rwf = ?,
              notes = ?,
              exported_pdf_at = ?
            WHERE id = ?
          `).run(
            user.id,
            summaryJson,
            cleanCash,
            cleanMomo,
            cleanAirtel,
            cleanBank,
            cleanExpenses,
            cleanNotes,
            exportedAt,
            existing.id
          );

          if (isHistorical && canEditPast && correctionReason && String(correctionReason).trim()) {
            db.prepare(`
              INSERT INTO report_correction_logs (
                id, company_id, target_type, target_id, report_date, department,
                requested_by_id, authorized_by_id, reason, previous_json, corrected_json, created_at
              ) VALUES (?, ?, 'daily_report', ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              generateId('cor'),
              user.company_id,
              existing.id,
              reportDate,
              department,
              user.id,
              user.id,
              String(correctionReason).trim(),
              JSON.stringify(existing),
              JSON.stringify({ cash_rwf: cleanCash, momo_rwf: cleanMomo, airtel_rwf: cleanAirtel, bank_rwf: cleanBank, expenses_rwf: cleanExpenses, notes: cleanNotes }),
              now
            );
          }
        } else {
          const repId = generateId('rep');
          db.prepare(`
            INSERT INTO daily_reports (
              id, company_id, report_date, department, receptionist_id, activities_summary_json,
              cash_rwf, momo_rwf, airtel_rwf, bank_rwf, expenses_rwf, notes, exported_pdf_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            repId,
            user.company_id,
            reportDate,
            department,
            user.id,
            summaryJson,
            cleanCash,
            cleanMomo,
            cleanAirtel,
            cleanBank,
            cleanExpenses,
            cleanNotes,
            exportedAt,
            now
          );
        }

        if (user.role !== 'manager') {
          const managers = db
            .prepare("SELECT id FROM users WHERE company_id = ? AND role = 'manager' AND deleted_at IS NULL")
            .all(user.company_id) as { id: string }[];
          const insertNotif = db.prepare(`
            INSERT INTO notifications (id, company_id, user_id, kind, category, title, body, created_at)
            VALUES (?, ?, ?, 'daily_report', 'financial', ?, ?, ?)
          `);
          const netTotal = cleanCash + cleanMomo + cleanAirtel + cleanBank - cleanExpenses;
          for (const m of managers) {
            insertNotif.run(
              generateId('ntf'),
              user.company_id,
              m.id,
              `${deptLabel} Report ${markPdfExported ? 'Exported' : 'Submitted'} (${reportDate})`,
              `Prepared by ${user.name} · Net total: ${netTotal.toLocaleString()} RWF`,
              now
            );
          }
        }
      });

      tx();

      const savedReport = db
        .prepare(
          `SELECT dr.*, u.name AS receptionist_name
           FROM daily_reports dr LEFT JOIN users u ON u.id = dr.receptionist_id
           WHERE dr.company_id = ? AND dr.report_date = ? AND dr.department = ?`
        )
        .get(user.company_id, reportDate, department);

      broadcastToStaff(user.company_id, 'report:updated', () => ({ reportDate, department }));
      res.json({ savedReport });
    }
  );

  app.get('/api/reports/history', requireAuth, requireStaffOrPermission(['receptionist', 'manager'], 'reporting', 'view'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const reports = db
      .prepare(
        `SELECT dr.*, u.name AS receptionist_name
         FROM daily_reports dr
         LEFT JOIN users u ON u.id = dr.receptionist_id
         WHERE dr.company_id = ?
         ORDER BY dr.report_date DESC, dr.created_at DESC
         LIMIT 90`
      )
      .all(user.company_id);
    res.json({ reports, kigaliToday: getKigaliDateString() });
  });

  // ============================================================================
  // SYSTEM MANAGER CONSOLE, DEPARTMENT ANALYTICS & WORKER MONITORING (Change 01.4 & 04.6)
  // ============================================================================

  app.get('/api/manager/workers/:workerId/jobs', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { workerId } = req.params;
    const { status, startDate, endDate } = req.query;

    const worker = db
      .prepare(
        `SELECT u.id, u.name, u.email, u.phone, u.avatar_url, u.is_available, u.is_locked, u.last_seen_at,
                wc.name AS category_name, wc.job_card_template
         FROM users u
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE u.id = ? AND u.company_id = ? AND u.deleted_at IS NULL`
      )
      .get(workerId, user.company_id) as (Record<string, unknown> & { id: string }) | undefined;

    if (!worker) {
      res.status(404).json({ error: 'Employee not found.' });
      return;
    }

    const conds: string[] = ['j.company_id = ?', 'j.assigned_worker_id = ?'];
    const params: unknown[] = [user.company_id, workerId];
    if (typeof status === 'string' && status.trim() && status !== 'all') {
      conds.push('j.status = ?');
      params.push(status.trim());
    }
    if (typeof startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      conds.push('j.job_date >= ?');
      params.push(startDate);
    }
    if (typeof endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      conds.push('j.job_date <= ?');
      params.push(endDate);
    }

    const jobs = db
      .prepare(
        `SELECT j.*, r.name AS receptionist_name
         FROM job_cards j
         LEFT JOIN users r ON r.id = j.receptionist_id
         WHERE ${conds.join(' AND ')}
         ORDER BY j.job_date DESC, j.created_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const today = getKigaliDateString();
    const summary = {
      total: jobs.length,
      active: jobs.filter((j) => ['Assigned', 'Quoted', 'Paid', 'In progress', 'Needs Corrections'].includes(String(j.status))).length,
      awaitingApproval: jobs.filter((j) => ['Awaiting Approval', 'Client review'].includes(String(j.status))).length,
      completed: jobs.filter((j) => ['Approved', 'Finished', 'Printed', 'Delivered'].includes(String(j.status))).length,
      rejected: jobs.filter((j) => j.status === 'Rejected').length,
      overdue: jobs.filter((j) => {
        const deadline = String(j.deadline_date || j.job_date || '');
        const done = ['Approved', 'Finished', 'Printed', 'Delivered', 'Rejected'].includes(String(j.status));
        return !done && deadline && deadline < today;
      }).length,
    };

    res.json({
      worker: { ...worker, is_online: isUserOnline(user.company_id, worker.id) },
      summary,
      jobs,
    });
  });

  app.get('/api/manager/analytics', requireAuth, requireStaffOrPermission(['manager'], 'reporting', 'view'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const period = typeof req.query.period === 'string' ? req.query.period : 'month';
    const { startDate, endDate } = resolveDateRange(
      period,
      typeof req.query.startDate === 'string' ? req.query.startDate : undefined,
      typeof req.query.endDate === 'string' ? req.query.endDate : undefined
    );
    const workerFilter = typeof req.query.workerId === 'string' && req.query.workerId.trim() ? req.query.workerId.trim() : null;

    const jobConds = ['company_id = ?', 'job_date >= ?', 'job_date <= ?'];
    const jobParams: unknown[] = [user.company_id, startDate, endDate];
    if (workerFilter) {
      jobConds.push('assigned_worker_id = ?');
      jobParams.push(workerFilter);
    }

    const jobs = db
      .prepare(`SELECT * FROM job_cards WHERE ${jobConds.join(' AND ')}`)
      .all(...jobParams) as Array<{
        id: string;
        card_type: string;
        status: string;
        job_date: string;
        client_id: string | null;
        client_name: string;
        assigned_worker_id: string | null;
        agreed_price_rwf: number;
        amount_paid_rwf: number;
        balance_rwf: number;
      }>;

    const stConds = ['company_id = ?', 'tx_date >= ?', 'tx_date <= ?', 'is_reversed = 0'];
    const stParams: unknown[] = [user.company_id, startDate, endDate];
    if (workerFilter) {
      stConds.push('photographer_id = ?');
      stParams.push(workerFilter);
    }
    const studioTx = db
      .prepare(`SELECT * FROM studio_transactions WHERE ${stConds.join(' AND ')}`)
      .all(...stParams) as Array<{
        id: string;
        tx_date: string;
        client_id: string | null;
        client_name: string;
        photographer_id: string;
        photos_captured: number;
        photos_delivered: number;
        agreed_price_rwf: number;
        amount_paid_rwf: number;
        balance_rwf: number;
        payment_method: 'cash' | 'momo' | 'airtel' | 'bank';
      }>;

    const otherRows = db
      .prepare(
        `SELECT * FROM other_service_transactions
         WHERE company_id = ? AND work_date >= ? AND work_date <= ? AND is_reversed = 0`
      )
      .all(user.company_id, startDate, endDate) as Array<{
        id: string;
        work_date: string;
        client_id: string | null;
        client_name: string | null;
        is_expense_only: number;
        agreed_customer_rwf: number;
        customer_paid_rwf: number;
        customer_balance_rwf: number;
        agreed_contractor_fee_rwf: number;
        contractor_paid_rwf: number;
        contractor_balance_rwf: number;
        other_expenses_rwf: number;
        contractor_id: string | null;
        contractor_name: string;
        contractor_specialization: string | null;
        customer_payment_method: 'cash' | 'momo' | 'airtel' | 'bank' | null;
      }>;

    const totalContractorPayablesOverall = (
      db
        .prepare('SELECT COALESCE(SUM(contractor_balance_rwf), 0) AS s FROM other_service_transactions WHERE company_id = ? AND is_reversed = 0 AND contractor_balance_rwf > 0')
        .get(user.company_id) as { s: number }
    ).s;

    const dailyReports = db
      .prepare('SELECT department, expenses_rwf FROM daily_reports WHERE company_id = ? AND report_date >= ? AND report_date <= ?')
      .all(user.company_id, startDate, endDate) as Array<{ department: 'studio' | 'design' | 'other'; expenses_rwf: number }>;

    const fieldRows = db
      .prepare('SELECT worker_id, department, images_captured, videos_captured FROM field_entries WHERE company_id = ? AND work_date >= ? AND work_date <= ?')
      .all(user.company_id, startDate, endDate) as Array<{
        worker_id: string;
        department: string | null;
        images_captured: number;
        videos_captured: number;
      }>;

    const { start: startMs } = getKigaliDayBoundsMs(startDate);
    const { end: endMs } = getKigaliDayBoundsMs(endDate);
    const paymentRows = db
      .prepare(
        `SELECT p.provider, p.amount_rwf, j.card_type
         FROM payments p JOIN job_cards j ON j.id = p.job_card_id
         WHERE p.company_id = ? AND p.status = 'verified' AND p.created_at >= ? AND p.created_at <= ?`
      )
      .all(user.company_id, startMs, endMs) as Array<{
        provider: 'cash' | 'momo' | 'airtel' | 'bank';
        amount_rwf: number;
        card_type: string;
      }>;

    const studioJobs = jobs.filter((j) => j.card_type === 'photography');
    const designJobs = jobs.filter((j) => j.card_type !== 'photography');

    const studioPaymentBreakdown: Record<'cash' | 'momo' | 'airtel' | 'bank', number> = {
      cash: 0,
      momo: 0,
      airtel: 0,
      bank: 0,
    };
    for (const t of studioTx) {
      studioPaymentBreakdown[t.payment_method] += Number(t.amount_paid_rwf || 0);
    }
    for (const p of paymentRows.filter((r) => r.card_type === 'photography')) {
      if (studioPaymentBreakdown[p.provider] !== undefined) {
        studioPaymentBreakdown[p.provider] += Number(p.amount_rwf || 0);
      }
    }

    const designPaymentBreakdown: Record<'cash' | 'momo' | 'airtel' | 'bank', number> = {
      cash: 0,
      momo: 0,
      airtel: 0,
      bank: 0,
    };
    for (const p of paymentRows.filter((r) => r.card_type !== 'photography')) {
      if (designPaymentBreakdown[p.provider] !== undefined) {
        designPaymentBreakdown[p.provider] += Number(p.amount_rwf || 0);
      }
    }

    const otherPaymentBreakdown: Record<'cash' | 'momo' | 'airtel' | 'bank', number> = {
      cash: 0,
      momo: 0,
      airtel: 0,
      bank: 0,
    };
    for (const o of otherRows) {
      if (o.customer_payment_method && otherPaymentBreakdown[o.customer_payment_method] !== undefined) {
        otherPaymentBreakdown[o.customer_payment_method] += Number(o.customer_paid_rwf || 0);
      }
    }

    const studioAgreed =
      studioJobs.reduce((s, j) => s + Number(j.agreed_price_rwf || 0), 0) +
      studioTx.reduce((s, t) => s + Number(t.agreed_price_rwf || 0), 0);
    const studioReceived =
      studioJobs.reduce((s, j) => s + Number(j.amount_paid_rwf || 0), 0) +
      studioTx.reduce((s, t) => s + Number(t.amount_paid_rwf || 0), 0);
    const studioBalance =
      studioJobs.reduce((s, j) => s + Number(j.balance_rwf || 0), 0) +
      studioTx.reduce((s, t) => s + Number(t.balance_rwf || 0), 0);
    const studioExpenses = dailyReports
      .filter((r) => r.department === 'studio')
      .reduce((s, r) => s + Number(r.expenses_rwf || 0), 0);

    const designAgreed = designJobs.reduce((s, j) => s + Number(j.agreed_price_rwf || 0), 0);
    const designReceived = designJobs.reduce((s, j) => s + Number(j.amount_paid_rwf || 0), 0);
    const designBalance = designJobs.reduce((s, j) => s + Number(j.balance_rwf || 0), 0);
    const designExpenses = dailyReports
      .filter((r) => r.department === 'design')
      .reduce((s, r) => s + Number(r.expenses_rwf || 0), 0);

    const otherAgreedCustomer = otherRows.reduce((s, o) => s + Number(o.agreed_customer_rwf || 0), 0);
    const otherReceivedCustomer = otherRows.reduce((s, o) => s + Number(o.customer_paid_rwf || 0), 0);
    const otherBalanceCustomer = otherRows.reduce((s, o) => s + Number(o.customer_balance_rwf || 0), 0);
    const otherAgreedContractor = otherRows.reduce((s, o) => s + Number(o.agreed_contractor_fee_rwf || 0), 0);
    const otherContractorPaid = otherRows.reduce((s, o) => s + Number(o.contractor_paid_rwf || 0), 0);
    const otherContractorPayables = otherRows.reduce((s, o) => s + Number(o.contractor_balance_rwf || 0), 0);
    const otherDirectExpenses = otherRows.reduce((s, o) => s + Number(o.other_expenses_rwf || 0), 0);
    const otherReportExpenses = dailyReports
      .filter((r) => r.department === 'other')
      .reduce((s, r) => s + Number(r.expenses_rwf || 0), 0);
    const otherTotalExpenses = otherDirectExpenses + otherReportExpenses + otherContractorPaid;

    const completedSet = new Set(['Approved', 'Finished', 'Printed', 'Delivered']);
    const awaitingSet = new Set(['Awaiting Approval', 'Client review']);

    const staffList = db
      .prepare(
        `SELECT u.id, u.name, wc.name AS cat_name, wc.job_card_template
         FROM users u
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE u.company_id = ? AND u.role = 'worker' AND u.deleted_at IS NULL
         ORDER BY u.name ASC`
      )
      .all(user.company_id) as Array<{ id: string; name: string; cat_name: string | null; job_card_template: string | null }>;

    const photographers = staffList.filter(
      (s) => s.job_card_template === 'photography' || (s.cat_name || '').toLowerCase().includes('photo')
    );
    const designers = staffList.filter(
      (s) => !photographers.some((p) => p.id === s.id)
    );

    const studioStaffBreakdown = photographers.map((p) => {
      const pTx = studioTx.filter((t) => t.photographer_id === p.id);
      const pJobs = studioJobs.filter((j) => j.assigned_worker_id === p.id);
      const pField = fieldRows.filter((f) => f.worker_id === p.id);
      return {
        id: p.id,
        name: p.name,
        is_online: isUserOnline(user.company_id, p.id),
        transactions_count: pTx.length,
        photos_captured: pTx.reduce((s, t) => s + Number(t.photos_captured || 0), 0) + pField.reduce((s, f) => s + Number(f.images_captured || 0), 0),
        photos_delivered: pTx.reduce((s, t) => s + Number(t.photos_delivered || 0), 0),
        agreed_rwf: pTx.reduce((s, t) => s + Number(t.agreed_price_rwf || 0), 0) + pJobs.reduce((s, j) => s + Number(j.agreed_price_rwf || 0), 0),
        received_rwf: pTx.reduce((s, t) => s + Number(t.amount_paid_rwf || 0), 0) + pJobs.reduce((s, j) => s + Number(j.amount_paid_rwf || 0), 0),
        jobs_assigned: pJobs.length,
        jobs_completed: pJobs.filter((j) => completedSet.has(j.status)).length,
        field_entries: pField.length,
      };
    });

    const designStaffBreakdown = designers.map((d) => {
      const dJobs = designJobs.filter((j) => j.assigned_worker_id === d.id);
      const dField = fieldRows.filter((f) => f.worker_id === d.id);
      return {
        id: d.id,
        name: d.name,
        is_online: isUserOnline(user.company_id, d.id),
        jobs_assigned: dJobs.length,
        jobs_completed: dJobs.filter((j) => completedSet.has(j.status)).length,
        jobs_pending: dJobs.filter((j) => ['Assigned', 'Quoted', 'Paid', 'In progress', 'Needs Corrections'].includes(j.status)).length,
        awaiting_approval: dJobs.filter((j) => awaitingSet.has(j.status)).length,
        field_entries: dField.length,
      };
    });

    const startDt = new Date(`${startDate}T12:00:00Z`);
    const endDt = new Date(`${endDate}T12:00:00Z`);
    const totalDays = Math.max(1, Math.min(31, Math.round((endDt.getTime() - startDt.getTime()) / 86400000) + 1));
    const trendStartDt = new Date(endDt.getTime() - (totalDays - 1) * 86400000);
    const dailyTrend = [];
    for (let i = 0; i < totalDays; i++) {
      const d = new Date(trendStartDt.getTime() + i * 86400000);
      const iso = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const dayStudioJobs = studioJobs.filter((j) => j.job_date === iso);
      const dayDesignJobs = designJobs.filter((j) => j.job_date === iso);
      const dayTx = studioTx.filter((t) => t.tx_date === iso);
      const dayOther = otherRows.filter((o) => o.work_date === iso);
      const dayCust = new Set([
        ...dayTx.map((t) => t.client_id || t.client_name),
        ...dayStudioJobs.map((j) => j.client_id || j.client_name),
        ...dayDesignJobs.map((j) => j.client_id || j.client_name),
        ...dayOther.filter((o) => o.client_name).map((o) => o.client_id || o.client_name!),
      ]);
      dailyTrend.push({
        date: iso,
        label,
        studioReceivedRwf:
          dayTx.reduce((s, t) => s + Number(t.amount_paid_rwf || 0), 0) +
          dayStudioJobs.reduce((s, j) => s + Number(j.amount_paid_rwf || 0), 0),
        designReceivedRwf: dayDesignJobs.reduce((s, j) => s + Number(j.amount_paid_rwf || 0), 0),
        otherReceivedRwf: dayOther.reduce((s, o) => s + Number(o.customer_paid_rwf || 0), 0),
        studioJobs: dayStudioJobs.length + dayTx.length,
        designJobs: dayDesignJobs.length,
        customersCount: dayCust.size,
      });
    }

    const statusCounts = new Map<string, number>();
    for (const j of jobs) {
      statusCounts.set(j.status, (statusCounts.get(j.status) || 0) + 1);
    }
    const jobStatusDistribution = Array.from(statusCounts.entries()).map(([status, count]) => ({ status, count }));

    const paymentMethodBreakdown = (['cash', 'momo', 'airtel', 'bank'] as const).map((method) => ({
      method,
      amountRwf: studioPaymentBreakdown[method] + designPaymentBreakdown[method] + otherPaymentBreakdown[method],
    }));

    const allCustomers = new Set([
      ...studioTx.map((t) => t.client_id || `w:${t.client_name.toLowerCase()}`),
      ...jobs.map((j) => j.client_id || `w:${j.client_name.toLowerCase()}`),
      ...otherRows.filter((o) => o.client_name).map((o) => o.client_id || `w:${String(o.client_name).toLowerCase()}`),
    ]);

    const otherCtrMap = new Map<string, { contractor_id: string | null; contractor_name: string; specialization: string; jobs_count: number; agreed_fee_rwf: number; paid_rwf: number; balance_payable_rwf: number }>();
    for (const o of otherRows) {
      const k = o.contractor_id ? `id:${o.contractor_id}` : `name:${String(o.contractor_name || 'External').toLowerCase()}`;
      const entry = otherCtrMap.get(k) || {
        contractor_id: o.contractor_id || null,
        contractor_name: o.contractor_name || 'External Contractor',
        specialization: o.contractor_specialization || 'Contractor',
        jobs_count: 0,
        agreed_fee_rwf: 0,
        paid_rwf: 0,
        balance_payable_rwf: 0,
      };
      entry.jobs_count += 1;
      entry.agreed_fee_rwf += Number(o.agreed_contractor_fee_rwf || 0);
      entry.paid_rwf += Number(o.contractor_paid_rwf || 0);
      entry.balance_payable_rwf += Number(o.contractor_balance_rwf || 0);
      otherCtrMap.set(k, entry);
    }

    res.json({
      period,
      startDate,
      endDate,
      overview: {
        agreedRevenueRwf: studioAgreed + designAgreed + otherAgreedCustomer,
        receivedRevenueRwf: studioReceived + designReceived + otherReceivedCustomer,
        outstandingBalanceRwf: studioBalance + designBalance + otherBalanceCustomer,
        expensesRwf: studioExpenses + designExpenses + otherTotalExpenses,
        netIncomeRwf: studioReceived + designReceived + otherReceivedCustomer - (studioExpenses + designExpenses + otherTotalExpenses),
        contractorPayablesRwf: totalContractorPayablesOverall,
        totalJobs: jobs.length,
        totalStudioTransactions: studioTx.length,
        totalOtherTransactions: otherRows.length,
        totalCustomersServed: allCustomers.size,
      },
      studio: {
        agreedRevenueRwf: studioAgreed,
        receivedRevenueRwf: studioReceived,
        outstandingBalanceRwf: studioBalance,
        expensesRwf: studioExpenses,
        transactionsCount: studioTx.length,
        jobsCount: studioJobs.length,
        completedJobsCount: studioJobs.filter((j) => completedSet.has(j.status)).length,
        pendingJobsCount: studioJobs.filter((j) => !completedSet.has(j.status) && j.status !== 'Rejected').length,
        photosCaptured:
          studioTx.reduce((s, t) => s + Number(t.photos_captured || 0), 0) +
          fieldRows.filter((f) => f.department !== 'design').reduce((s, f) => s + Number(f.images_captured || 0), 0),
        photosDelivered: studioTx.reduce((s, t) => s + Number(t.photos_delivered || 0), 0),
        fieldEntriesCount: fieldRows.filter((f) => f.department !== 'design').length,
        paymentBreakdown: studioPaymentBreakdown,
        staffBreakdown: studioStaffBreakdown,
      },
      design: {
        agreedRevenueRwf: designAgreed,
        receivedRevenueRwf: designReceived,
        outstandingBalanceRwf: designBalance,
        expensesRwf: designExpenses,
        jobsCount: designJobs.length,
        completedJobsCount: designJobs.filter((j) => completedSet.has(j.status)).length,
        pendingJobsCount: designJobs.filter((j) => ['Assigned', 'Quoted', 'Paid', 'In progress', 'Needs Corrections'].includes(j.status)).length,
        awaitingApprovalCount: designJobs.filter((j) => awaitingSet.has(j.status)).length,
        rejectedCount: designJobs.filter((j) => j.status === 'Rejected').length,
        paymentBreakdown: designPaymentBreakdown,
        staffBreakdown: designStaffBreakdown,
      },
      other: {
        transactionsCount: otherRows.length,
        agreedCustomerRwf: otherAgreedCustomer,
        customerReceivedRwf: otherReceivedCustomer,
        customerBalanceRwf: otherBalanceCustomer,
        agreedContractorFeeRwf: otherAgreedContractor,
        contractorPaidRwf: otherContractorPaid,
        contractorPayableRwf: otherContractorPayables,
        totalPayablesOverallRwf: totalContractorPayablesOverall,
        otherExpensesRwf: otherDirectExpenses + otherReportExpenses,
        expectedMarginRwf: otherAgreedCustomer - otherAgreedContractor,
        netCashContributionRwf: otherReceivedCustomer - otherContractorPaid - otherDirectExpenses - otherReportExpenses,
        paymentBreakdown: otherPaymentBreakdown,
        contractorBreakdown: Array.from(otherCtrMap.values()),
      },
      dailyTrend,
      jobStatusDistribution,
      paymentMethodBreakdown,
    });
  });

  app.get('/api/manager/overview', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const period = typeof req.query.period === 'string' ? req.query.period : '30d';
    const now = Date.now();
    const msMap: Record<string, number> = {
      '1d': 24 * 60 * 60 * 1000,
      '7d': 7 * 24 * 60 * 60 * 1000,
      '30d': 30 * 24 * 60 * 60 * 1000,
      all: now,
    };
    const since = period === 'all' ? 0 : now - (msMap[period] || msMap['30d']);

    const jobs = db
      .prepare('SELECT * FROM job_cards WHERE company_id = ? AND created_at >= ?')
      .all(user.company_id, since) as Array<{
        id: string;
        job_date: string;
        deadline_date?: string | null;
        due_time: string | null;
        status: string;
        is_urgent: number;
        agreed_price_rwf: number;
        amount_paid_rwf: number;
        balance_rwf: number;
        finished_at: number | null;
        created_at: number;
        receptionist_id: string;
        assigned_worker_id: string | null;
      }>;

    let finishedCount = 0;
    let inProgressCount = 0;
    let awaitingApprovalCount = 0;
    let rejectedCount = 0;
    let urgentCount = 0;
    let deadlinesMet = 0;
    let deadlinesMissed = 0;
    let totalAgreedRwf = 0;
    let totalPaidRwf = 0;
    let totalBalanceRwf = 0;

    for (const j of jobs) {
      totalAgreedRwf += Number(j.agreed_price_rwf || 0);
      totalPaidRwf += Number(j.amount_paid_rwf || 0);
      totalBalanceRwf += Number(j.balance_rwf || 0);
      if (j.is_urgent === 1) urgentCount++;
      if (j.status === 'Rejected') rejectedCount++;
      if (['Awaiting Approval', 'Client review'].includes(j.status)) awaitingApprovalCount++;
      if (['Assigned', 'In progress', 'Quoted', 'Paid', 'Needs Corrections'].includes(j.status)) inProgressCount++;
      if (['Approved', 'Finished', 'Printed', 'Delivered'].includes(j.status)) {
        finishedCount++;
        if (j.due_time && (j.deadline_date || j.job_date) && j.finished_at) {
          const dueTs = new Date(`${j.deadline_date || j.job_date}T${j.due_time}:00+02:00`).getTime();
          if (!isNaN(dueTs) && j.finished_at <= dueTs) {
            deadlinesMet++;
          } else if (!isNaN(dueTs)) {
            deadlinesMissed++;
          } else {
            deadlinesMet++;
          }
        } else {
          deadlinesMet++;
        }
      }
    }

    const seriesDays = period === '7d' ? 7 : period === '1d' ? 1 : 14;
    const series: Array<{ date: string; label: string; received: number; finished: number; revenueRwf: number }> = [];
    for (let i = seriesDays - 1; i >= 0; i--) {
      const d = new Date(now - i * 24 * 60 * 60 * 1000);
      const iso = getKigaliDateString(d.getTime());
      const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      const dayJobs = jobs.filter((j) => getKigaliDateString(j.created_at) === iso);
      series.push({
        date: iso,
        label,
        received: dayJobs.length,
        finished: dayJobs.filter((j) => ['Approved', 'Finished', 'Printed', 'Delivered'].includes(j.status)).length,
        revenueRwf: dayJobs.reduce((acc, j) => acc + Number(j.amount_paid_rwf || 0), 0),
      });
    }

    const clientChats = db
      .prepare(
        `SELECT first_client_message_at, first_reception_reply_at
         FROM chats
         WHERE company_id = ? AND chat_type = 'client_reception' AND created_at >= ?`
      )
      .all(user.company_id, since) as Array<{
        first_client_message_at: number | null;
        first_reception_reply_at: number | null;
      }>;

    const waitMinutes: number[] = [];
    let awaitingReplyCount = 0;
    for (const c of clientChats) {
      if (c.first_client_message_at && c.first_reception_reply_at) {
        waitMinutes.push(Math.max(0, (c.first_reception_reply_at - c.first_client_message_at) / 60000));
      } else if (c.first_client_message_at && !c.first_reception_reply_at) {
        awaitingReplyCount++;
      }
    }
    const avgWaitMinutes = waitMinutes.length
      ? Number((waitMinutes.reduce((a, b) => a + b, 0) / waitMinutes.length).toFixed(1))
      : 0;

    const receptionists = (
      db
        .prepare(
          `SELECT u.id, u.name, u.email, u.desk_focus, u.is_locked,
                  (SELECT COUNT(*) FROM job_cards j WHERE j.receptionist_id = u.id AND j.created_at >= ?) AS jobs_created,
                  (SELECT COUNT(*) FROM messages m WHERE m.sender_id = u.id AND m.created_at >= ?) AS messages_sent
           FROM users u
           WHERE u.company_id = ? AND u.role = 'receptionist' AND u.deleted_at IS NULL`
        )
        .all(since, since, user.company_id) as Array<Record<string, unknown> & { id: string }>
    ).map((r) => ({ ...r, is_online: isUserOnline(user.company_id, r.id) }));

    const reviews = db
      .prepare(
        `SELECT rr.*, u.name AS receptionist_name
         FROM reception_reviews rr
         JOIN users u ON u.id = rr.receptionist_id
         WHERE rr.company_id = ?
         ORDER BY rr.created_at DESC LIMIT 20`
      )
      .all(user.company_id);

    const visitRow = db
      .prepare("SELECT COUNT(*) AS cnt FROM analytics_events WHERE company_id = ? AND event_type = 'page_visit' AND created_at >= ?")
      .get(user.company_id, since) as { cnt: number };

    const loginBreakdown = db
      .prepare(
        `SELECT auth_method, COUNT(*) AS cnt
         FROM analytics_events
         WHERE company_id = ? AND event_type IN ('client_login', 'client_signup') AND created_at >= ?
         GROUP BY auth_method`
      )
      .all(user.company_id, since) as Array<{ auth_method: string; cnt: number }>;

    const clientTotals = db
      .prepare(
        `SELECT auth_provider, COUNT(*) AS cnt
         FROM users
         WHERE company_id = ? AND role = 'client' AND deleted_at IS NULL
         GROUP BY auth_provider`
      )
      .all(user.company_id) as Array<{ auth_provider: string; cnt: number }>;

    const fieldSummary = db
      .prepare(
        `SELECT COUNT(*) AS total_entries,
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending_entries,
                COALESCE(SUM(images_captured), 0) AS total_images,
                COALESCE(SUM(videos_captured), 0) AS total_videos
         FROM field_entries
         WHERE company_id = ? AND created_at >= ?`
      )
      .get(user.company_id, since);

    const todayKigali = getKigaliDateString();
    const workerStats = (
      db
        .prepare(
          `SELECT u.id, u.name, wc.name AS category_name, u.is_available, u.is_locked,
                  (SELECT COUNT(*) FROM job_cards j WHERE j.assigned_worker_id = u.id AND j.created_at >= ?) AS assigned_jobs,
                  (SELECT COUNT(*) FROM job_cards j WHERE j.assigned_worker_id = u.id AND j.status IN ('Approved', 'Finished', 'Printed', 'Delivered') AND j.created_at >= ?) AS finished_jobs,
                  (SELECT COUNT(*) FROM job_cards j WHERE j.assigned_worker_id = u.id AND j.status IN ('Awaiting Approval', 'Client review') AND j.created_at >= ?) AS awaiting_approval_jobs,
                  (SELECT COUNT(*) FROM job_cards j WHERE j.assigned_worker_id = u.id AND j.status NOT IN ('Approved', 'Finished', 'Printed', 'Delivered', 'Rejected') AND COALESCE(j.deadline_date, j.job_date) < ?) AS overdue_jobs
           FROM users u
           LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
           WHERE u.company_id = ? AND u.role = 'worker' AND u.deleted_at IS NULL
           ORDER BY finished_jobs DESC, u.name ASC`
        )
        .all(since, since, since, todayKigali, user.company_id) as Array<Record<string, unknown> & { id: string }>
    ).map((w) => ({ ...w, is_online: isUserOnline(user.company_id, w.id) }));

    res.json({
      period,
      jobPerformance: {
        received: jobs.length,
        finished: finishedCount,
        inProgress: inProgressCount,
        awaitingApproval: awaitingApprovalCount,
        rejected: rejectedCount,
        urgent: urgentCount,
        deadlinesMet,
        deadlinesMissed,
        totalAgreedRwf,
        totalPaidRwf,
        totalBalanceRwf,
      },
      series,
      receptionPerformance: {
        totalClientThreads: clientChats.length,
        avgWaitMinutes,
        awaitingReplyCount,
        receptionists,
        reviews,
      },
      traffic: {
        visitors: visitRow.cnt,
        loginEvents: loginBreakdown,
        clientAccountsByMethod: clientTotals,
      },
      fieldSummary,
      workerStats,
    });
  });

  app.post('/api/manager/reception-reviews', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { receptionistId, rating, note } = req.body || {};
    if (!receptionistId || !note || Number(rating) < 1 || Number(rating) > 5) {
      res.status(400).json({ error: 'Receptionist, rating (1-5), and note are required.' });
      return;
    }
    const id = generateId('rev');
    db.prepare(`
      INSERT INTO reception_reviews (id, company_id, receptionist_id, manager_id, rating, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, user.company_id, receptionistId, user.id, Math.round(Number(rating)), String(note).trim(), Date.now());
    res.json({ ok: true, id });
  });

  app.get('/api/manager/audit-logs', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const messageLogs = db
      .prepare('SELECT * FROM message_audit_logs WHERE company_id = ? ORDER BY created_at DESC LIMIT 100')
      .all(user.company_id);
    const jobLogs = db
      .prepare(
        `SELECT jal.*, j.job_number
         FROM job_card_audit_logs jal
         LEFT JOIN job_cards j ON j.id = jal.job_card_id
         WHERE jal.company_id = ?
         ORDER BY jal.created_at DESC LIMIT 100`
      )
      .all(user.company_id);
    const correctionLogs = db
      .prepare(
        `SELECT rcl.*, reqU.name AS requested_by_name, authU.name AS authorized_by_name
         FROM report_correction_logs rcl
         LEFT JOIN users reqU ON reqU.id = rcl.requested_by_id
         LEFT JOIN users authU ON authU.id = rcl.authorized_by_id
         WHERE rcl.company_id = ?
         ORDER BY rcl.created_at DESC LIMIT 100`
      )
      .all(user.company_id);
    res.json({ messageLogs, jobLogs, correctionLogs });
  });

  app.post('/api/manager/worker-categories', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { name, jobCardTemplate } = req.body || {};
    if (!name || String(name).trim().length < 2) {
      res.status(400).json({ error: 'Category name is required.' });
      return;
    }
    const template = ['design', 'photography', 'custom'].includes(jobCardTemplate) ? jobCardTemplate : 'custom';
    const id = generateId('cat');
    try {
      db.prepare(`
        INSERT INTO worker_categories (id, company_id, name, job_card_template, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(id, user.company_id, String(name).trim(), template, Date.now());
      res.json({ category: { id, name: String(name).trim(), job_card_template: template } });
    } catch {
      res.status(409).json({ error: 'This worker category already exists.' });
    }
  });

  app.post('/api/manager/staff', requireAuth, requireStaffOrPermission(['manager'], 'employee_management', 'create'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { name, email, phone, password, role, workerCategoryId, deskFocus } = req.body || {};
    if (!name || !email || !password || String(password).length < 6) {
      res.status(400).json({ error: 'Name, email, and password (min 6 chars) are required.' });
      return;
    }
    const resolvedRole = ['receptionist', 'worker', 'manager', 'agent'].includes(role) ? role : 'worker';
    if (resolvedRole === 'manager' && user.role !== 'manager') {
      res.status(403).json({ error: 'Only System Manager can create another System Manager account.' });
      return;
    }
    const cleanEmail = String(email).trim().toLowerCase();
    const existing = db
      .prepare('SELECT id FROM users WHERE company_id = ? AND lower(email) = ? AND deleted_at IS NULL')
      .get(user.company_id, cleanEmail);
    if (existing) {
      res.status(409).json({ error: 'A staff account with this email already exists.' });
      return;
    }

    const id = generateId('usr');
    const now = Date.now();
    db.prepare(`
      INSERT INTO users (
        id, company_id, name, email, phone, password_hash, auth_provider, role,
        worker_category_id, desk_focus, is_available, theme_preference, created_by_id, approved_by_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'password', ?, ?, ?, 1, 'dark', ?, ?, ?)
    `).run(
      id,
      user.company_id,
      String(name).trim(),
      cleanEmail,
      phone ? String(phone).trim() : null,
      hashPassword(String(password)),
      resolvedRole,
      resolvedRole === 'worker' ? workerCategoryId || null : null,
      resolvedRole === 'receptionist' ? deskFocus || 'both' : null,
      user.id,
      user.id,
      now
    );

    if (resolvedRole === 'agent') {
      db.prepare(`
        INSERT OR IGNORE INTO agent_permissions (
          user_id, company_id, assigned_department, notes, permissions_json, scope_json, updated_by_id, updated_at
        ) VALUES (?, ?, 'all', '', '{}', '{}', ?, ?)
      `).run(id, user.company_id, user.id, now);
    }

    ensureUserInDefaultGroup(id, user.company_id, resolvedRole);

    recordSecurityEventAndNotifyAdmin({
      companyId: user.company_id,
      actorId: user.id,
      targetUserId: id,
      eventType: 'staff_created',
      title: `Staff Account Created: ${String(name).trim()}`,
      summary: `${user.name} created ${resolvedRole} account (${cleanEmail}).`,
      req,
    });

    res.json({ ok: true, id });
  });

  app.patch('/api/manager/staff/:staffId', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const targetId = req.params.staffId;
    if (targetId === user.id && req.body?.isLocked) {
      res.status(400).json({ error: 'You cannot lock your own active manager account.' });
      return;
    }

    const target = db
      .prepare('SELECT id, name, role, is_locked, worker_category_id, desk_focus FROM users WHERE id = ? AND company_id = ? AND deleted_at IS NULL')
      .get(targetId, user.company_id) as Record<string, unknown> | undefined;
    if (!target) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const nextLocked = req.body?.isLocked !== undefined ? (req.body.isLocked ? 1 : 0) : Number(target.is_locked);
    db.prepare(`
      UPDATE users SET
        is_locked = ?,
        worker_category_id = COALESCE(?, worker_category_id),
        desk_focus = COALESCE(?, desk_focus)
      WHERE id = ?
    `).run(nextLocked, req.body?.workerCategoryId ?? null, req.body?.deskFocus ?? null, targetId);

    if (nextLocked === 1) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);
    }

    if (req.body?.isLocked !== undefined && nextLocked !== Number(target.is_locked)) {
      recordSecurityEventAndNotifyAdmin({
        companyId: user.company_id,
        actorId: user.id,
        targetUserId: targetId,
        eventType: nextLocked === 1 ? 'account_locked' : 'account_unlocked',
        title: `Account ${nextLocked === 1 ? 'Locked' : 'Unlocked'}: ${target.name}`,
        summary: `${user.name} ${nextLocked === 1 ? 'locked' : 'unlocked'} ${target.name} (${target.role}).`,
        req,
      });
    }

    res.json({ ok: true, isLocked: nextLocked === 1 });
  });

  app.delete('/api/manager/staff/:staffId', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const targetId = req.params.staffId;
    if (targetId === user.id) {
      res.status(400).json({ error: 'You cannot delete your own active manager account.' });
      return;
    }

    const target = db.prepare('SELECT name, role FROM users WHERE id = ?').get(targetId) as { name: string; role: string } | undefined;
    db.prepare('UPDATE users SET deleted_at = ?, is_locked = 1 WHERE id = ? AND company_id = ?').run(
      Date.now(),
      targetId,
      user.company_id
    );
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetId);

    if (target) {
      recordSecurityEventAndNotifyAdmin({
        companyId: user.company_id,
        actorId: user.id,
        targetUserId: targetId,
        eventType: 'account_deleted',
        title: `Account Deactivated: ${target.name}`,
        summary: `${user.name} deactivated ${target.name} (${target.role}).`,
        req,
      });
    }
    res.json({ ok: true });
  });

  app.get('/api/manager/settings', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(user.company_id);
    const catalogPrices = db
      .prepare(
        `SELECT id, department, title_en, title_rw, ai_fixed_price_rwf, is_active
         FROM catalog_items WHERE company_id = ? ORDER BY sort_order ASC`
      )
      .all(user.company_id);
    res.json({ company, catalogPrices });
  });

  app.patch('/api/manager/settings', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const {
      name,
      location,
      momoPayCode,
      airtelPayCode,
      fallbackPhone,
      editWindowMinutes,
      aiEnabled,
      aiActiveFrom,
      aiActiveUntil,
      strictLoginOnly,
      catalogPrices,
    } = req.body || {};

    const prev = db
      .prepare('SELECT strict_login_only, edit_window_minutes FROM companies WHERE id = ?')
      .get(user.company_id) as { strict_login_only: number; edit_window_minutes: number } | undefined;

    const tx = db.transaction(() => {
      db.prepare(`
        UPDATE companies SET
          name = COALESCE(?, name),
          location = COALESCE(?, location),
          momo_pay_code = COALESCE(?, momo_pay_code),
          airtel_pay_code = COALESCE(?, airtel_pay_code),
          fallback_phone = COALESCE(?, fallback_phone),
          edit_window_minutes = COALESCE(?, edit_window_minutes),
          ai_enabled = COALESCE(?, ai_enabled),
          ai_active_from = COALESCE(?, ai_active_from),
          ai_active_until = COALESCE(?, ai_active_until),
          strict_login_only = COALESCE(?, strict_login_only)
        WHERE id = ?
      `).run(
        name ? String(name).trim() : null,
        location ? String(location).trim() : null,
        momoPayCode ? String(momoPayCode).trim() : null,
        airtelPayCode ? String(airtelPayCode).trim() : null,
        fallbackPhone ? String(fallbackPhone).trim() : null,
        editWindowMinutes !== undefined ? Math.max(1, Math.min(10080, Number(editWindowMinutes))) : null,
        aiEnabled !== undefined ? (aiEnabled ? 1 : 0) : null,
        aiActiveFrom ?? null,
        aiActiveUntil ?? null,
        strictLoginOnly !== undefined ? (strictLoginOnly ? 1 : 0) : null,
        user.company_id
      );

      if (Array.isArray(catalogPrices)) {
        const updatePrice = db.prepare(
          'UPDATE catalog_items SET ai_fixed_price_rwf = ? WHERE id = ? AND company_id = ?'
        );
        for (const item of catalogPrices) {
          const val =
            item.aiFixedPriceRwf === null || item.aiFixedPriceRwf === '' || item.aiFixedPriceRwf === undefined
              ? null
              : Math.max(0, Math.round(Number(item.aiFixedPriceRwf)));
          updatePrice.run(val, String(item.id), user.company_id);
        }
      }
    });

    tx();
    const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(user.company_id) as Record<string, unknown>;
    const updatedPrices = db
      .prepare('SELECT id, department, title_en, title_rw, ai_fixed_price_rwf, is_active FROM catalog_items WHERE company_id = ? ORDER BY sort_order ASC')
      .all(user.company_id);

    if (
      prev &&
      ((strictLoginOnly !== undefined && (strictLoginOnly ? 1 : 0) !== prev.strict_login_only) ||
        (editWindowMinutes !== undefined && Number(editWindowMinutes) !== prev.edit_window_minutes))
    ) {
      recordSecurityEventAndNotifyAdmin({
        companyId: user.company_id,
        actorId: user.id,
        eventType: 'security_config_changed',
        title: `Security Settings Updated by ${user.name}`,
        summary: `Strict Sign-In: ${company.strict_login_only === 1 ? 'ON' : 'OFF'} · Edit window: ${company.edit_window_minutes}m.`,
        req,
      });
    }

    broadcastToStaff(user.company_id, 'company:updated', () => ({ company }));
    res.json({ company, catalogPrices: updatedPrices });
  });

  // ============================================================================
  // PUBLIC WEBSITE FOOTER & PROMOTION STUDIO (Change 05)
  // ============================================================================

  app.get('/api/public/media/:filename', (req, res) => {
    const base = path.basename(req.params.filename || '');
    if (!base || !/^[a-zA-Z0-9._-]+$/.test(base)) {
      res.status(400).json({ error: 'Invalid filename.' });
      return;
    }
    const targetPath = path.resolve(PUBLIC_MEDIA_DIR, base);
    if (!targetPath.startsWith(PUBLIC_MEDIA_DIR + path.sep) || !fs.existsSync(targetPath)) {
      res.status(404).json({ error: 'Media file not found.' });
      return;
    }
    const ext = path.extname(base).toLowerCase();
    const contentType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(targetPath);
  });

  app.post('/api/manager/website/upload-image', requireAuth, requireStaffOrPermission(['manager'], 'website_management', 'edit'), (req: AuthedRequest, res) => {
    const { mimeType, dataBase64 } = req.body || {};
    if (!mimeType || !dataBase64 || typeof dataBase64 !== 'string') {
      res.status(400).json({ error: 'Image mimeType and base64 payload are required.' });
      return;
    }
    const spec = ALLOWED_MEDIA_MIMES[String(mimeType).toLowerCase()];
    if (!spec) {
      res.status(400).json({ error: 'Only PNG, JPG, and WebP images are supported.' });
      return;
    }

    const rawBase64 = dataBase64.includes(',') ? dataBase64.split(',')[1] : dataBase64;
    const buffer = Buffer.from(rawBase64, 'base64');
    if (buffer.length === 0 || buffer.length > 10 * 1024 * 1024) {
      res.status(400).json({ error: 'Image must be between 1 byte and 10 MB.' });
      return;
    }

    const fileName = `${crypto.randomUUID()}.${spec.ext}`;
    const dest = path.resolve(PUBLIC_MEDIA_DIR, fileName);
    if (!dest.startsWith(PUBLIC_MEDIA_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid path.' });
      return;
    }
    fs.writeFileSync(dest, buffer);
    res.json({ url: `/api/public/media/${fileName}` });
  });

  app.patch('/api/manager/website/covers', requireAuth, requireStaffOrPermission(['manager'], 'website_management', 'edit'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { designCoverUrl, cinemaCoverUrl } = req.body || {};

    const nextDesign = designCoverUrl !== undefined ? sanitizeSafeUrl(designCoverUrl) : '';
    const nextCinema = cinemaCoverUrl !== undefined ? sanitizeSafeUrl(cinemaCoverUrl) : '';

    if (!nextDesign && !nextCinema) {
      res.status(400).json({ error: 'Provide a valid cover image URL or uploaded image path.' });
      return;
    }

    db.prepare(`
      UPDATE companies SET
        design_cover_url = COALESCE(NULLIF(?, ''), design_cover_url),
        cinema_cover_url = COALESCE(NULLIF(?, ''), cinema_cover_url)
      WHERE id = ?
    `).run(nextDesign, nextCinema, user.company_id);

    const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(user.company_id);
    broadcastToStaff(user.company_id, 'company:updated', () => ({ company }));
    broadcastToStaff(user.company_id, 'website:updated', () => ({ company }));
    res.json({ company });
  });

  app.get('/api/manager/website', requireAuth, requireStaffOrPermission(['manager'], 'website_management', 'view'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const row = db
      .prepare('SELECT id, name, location, fallback_phone, design_cover_url, cinema_cover_url, website_config_json FROM companies WHERE id = ?')
      .get(user.company_id) as Record<string, unknown> | undefined;
    let websiteConfig = null;
    try {
      websiteConfig = row?.website_config_json ? JSON.parse(String(row.website_config_json)) : null;
    } catch {
      websiteConfig = null;
    }
    res.json({ company: row, websiteConfig });
  });

  app.patch('/api/manager/website', requireAuth, requireStaffOrPermission(['manager'], 'website_management', 'edit'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const body = req.body || {};
    const cfg = body.websiteConfig || {};

    const stripTags = (val: unknown, max = 1000) =>
      typeof val === 'string' ? val.replace(/[<>]/g, '').trim().slice(0, max) : '';

    // Load existing config so partial CMS updates do not wipe org_chart or dynamic_sections
    const existingRow = db
      .prepare('SELECT website_config_json FROM companies WHERE id = ?')
      .get(user.company_id) as { website_config_json: string | null } | undefined;
    let existingCfg: Record<string, unknown> = {};
    try {
      existingCfg = existingRow?.website_config_json ? JSON.parse(existingRow.website_config_json) : {};
    } catch {
      existingCfg = {};
    }

    const validateOrgChart = (chartRaw: unknown) => {
      if (!chartRaw || typeof chartRaw !== 'object') return null;
      const chart = chartRaw as Record<string, unknown>;
      const rawNodes = Array.isArray(chart.nodes) ? chart.nodes : [];
      const nodes = rawNodes.slice(0, 60).map((n: Record<string, unknown>, idx: number) => ({
        id: stripTags(n.id, 60) || generateId('org'),
        title_en: stripTags(n.title_en, 120) || 'Role',
        title_rw: stripTags(n.title_rw || n.title_en, 120) || 'Umwanya',
        subtitle_en: stripTags(n.subtitle_en, 180) || undefined,
        subtitle_rw: stripTags(n.subtitle_rw || n.subtitle_en, 180) || undefined,
        description_en: stripTags(n.description_en, 400) || undefined,
        description_rw: stripTags(n.description_rw || n.description_en, 400) || undefined,
        node_type: ['executive', 'department', 'role'].includes(String(n.node_type)) ? String(n.node_type) : 'role',
        style_variant: ['forest', 'emerald', 'gold', 'slate'].includes(String(n.style_variant)) ? String(n.style_variant) : 'emerald',
        parent_id: n.parent_id ? stripTags(n.parent_id, 60) : null,
        sort_order: Number.isFinite(Number(n.sort_order)) ? Number(n.sort_order) : idx + 1,
        is_visible: n.is_visible !== false,
      }));

      // Cycle detection on parent_id graph
      const parentMap = new Map<string, string | null>();
      for (const node of nodes) {
        if (node.parent_id === node.id) {
          throw new Error(`Invalid organization node "${node.title_en}": cannot report to itself.`);
        }
        parentMap.set(node.id, node.parent_id);
      }
      for (const node of nodes) {
        const seen = new Set<string>([node.id]);
        let cur = node.parent_id;
        let guard = 0;
        while (cur && guard++ < 80) {
          if (seen.has(cur)) {
            throw new Error(`Cycle detected in organization chart around "${node.title_en}".`);
          }
          seen.add(cur);
          cur = parentMap.get(cur) || null;
        }
      }

      return {
        enabled: chart.enabled !== false,
        title_en: stripTags(chart.title_en, 120) || 'Organization Structure',
        title_rw: stripTags(chart.title_rw, 120) || 'Imiterere y’Ubuyobozi bw’Ikigo',
        subtitle_en: stripTags(chart.subtitle_en, 300),
        subtitle_rw: stripTags(chart.subtitle_rw, 300),
        nodes,
      };
    };

    const allowedSectionTypes = [
      'heading_description',
      'rich_text',
      'image_text',
      'full_width_image',
      'image_gallery',
      'service_grid',
      'portfolio',
      'promotional_banner',
      'announcement_carousel',
      'org_chart',
      'contact_info',
      'faq',
      'cta',
      'testimonials',
      'achievements',
    ];

    const sanitizeDynamicSections = (rawSections: unknown) => {
      if (!Array.isArray(rawSections)) return undefined;
      return rawSections.slice(0, 20).map((s: Record<string, unknown>, idx: number) => {
        const style = (s.style && typeof s.style === 'object' ? s.style : {}) as Record<string, unknown>;
        return {
          id: stripTags(s.id, 60) || generateId('sec'),
          type: allowedSectionTypes.includes(String(s.type)) ? String(s.type) : 'heading_description',
          title_en: stripTags(s.title_en, 120),
          title_rw: stripTags(s.title_rw || s.title_en, 120),
          subtitle_en: stripTags(s.subtitle_en, 240) || undefined,
          subtitle_rw: stripTags(s.subtitle_rw || s.subtitle_en, 240) || undefined,
          body_en: stripTags(s.body_en, 2000),
          body_rw: stripTags(s.body_rw || s.body_en, 2000),
          image_url: sanitizeSafeUrl(s.image_url) || undefined,
          gallery_urls: Array.isArray(s.gallery_urls) ? s.gallery_urls.map((u) => sanitizeSafeUrl(u)).filter(Boolean) : undefined,
          cta_label_en: stripTags(s.cta_label_en, 60) || undefined,
          cta_label_rw: stripTags(s.cta_label_rw, 60) || undefined,
          cta_target: stripTags(s.cta_target, 160) || undefined,
          style: {
            theme: ['forest', 'light', 'cream', 'dark'].includes(String(style.theme)) ? String(style.theme) : 'light',
            align: style.align === 'center' ? 'center' : 'left',
            spacing: ['compact', 'normal', 'spacious'].includes(String(style.spacing)) ? String(style.spacing) : 'normal',
            imagePosition: style.imagePosition === 'left' ? 'left' : 'right',
          },
          items: Array.isArray(s.items)
            ? s.items.slice(0, 12).map((it: Record<string, unknown>) => ({
                title_en: stripTags(it.title_en, 120),
                title_rw: stripTags(it.title_rw || it.title_en, 120),
                desc_en: stripTags(it.desc_en ?? it.body_en, 600),
                desc_rw: stripTags(it.desc_rw ?? it.body_rw ?? it.desc_en ?? it.body_en, 600),
                tag: stripTags(it.tag, 60) || undefined,
              }))
            : [],
          sort_order: Number.isFinite(Number(s.sort_order)) ? Number(s.sort_order) : idx + 1,
          is_visible: s.is_visible !== false,
        };
      });
    };

    let validatedOrgChart = existingCfg.org_chart;
    let validatedDraftOrgChart = existingCfg.draft_org_chart;
    try {
      if (cfg.org_chart !== undefined) {
        validatedOrgChart = validateOrgChart(cfg.org_chart);
      }
      if (cfg.draft_org_chart !== undefined) {
        validatedDraftOrgChart = validateOrgChart(cfg.draft_org_chart);
      }
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid organization structure.' });
      return;
    }

    const cleanQuickLinks = Array.isArray(cfg.quick_links)
      ? cfg.quick_links
          .slice(0, 12)
          .map((l: Record<string, unknown>) => ({
            id: stripTags(l.id, 40) || generateId('lnk'),
            label_en: stripTags(l.label_en, 60),
            label_rw: stripTags(l.label_rw || l.label_en, 60),
            target:
              typeof l.target === 'string' && (/^#[a-zA-Z0-9_-]+$/.test(l.target.trim()) || sanitizeSafeUrl(l.target))
                ? l.target.trim().slice(0, 300)
                : '#top',
          }))
          .filter((l: { label_en: string }) => l.label_en.length > 0)
      : (existingCfg.quick_links || []);

    const allowedPlatforms = ['instagram', 'facebook', 'youtube', 'tiktok', 'x', 'linkedin', 'website'];
    const cleanSocialLinks = Array.isArray(cfg.social_links)
      ? cfg.social_links
          .slice(0, 10)
          .map((s: Record<string, unknown>) => ({
            id: stripTags(s.id, 40) || generateId('soc'),
            platform: allowedPlatforms.includes(String(s.platform)) ? String(s.platform) : 'website',
            label: stripTags(s.label, 50) || String(s.platform || 'Website'),
            url: sanitizeSafeUrl(s.url),
          }))
          .filter((s: { url: string }) => s.url.length > 0)
      : (existingCfg.social_links || []);

    const sanitizedDynamic = sanitizeDynamicSections(cfg.dynamic_sections);
    const sanitizedDraftDynamic = sanitizeDynamicSections(cfg.draft_sections);

    const sanitizedConfig = {
      ...existingCfg,
      description_en: cfg.description_en !== undefined ? stripTags(cfg.description_en, 600) : (existingCfg.description_en || ''),
      description_rw: cfg.description_rw !== undefined ? stripTags(cfg.description_rw, 600) : (existingCfg.description_rw || ''),
      about_en: cfg.about_en !== undefined ? stripTags(cfg.about_en, 800) : (existingCfg.about_en || ''),
      about_rw: cfg.about_rw !== undefined ? stripTags(cfg.about_rw, 800) : (existingCfg.about_rw || ''),
      vision_en: cfg.vision_en !== undefined ? stripTags(cfg.vision_en, 500) : (existingCfg.vision_en || ''),
      vision_rw: cfg.vision_rw !== undefined ? stripTags(cfg.vision_rw, 500) : (existingCfg.vision_rw || ''),
      mission_en: cfg.mission_en !== undefined ? stripTags(cfg.mission_en, 500) : (existingCfg.mission_en || ''),
      mission_rw: cfg.mission_rw !== undefined ? stripTags(cfg.mission_rw, 500) : (existingCfg.mission_rw || ''),
      hero_badge_en: cfg.hero_badge_en !== undefined ? stripTags(cfg.hero_badge_en, 120) : existingCfg.hero_badge_en,
      hero_badge_rw: cfg.hero_badge_rw !== undefined ? stripTags(cfg.hero_badge_rw, 120) : existingCfg.hero_badge_rw,
      hero_title_en: cfg.hero_title_en !== undefined ? stripTags(cfg.hero_title_en, 240) : existingCfg.hero_title_en,
      hero_title_rw: cfg.hero_title_rw !== undefined ? stripTags(cfg.hero_title_rw, 240) : existingCfg.hero_title_rw,
      hero_subtitle_en: cfg.hero_subtitle_en !== undefined ? stripTags(cfg.hero_subtitle_en, 500) : existingCfg.hero_subtitle_en,
      hero_subtitle_rw: cfg.hero_subtitle_rw !== undefined ? stripTags(cfg.hero_subtitle_rw, 500) : existingCfg.hero_subtitle_rw,
      phone: cfg.phone !== undefined ? stripTags(cfg.phone, 40) : (existingCfg.phone || ''),
      whatsapp: cfg.whatsapp !== undefined ? stripTags(cfg.whatsapp, 40) : (existingCfg.whatsapp || ''),
      email: cfg.email !== undefined ? stripTags(cfg.email, 120) : (existingCfg.email || ''),
      address: cfg.address !== undefined ? stripTags(cfg.address, 200) : (existingCfg.address || ''),
      maps_url: cfg.maps_url !== undefined ? sanitizeSafeUrl(cfg.maps_url) : (existingCfg.maps_url || ''),
      opening_hours: cfg.opening_hours !== undefined ? stripTags(cfg.opening_hours, 100) : (existingCfg.opening_hours || ''),
      working_days: cfg.working_days !== undefined ? stripTags(cfg.working_days, 100) : (existingCfg.working_days || ''),
      show_catalog_services: cfg.show_catalog_services !== undefined ? cfg.show_catalog_services !== false : existingCfg.show_catalog_services !== false,
      show_quick_links: cfg.show_quick_links !== undefined ? cfg.show_quick_links !== false : existingCfg.show_quick_links !== false,
      quick_links: cleanQuickLinks,
      social_links: cleanSocialLinks,
      legal_copyright: cfg.legal_copyright !== undefined ? stripTags(cfg.legal_copyright, 200) : (existingCfg.legal_copyright || ''),
      legal_privacy_en: cfg.legal_privacy_en !== undefined ? stripTags(cfg.legal_privacy_en, 2000) : (existingCfg.legal_privacy_en || ''),
      legal_privacy_rw: cfg.legal_privacy_rw !== undefined ? stripTags(cfg.legal_privacy_rw, 2000) : (existingCfg.legal_privacy_rw || ''),
      legal_terms_en: cfg.legal_terms_en !== undefined ? stripTags(cfg.legal_terms_en, 2000) : (existingCfg.legal_terms_en || ''),
      legal_terms_rw: cfg.legal_terms_rw !== undefined ? stripTags(cfg.legal_terms_rw, 2000) : (existingCfg.legal_terms_rw || ''),
      org_chart: validatedOrgChart,
      draft_org_chart: validatedDraftOrgChart,
      dynamic_sections: sanitizedDynamic !== undefined ? sanitizedDynamic : (existingCfg.dynamic_sections || []),
      draft_sections: sanitizedDraftDynamic !== undefined ? sanitizedDraftDynamic : (existingCfg.draft_sections || []),
    };

    const configStr = JSON.stringify(sanitizedConfig);
    db.prepare(`
      UPDATE companies SET
        website_config_json = ?,
        fallback_phone = COALESCE(NULLIF(?, ''), fallback_phone),
        location = COALESCE(NULLIF(?, ''), location)
      WHERE id = ?
    `).run(configStr, String(sanitizedConfig.phone || ''), String(sanitizedConfig.address || ''), user.company_id);

    if (body.publishVersion === true) {
      db.prepare(`
        INSERT INTO website_versions (id, company_id, label, snapshot_json, published_by_id, published_by_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        generateId('wver'),
        user.company_id,
        stripTags(body.versionLabel, 80) || `Published ${getKigaliDateString()}`,
        configStr,
        user.id,
        user.name,
        Date.now()
      );
      logActivity({
        companyId: user.company_id,
        entityType: 'website',
        entityId: user.company_id,
        action: 'published',
        summary: `Website configuration published by ${user.name}`,
        user,
      });
    }

    const company = db.prepare('SELECT * FROM companies WHERE id = ?').get(user.company_id);
    broadcastToStaff(user.company_id, 'website:updated', () => ({ company, websiteConfig: sanitizedConfig }));
    res.json({ company, websiteConfig: sanitizedConfig });
  });

  app.get('/api/manager/promotions', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const rows = db
      .prepare('SELECT * FROM promotions WHERE company_id = ? ORDER BY sort_order ASC, created_at DESC')
      .all(user.company_id) as Array<Record<string, unknown>>;

    const promotions = rows.map((p) => ({
      ...p,
      style_config: p.style_config_json ? JSON.parse(String(p.style_config_json)) : null,
      animation_config: p.animation_config_json ? JSON.parse(String(p.animation_config_json)) : null,
    }));
    res.json({ promotions });
  });

  app.post('/api/manager/promotions/reorder', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { orderedIds } = req.body || {};
    if (!Array.isArray(orderedIds)) {
      res.status(400).json({ error: 'orderedIds array is required.' });
      return;
    }

    const tx = db.transaction(() => {
      const stmt = db.prepare('UPDATE promotions SET sort_order = ? WHERE id = ? AND company_id = ?');
      orderedIds.forEach((id, idx) => {
        stmt.run(idx + 1, String(id), user.company_id);
      });
    });
    tx();
    broadcastToStaff(user.company_id, 'website:updated', () => ({ reordered: true }));
    res.json({ ok: true });
  });

  app.post('/api/manager/promotions', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const {
      eyebrowEn,
      eyebrowRw,
      headlineEn,
      headlineRw,
      highlightText,
      announcementEn,
      announcementRw,
      fullDescriptionEn,
      fullDescriptionRw,
      ctaLabelEn,
      ctaLabelRw,
      ctaDestination,
      ctaTargetValue,
      bannerImageUrl,
      targetDepartment,
      isActive,
      startsAt,
      expiresAt,
      sortOrder,
      styleConfig,
      animationConfig,
    } = req.body || {};

    if (!headlineEn || !announcementEn) {
      res.status(400).json({ error: 'Promotion headline and announcement text are required.' });
      return;
    }

    const dept = targetDepartment === 'design' ? 'design' : 'studio';
    const img =
      sanitizeSafeUrl(bannerImageUrl) || '/src/assets/images/service_portrait_studio_1796496174337.jpg';
    const cleanDest = ['department', 'catalog_item', 'direct_chat', 'url'].includes(ctaDestination)
      ? ctaDestination
      : 'department';
    const cleanTargetVal =
      cleanDest === 'url'
        ? sanitizeSafeUrl(ctaTargetValue)
        : typeof ctaTargetValue === 'string'
        ? ctaTargetValue.trim().slice(0, 120)
        : null;

    const cleanStyle = styleConfig
      ? JSON.stringify({
          layout: ['editorial', 'minimal', 'split', 'spotlight'].includes(styleConfig.layout) ? styleConfig.layout : 'editorial',
          bgColor: sanitizeSafeColor(styleConfig.bgColor, '#0A2E20'),
          textColor: sanitizeSafeColor(styleConfig.textColor, '#FFFFFF'),
          accentColor: sanitizeSafeColor(styleConfig.accentColor, '#34D399'),
          fontScale: ['compact', 'normal', 'large'].includes(styleConfig.fontScale) ? styleConfig.fontScale : 'normal',
          imagePosition: ['right', 'left', 'background'].includes(styleConfig.imagePosition) ? styleConfig.imagePosition : 'right',
          textAlign: styleConfig.textAlign === 'center' ? 'center' : 'left',
          cornerRadius: ['sharp', 'rounded', 'soft'].includes(styleConfig.cornerRadius) ? styleConfig.cornerRadius : 'rounded',
        })
      : null;

    const cleanAnim = animationConfig
      ? JSON.stringify({
          preset: ['slide', 'fade', 'crossfade', 'zoom'].includes(animationConfig.preset) ? animationConfig.preset : 'crossfade',
          autoplay: animationConfig.autoplay !== false,
          durationMs: Math.max(2000, Math.min(20000, Number(animationConfig.durationMs || 6500))),
          transitionMs: Math.max(150, Math.min(1500, Number(animationConfig.transitionMs || 450))),
          expandOnHover: animationConfig.expandOnHover !== false,
          expandOnClick: animationConfig.expandOnClick !== false,
          advanceOnHover: animationConfig.advanceOnHover === true,
          pauseWhileReading: animationConfig.pauseWhileReading !== false,
          showControls: animationConfig.showControls !== false,
          showIndicators: animationConfig.showIndicators !== false,
        })
      : null;

    const id = generateId('prm');
    const now = Date.now();
    db.prepare(`
      INSERT INTO promotions (
        id, company_id, eyebrow_en, eyebrow_rw, headline_en, headline_rw,
        highlight_text, announcement_en, announcement_rw, full_description_en, full_description_rw,
        cta_label_en, cta_label_rw, cta_destination, cta_target_value,
        target_department, banner_image_url, is_active, sort_order,
        starts_at, expires_at, style_config_json, animation_config_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      user.company_id,
      String(eyebrowEn || 'LIMITED OFFER').trim(),
      String(eyebrowRw || eyebrowEn || 'POROMOSIYO').trim(),
      String(headlineEn).trim(),
      String(headlineRw || headlineEn).trim(),
      String(highlightText || 'SPECIAL').trim(),
      String(announcementEn).trim(),
      String(announcementRw || announcementEn).trim(),
      fullDescriptionEn ? String(fullDescriptionEn).trim() : null,
      fullDescriptionRw ? String(fullDescriptionRw).trim() : null,
      String(ctaLabelEn || 'BOOK NOW').trim(),
      String(ctaLabelRw || ctaLabelEn || 'FATA GAHUNDA').trim(),
      cleanDest,
      cleanTargetVal,
      dept,
      img,
      isActive === false ? 0 : 1,
      Number.isFinite(Number(sortOrder)) ? Number(sortOrder) : 0,
      startsAt ? Number(startsAt) : null,
      expiresAt ? Number(expiresAt) : null,
      cleanStyle,
      cleanAnim,
      now
    );

    const row = db.prepare('SELECT * FROM promotions WHERE id = ?').get(id) as Record<string, unknown>;
    const promotion = {
      ...row,
      style_config: row.style_config_json ? JSON.parse(String(row.style_config_json)) : null,
      animation_config: row.animation_config_json ? JSON.parse(String(row.animation_config_json)) : null,
    };
    broadcastToStaff(user.company_id, 'website:updated', () => ({ promotion }));
    res.json({ promotion });
  });

  app.patch('/api/manager/promotions/:promoId', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const existing = db
      .prepare('SELECT * FROM promotions WHERE id = ? AND company_id = ?')
      .get(req.params.promoId, user.company_id) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Promotion not found.' });
      return;
    }

    const {
      eyebrowEn,
      eyebrowRw,
      headlineEn,
      headlineRw,
      highlightText,
      announcementEn,
      announcementRw,
      fullDescriptionEn,
      fullDescriptionRw,
      ctaLabelEn,
      ctaLabelRw,
      ctaDestination,
      ctaTargetValue,
      bannerImageUrl,
      targetDepartment,
      isActive,
      startsAt,
      expiresAt,
      sortOrder,
      styleConfig,
      animationConfig,
    } = req.body || {};

    const safeImg = bannerImageUrl !== undefined ? sanitizeSafeUrl(bannerImageUrl) : '';
    const cleanDest = ['department', 'catalog_item', 'direct_chat', 'url'].includes(ctaDestination)
      ? ctaDestination
      : null;

    const cleanStyle =
      styleConfig !== undefined
        ? JSON.stringify({
            layout: ['editorial', 'minimal', 'split', 'spotlight'].includes(styleConfig?.layout) ? styleConfig.layout : 'editorial',
            bgColor: sanitizeSafeColor(styleConfig?.bgColor, '#0A2E20'),
            textColor: sanitizeSafeColor(styleConfig?.textColor, '#FFFFFF'),
            accentColor: sanitizeSafeColor(styleConfig?.accentColor, '#34D399'),
            fontScale: ['compact', 'normal', 'large'].includes(styleConfig?.fontScale) ? styleConfig.fontScale : 'normal',
            imagePosition: ['right', 'left', 'background'].includes(styleConfig?.imagePosition) ? styleConfig.imagePosition : 'right',
            textAlign: styleConfig?.textAlign === 'center' ? 'center' : 'left',
            cornerRadius: ['sharp', 'rounded', 'soft'].includes(styleConfig?.cornerRadius) ? styleConfig.cornerRadius : 'rounded',
          })
        : null;

    const cleanAnim =
      animationConfig !== undefined
        ? JSON.stringify({
            preset: ['slide', 'fade', 'crossfade', 'zoom'].includes(animationConfig?.preset) ? animationConfig.preset : 'crossfade',
            autoplay: animationConfig?.autoplay !== false,
            durationMs: Math.max(2000, Math.min(20000, Number(animationConfig?.durationMs || 6500))),
            transitionMs: Math.max(150, Math.min(1500, Number(animationConfig?.transitionMs || 450))),
            expandOnHover: animationConfig?.expandOnHover !== false,
            expandOnClick: animationConfig?.expandOnClick !== false,
            advanceOnHover: animationConfig?.advanceOnHover === true,
            pauseWhileReading: animationConfig?.pauseWhileReading !== false,
            showControls: animationConfig?.showControls !== false,
            showIndicators: animationConfig?.showIndicators !== false,
          })
        : null;

    db.prepare(`
      UPDATE promotions SET
        eyebrow_en = COALESCE(?, eyebrow_en),
        eyebrow_rw = COALESCE(?, eyebrow_rw),
        headline_en = COALESCE(?, headline_en),
        headline_rw = COALESCE(?, headline_rw),
        highlight_text = COALESCE(?, highlight_text),
        announcement_en = COALESCE(?, announcement_en),
        announcement_rw = COALESCE(?, announcement_rw),
        full_description_en = CASE WHEN ? THEN ? ELSE full_description_en END,
        full_description_rw = CASE WHEN ? THEN ? ELSE full_description_rw END,
        cta_label_en = COALESCE(?, cta_label_en),
        cta_label_rw = COALESCE(?, cta_label_rw),
        cta_destination = COALESCE(?, cta_destination),
        cta_target_value = CASE WHEN ? THEN ? ELSE cta_target_value END,
        banner_image_url = COALESCE(NULLIF(?, ''), banner_image_url),
        target_department = COALESCE(?, target_department),
        is_active = COALESCE(?, is_active),
        sort_order = COALESCE(?, sort_order),
        starts_at = CASE WHEN ? THEN ? ELSE starts_at END,
        expires_at = CASE WHEN ? THEN ? ELSE expires_at END,
        style_config_json = COALESCE(?, style_config_json),
        animation_config_json = COALESCE(?, animation_config_json)
      WHERE id = ?
    `).run(
      eyebrowEn !== undefined ? String(eyebrowEn).trim() : null,
      eyebrowRw !== undefined ? String(eyebrowRw).trim() : null,
      headlineEn !== undefined ? String(headlineEn).trim() : null,
      headlineRw !== undefined ? String(headlineRw).trim() : null,
      highlightText !== undefined ? String(highlightText).trim() : null,
      announcementEn !== undefined ? String(announcementEn).trim() : null,
      announcementRw !== undefined ? String(announcementRw).trim() : null,
      fullDescriptionEn !== undefined ? 1 : 0,
      fullDescriptionEn !== undefined ? (String(fullDescriptionEn).trim() || null) : null,
      fullDescriptionRw !== undefined ? 1 : 0,
      fullDescriptionRw !== undefined ? (String(fullDescriptionRw).trim() || null) : null,
      ctaLabelEn !== undefined ? String(ctaLabelEn).trim() : null,
      ctaLabelRw !== undefined ? String(ctaLabelRw).trim() : null,
      cleanDest,
      ctaTargetValue !== undefined ? 1 : 0,
      ctaTargetValue !== undefined ? (String(ctaTargetValue).trim() || null) : null,
      safeImg,
      targetDepartment === 'design' || targetDepartment === 'studio' ? targetDepartment : null,
      isActive !== undefined ? (isActive ? 1 : 0) : null,
      sortOrder !== undefined && Number.isFinite(Number(sortOrder)) ? Number(sortOrder) : null,
      startsAt !== undefined ? 1 : 0,
      startsAt ? Number(startsAt) : null,
      expiresAt !== undefined ? 1 : 0,
      expiresAt ? Number(expiresAt) : null,
      cleanStyle,
      cleanAnim,
      existing.id
    );

    const row = db.prepare('SELECT * FROM promotions WHERE id = ?').get(existing.id) as Record<string, unknown>;
    const promotion = {
      ...row,
      style_config: row.style_config_json ? JSON.parse(String(row.style_config_json)) : null,
      animation_config: row.animation_config_json ? JSON.parse(String(row.animation_config_json)) : null,
    };
    broadcastToStaff(user.company_id, 'website:updated', () => ({ promotion }));
    res.json({ promotion });
  });

  app.delete('/api/manager/promotions/:promoId', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    db.prepare('DELETE FROM promotions WHERE id = ? AND company_id = ?').run(req.params.promoId, user.company_id);
    broadcastToStaff(user.company_id, 'website:updated', () => ({ deletedId: req.params.promoId }));
    res.json({ ok: true });
  });
}
