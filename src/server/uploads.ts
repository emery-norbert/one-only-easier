import crypto from 'crypto';
import express, { type Express } from 'express';
import fs from 'fs';
import path from 'path';
import { canUserAccessChat, extractBearerToken, requireAuth, resolveUserFromToken, type AuthedRequest } from './auth.ts';
import { db, generateId, UPLOADS_DIR } from './db.ts';

const THREE_MONTHS_MS = 1000 * 60 * 60 * 24 * 90;
const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB

function safeStoragePath(companyId: string, fileName: string): string {
  const companyDir = path.resolve(UPLOADS_DIR, companyId.replace(/[^a-zA-Z0-9_-]/g, '_'));
  fs.mkdirSync(companyDir, { recursive: true });
  const safeName = `${Date.now()}_${crypto.randomBytes(6).toString('hex')}_${fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
  const target = path.resolve(companyDir, safeName);
  if (!target.startsWith(companyDir + path.sep)) {
    throw new Error('Invalid file path');
  }
  return target;
}

export function registerUploadRoutes(app: Express): void {
  // Initialize chunked upload (supports chat attachments AND field work attachments)
  app.post('/api/uploads/init', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { chatId, scope, fileName, mimeType, totalSize, attachmentKind } = req.body || {};

    if (!fileName || typeof totalSize !== 'number' || totalSize <= 0) {
      res.status(400).json({ error: 'fileName and positive totalSize are required.' });
      return;
    }
    if (totalSize > MAX_VIDEO_BYTES) {
      res.status(413).json({ error: 'Maximum file size is 2 GB.' });
      return;
    }

    const isFieldScope = scope === 'field_work';
    const isStaffAssetScope = scope === 'photo_delivery' || scope === 'mockup_asset';
    if (isFieldScope || isStaffAssetScope) {
      if (user.role === 'client') {
        res.status(403).json({ error: 'Clients cannot upload internal production files to this scope.' });
        return;
      }
    } else {
      if (!chatId) {
        res.status(400).json({ error: 'chatId or field_work scope is required.' });
        return;
      }
      if (!canUserAccessChat(user, String(chatId))) {
        res.status(403).json({ error: 'No access to this chat.' });
        return;
      }
    }

    const allowedKinds = ['general', 'payment_proof', 'design_proof', 'final_delivery', 'voice_note', 'field_work'];
    const kind = isFieldScope
      ? 'field_work'
      : scope === 'photo_delivery'
      ? 'final_delivery'
      : allowedKinds.includes(attachmentKind)
      ? attachmentKind
      : 'general';

    const tempPath = safeStoragePath(user.company_id, String(fileName));
    fs.writeFileSync(tempPath, Buffer.alloc(0));

    const uploadId = generateId('upl');
    db.prepare(`
      INSERT INTO upload_sessions (
        id, company_id, uploader_id, chat_id, original_name, mime_type,
        total_size, received_bytes, temp_path, attachment_kind, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    `).run(
      uploadId,
      user.company_id,
      user.id,
      isFieldScope || isStaffAssetScope ? null : String(chatId),
      String(fileName).slice(0, 180),
      String(mimeType || 'application/octet-stream').slice(0, 120),
      totalSize,
      tempPath,
      kind,
      Date.now()
    );

    res.json({ uploadId, maxChunkBytes: 4 * 1024 * 1024 });
  });

  // Append binary chunk
  app.put(
    '/api/uploads/:uploadId/chunk',
    requireAuth,
    express.raw({ type: 'application/octet-stream', limit: '8mb' }),
    (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const session = db.prepare('SELECT * FROM upload_sessions WHERE id = ?').get(req.params.uploadId) as
        | {
            id: string;
            company_id: string;
            uploader_id: string;
            total_size: number;
            received_bytes: number;
            temp_path: string;
          }
        | undefined;

      if (!session || session.company_id !== user.company_id || session.uploader_id !== user.id) {
        res.status(404).json({ error: 'Upload session not found.' });
        return;
      }

      const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (chunk.length === 0) {
        res.status(400).json({ error: 'Empty chunk.' });
        return;
      }
      if (session.received_bytes + chunk.length > MAX_VIDEO_BYTES) {
        res.status(413).json({ error: 'File exceeds 2 GB maximum limit.' });
        return;
      }

      fs.appendFileSync(session.temp_path, chunk);
      const nextBytes = session.received_bytes + chunk.length;
      db.prepare('UPDATE upload_sessions SET received_bytes = ? WHERE id = ?').run(nextBytes, session.id);

      res.json({ receivedBytes: nextBytes, totalSize: session.total_size });
    }
  );

  // Finalize chunked upload into a 3-month private attachment record
  app.post('/api/uploads/:uploadId/complete', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const session = db.prepare('SELECT * FROM upload_sessions WHERE id = ?').get(req.params.uploadId) as
      | {
          id: string;
          company_id: string;
          uploader_id: string;
          chat_id: string | null;
          original_name: string;
          mime_type: string;
          received_bytes: number;
          temp_path: string;
          attachment_kind: string;
        }
      | undefined;

    if (!session || session.company_id !== user.company_id || session.uploader_id !== user.id) {
      res.status(404).json({ error: 'Upload session not found.' });
      return;
    }

    const now = Date.now();
    const attachmentId = generateId('att');
    const downloadToken = crypto.randomBytes(20).toString('hex');
    const expiresAt = now + THREE_MONTHS_MS;

    db.prepare(`
      INSERT INTO attachments (
        id, company_id, chat_id, uploader_id, original_name, mime_type,
        size_bytes, storage_path, attachment_kind, download_token, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      attachmentId,
      session.company_id,
      session.chat_id,
      session.uploader_id,
      session.original_name,
      session.mime_type,
      session.received_bytes,
      session.temp_path,
      session.attachment_kind,
      downloadToken,
      expiresAt,
      now
    );

    db.prepare('DELETE FROM upload_sessions WHERE id = ?').run(session.id);

    res.json({
      id: attachmentId,
      original_name: session.original_name,
      mime_type: session.mime_type,
      size_bytes: session.received_bytes,
      attachment_kind: session.attachment_kind,
      download_token: downloadToken,
      download_url: `/api/files/${downloadToken}`,
      expires_at: expiresAt,
    });
  });

  // Protected private file download / video Range streaming (enforces 3-month expiry)
  app.get('/api/files/:downloadToken', (req, res) => {
    const att = db.prepare(`
      SELECT a.*, c.chat_type, c.client_id
      FROM attachments a
      LEFT JOIN chats c ON c.id = a.chat_id
      WHERE a.download_token = ?
    `).get(req.params.downloadToken) as
      | {
          id: string;
          company_id: string;
          uploader_id: string;
          chat_id: string | null;
          original_name: string;
          mime_type: string;
          size_bytes: number;
          storage_path: string;
          attachment_kind: string;
          expires_at: number;
          chat_type: string | null;
          client_id: string | null;
        }
      | undefined;

    if (!att) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    if (att.expires_at < Date.now()) {
      res.status(410).json({ error: 'This download link has expired after the 3-month retention period.' });
      return;
    }

    if (att.attachment_kind !== 'final_delivery') {
      const token = extractBearerToken(req);
      const user = resolveUserFromToken(token);
      if (!user || user.company_id !== att.company_id) {
        res.status(403).json({ error: 'Access denied for private studio files.' });
        return;
      }
      if (att.attachment_kind === 'field_work') {
        if (user.role === 'client') {
          res.status(403).json({ error: 'Access denied.' });
          return;
        }
        if (user.role === 'worker' && att.uploader_id !== user.id) {
          res.status(403).json({ error: 'Access denied to another worker field attachment.' });
          return;
        }
      } else if (!att.chat_id) {
        if (user.role === 'client') {
          res.status(403).json({ error: 'Access denied for internal studio assets.' });
          return;
        }
      } else if (!canUserAccessChat(user, att.chat_id)) {
        res.status(403).json({ error: 'Access denied for private studio files.' });
        return;
      }
    }

    const resolved = path.resolve(att.storage_path);
    if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File payload missing on disk.' });
      return;
    }

    const stat = fs.statSync(resolved);
    const range = req.headers.range;
    const forceDownload = req.query.download === '1';

    res.setHeader('Content-Type', att.mime_type || 'application/octet-stream');
    res.setHeader('Accept-Ranges', 'bytes');
    if (forceDownload) {
      res.setHeader('Content-Disposition', `attachment; filename="${att.original_name.replace(/"/g, '')}"`);
    } else {
      res.setHeader('Content-Disposition', `inline; filename="${att.original_name.replace(/"/g, '')}"`);
    }

    if (range) {
      const [startStr, endStr] = range.replace(/bytes=/, '').split('-');
      const start = parseInt(startStr, 10);
      const end = endStr ? parseInt(endStr, 10) : stat.size - 1;
      if (isNaN(start) || start >= stat.size || end >= stat.size) {
        res.status(416).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      res.setHeader('Content-Length', end - start + 1);
      fs.createReadStream(resolved, { start, end }).pipe(res);
      return;
    }

    res.setHeader('Content-Length', stat.size);
    fs.createReadStream(resolved).pipe(res);
  });
}
