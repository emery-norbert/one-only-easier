import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  canUserAccessChat,
  canUserAccessFinancials,
  canUserAccessJob,
  clearSessionCookie,
  createSessionForUser,
  ensureUserInDefaultGroup,
  extractBearerToken,
  getAgentPermissions,
  getKigaliDateString,
  hasAgentPermission,
  hashPassword,
  logLoginActivity,
  recordSecurityEventAndNotifyAdmin,
  requireAuth,
  requireRoles,
  requireStaffOrPermission,
  revokeToken,
  sanitizeJobCardForUser,
  setSessionCookie,
  verifyGoogleIdToken,
  verifyPassword,
  type AuthedRequest,
} from './src/server/auth.ts';
import { registerAiRoutes } from './src/server/aiRoutes.ts';
import { db, generateId, initializeDatabase } from './src/server/db.ts';
import { registerMessagingRoutes } from './src/server/messagingRoutes.ts';
import { registerSecurityRoutes } from './src/server/securityRoutes.ts';
import { registerStage2Routes } from './src/server/stage2Routes.ts';
import { registerUploadRoutes } from './src/server/uploads.ts';
import { logActivity, registerV2Routes } from './src/server/v2Routes.ts';
import {
  broadcastChatEvent,
  broadcastJobEvent,
  broadcastToStaff,
  broadcastToUsers,
  initWebSocketServer,
  isUserOnline,
} from './src/server/ws.ts';

initializeDatabase();

const app = express();
const PORT = 3000;

app.use(express.json({ limit: '16mb' }));

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, stage: 2 });
});

// ============================================================================
// PUBLIC WEBSITE & VISITOR ANALYTICS
// ============================================================================

app.get('/api/public/storefront', (req, res) => {
  const companySlug = typeof req.query.company === 'string' ? req.query.company : 'imanzi-studio';
  let companyRow = db
    .prepare(
      `SELECT id, name, slug, tagline_en, tagline_rw, location, fallback_phone, edit_window_minutes, ai_enabled,
              design_cover_url, cinema_cover_url, strict_login_only, website_config_json
       FROM companies WHERE slug = ? LIMIT 1`
    )
    .get(companySlug) as Record<string, unknown> | undefined;

  if (!companyRow && (companySlug === 'one-and-only' || companySlug === 'imanzi-studio')) {
    companyRow = db
      .prepare(
        `SELECT id, name, slug, tagline_en, tagline_rw, location, fallback_phone, edit_window_minutes, ai_enabled,
                design_cover_url, cinema_cover_url, strict_login_only, website_config_json
         FROM companies ORDER BY created_at ASC LIMIT 1`
      )
      .get() as Record<string, unknown> | undefined;
  }

  if (!companyRow) {
    res.status(404).json({ error: 'Company not found.' });
    return;
  }

  let website_config = null;
  try {
    website_config = companyRow.website_config_json ? JSON.parse(String(companyRow.website_config_json)) : null;
  } catch {
    website_config = null;
  }
  const { website_config_json: _wcj, ...companySafe } = companyRow;
  const company = { ...companySafe, website_config };

  const catalog = db
    .prepare(
      `SELECT id, slug, department, title_en, title_rw, category_en, category_rw,
              description_en, description_rw, specs_en, specs_rw, turnaround_en, turnaround_rw, image_url
       FROM catalog_items
       WHERE company_id = ? AND is_active = 1
       ORDER BY sort_order ASC`
    )
    .all(companyRow.id);

  const now = Date.now();
  const promoRows = db
    .prepare(
      `SELECT * FROM promotions
       WHERE company_id = ? AND is_active = 1
         AND (starts_at IS NULL OR starts_at <= ?)
         AND (expires_at IS NULL OR expires_at >= ?)
       ORDER BY sort_order ASC, created_at DESC`
    )
    .all(companyRow.id, now, now) as Array<Record<string, unknown>>;

  const promotions = promoRows.map((p) => {
    let style_config = null;
    let animation_config = null;
    try {
      style_config = p.style_config_json ? JSON.parse(String(p.style_config_json)) : null;
      animation_config = p.animation_config_json ? JSON.parse(String(p.animation_config_json)) : null;
    } catch {
      // ignore malformed JSON
    }
    return { ...p, style_config, animation_config };
  });

  res.json({ company, catalog, promotions });
});

app.post('/api/public/visit', (req, res) => {
  const company = db.prepare('SELECT id FROM companies LIMIT 1').get() as { id: string } | undefined;
  if (!company) {
    res.json({ ok: true });
    return;
  }
  const pagePath = typeof req.body?.path === 'string' ? req.body.path.slice(0, 120) : '/';
  db.prepare(`
    INSERT INTO analytics_events (id, company_id, event_type, path, created_at)
    VALUES (?, ?, 'page_visit', ?, ?)
  `).run(generateId('evt'), company.id, pagePath, Date.now());
  res.json({ ok: true });
});

// ============================================================================
// AUTHENTICATION & FIRST-RUN MANAGER CLAIM
// ============================================================================

app.get('/api/auth/status', (_req, res) => {
  const company = db
    .prepare('SELECT id, name, strict_login_only FROM companies LIMIT 1')
    .get() as { id: string; name: string; strict_login_only: number } | undefined;
  const manager = db
    .prepare("SELECT id FROM users WHERE role = 'manager' AND deleted_at IS NULL LIMIT 1")
    .get();
  const hasStaff = db
    .prepare("SELECT id FROM users WHERE role IN ('receptionist', 'worker', 'agent') AND deleted_at IS NULL LIMIT 1")
    .get();

  res.json({
    companyName: company?.name || 'ONE AND ONLY DESIGNERS GROUP LTD',
    managerClaimed: !!manager,
    hasStaff: !!hasStaff,
    strictLoginOnly: company?.strict_login_only === 1,
    requiresPasscodeEnv: !!(process.env.MANAGER_PASSCODE && process.env.MANAGER_PASSCODE.trim()),
  });
});

// Barrier-free preview login while strict_login_only = 0 and non-production (Admin can activate strict signing)
app.post('/api/auth/quick-access', (req, res) => {
  const company = db
    .prepare('SELECT id, strict_login_only FROM companies LIMIT 1')
    .get() as { id: string; strict_login_only: number } | undefined;
  if (!company) {
    res.status(500).json({ error: 'Company not initialized.' });
    return;
  }

  const portal = String(req.body?.portal || 'client');
  if (!['client', 'receptionist', 'designer', 'photographer', 'agent', 'admin'].includes(portal)) {
    res.status(400).json({ error: 'Valid portal is required.' });
    return;
  }

  const isProd = process.env.NODE_ENV === 'production';
  if (company.strict_login_only === 1 || (isProd && portal !== 'client')) {
    res.status(403).json({
      error: 'Strict sign-in is active. Please sign in with your verified credentials.',
    });
    return;
  }

  const seedStarterProfilesIfMissing = () => {
    const now = Date.now();
    const starterList = [
      { name: 'Gabriel Habimana', email: 'gabriel.client@oneandonly.rw', role: 'client', cat: null, focus: null },
      { name: 'Aline Uwase', email: 'aline.reception@oneandonly.rw', role: 'receptionist', cat: null, focus: 'both' },
      { name: 'Clarisse Mukamana', email: 'clarisse.design@oneandonly.rw', role: 'worker', cat: 'cat_designer', focus: null },
      { name: 'Olivier Niyonshuti', email: 'olivier.photo@oneandonly.rw', role: 'worker', cat: 'cat_photographer', focus: null },
      { name: 'Jean Bosco Habineza', email: 'bosco.agent@oneandonly.rw', role: 'agent', cat: null, focus: 'both' },
      { name: 'Studio Admin', email: 'admin@oneandonly.rw', role: 'manager', cat: null, focus: 'both' },
    ];
    for (const s of starterList) {
      const exists = db
        .prepare("SELECT id FROM users WHERE company_id = ? AND role = ? AND COALESCE(worker_category_id, '') = COALESCE(?, '') AND deleted_at IS NULL LIMIT 1")
        .get(company.id, s.role, s.cat);
      if (!exists) {
        const uid = generateId('usr');
        db.prepare(`
          INSERT INTO users (
            id, company_id, name, email, password_hash, auth_provider, role,
            worker_category_id, desk_focus, is_available, theme_preference, created_at
          ) VALUES (?, ?, ?, ?, NULL, 'password', ?, ?, ?, 1, ?, ?)
        `).run(
          uid,
          company.id,
          s.name,
          s.email,
          s.role,
          s.cat,
          s.focus,
          s.role === 'client' ? 'light' : 'dark',
          now
        );
        ensureUserInDefaultGroup(uid, company.id, s.role);
        if (s.role === 'agent') {
          db.prepare(`
            INSERT OR IGNORE INTO agent_permissions (user_id, company_id, assigned_department, notes, permissions_json, scope_json, updated_at)
            VALUES (?, ?, 'all', 'Operations & Website Delegated Agent', ?, ?, ?)
          `).run(
            uid,
            company.id,
            JSON.stringify({
              customer_management: { enabled: true, actions: { view: true, create: true, edit: true } },
              job_card_management: { enabled: true, actions: { view: true, assign: true, edit: true } },
              studio_management: { enabled: true, actions: { view: true, create: true } },
              financial_management: { enabled: true, actions: { view: true, record_payment: true, export: true } },
              reporting: { enabled: true, actions: { view: true, export: true } },
              website_management: { enabled: true, actions: { view: true, edit: true } },
              employee_management: { enabled: true, actions: { view: true } },
              ai_management: { enabled: true, actions: { view: true } },
            }),
            JSON.stringify({ departments: ['studio', 'design', 'other'], allowPastReportsEdit: false }),
            now
          );
        }
      }
    }
  };
  seedStarterProfilesIfMissing();

  let userRow: (Record<string, unknown> & { id: string; company_id: string; email: string | null; is_locked: number; role: string }) | undefined;
  if (portal === 'client') {
    userRow = db
      .prepare(
        `SELECT u.*, wc.name AS worker_category_name FROM users u
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE u.company_id = ? AND u.role = 'client' AND u.deleted_at IS NULL AND u.is_locked = 0 LIMIT 1`
      )
      .get(company.id) as typeof userRow;
  } else if (portal === 'receptionist') {
    userRow = db
      .prepare(
        `SELECT u.*, wc.name AS worker_category_name FROM users u
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE u.company_id = ? AND u.role = 'receptionist' AND u.deleted_at IS NULL AND u.is_locked = 0 LIMIT 1`
      )
      .get(company.id) as typeof userRow;
  } else if (portal === 'designer') {
    userRow = db
      .prepare(
        `SELECT u.*, wc.name AS worker_category_name FROM users u
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE u.company_id = ? AND u.role = 'worker' AND u.worker_category_id = 'cat_designer'
         AND u.deleted_at IS NULL AND u.is_locked = 0 LIMIT 1`
      )
      .get(company.id) as typeof userRow;
  } else if (portal === 'photographer') {
    userRow = db
      .prepare(
        `SELECT u.*, wc.name AS worker_category_name FROM users u
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE u.company_id = ? AND u.role = 'worker' AND u.worker_category_id = 'cat_photographer'
         AND u.deleted_at IS NULL AND u.is_locked = 0 LIMIT 1`
      )
      .get(company.id) as typeof userRow;
  } else if (portal === 'agent') {
    userRow = db
      .prepare(
        `SELECT u.*, wc.name AS worker_category_name FROM users u
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE u.company_id = ? AND u.role = 'agent'
         AND u.deleted_at IS NULL AND u.is_locked = 0 LIMIT 1`
      )
      .get(company.id) as typeof userRow;
  } else if (portal === 'admin') {
    userRow = db
      .prepare(
        `SELECT u.*, wc.name AS worker_category_name FROM users u
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE u.company_id = ? AND u.role = 'manager' AND u.deleted_at IS NULL AND u.is_locked = 0 LIMIT 1`
      )
      .get(company.id) as typeof userRow;
  }

  if (!userRow) {
    res.status(404).json({ error: 'No active unlocked account found for this role.' });
    return;
  }

  ensureUserInDefaultGroup(userRow.id, company.id, userRow.role);

  if (userRow.role === 'client') {
    db.prepare(`
      INSERT INTO analytics_events (id, company_id, event_type, auth_method, user_id, created_at)
      VALUES (?, ?, 'client_login', 'quick_access', ?, ?)
    `).run(generateId('evt'), company.id, userRow.id, Date.now());
  }

  const token = createSessionForUser(userRow.id, company.id, req, true);
  setSessionCookie(res, req, token, true);
  logLoginActivity({
    companyId: company.id,
    userId: userRow.id,
    email: userRow.email,
    portal,
    authMethod: 'quick_access',
    success: true,
    req,
  });
  const { password_hash: _ph, ...safeUser } = userRow;
  const userOut = userRow.role === 'agent'
    ? { ...safeUser, agent_permissions: getAgentPermissions(userRow.id, company.id) }
    : safeUser;
  res.json({ token, user: userOut });
});

// Unified Sign Up (Production & Strict Login restrict public signup strictly to client accounts)
app.post('/api/auth/signup', (req, res) => {
  const { name, email, phone, password, portal } = req.body || {};
  const targetPortal = String(portal || 'client');
  if (!name || !email || !password || String(password).length < 6) {
    res.status(400).json({ error: 'Name, email, and password (min 6 characters) are required.' });
    return;
  }

  const company = db
    .prepare('SELECT id, strict_login_only FROM companies LIMIT 1')
    .get() as { id: string; strict_login_only: number };

  if ((company.strict_login_only === 1 || process.env.NODE_ENV === 'production') && targetPortal !== 'client') {
    res.status(403).json({
      error: 'Public registration is restricted to client accounts. Only Admin can provision staff accounts.',
    });
    return;
  }

  const cleanEmail = String(email).trim().toLowerCase();
  const existing = db
    .prepare('SELECT id FROM users WHERE company_id = ? AND lower(email) = ? AND deleted_at IS NULL')
    .get(company.id, cleanEmail);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  let role: 'client' | 'receptionist' | 'worker' | 'manager' = 'client';
  let workerCategoryId: string | null = null;
  let deskFocus: string | null = null;

  if (targetPortal === 'receptionist') {
    role = 'receptionist';
    deskFocus = 'both';
  } else if (targetPortal === 'designer') {
    role = 'worker';
    workerCategoryId = 'cat_designer';
  } else if (targetPortal === 'photographer') {
    role = 'worker';
    workerCategoryId = 'cat_photographer';
  } else if (targetPortal === 'admin') {
    role = 'manager';
    deskFocus = 'both';
  }

  const now = Date.now();
  const userId = generateId('usr');
  db.prepare(`
    INSERT INTO users (
      id, company_id, name, email, phone, password_hash, auth_provider, role,
      worker_category_id, desk_focus, is_available, theme_preference, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'password', ?, ?, ?, 1, ?, ?)
  `).run(
    userId,
    company.id,
    String(name).trim(),
    cleanEmail,
    phone ? String(phone).trim() : null,
    hashPassword(String(password)),
    role,
    workerCategoryId,
    deskFocus,
    role === 'client' ? 'light' : 'dark',
    now
  );

  ensureUserInDefaultGroup(userId, company.id, role);

  if (role === 'client') {
    db.prepare(`
      INSERT INTO analytics_events (id, company_id, event_type, auth_method, user_id, created_at)
      VALUES (?, ?, 'client_signup', 'password', ?, ?)
    `).run(generateId('evt'), company.id, userId, now);
  }

  const keepSignedIn = req.body?.keepSignedIn !== false;
  const token = createSessionForUser(userId, company.id, req, keepSignedIn);
  setSessionCookie(res, req, token, keepSignedIn);
  logLoginActivity({
    companyId: company.id,
    userId,
    email: cleanEmail,
    portal: targetPortal,
    authMethod: 'signup',
    success: true,
    req,
  });
  recordSecurityEventAndNotifyAdmin({
    companyId: company.id,
    actorId: userId,
    targetUserId: userId,
    eventType: 'account_created',
    title: `New ${role === 'client' ? 'Customer' : role} Registered: ${String(name).trim()}`,
    summary: `${String(name).trim()} (${cleanEmail}) registered as ${role}.`,
    req,
  });

  const createdUser = db
    .prepare(
      `SELECT u.id, u.company_id, u.name, u.email, u.phone, u.auth_provider, u.role,
              u.worker_category_id, wc.name AS worker_category_name, u.desk_focus, u.is_available, u.is_locked,
              u.avatar_url, u.preferred_language, u.theme_preference, u.notify_email, u.notify_sound, u.notify_job_updates
       FROM users u LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id WHERE u.id = ?`
    )
    .get(userId);

  res.json({ token, user: createdUser });
});

app.post('/api/auth/setup-manager', (req, res) => {
  const existingManager = db
    .prepare("SELECT id FROM users WHERE role = 'manager' AND deleted_at IS NULL LIMIT 1")
    .get();
  if (existingManager) {
    res.status(403).json({ error: 'System Manager has already been claimed.' });
    return;
  }

  const configuredPasscode = process.env.MANAGER_PASSCODE?.trim();
  const { name, email, password, passcode, includeStarterTeam, teamPassword } = req.body || {};

  if (configuredPasscode && passcode !== configuredPasscode) {
    res.status(403).json({ error: 'Invalid system manager passcode.' });
    return;
  }
  if (!name || !email || !password || String(password).length < 6) {
    res.status(400).json({ error: 'Name, valid email, and password (min 6 characters) are required.' });
    return;
  }

  const company = db.prepare('SELECT id FROM companies LIMIT 1').get() as { id: string };
  const now = Date.now();
  const managerId = generateId('usr');
  const cleanEmail = String(email).trim().toLowerCase();

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO users (
        id, company_id, name, email, password_hash, auth_provider, role, desk_focus, is_available, created_at
      ) VALUES (?, ?, ?, ?, ?, 'password', 'manager', 'both', 1, ?)
    `).run(managerId, company.id, String(name).trim(), cleanEmail, hashPassword(String(password)), now);

    if (includeStarterTeam) {
      const staffPass = String(teamPassword || password);
      if (staffPass.length < 6) {
        throw new Error('Starter team password must be at least 6 characters.');
      }
      const staffPassHash = hashPassword(staffPass);

      const starterStaff = [
        // 2 Receptionists (studio & design focus)
        { name: 'Aline Uwase (Studio Reception)', email: 'aline.reception@oneandonly.rw', role: 'receptionist', cat: null, focus: 'studio' },
        { name: 'Eric Mugisha (Design Reception)', email: 'eric.reception@oneandonly.rw', role: 'receptionist', cat: null, focus: 'design' },
        // 5 Graphic Designers
        { name: 'Clarisse Mukamana', email: 'clarisse.design@oneandonly.rw', role: 'worker', cat: 'cat_designer', focus: null },
        { name: 'Patrick Habimana', email: 'patrick.design@oneandonly.rw', role: 'worker', cat: 'cat_designer', focus: null },
        { name: 'Nadine Uwimana', email: 'nadine.design@oneandonly.rw', role: 'worker', cat: 'cat_designer', focus: null },
        { name: 'Jean Claude Ndayisaba', email: 'claude.design@oneandonly.rw', role: 'worker', cat: 'cat_designer', focus: null },
        { name: 'Sandrine Ingabire', email: 'sandrine.design@oneandonly.rw', role: 'worker', cat: 'cat_designer', focus: null },
        // 4 Photographers
        { name: 'Olivier Niyonshuti', email: 'olivier.photo@oneandonly.rw', role: 'worker', cat: 'cat_photographer', focus: null },
        { name: 'Diane Umutesi', email: 'diane.photo@oneandonly.rw', role: 'worker', cat: 'cat_photographer', focus: null },
        { name: 'Kevin Nshimiyimana', email: 'kevin.photo@oneandonly.rw', role: 'worker', cat: 'cat_photographer', focus: null },
        { name: 'Grace Mukeshimana', email: 'grace.photo@oneandonly.rw', role: 'worker', cat: 'cat_photographer', focus: null },
      ];

      const insertStaff = db.prepare(`
        INSERT INTO users (
          id, company_id, name, email, password_hash, auth_provider, role,
          worker_category_id, desk_focus, is_available, created_at
        ) VALUES (?, ?, ?, ?, ?, 'password', ?, ?, ?, 1, ?)
      `);
      for (const s of starterStaff) {
        insertStaff.run(
          generateId('usr'),
          company.id,
          s.name,
          s.email,
          staffPassHash,
          s.role,
          s.cat,
          s.focus,
          now
        );
      }
    }
  });

  try {
    tx();
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Setup failed.' });
    return;
  }

  const token = createSessionForUser(managerId, company.id, req, true);
  setSessionCookie(res, req, token, true);
  const managerUser = db
    .prepare(
      `SELECT u.id, u.company_id, u.name, u.email, u.phone, u.auth_provider, u.role,
              u.worker_category_id, wc.name AS worker_category_name, u.desk_focus, u.is_available, u.is_locked
       FROM users u LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id WHERE u.id = ?`
    )
    .get(managerId);

  res.json({ token, user: managerUser });
});

app.post('/api/auth/register', (req, res) => {
  const { name, email, phone, password } = req.body || {};
  if (!name || !email || !password || String(password).length < 6) {
    res.status(400).json({ error: 'Name, email, and password (min 6 characters) are required.' });
    return;
  }

  const company = db.prepare('SELECT id FROM companies LIMIT 1').get() as { id: string };
  const cleanEmail = String(email).trim().toLowerCase();

  const existing = db
    .prepare('SELECT id FROM users WHERE company_id = ? AND lower(email) = ? AND deleted_at IS NULL')
    .get(company.id, cleanEmail);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const now = Date.now();
  const userId = generateId('usr');
  db.prepare(`
    INSERT INTO users (
      id, company_id, name, email, phone, password_hash, auth_provider, role, theme_preference, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'password', 'client', 'light', ?)
  `).run(
    userId,
    company.id,
    String(name).trim(),
    cleanEmail,
    phone ? String(phone).trim() : null,
    hashPassword(String(password)),
    now
  );

  db.prepare(`
    INSERT INTO analytics_events (id, company_id, event_type, auth_method, user_id, created_at)
    VALUES (?, ?, 'client_signup', 'password', ?, ?)
  `).run(generateId('evt'), company.id, userId, now);

  const keepSignedIn = req.body?.keepSignedIn !== false;
  const token = createSessionForUser(userId, company.id, req, keepSignedIn);
  setSessionCookie(res, req, token, keepSignedIn);
  logLoginActivity({
    companyId: company.id,
    userId,
    email: cleanEmail,
    portal: 'client',
    authMethod: 'password_register',
    success: true,
    req,
  });
  recordSecurityEventAndNotifyAdmin({
    companyId: company.id,
    actorId: userId,
    targetUserId: userId,
    eventType: 'client_registered',
    title: `New Client Signed Up: ${String(name).trim()}`,
    summary: `${String(name).trim()} (${cleanEmail}) created a client account.`,
    req,
  });

  const user = db
    .prepare(
      `SELECT id, company_id, name, email, phone, auth_provider, role, worker_category_id, desk_focus, is_available, is_locked,
              avatar_url, preferred_language, theme_preference, notify_email, notify_sound, notify_job_updates
       FROM users WHERE id = ?`
    )
    .get(userId);

  res.json({ token, user });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password, expectedPortal } = req.body || {};
  if (!email || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const cleanEmail = String(email).trim().toLowerCase();
  const companyFallback = db.prepare('SELECT id FROM companies LIMIT 1').get() as { id: string } | undefined;
  const row = db
    .prepare(
      `SELECT u.*, wc.name AS worker_category_name
       FROM users u
       LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
       WHERE lower(u.email) = ? AND u.deleted_at IS NULL LIMIT 1`
    )
    .get(cleanEmail) as
    | (Record<string, unknown> & {
        id: string;
        name: string;
        company_id: string;
        password_hash: string | null;
        is_locked: number;
        failed_login_count: number;
        role: string;
        worker_category_id: string | null;
        worker_category_name: string | null;
      })
    | undefined;

  if (!row || !verifyPassword(String(password), row.password_hash)) {
    const cid = row?.company_id || companyFallback?.id || 'comp_imanzi_rw';
    logLoginActivity({
      companyId: cid,
      userId: row?.id || null,
      email: cleanEmail,
      portal: expectedPortal || row?.role || 'unknown',
      authMethod: 'password',
      success: false,
      failureReason: row ? 'Incorrect password' : 'Unknown email',
      req,
    });
    if (row) {
      const nextFail = Number(row.failed_login_count || 0) + 1;
      db.prepare('UPDATE users SET failed_login_count = ?, last_failed_login_at = ? WHERE id = ?').run(
        nextFail,
        Date.now(),
        row.id
      );
      if (nextFail >= 3) {
        recordSecurityEventAndNotifyAdmin({
          companyId: cid,
          targetUserId: row.id,
          eventType: 'suspicious_failed_logins',
          title: `Multiple Failed Logins: ${row.name}`,
          summary: `${nextFail} failed password attempts on ${cleanEmail} (${row.role}).`,
          req,
        });
      }
    }
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  if (row.is_locked === 1) {
    logLoginActivity({
      companyId: row.company_id,
      userId: row.id,
      email: cleanEmail,
      portal: expectedPortal || row.role,
      authMethod: 'password',
      success: false,
      failureReason: 'Account locked',
      req,
    });
    recordSecurityEventAndNotifyAdmin({
      companyId: row.company_id,
      targetUserId: row.id,
      eventType: 'locked_account_login_attempt',
      title: `Locked Account Login Attempt: ${row.name}`,
      summary: `Someone attempted to sign in to locked account ${cleanEmail}.`,
      req,
    });
    res.status(403).json({ error: 'This account has been locked by the System Manager.' });
    return;
  }

  if (expectedPortal) {
    if (expectedPortal === 'client' && row.role !== 'client') {
      res.status(403).json({
        error:
          row.role === 'manager'
            ? 'This is an Admin account. Switch to the Admin login tab.'
            : 'This is a Staff account. Switch to Staff Login.',
      });
      return;
    }
    if (expectedPortal === 'admin' && row.role !== 'manager') {
      res.status(403).json({ error: 'Only System Manager (Admin) accounts can sign in here.' });
      return;
    }
    if (expectedPortal === 'receptionist' && row.role !== 'receptionist') {
      res.status(403).json({ error: 'This account is not a Receptionist account. Choose the matching login tab.' });
      return;
    }
    if (expectedPortal === 'agent' && row.role !== 'agent') {
      res.status(403).json({ error: 'This account is not an Agent account. Select the matching login option.' });
      return;
    }
    if (expectedPortal === 'designer') {
      const isPhotographerOnly =
        row.role === 'worker' &&
        (row.worker_category_id === 'cat_photographer' ||
          (row.worker_category_name || '').toLowerCase().includes('photo'));
      if (row.role !== 'worker' || isPhotographerOnly) {
        res.status(403).json({ error: 'This account is not a Graphic Designer account. Select the matching login option.' });
        return;
      }
    }
    if (expectedPortal === 'photographer') {
      const isDesignerOnly =
        row.role === 'worker' &&
        (row.worker_category_id === 'cat_designer' ||
          (row.worker_category_name || '').toLowerCase().includes('design'));
      if (row.role !== 'worker' || isDesignerOnly) {
        res.status(403).json({ error: 'This account is not a Photographer account. Select the matching login option.' });
        return;
      }
    }
  }

  if (row.role === 'client') {
    db.prepare(`
      INSERT INTO analytics_events (id, company_id, event_type, auth_method, user_id, created_at)
      VALUES (?, ?, 'client_login', 'password', ?, ?)
    `).run(generateId('evt'), row.company_id, row.id, Date.now());
  }

  ensureUserInDefaultGroup(row.id, row.company_id, row.role);
  const keepSignedIn = req.body?.keepSignedIn !== false;
  const token = createSessionForUser(row.id, row.company_id, req, keepSignedIn);
  setSessionCookie(res, req, token, keepSignedIn);
  logLoginActivity({
    companyId: row.company_id,
    userId: row.id,
    email: cleanEmail,
    portal: expectedPortal || row.role,
    authMethod: 'password',
    success: true,
    req,
  });

  const { password_hash: _ph, ...safeUser } = row;
  const userOut = row.role === 'agent'
    ? { ...safeUser, agent_permissions: getAgentPermissions(row.id, row.company_id) }
    : safeUser;
  res.json({ token, user: userOut });
});

app.post('/api/auth/google', async (req, res) => {
  const { idToken } = req.body || {};
  if (!idToken || typeof idToken !== 'string') {
    res.status(400).json({ error: 'Missing Google ID token.' });
    return;
  }

  try {
    const decoded = await verifyGoogleIdToken(idToken);
    const email = decoded.email?.toLowerCase();
    if (!email) {
      res.status(400).json({ error: 'Google account has no verified email.' });
      return;
    }

    const company = db.prepare('SELECT id FROM companies LIMIT 1').get() as { id: string };
    const now = Date.now();

    let user = db
      .prepare(
        `SELECT u.*, wc.name AS worker_category_name
         FROM users u
         LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
         WHERE u.company_id = ? AND (u.firebase_uid = ? OR lower(u.email) = ?) AND u.deleted_at IS NULL LIMIT 1`
      )
      .get(company.id, decoded.uid, email) as (Record<string, unknown> & { id: string; company_id: string; is_locked: number; role: string }) | undefined;

    if (!user) {
      const userId = generateId('usr');
      const displayName = decoded.name || email.split('@')[0];
      db.prepare(`
        INSERT INTO users (
          id, company_id, name, email, auth_provider, firebase_uid, role, theme_preference, created_at
        ) VALUES (?, ?, ?, ?, 'google', ?, 'client', 'light', ?)
      `).run(userId, company.id, displayName, email, decoded.uid, now);

      db.prepare(`
        INSERT INTO analytics_events (id, company_id, event_type, auth_method, user_id, created_at)
        VALUES (?, ?, 'client_signup', 'google', ?, ?)
      `).run(generateId('evt'), company.id, userId, now);

      recordSecurityEventAndNotifyAdmin({
        companyId: company.id,
        actorId: userId,
        targetUserId: userId,
        eventType: 'client_google_signup',
        title: `New Google Client: ${displayName}`,
        summary: `${displayName} (${email}) signed up with Google.`,
        req,
      });

      user = db
        .prepare(
          `SELECT u.*, wc.name AS worker_category_name
           FROM users u
           LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
           WHERE u.id = ?`
        )
        .get(userId) as Record<string, unknown> & { id: string; company_id: string; is_locked: number; role: string };
    } else {
      if (user.is_locked === 1) {
        logLoginActivity({
          companyId: company.id,
          userId: user.id,
          email,
          portal: user.role,
          authMethod: 'google',
          success: false,
          failureReason: 'Account locked',
          req,
        });
        res.status(403).json({ error: 'This account has been locked by the System Manager.' });
        return;
      }
      db.prepare(`
        INSERT INTO analytics_events (id, company_id, event_type, auth_method, user_id, created_at)
        VALUES (?, ?, 'client_login', 'google', ?, ?)
      `).run(generateId('evt'), company.id, user.id, now);
    }

    ensureUserInDefaultGroup(user.id, user.company_id, user.role);
    const keepSignedIn = req.body?.keepSignedIn !== false;
    const token = createSessionForUser(user.id, user.company_id, req, keepSignedIn);
    setSessionCookie(res, req, token, keepSignedIn);
    logLoginActivity({
      companyId: user.company_id,
      userId: user.id,
      email,
      portal: user.role,
      authMethod: 'google',
      success: true,
      req,
    });

    const { password_hash: _ph, ...safeUser } = user;
    const userOut = user.role === 'agent'
      ? { ...safeUser, agent_permissions: getAgentPermissions(user.id, user.company_id) }
      : safeUser;
    res.json({ token, user: userOut });
  } catch (err) {
    res.status(401).json({ error: err instanceof Error ? err.message : 'Google Sign-In verification failed.' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  const token = extractBearerToken(req);
  if (token) revokeToken(token);
  clearSessionCookie(res, req);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const companyRow = db
    .prepare(
      `SELECT id, name, slug, tagline_en, tagline_rw, location, momo_pay_code, airtel_pay_code, fallback_phone,
              edit_window_minutes, ai_enabled, design_cover_url, cinema_cover_url, strict_login_only, website_config_json
       FROM companies WHERE id = ?`
    )
    .get(user.company_id) as Record<string, unknown> | undefined;
  let website_config = null;
  try {
    website_config = companyRow?.website_config_json ? JSON.parse(String(companyRow.website_config_json)) : null;
  } catch {
    website_config = null;
  }
  const company = companyRow ? { ...companyRow, website_config } : null;
  res.json({ token: extractBearerToken(req), user, company });
});

// ============================================================================
// WORKERS, CATEGORIES & WALK-IN CLIENTS
// ============================================================================

app.get('/api/workers', requireAuth, requireRoles('receptionist', 'worker', 'manager', 'agent'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const rows = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.phone, u.avatar_url, u.role, u.worker_category_id,
              wc.name AS worker_category_name, wc.job_card_template, u.desk_focus, u.is_available, u.is_locked,
              u.last_seen_at,
              (SELECT COUNT(*) FROM job_cards j
               WHERE j.assigned_worker_id = u.id
                 AND j.status NOT IN ('Approved', 'Finished', 'Printed', 'Delivered', 'Rejected')) AS active_jobs_count
       FROM users u
       LEFT JOIN worker_categories wc ON wc.id = u.worker_category_id
       WHERE u.company_id = ? AND u.role IN ('receptionist', 'worker', 'manager', 'agent') AND u.deleted_at IS NULL
       ORDER BY u.role ASC, u.name ASC`
    )
    .all(user.company_id) as Array<Record<string, unknown> & { id: string }>;

  const workers = rows.map((w) => ({
    ...w,
    is_online: isUserOnline(user.company_id, w.id),
  }));

  const categories = db
    .prepare('SELECT id, name, job_card_template FROM worker_categories WHERE company_id = ? ORDER BY created_at ASC')
    .all(user.company_id);

  res.json({ workers, categories });
});

app.get('/api/clients', requireAuth, requireStaffOrPermission(['receptionist', 'manager'], 'customer_management', 'view'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const clientsList = db
    .prepare(
      `SELECT id, name, email, phone, avatar_url, auth_provider, created_at
       FROM users
       WHERE company_id = ? AND role = 'client' AND deleted_at IS NULL AND is_locked = 0
       ORDER BY name ASC`
    )
    .all(user.company_id);
  res.json({ clients: clientsList });
});

app.post('/api/workers/availability', requireAuth, requireRoles('worker', 'receptionist', 'manager', 'agent'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const nextAvail = req.body?.isAvailable ? 1 : 0;
  db.prepare('UPDATE users SET is_available = ? WHERE id = ?').run(nextAvail, user.id);
  broadcastToStaff(user.company_id, 'worker:availability', () => ({
    userId: user.id,
    isAvailable: nextAvail === 1,
  }));
  res.json({ isAvailable: nextAvail === 1 });
});

app.post('/api/clients/walkin', requireAuth, requireStaffOrPermission(['receptionist', 'manager'], 'customer_management', 'create'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const { name, phone, itemId, notes } = req.body || {};
  if (!name || String(name).trim().length < 2) {
    res.status(400).json({ error: 'Walk-in client name is required.' });
    return;
  }

  const now = Date.now();
  const clientId = generateId('usr');
  const chatId = generateId('cht');
  const item = itemId
    ? (db.prepare('SELECT id, title_en FROM catalog_items WHERE id = ? AND company_id = ?').get(itemId, user.company_id) as
        | { id: string; title_en: string }
        | undefined)
    : undefined;

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO users (id, company_id, name, phone, auth_provider, role, created_at)
      VALUES (?, ?, ?, ?, 'walkin', 'client', ?)
    `).run(clientId, user.company_id, String(name).trim(), phone ? String(phone).trim() : null, now);

    db.prepare(`
      INSERT INTO chats (
        id, company_id, chat_type, title, client_id, catalog_item_id, is_walkin,
        first_client_message_at, first_reception_reply_at, last_message_at, created_at
      ) VALUES (?, ?, 'client_reception', ?, ?, ?, 1, ?, ?, ?, ?)
    `).run(
      chatId,
      user.company_id,
      `Walk-In: ${String(name).trim()}${item ? ` — ${item.title_en}` : ''}`,
      clientId,
      item?.id || null,
      now,
      now,
      now,
      now
    );

    db.prepare(`
      INSERT INTO messages (
        id, company_id, chat_id, sender_id, sender_name, sender_role, message_type, body, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'system_notice', ?, ?)
    `).run(
      generateId('msg'),
      user.company_id,
      chatId,
      user.id,
      user.name,
      user.role,
      `Walk-in client registered by ${user.name}${notes ? `: ${String(notes).trim()}` : '.'}`,
      now
    );
  });

  tx();
  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  const recAndManagerIds = (
    db
      .prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist', 'manager') AND deleted_at IS NULL")
      .all(user.company_id) as { id: string }[]
  ).map((r) => r.id);
  broadcastToUsers(user.company_id, recAndManagerIds, 'chat:created', { chat });
  res.json({ client: { id: clientId, name: String(name).trim(), phone: phone || null }, chat });
});

// ============================================================================
// REAL-TIME CHATS & MESSAGES (Strict Role & Participant Isolation)
// ============================================================================

app.get('/api/chats', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const includeArchived = user.role === 'manager' && req.query.includeArchived === '1';

  if (user.role === 'client') {
    const chats = db
      .prepare(
        `SELECT c.*, ci.title_en AS item_title_en, ci.title_rw AS item_title_rw, ci.image_url AS item_image_url,
                (SELECT COUNT(*) FROM messages m
                 WHERE m.chat_id = c.id AND m.deleted_at IS NULL AND (m.sender_id IS NULL OR m.sender_id != ?) AND m.read_at IS NULL) AS unread_count,
                (SELECT m.body FROM messages m WHERE m.chat_id = c.id AND m.deleted_at IS NULL ORDER BY m.created_at DESC LIMIT 1) AS last_message_preview
         FROM chats c
         LEFT JOIN catalog_items ci ON ci.id = c.catalog_item_id
         WHERE c.company_id = ? AND c.chat_type = 'client_reception' AND c.client_id = ? AND COALESCE(c.is_archived, 0) = 0
         ORDER BY c.last_message_at DESC`
      )
      .all(user.id, user.company_id, user.id);
    res.json({ chats });
    return;
  }

  if (user.role === 'worker') {
    const chats = db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM chat_participants cp WHERE cp.chat_id = c.id) AS participant_count,
                (SELECT COUNT(*) FROM messages m
                 WHERE m.chat_id = c.id AND m.deleted_at IS NULL AND (m.sender_id IS NULL OR m.sender_id != ?)
                   AND m.read_at IS NULL
                   AND NOT EXISTS (
                     SELECT 1 FROM message_read_receipts mrr WHERE mrr.message_id = m.id AND mrr.user_id = ? AND mrr.read_at IS NOT NULL
                   )) AS unread_count,
                (SELECT m.body FROM messages m WHERE m.chat_id = c.id AND m.deleted_at IS NULL ORDER BY m.created_at DESC LIMIT 1) AS last_message_preview
         FROM chats c
         WHERE c.company_id = ?
           AND c.chat_type = 'workmate'
           AND COALESCE(c.is_archived, 0) = 0
           AND (
             c.is_default_group = 1
             OR c.id = 'chat_workmate_general'
             OR EXISTS (
               SELECT 1 FROM chat_participants cp WHERE cp.chat_id = c.id AND cp.user_id = ?
             )
           )
           AND NOT EXISTS (
             SELECT 1 FROM job_cards j
             WHERE (j.id = c.job_card_id OR j.workmate_chat_id = c.id)
               AND j.assigned_worker_id IS NOT NULL
               AND j.assigned_worker_id != ?
           )
         ORDER BY COALESCE(c.is_default_group, 0) DESC, c.last_message_at DESC`
      )
      .all(user.id, user.id, user.company_id, user.id, user.id);
    res.json({ chats });
    return;
  }

  if (user.role === 'agent') {
    const canViewCustomers = hasAgentPermission(user, 'customer_management', 'view');
    const canViewJobs = hasAgentPermission(user, 'job_card_management', 'view');
    const chats = db
      .prepare(
        `SELECT c.*, u.name AS client_name, u.phone AS client_phone, u.email AS client_email, u.avatar_url AS client_avatar_url,
                ci.title_en AS item_title_en, ci.title_rw AS item_title_rw, ci.image_url AS item_image_url,
                (SELECT COUNT(*) FROM chat_participants cp WHERE cp.chat_id = c.id) AS participant_count,
                (SELECT COUNT(*) FROM messages m
                 WHERE m.chat_id = c.id AND m.deleted_at IS NULL AND (m.sender_id IS NULL OR m.sender_id != ?)
                   AND m.read_at IS NULL
                   AND NOT EXISTS (
                     SELECT 1 FROM message_read_receipts mrr WHERE mrr.message_id = m.id AND mrr.user_id = ? AND mrr.read_at IS NOT NULL
                   )) AS unread_count,
                (SELECT m.body FROM messages m WHERE m.chat_id = c.id AND m.deleted_at IS NULL ORDER BY m.created_at DESC LIMIT 1) AS last_message_preview
         FROM chats c
         LEFT JOIN users u ON u.id = c.client_id
         LEFT JOIN catalog_items ci ON ci.id = c.catalog_item_id
         WHERE c.company_id = ? AND COALESCE(c.is_archived, 0) = 0
           AND (
             (c.chat_type = 'client_reception' AND ? = 1)
             OR (c.chat_type = 'workmate' AND (
               c.is_default_group = 1
               OR c.id = 'chat_workmate_general'
               OR (c.is_private_job = 1 AND ? = 1)
               OR EXISTS (SELECT 1 FROM chat_participants cp WHERE cp.chat_id = c.id AND cp.user_id = ?)
             ))
           )
         ORDER BY COALESCE(c.is_default_group, 0) DESC, c.last_message_at DESC`
      )
      .all(user.id, user.id, user.company_id, canViewCustomers ? 1 : 0, canViewJobs ? 1 : 0, user.id);
    res.json({ chats });
    return;
  }

  // Receptionists and Manager
  const chats = db
    .prepare(
      `SELECT c.*, u.name AS client_name, u.phone AS client_phone, u.email AS client_email, u.avatar_url AS client_avatar_url,
              ci.title_en AS item_title_en, ci.title_rw AS item_title_rw, ci.image_url AS item_image_url,
              (SELECT COUNT(*) FROM chat_participants cp WHERE cp.chat_id = c.id) AS participant_count,
              (SELECT COUNT(*) FROM messages m
               WHERE m.chat_id = c.id AND m.deleted_at IS NULL AND (m.sender_id IS NULL OR m.sender_id != ?)
                 AND m.read_at IS NULL
                 AND NOT EXISTS (
                   SELECT 1 FROM message_read_receipts mrr WHERE mrr.message_id = m.id AND mrr.user_id = ? AND mrr.read_at IS NOT NULL
                 )) AS unread_count,
              (SELECT m.body FROM messages m WHERE m.chat_id = c.id AND m.deleted_at IS NULL ORDER BY m.created_at DESC LIMIT 1) AS last_message_preview
       FROM chats c
       LEFT JOIN users u ON u.id = c.client_id
       LEFT JOIN catalog_items ci ON ci.id = c.catalog_item_id
       WHERE c.company_id = ? AND (? = 1 OR COALESCE(c.is_archived, 0) = 0)
       ORDER BY COALESCE(c.is_default_group, 0) DESC, c.last_message_at DESC`
    )
    .all(user.id, user.id, user.company_id, includeArchived ? 1 : 0);
  res.json({ chats });
});

// Client clicks Order / Book on a catalog item -> opens Reception chat
app.post('/api/chats/order', requireAuth, requireRoles('client'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const { itemId, lang } = req.body || {};

  const item = db
    .prepare('SELECT * FROM catalog_items WHERE id = ? AND company_id = ?')
    .get(itemId, user.company_id) as Record<string, unknown> | undefined;

  if (!item) {
    res.status(404).json({ error: 'Selected product or service not found.' });
    return;
  }

  const priorChatsCount = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM chats WHERE company_id = ? AND client_id = ? AND chat_type = 'client_reception'`
    )
    .get(user.company_id, user.id) as { cnt: number };

  const isFirstTimeClient = priorChatsCount.cnt === 0;
  const now = Date.now();
  const isRw = lang === 'rw';
  const itemTitle = isRw ? String(item.title_rw) : String(item.title_en);
  const itemDesc = isRw ? String(item.description_rw) : String(item.description_en);
  const turnaround = isRw ? String(item.turnaround_rw) : String(item.turnaround_en);

  // Reuse existing active client_reception chat or create a dedicated inquiry chat
  let chat = db
    .prepare(
      `SELECT * FROM chats WHERE company_id = ? AND client_id = ? AND chat_type = 'client_reception'
       ORDER BY last_message_at DESC LIMIT 1`
    )
    .get(user.company_id, user.id) as Record<string, unknown> | undefined;

  let chatId: string;
  const tx = db.transaction(() => {
    if (!chat) {
      chatId = generateId('cht');
      db.prepare(`
        INSERT INTO chats (
          id, company_id, chat_type, title, client_id, catalog_item_id,
          first_client_message_at, last_message_at, created_at
        ) VALUES (?, ?, 'client_reception', ?, ?, ?, ?, ?, ?)
      `).run(chatId, user.company_id, `${user.name} — ${itemTitle}`, user.id, item.id, now, now, now);
    } else {
      chatId = String(chat.id);
      db.prepare('UPDATE chats SET catalog_item_id = ?, last_message_at = ? WHERE id = ?').run(item.id, now + 2, chatId);
    }

    // 1. Client item selection message
    const clientMsgId = generateId('msg');
    db.prepare(`
      INSERT INTO messages (
        id, company_id, chat_id, sender_id, sender_name, sender_role, message_type, body, delivered_at, created_at
      ) VALUES (?, ?, ?, ?, ?, 'client', 'text', ?, ?, ?)
    `).run(
      clientMsgId,
      user.company_id,
      chatId,
      user.id,
      user.name,
      isRw
        ? `Nifuza gusaba serivisi: ${itemTitle}`
        : `Hello, I would like to order / book: ${itemTitle}`,
      now,
      now
    );

    // 2. First-time client gets a default welcome message + reply about that item.
    //    Existing clients get ONLY the information about the item.
    if (isFirstTimeClient) {
      db.prepare(`
        INSERT INTO messages (
          id, company_id, chat_id, sender_id, sender_name, sender_role, message_type, body, delivered_at, created_at
        ) VALUES (?, ?, ?, NULL, 'Reception Desk', 'receptionist', 'system_notice', ?, ?, ?)
      `).run(
        generateId('msg'),
        user.company_id,
        chatId,
        isRw
          ? 'Murakaza neza kuri ONE AND ONLY DESIGNERS GROUP LTD! Ibiciro byacu birumvikanwaho muri iki kiganiro hamwe na kode yo kwishyura.'
          : 'Welcome to ONE AND ONLY DESIGNERS GROUP LTD! Our reception team negotiates prices and delivery terms directly with you here and shares our local payment code.',
        now + 1,
        now + 1
      );
    }

    db.prepare(`
      INSERT INTO messages (
        id, company_id, chat_id, sender_id, sender_name, sender_role, message_type, body, delivered_at, created_at
      ) VALUES (?, ?, ?, NULL, 'Reception Desk', 'receptionist', 'system_notice', ?, ?, ?)
    `).run(
      generateId('msg'),
      user.company_id,
      chatId,
      isRw
        ? `Amakuru kuri "${itemTitle}": ${itemDesc} Igihe bisaba: ${turnaround}. Nyamuneka twandikire ingano, umubare cyangwa itariki wifuza.`
        : `About "${itemTitle}": ${itemDesc} Typical turnaround: ${turnaround}. Please reply with your size, quantity, or preferred date so reception can quote you.`,
      now + 2,
      now + 2
    );

    // Notify receptionists
    const receptionists = db
      .prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist', 'manager') AND deleted_at IS NULL")
      .all(user.company_id) as { id: string }[];
    const insertNotif = db.prepare(`
      INSERT INTO notifications (id, company_id, user_id, kind, title, body, link_chat_id, created_at)
      VALUES (?, ?, ?, 'new_order_chat', ?, ?, ?, ?)
    `);
    for (const r of receptionists) {
      insertNotif.run(
        generateId('ntf'),
        user.company_id,
        r.id,
        isFirstTimeClient ? `New Client: ${user.name}` : `New Order Inquiry: ${user.name}`,
        `Selected "${itemTitle}"`,
        chatId,
        now
      );
    }
  });

  tx();

  const updatedChat = db
    .prepare(
      `SELECT c.*, ci.title_en AS item_title_en, ci.title_rw AS item_title_rw, ci.image_url AS item_image_url
       FROM chats c LEFT JOIN catalog_items ci ON ci.id = c.catalog_item_id WHERE c.id = ?`
    )
    .get(chatId!);

  const messages = db
    .prepare('SELECT * FROM messages WHERE chat_id = ? AND deleted_at IS NULL ORDER BY created_at ASC')
    .all(chatId!);

  const receptionAndManagerIds = (
    db
      .prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist', 'manager') AND deleted_at IS NULL")
      .all(user.company_id) as { id: string }[]
  ).map((r) => r.id);
  broadcastToUsers(user.company_id, [...receptionAndManagerIds, user.id], 'chat:created', { chat: updatedChat });
  broadcastToUsers(user.company_id, receptionAndManagerIds, 'notification:new', {
    title: isFirstTimeClient ? `New Client: ${user.name}` : `New Order Inquiry: ${user.name}`,
  });

  for (const m of messages.slice(-3)) {
    broadcastChatEvent(user.company_id, chatId!, 'message:new', { message: m });
  }

  res.json({ chat: updatedChat, isFirstTimeClient });
});

// Create or fetch a workmate chat channel (explicit participant membership & 1:1 deduplication enforced)
app.post('/api/chats/workmate', requireAuth, requireRoles('receptionist', 'worker', 'manager', 'agent'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const { title, targetUserId } = req.body || {};
  const cleanTitle = typeof title === 'string' ? title.trim() : '';

  if (targetUserId && !cleanTitle) {
    const peer = db
      .prepare("SELECT id, name FROM users WHERE id = ? AND company_id = ? AND role != 'client' AND deleted_at IS NULL AND is_locked = 0")
      .get(targetUserId, user.company_id) as { id: string; name: string } | undefined;
    if (!peer) {
      res.status(404).json({ error: 'Selected colleague not found or inactive.' });
      return;
    }

    const existing = db
      .prepare(
        `SELECT c.*
         FROM chats c
         JOIN chat_participants cp1 ON cp1.chat_id = c.id AND cp1.user_id = ?
         JOIN chat_participants cp2 ON cp2.chat_id = c.id AND cp2.user_id = ?
         WHERE c.company_id = ?
           AND c.chat_type = 'workmate'
           AND COALESCE(c.is_archived, 0) = 0
           AND COALESCE(c.is_private_job, 0) = 0
           AND COALESCE(c.is_default_group, 0) = 0
           AND c.id != 'chat_workmate_general'
           AND NOT EXISTS (
             SELECT 1 FROM chat_participants cp3
             JOIN users u3 ON u3.id = cp3.user_id
             WHERE cp3.chat_id = c.id
               AND u3.role != 'manager'
               AND u3.id NOT IN (?, ?)
           )
         ORDER BY c.last_message_at DESC
         LIMIT 1`
      )
      .get(user.id, peer.id, user.company_id, user.id, peer.id);

    if (existing) {
      res.json({ chat: existing, reused: true });
      return;
    }
  }

  const now = Date.now();
  const chatId = generateId('cht');
  let finalTitle = cleanTitle || 'Workmate Thread';

  const participantIds = new Set<string>([user.id]);

  // Managers retain supervisory visibility; only add other receptionists when creating a custom multi-staff thread
  const supervisors = db
    .prepare(
      targetUserId && !cleanTitle
        ? "SELECT id FROM users WHERE company_id = ? AND role = 'manager' AND deleted_at IS NULL"
        : "SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist', 'manager') AND deleted_at IS NULL"
    )
    .all(user.company_id) as { id: string }[];
  for (const sup of supervisors) {
    participantIds.add(sup.id);
  }

  if (targetUserId) {
    const peer = db
      .prepare("SELECT id, name FROM users WHERE id = ? AND company_id = ? AND role != 'client' AND deleted_at IS NULL")
      .get(targetUserId, user.company_id) as { id: string; name: string } | undefined;
    if (peer) {
      participantIds.add(peer.id);
      if (!cleanTitle) {
        finalTitle = `${user.name.split(' ')[0]} & ${peer.name.split(' ')[0]}`;
      }
    }
  }

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO chats (id, company_id, chat_type, title, is_private_job, last_message_at, created_at)
      VALUES (?, ?, 'workmate', ?, 0, ?, ?)
    `).run(chatId, user.company_id, finalTitle, now, now);

    const addParticipant = db.prepare(
      'INSERT OR IGNORE INTO chat_participants (chat_id, user_id, joined_at) VALUES (?, ?, ?)'
    );
    for (const pid of participantIds) {
      addParticipant.run(chatId, pid, now);
    }
  });
  tx();

  const chat = db.prepare('SELECT * FROM chats WHERE id = ?').get(chatId);
  broadcastToUsers(user.company_id, Array.from(participantIds), 'chat:created', { chat });
  res.json({ chat });
});

function loadEnrichedMessages(
  chatId: string,
  user: { role: string }
): Array<Record<string, unknown> & { attachments: unknown[]; jobCard: Record<string, unknown> | null }> {
  const rows = db
    .prepare('SELECT * FROM messages WHERE chat_id = ? AND deleted_at IS NULL ORDER BY created_at ASC')
    .all(chatId) as Record<string, unknown>[];

  const getAtt = db.prepare(
    'SELECT id, original_name, mime_type, size_bytes, attachment_kind, download_token, expires_at FROM attachments WHERE id = ?'
  );
  const getJob = db.prepare(
    `SELECT j.*, w.name AS assigned_worker_name, wc.name AS assigned_worker_category
     FROM job_cards j
     LEFT JOIN users w ON w.id = j.assigned_worker_id
     LEFT JOIN worker_categories wc ON wc.id = w.worker_category_id
     WHERE j.id = ?`
  );
  const getReceiptCounts = db.prepare(
    `SELECT COUNT(*) AS total_read FROM message_read_receipts WHERE message_id = ? AND read_at IS NOT NULL AND user_id != COALESCE(?, '')`
  );
  const partCountRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM chat_participants cp JOIN users u ON u.id = cp.user_id
       WHERE cp.chat_id = ? AND u.deleted_at IS NULL`
    )
    .get(chatId) as { cnt: number };

  return rows.map((row) => {
    const attIds: string[] = JSON.parse(String(row.attachment_ids_json || '[]'));
    const attachments = attIds.map((id) => getAtt.get(id)).filter(Boolean);
    let jobCard: Record<string, unknown> | null = null;
    if (row.job_card_id) {
      const rawJob = getJob.get(row.job_card_id) as Record<string, unknown> | undefined;
      if (rawJob) {
        const compAttIds: string[] = JSON.parse(String(rawJob.completion_attachment_ids_json || '[]'));
        const completion_attachments = compAttIds.map((id) => getAtt.get(id)).filter(Boolean);
        jobCard = sanitizeJobCardForUser({ ...rawJob, completion_attachments }, user as never);
      }
    }
    let receipt_summary: { total_recipients: number; read_count: number; delivered_count: number } | undefined;
    if (user.role !== 'client' && partCountRow.cnt > 1) {
      const rc = getReceiptCounts.get(row.id, row.sender_id || '') as { total_read: number };
      const totalRec = Math.max(0, partCountRow.cnt - (row.sender_id ? 1 : 0));
      receipt_summary = {
        total_recipients: totalRec,
        read_count: rc.total_read,
        delivered_count: totalRec,
      };
    }
    return { ...row, attachments, jobCard, receipt_summary };
  });
}

app.get('/api/chats/:chatId/messages', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const chat = db.prepare('SELECT * FROM chats WHERE id = ? AND company_id = ?').get(req.params.chatId, user.company_id) as
    | { id: string; chat_type: string; client_id: string | null }
    | undefined;

  if (!chat) {
    res.status(404).json({ error: 'Chat not found.' });
    return;
  }
  if (!canUserAccessChat(user, chat.id)) {
    res.status(403).json({ error: 'Access denied to this conversation.' });
    return;
  }

  const messages = loadEnrichedMessages(chat.id, user);
  res.json({ messages });
});

app.post('/api/chats/:chatId/messages', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const chat = db.prepare('SELECT * FROM chats WHERE id = ? AND company_id = ?').get(req.params.chatId, user.company_id) as
    | {
        id: string;
        chat_type: string;
        client_id: string | null;
        job_card_id: string | null;
        is_private_job: number | null;
        is_archived: number | null;
        allow_worker_posts: number | null;
        first_client_message_at: number | null;
        first_reception_reply_at: number | null;
      }
    | undefined;

  if (!chat) {
    res.status(404).json({ error: 'Chat not found.' });
    return;
  }
  if (!canUserAccessChat(user, chat.id)) {
    res.status(403).json({ error: 'Access denied to post in this conversation.' });
    return;
  }
  if (chat.is_archived === 1) {
    res.status(403).json({ error: 'This group chat has been archived by the Manager and is read-only.' });
    return;
  }
  if (user.role === 'worker' && chat.allow_worker_posts === 0) {
    res.status(403).json({ error: 'Only Admin/Reception can post in this announcement group.' });
    return;
  }

  const { body, messageType, attachmentIds, audioDurationSec } = req.body || {};
  const cleanBody = typeof body === 'string' ? body.trim() : '';
  const attIds: string[] = Array.isArray(attachmentIds) ? attachmentIds.slice(0, 100).map(String) : [];
  const cleanDuration =
    typeof audioDurationSec === 'number' && !isNaN(audioDurationSec) && audioDurationSec >= 0
      ? Math.round(audioDurationSec * 10) / 10
      : null;

  if (!cleanBody && attIds.length === 0) {
    res.status(400).json({ error: 'Message text or at least one attachment is required.' });
    return;
  }

  const allowedTypes = [
    'text',
    'link',
    'attachment_batch',
    'voice_note',
    'design_proof',
    'payment_proof',
    'final_delivery',
  ];
  let resolvedType = allowedTypes.includes(messageType) ? messageType : 'text';
  if (resolvedType === 'text' && /https?:\/\/\S+/i.test(cleanBody)) {
    resolvedType = 'link';
  }
  if (resolvedType === 'text' && attIds.length > 0) {
    resolvedType = 'attachment_batch';
  }

  // Only authorized receptionists (or agents with studio_management.deliver) can send final_delivery links to clients
  const canSendFinalDelivery =
    user.role === 'receptionist' ||
    (user.role === 'agent' && hasAgentPermission(user, 'studio_management', 'deliver'));
  if (resolvedType === 'final_delivery' && !canSendFinalDelivery) {
    res.status(403).json({ error: 'Only authorized receptionists can send final customer delivery links.' });
    return;
  }

  const now = Date.now();
  const msgId = generateId('msg');
  const notifyUserIds: string[] = [];

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO messages (
        id, company_id, chat_id, sender_id, sender_name, sender_role,
        message_type, body, attachment_ids_json, audio_duration_sec, delivered_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      msgId,
      user.company_id,
      chat.id,
      user.id,
      user.name,
      user.role,
      resolvedType,
      cleanBody,
      JSON.stringify(attIds),
      cleanDuration,
      now,
      now
    );

    // Track first client message and first reception reply for wait-time metrics
    if (user.role === 'client' && !chat.first_client_message_at) {
      db.prepare('UPDATE chats SET first_client_message_at = ?, last_message_at = ? WHERE id = ?').run(now, now, chat.id);
    } else if ((user.role === 'receptionist' || user.role === 'manager' || user.role === 'agent') && chat.chat_type === 'client_reception' && !chat.first_reception_reply_at) {
      db.prepare('UPDATE chats SET first_reception_reply_at = ?, last_message_at = ? WHERE id = ?').run(now, now, chat.id);
    } else {
      db.prepare('UPDATE chats SET last_message_at = ? WHERE id = ?').run(now, chat.id);
    }

    // Scoped notifications
    if (resolvedType === 'payment_proof' || (user.role === 'client' && chat.chat_type === 'client_reception')) {
      const receptionists = db
        .prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist', 'manager') AND deleted_at IS NULL")
        .all(user.company_id) as { id: string }[];
      const insertNotif = db.prepare(`
        INSERT INTO notifications (id, company_id, user_id, kind, title, body, link_chat_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const r of receptionists) {
        notifyUserIds.push(r.id);
        insertNotif.run(
          generateId('ntf'),
          user.company_id,
          r.id,
          resolvedType === 'payment_proof' ? 'payment_proof' : 'client_message',
          resolvedType === 'payment_proof' ? `Payment Proof from ${user.name}` : `Message from ${user.name}`,
          cleanBody || (resolvedType === 'voice_note' ? 'Sent a voice note' : 'Sent attachment(s)'),
          chat.id,
          now
        );
      }
    } else if (resolvedType === 'design_proof') {
      const receptionists = db
        .prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist', 'manager') AND deleted_at IS NULL")
        .all(user.company_id) as { id: string }[];
      const insertNotif = db.prepare(`
        INSERT INTO notifications (id, company_id, user_id, kind, title, body, link_chat_id, created_at)
        VALUES (?, ?, ?, 'design_proof', ?, ?, ?, ?)
      `);
      for (const r of receptionists) {
        notifyUserIds.push(r.id);
        insertNotif.run(
          generateId('ntf'),
          user.company_id,
          r.id,
          `Design Proof Ready — ${user.name}`,
          cleanBody || 'Uploaded design screenshot for client approval.',
          chat.id,
          now
        );
      }
    } else if (chat.is_private_job === 1 && (user.role === 'receptionist' || user.role === 'manager')) {
      // Receptionist/Manager replied in a private job chat -> notify ONLY the assigned worker participant
      const workersInChat = db
        .prepare(
          `SELECT cp.user_id FROM chat_participants cp
           JOIN users u ON u.id = cp.user_id
           WHERE cp.chat_id = ? AND u.role = 'worker' AND u.id != ? AND u.deleted_at IS NULL`
        )
        .all(chat.id, user.id) as { user_id: string }[];
      const insertNotif = db.prepare(`
        INSERT INTO notifications (id, company_id, user_id, kind, title, body, link_chat_id, link_job_id, created_at)
        VALUES (?, ?, ?, 'job_message', ?, ?, ?, ?, ?)
      `);
      for (const w of workersInChat) {
        notifyUserIds.push(w.user_id);
        insertNotif.run(
          generateId('ntf'),
          user.company_id,
          w.user_id,
          `Job Update from ${user.name}`,
          cleanBody || (resolvedType === 'voice_note' ? 'Sent a voice note' : 'Sent new attachments'),
          chat.id,
          chat.job_card_id,
          now
        );
      }
    }
  });

  tx();

  const enriched = loadEnrichedMessages(chat.id, user).find((m) => m.id === msgId);
  broadcastChatEvent(user.company_id, chat.id, 'message:new', { message: enriched });
  if (notifyUserIds.length > 0) {
    broadcastToUsers(user.company_id, notifyUserIds, 'notification:new', {
      chatId: chat.id,
      title: cleanBody || 'New message',
    });
  }
  res.json({ message: enriched });
});

app.patch('/api/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const { body } = req.body || {};
  if (!body || typeof body !== 'string' || !body.trim()) {
    res.status(400).json({ error: 'Updated message text is required.' });
    return;
  }

  const msg = db
    .prepare('SELECT * FROM messages WHERE id = ? AND company_id = ? AND deleted_at IS NULL')
    .get(req.params.messageId, user.company_id) as
    | { id: string; chat_id: string; sender_id: string | null; body: string; created_at: number }
    | undefined;

  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  if (!canUserAccessChat(user, msg.chat_id)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const company = db
    .prepare('SELECT edit_window_minutes FROM companies WHERE id = ?')
    .get(user.company_id) as { edit_window_minutes: number };

  const editWindowMs = (company?.edit_window_minutes || 60) * 60 * 1000;
  const withinWindow = Date.now() - msg.created_at <= editWindowMs;

  if (user.role !== 'manager') {
    if (msg.sender_id !== user.id) {
      res.status(403).json({ error: 'You can only edit your own messages.' });
      return;
    }
    if (!withinWindow) {
      res.status(403).json({
        error: `The ${company.edit_window_minutes}-minute edit window has expired. Only the System Manager can edit this message.`,
      });
      return;
    }
  }

  const now = Date.now();
  const nextBody = body.trim();
  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO message_audit_logs (
        id, company_id, message_id, chat_id, action, actor_id, actor_name, previous_body, new_body, created_at
      ) VALUES (?, ?, ?, ?, 'edit', ?, ?, ?, ?, ?)
    `).run(generateId('aud'), user.company_id, msg.id, msg.chat_id, user.id, user.name, msg.body, nextBody, now);

    db.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?').run(nextBody, now, msg.id);
  });

  tx();
  broadcastChatEvent(user.company_id, msg.chat_id, 'message:edited', {
    messageId: msg.id,
    body: nextBody,
    editedAt: now,
  });
  res.json({ ok: true, editedAt: now });
});

app.delete('/api/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const msg = db
    .prepare('SELECT * FROM messages WHERE id = ? AND company_id = ? AND deleted_at IS NULL')
    .get(req.params.messageId, user.company_id) as
    | { id: string; chat_id: string; sender_id: string | null; body: string; created_at: number }
    | undefined;

  if (!msg) {
    res.status(404).json({ error: 'Message not found.' });
    return;
  }
  if (!canUserAccessChat(user, msg.chat_id)) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const company = db
    .prepare('SELECT edit_window_minutes FROM companies WHERE id = ?')
    .get(user.company_id) as { edit_window_minutes: number };
  const editWindowMs = (company?.edit_window_minutes || 60) * 60 * 1000;
  const withinWindow = Date.now() - msg.created_at <= editWindowMs;

  if (user.role !== 'manager') {
    if (msg.sender_id !== user.id) {
      res.status(403).json({ error: 'You can only delete your own messages.' });
      return;
    }
    if (!withinWindow) {
      res.status(403).json({
        error: `The ${company.edit_window_minutes}-minute deletion window has expired. Only the System Manager can remove this message.`,
      });
      return;
    }
  }

  const now = Date.now();
  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO message_audit_logs (
        id, company_id, message_id, chat_id, action, actor_id, actor_name, previous_body, new_body, created_at
      ) VALUES (?, ?, ?, ?, 'delete', ?, ?, ?, NULL, ?)
    `).run(generateId('aud'), user.company_id, msg.id, msg.chat_id, user.id, user.name, msg.body, now);

    db.prepare('UPDATE messages SET deleted_at = ? WHERE id = ?').run(now, msg.id);
  });

  tx();
  broadcastChatEvent(user.company_id, msg.chat_id, 'message:deleted', { messageId: msg.id });
  res.json({ ok: true });
});

// ============================================================================
// JOB CARDS (Design & Photography) — Money strictly stripped for Workers
// ============================================================================

app.get('/api/jobs', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  let rows: Record<string, unknown>[];

  if (user.role === 'client') {
    rows = db
      .prepare(
        `SELECT j.*, w.name AS assigned_worker_name
         FROM job_cards j
         LEFT JOIN users w ON w.id = j.assigned_worker_id
         WHERE j.company_id = ? AND j.client_id = ?
         ORDER BY j.created_at DESC`
      )
      .all(user.company_id, user.id) as Record<string, unknown>[];
  } else if (user.role === 'worker') {
    rows = db
      .prepare(
        `SELECT j.*, w.name AS assigned_worker_name, wc.name AS assigned_worker_category
         FROM job_cards j
         LEFT JOIN users w ON w.id = j.assigned_worker_id
         LEFT JOIN worker_categories wc ON wc.id = w.worker_category_id
         WHERE j.company_id = ? AND j.assigned_worker_id = ?
         ORDER BY j.is_urgent DESC, j.created_at DESC`
      )
      .all(user.company_id, user.id) as Record<string, unknown>[];
  } else if (user.role === 'agent') {
    if (hasAgentPermission(user, 'job_card_management', 'view')) {
      rows = db
        .prepare(
          `SELECT j.*, w.name AS assigned_worker_name, wc.name AS assigned_worker_category,
                  r.name AS receptionist_name
           FROM job_cards j
           LEFT JOIN users w ON w.id = j.assigned_worker_id
           LEFT JOIN worker_categories wc ON wc.id = w.worker_category_id
           LEFT JOIN users r ON r.id = j.receptionist_id
           WHERE j.company_id = ?
           ORDER BY j.is_urgent DESC, j.created_at DESC`
        )
        .all(user.company_id) as Record<string, unknown>[];
    } else {
      rows = db
        .prepare(
          `SELECT j.*, w.name AS assigned_worker_name, wc.name AS assigned_worker_category
           FROM job_cards j
           LEFT JOIN users w ON w.id = j.assigned_worker_id
           LEFT JOIN worker_categories wc ON wc.id = w.worker_category_id
           WHERE j.company_id = ? AND j.assigned_worker_id = ?
           ORDER BY j.is_urgent DESC, j.created_at DESC`
        )
        .all(user.company_id, user.id) as Record<string, unknown>[];
    }
  } else {
    rows = db
      .prepare(
        `SELECT j.*, w.name AS assigned_worker_name, wc.name AS assigned_worker_category,
                r.name AS receptionist_name
         FROM job_cards j
         LEFT JOIN users w ON w.id = j.assigned_worker_id
         LEFT JOIN worker_categories wc ON wc.id = w.worker_category_id
         LEFT JOIN users r ON r.id = j.receptionist_id
         WHERE j.company_id = ?
         ORDER BY j.is_urgent DESC, j.created_at DESC`
      )
      .all(user.company_id) as Record<string, unknown>[];
  }

  const getAtt = db.prepare(
    'SELECT id, original_name, mime_type, size_bytes, attachment_kind, download_token, expires_at FROM attachments WHERE id = ?'
  );
  const jobs = rows.map((row) => {
    const compAttIds: string[] = (() => {
      try {
        return JSON.parse(String(row.completion_attachment_ids_json || '[]'));
      } catch {
        return [];
      }
    })();
    const completion_attachments = compAttIds.map((id) => getAtt.get(id)).filter(Boolean);
    return sanitizeJobCardForUser({ ...row, completion_attachments }, user);
  });
  res.json({ jobs });
});

app.post('/api/jobs', requireAuth, requireStaffOrPermission(['receptionist', 'manager'], 'job_card_management', 'create'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const {
    cardType,
    serviceItemId,
    chatId,
    clientId,
    clientName,
    clientPhone,
    assignedWorkerId,
    jobDate,
    deadlineDate,
    jobTitle,
    sizeSpec,
    quantitySpec,
    requirements,
    priority,
    offeredTime,
    dueTime,
    description,
    photoCount,
    agreedPriceRwf,
    amountPaidRwf,
    paymentMethod,
    paymentReference,
    isUrgent,
    forwardAttachmentIds,
  } = req.body || {};

  if (!clientName || !jobTitle || !jobDate) {
    res.status(400).json({ error: 'Client name, job date, and job title are required.' });
    return;
  }

  if (!assignedWorkerId) {
    res.status(400).json({ error: 'Select the assigned employee from the selected worker category.' });
    return;
  }

  const assignedWorker = db
    .prepare(
      "SELECT id, name, role FROM users WHERE id = ? AND company_id = ? AND role != 'client' AND deleted_at IS NULL AND is_locked = 0"
    )
    .get(String(assignedWorkerId), user.company_id) as { id: string; name: string; role: string } | undefined;
  if (!assignedWorker) {
    res.status(400).json({ error: 'Assigned employee must be a valid active staff member (customers cannot be assigned).' });
    return;
  }

  const resolvedType = ['design', 'photography', 'custom'].includes(cardType) ? cardType : 'design';
  const resolvedPriority = ['low', 'normal', 'high', 'urgent'].includes(priority)
    ? priority
    : isUrgent
    ? 'urgent'
    : 'normal';
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM job_cards WHERE company_id = ?').get(user.company_id) as {
    cnt: number;
  };
  const jobNumber = `JC-${String(countRow.cnt + 1001).padStart(4, '0')}`;

  const agreed = Math.max(0, Math.round(Number(agreedPriceRwf || 0)));
  const paid = Math.max(0, Math.round(Number(amountPaidRwf || 0)));
  const balance = Math.max(0, agreed - paid);
  const paymentStatus = agreed === 0 ? 'price_pending' : balance === 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
  const initialStatus = paid >= agreed && agreed > 0 ? 'Paid' : 'Assigned';
  const resolvedPhone =
    (typeof clientPhone === 'string' && clientPhone.trim()) ||
    (clientId
      ? ((db.prepare('SELECT phone FROM users WHERE id = ?').get(clientId) as { phone?: string | null } | undefined)?.phone || null)
      : null);

  const company = db
    .prepare('SELECT momo_pay_code FROM companies WHERE id = ?')
    .get(user.company_id) as { momo_pay_code: string };

  const now = Date.now();
  const jobId = generateId('job');
  const privateJobChatId = generateId('cht');
  const privateChatTitle = `${jobNumber} · ${assignedWorker.name.split(' ')[0]} — ${String(jobTitle).trim()}`;

  const supervisors = db
    .prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist', 'manager') AND deleted_at IS NULL")
    .all(user.company_id) as { id: string }[];
  const participantIds = new Set<string>(supervisors.map((s) => s.id));
  participantIds.add(user.id);
  participantIds.add(assignedWorker.id);

  const extraAttIds: string[] = Array.isArray(forwardAttachmentIds)
    ? forwardAttachmentIds.slice(0, 50).map(String)
    : [];

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO chats (
        id, company_id, chat_type, title, job_card_id, is_private_job, last_message_at, created_at
      ) VALUES (?, ?, 'workmate', ?, ?, 1, ?, ?)
    `).run(privateJobChatId, user.company_id, privateChatTitle, jobId, now, now);

    const addParticipant = db.prepare(
      'INSERT OR IGNORE INTO chat_participants (chat_id, user_id, joined_at) VALUES (?, ?, ?)'
    );
    for (const pid of participantIds) {
      addParticipant.run(privateJobChatId, pid, now);
    }

    db.prepare(`
      INSERT INTO job_cards (
        id, company_id, job_number, card_type, service_item_id, chat_id, workmate_chat_id, client_id, client_name,
        client_phone, receptionist_id, assigned_worker_id, status, is_urgent, priority, job_date, deadline_date, job_title,
        size_spec, quantity_spec, requirements, offered_time, due_time, description, photo_count,
        agreed_price_rwf, amount_paid_rwf, balance_rwf, payment_status, payment_code, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      jobId,
      user.company_id,
      jobNumber,
      resolvedType,
      serviceItemId ? String(serviceItemId).trim() : null,
      chatId || null,
      privateJobChatId,
      clientId || null,
      String(clientName).trim(),
      resolvedPhone,
      user.id,
      assignedWorker.id,
      initialStatus,
      isUrgent || resolvedPriority === 'urgent' ? 1 : 0,
      resolvedPriority,
      String(jobDate).trim(),
      deadlineDate ? String(deadlineDate).trim() : String(jobDate).trim(),
      String(jobTitle).trim(),
      sizeSpec ? String(sizeSpec).trim() : null,
      quantitySpec ? String(quantitySpec).trim() : null,
      requirements ? String(requirements).trim() : null,
      offeredTime ? String(offeredTime).trim() : null,
      dueTime ? String(dueTime).trim() : null,
      description ? String(description).trim() : null,
      photoCount !== undefined && photoCount !== null && photoCount !== '' ? Number(photoCount) : null,
      agreed,
      paid,
      balance,
      paymentStatus,
      company.momo_pay_code,
      now
    );

    if (paid > 0) {
      const payMethod = ['cash', 'momo', 'airtel', 'bank'].includes(String(paymentMethod || '').toLowerCase())
        ? String(paymentMethod).toLowerCase()
        : 'cash';
      db.prepare(`
        INSERT INTO customer_payments (
          id, company_id, source_type, source_id, source_ref, client_id, client_name, client_phone,
          department, agreed_amount_rwf, amount_rwf, payment_method, payment_reference,
          payment_date, payment_datetime, recorded_by_id, notes, is_voided, created_at
        ) VALUES (?, ?, 'job_card', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `).run(
        generateId('cpay'),
        user.company_id,
        jobId,
        jobNumber,
        clientId || null,
        String(clientName).trim(),
        resolvedPhone,
        resolvedType === 'photography' ? 'studio' : 'design',
        agreed,
        paid,
        payMethod,
        paymentReference ? String(paymentReference).trim() : null,
        String(jobDate).trim(),
        new Date(now).toLocaleString('sv-SE', { timeZone: 'Africa/Kigali' }).slice(0, 16).replace(' ', 'T'),
        user.id,
        `Initial deposit on Job Card ${jobNumber}`,
        now
      );
    }

    const clonedAttIds: string[] = [];
    if (extraAttIds.length > 0) {
      const getAtt = db.prepare('SELECT * FROM attachments WHERE id = ? AND company_id = ?');
      const insertAtt = db.prepare(`
        INSERT INTO attachments (
          id, company_id, chat_id, uploader_id, original_name, mime_type,
          size_bytes, storage_path, attachment_kind, download_token, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const attId of extraAttIds) {
        const src = getAtt.get(attId, user.company_id) as Record<string, unknown> | undefined;
        if (!src) continue;
        const newAttId = generateId('att');
        const newToken = `${generateId('tok')}_${Date.now().toString(36)}`;
        insertAtt.run(
          newAttId,
          user.company_id,
          privateJobChatId,
          user.id,
          src.original_name,
          src.mime_type,
          src.size_bytes,
          src.storage_path,
          src.attachment_kind === 'payment_proof' ? 'general' : src.attachment_kind,
          newToken,
          src.expires_at,
          now
        );
        clonedAttIds.push(newAttId);
      }
    }

    const msgId = generateId('msg');
    db.prepare(`
      INSERT INTO messages (
        id, company_id, chat_id, sender_id, sender_name, sender_role,
        message_type, body, attachment_ids_json, job_card_id, delivered_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'job_card', ?, ?, ?, ?, ?)
    `).run(
      msgId,
      user.company_id,
      privateJobChatId,
      user.id,
      user.name,
      user.role,
      `Private Job Card ${jobNumber}: ${String(jobTitle).trim()} (${String(clientName).trim()})`,
      '[]',
      jobId,
      now,
      now
    );

    if (clonedAttIds.length > 0) {
      db.prepare(`
        INSERT INTO messages (
          id, company_id, chat_id, sender_id, sender_name, sender_role,
          message_type, body, attachment_ids_json, delivered_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'attachment_batch', ?, ?, ?, ?)
      `).run(
        generateId('msg'),
        user.company_id,
        privateJobChatId,
        user.id,
        user.name,
        user.role,
        `Reference files attached for ${jobNumber} (${clonedAttIds.length} file${clonedAttIds.length > 1 ? 's' : ''}).`,
        JSON.stringify(clonedAttIds),
        now + 1,
        now + 1
      );
    }

    if (chatId) {
      db.prepare(`
        INSERT INTO messages (
          id, company_id, chat_id, sender_id, sender_name, sender_role,
          message_type, body, delivered_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'system_notice', ?, ?, ?)
      `).run(
        generateId('msg'),
        user.company_id,
        chatId,
        user.id,
        user.name,
        user.role,
        `✓ Order Confirmed: Job Card ${jobNumber} (${String(jobTitle).trim()}) has been created and assigned for production.`,
        now,
        now
      );
      db.prepare('UPDATE chats SET last_message_at = ? WHERE id = ?').run(now, chatId);
    }

    db.prepare(`
      INSERT INTO notifications (id, company_id, user_id, kind, title, body, link_chat_id, link_job_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      generateId('ntf'),
      user.company_id,
      assignedWorker.id,
      isUrgent || resolvedPriority === 'urgent' ? 'urgent_job' : 'job_assigned',
      isUrgent || resolvedPriority === 'urgent' ? `URGENT Job Assigned: ${jobNumber}` : `New Private Job Card: ${jobNumber}`,
      `${String(jobTitle).trim()} · Due ${dueTime || deadlineDate || jobDate}`,
      privateJobChatId,
      jobId,
      now
    );
  });

  tx();
  logActivity({
    companyId: user.company_id,
    entityType: 'job_card',
    entityId: jobId,
    action: 'created',
    summary: `Job Card ${jobNumber} (${String(jobTitle).trim()}) created for ${String(clientName).trim()} and assigned to ${assignedWorker.name}.`,
    user,
    metadata: { jobNumber, agreed, paid, balance },
  });

  const rawJob = db
    .prepare(
      `SELECT j.*, w.name AS assigned_worker_name, wc.name AS assigned_worker_category,
              r.name AS receptionist_name
       FROM job_cards j
       LEFT JOIN users w ON w.id = j.assigned_worker_id
       LEFT JOIN worker_categories wc ON wc.id = w.worker_category_id
       LEFT JOIN users r ON r.id = j.receptionist_id
       WHERE j.id = ?`
    )
    .get(jobId) as Record<string, unknown> & { company_id: string; client_id?: string | null; assigned_worker_id?: string | null };

  const createdPrivateChat = db.prepare('SELECT * FROM chats WHERE id = ?').get(privateJobChatId);

  broadcastToUsers(user.company_id, Array.from(participantIds), 'chat:created', { chat: createdPrivateChat });
  broadcastJobEvent(user.company_id, rawJob, 'job:created');
  broadcastToStaff(user.company_id, 'balance:updated', (recipient) =>
    canUserAccessFinancials(recipient) ? { sourceType: 'job_card', sourceId: jobId } : null
  );
  broadcastToUsers(user.company_id, [assignedWorker.id], 'notification:new', {
    title: isUrgent ? `URGENT Job Assigned: ${jobNumber}` : `New Job Card: ${jobNumber}`,
    chatId: privateJobChatId,
  });

  const workmateMsgs = loadEnrichedMessages(privateJobChatId, { role: 'worker' });
  for (const m of workmateMsgs) {
    broadcastChatEvent(user.company_id, privateJobChatId, 'message:new', { message: m });
  }
  if (chatId) {
    const clientMsgs = loadEnrichedMessages(chatId, { role: 'client' });
    const latestClientNotice = clientMsgs[clientMsgs.length - 1];
    if (latestClientNotice) {
      broadcastChatEvent(user.company_id, chatId, 'message:new', { message: latestClientNotice });
    }
  }

  res.json({ job: sanitizeJobCardForUser(rawJob, user), privateChat: createdPrivateChat });
});

app.patch('/api/jobs/:jobId', requireAuth, requireRoles('receptionist', 'manager', 'worker', 'agent'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const job = db
    .prepare('SELECT * FROM job_cards WHERE id = ? AND company_id = ?')
    .get(req.params.jobId, user.company_id) as
    | (Record<string, unknown> & { company_id: string; client_id: string | null; assigned_worker_id: string | null })
    | undefined;

  if (!job) {
    res.status(404).json({ error: 'Job card not found.' });
    return;
  }
  if (!canUserAccessJob(user, job)) {
    res.status(403).json({ error: 'You can only access job cards assigned to you.' });
    return;
  }

  const company = db
    .prepare('SELECT edit_window_minutes FROM companies WHERE id = ?')
    .get(user.company_id) as { edit_window_minutes: number };
  const withinWindow = Date.now() - Number(job.created_at) <= (company.edit_window_minutes || 60) * 60 * 1000;

  const {
    status,
    assignedWorkerId,
    photoCount,
    agreedPriceRwf,
    amountPaidRwf,
    isUrgent,
    sizeSpec,
    dueTime,
    description,
    clientPhone,
  } = req.body || {};

  const isPricePendingSet = Number(job.agreed_price_rwf) === 0 && agreedPriceRwf !== undefined && sizeSpec === undefined;
  const canEditJob = user.role === 'manager' || user.role === 'receptionist' || hasAgentPermission(user, 'job_card_management', 'edit');

  // Workers (and Agents without job_card_management.edit) can update progress statuses on assigned cards only
  if (user.role === 'worker' || (user.role === 'agent' && !canEditJob)) {
    const allowedWorkerStatus = ['Assigned', 'In progress', 'Client review', 'Awaiting Approval', 'Finished'];
    if (status && !allowedWorkerStatus.includes(status)) {
      res.status(403).json({ error: 'You cannot set this job status.' });
      return;
    }
  } else if (user.role !== 'manager' && !withinWindow && !isPricePendingSet && (agreedPriceRwf !== undefined || sizeSpec !== undefined)) {
    res.status(403).json({
      error: `The ${company.edit_window_minutes}-minute edit window expired. Only the System Manager can alter core job card specifications.`,
    });
    return;
  }

  const allowMoney = canUserAccessFinancials(user) && (user.role === 'manager' || user.role === 'receptionist' || hasAgentPermission(user, 'financial_management', 'edit') || isPricePendingSet);
  const nextAgreed =
    !allowMoney || agreedPriceRwf === undefined ? Number(job.agreed_price_rwf) : Math.max(0, Math.round(Number(agreedPriceRwf)));
  const nextPaid =
    !allowMoney || amountPaidRwf === undefined ? Number(job.amount_paid_rwf) : Math.max(0, Math.round(Number(amountPaidRwf)));
  const nextBalance = Math.max(0, nextAgreed - nextPaid);
  const nextPaymentStatus = nextAgreed === 0 ? 'price_pending' : nextBalance === 0 ? 'paid' : nextPaid > 0 ? 'partial' : 'unpaid';
  const nextStatus = status || String(job.status);
  const now = Date.now();

  const tx = db.transaction(() => {
    db.prepare(`
      UPDATE job_cards SET
        status = ?,
        assigned_worker_id = COALESCE(?, assigned_worker_id),
        photo_count = COALESCE(?, photo_count),
        agreed_price_rwf = ?,
        amount_paid_rwf = ?,
        balance_rwf = ?,
        payment_status = ?,
        client_phone = COALESCE(?, client_phone),
        is_urgent = COALESCE(?, is_urgent),
        size_spec = COALESCE(?, size_spec),
        due_time = COALESCE(?, due_time),
        description = COALESCE(?, description),
        finished_at = CASE WHEN ? IN ('Finished', 'Approved', 'Awaiting Approval') AND finished_at IS NULL THEN ? ELSE finished_at END,
        edited_at = ?
      WHERE id = ?
    `).run(
      nextStatus,
      canEditJob && assignedWorkerId !== undefined ? assignedWorkerId : null,
      photoCount !== undefined && photoCount !== '' ? Number(photoCount) : null,
      nextAgreed,
      nextPaid,
      nextBalance,
      nextPaymentStatus,
      clientPhone !== undefined ? (String(clientPhone).trim() || null) : null,
      canEditJob && isUrgent !== undefined ? (isUrgent ? 1 : 0) : null,
      sizeSpec ?? null,
      dueTime ?? null,
      description ?? null,
      nextStatus,
      now,
      now,
      job.id
    );

    if (canEditJob && assignedWorkerId && job.workmate_chat_id) {
      db.prepare('INSERT OR IGNORE INTO chat_participants (chat_id, user_id, joined_at) VALUES (?, ?, ?)').run(
        String(job.workmate_chat_id),
        String(assignedWorkerId),
        now
      );
    }

    db.prepare(`
      INSERT INTO job_card_audit_logs (id, company_id, job_card_id, actor_id, actor_name, action, changes_json, created_at)
      VALUES (?, ?, ?, ?, ?, 'update', ?, ?)
    `).run(generateId('jaud'), user.company_id, job.id, user.id, user.name, JSON.stringify(req.body || {}), now);
  });

  tx();
  logActivity({
    companyId: user.company_id,
    entityType: 'job_card',
    entityId: String(job.id),
    action: 'updated',
    summary: `Job Card ${job.job_number} updated by ${user.name} (status: ${nextStatus}).`,
    user,
  });

  const updatedRaw = db
    .prepare(
      `SELECT j.*, w.name AS assigned_worker_name, wc.name AS assigned_worker_category
       FROM job_cards j
       LEFT JOIN users w ON w.id = j.assigned_worker_id
       LEFT JOIN worker_categories wc ON wc.id = w.worker_category_id
       WHERE j.id = ?`
    )
    .get(job.id) as Record<string, unknown> & { company_id: string; client_id?: string | null; assigned_worker_id?: string | null };

  broadcastJobEvent(user.company_id, updatedRaw, 'job:updated');
  if (allowMoney && agreedPriceRwf !== undefined) {
    broadcastToStaff(user.company_id, 'balance:updated', (recipient) =>
      canUserAccessFinancials(recipient) ? { sourceType: 'job_card', sourceId: job.id } : null
    );
  }
  res.json({ job: sanitizeJobCardForUser(updatedRaw, user) });
});

// Worker marks job card as completed / submits for Reception Approval (Change 03.4, 03.5, 03.6)
app.post('/api/jobs/:jobId/complete', requireAuth, requireRoles('worker', 'receptionist', 'manager', 'agent'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const job = db
    .prepare('SELECT * FROM job_cards WHERE id = ? AND company_id = ?')
    .get(req.params.jobId, user.company_id) as
    | (Record<string, unknown> & { company_id: string; client_id: string | null; assigned_worker_id: string | null })
    | undefined;

  if (!job) {
    res.status(404).json({ error: 'Job card not found.' });
    return;
  }
  if (!canUserAccessJob(user, job)) {
    res.status(403).json({ error: 'Only the assigned worker or supervisor can submit completion for this job card.' });
    return;
  }

  if (['Awaiting Approval', 'Approved', 'Finished', 'Printed', 'Delivered'].includes(String(job.status))) {
    res.status(409).json({ error: `Job card ${job.job_number} is already ${job.status}.` });
    return;
  }

  const { completionNotes, completionAttachmentIds } = req.body || {};
  const cleanNotes = typeof completionNotes === 'string' ? completionNotes.trim() : '';
  const attIds: string[] = Array.isArray(completionAttachmentIds) ? completionAttachmentIds.slice(0, 30).map(String) : [];

  const now = Date.now();
  const targetChatId = String(job.workmate_chat_id || 'chat_workmate_general');
  const msgId = generateId('msg');

  const tx = db.transaction(() => {
    db.prepare(`
      UPDATE job_cards SET
        status = 'Awaiting Approval',
        review_status = 'pending',
        completed_by_id = ?,
        completion_notes = COALESCE(NULLIF(?, ''), completion_notes),
        completion_attachment_ids_json = CASE WHEN ? > 0 THEN ? ELSE completion_attachment_ids_json END,
        finished_at = ?,
        edited_at = ?
      WHERE id = ?
    `).run(user.id, cleanNotes, attIds.length, JSON.stringify(attIds), now, now, job.id);

    const bodyMsg = `✓ SUBMITTED FOR APPROVAL: ${job.job_number} (${job.job_title}) completed by ${user.name}.${cleanNotes ? ` Note: ${cleanNotes}` : ''}`;
    db.prepare(`
      INSERT INTO messages (
        id, company_id, chat_id, sender_id, sender_name, sender_role,
        message_type, body, attachment_ids_json, job_card_id, delivered_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'system_notice', ?, ?, ?, ?, ?)
    `).run(msgId, user.company_id, targetChatId, user.id, user.name, user.role, bodyMsg, JSON.stringify(attIds), job.id, now, now);

    db.prepare('UPDATE chats SET last_message_at = ? WHERE id = ?').run(now, targetChatId);

    const receptionists = db
      .prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist', 'manager') AND deleted_at IS NULL")
      .all(user.company_id) as { id: string }[];
    const insertNotif = db.prepare(`
      INSERT INTO notifications (id, company_id, user_id, kind, title, body, link_chat_id, link_job_id, created_at)
      VALUES (?, ?, ?, 'job_finished', ?, ?, ?, ?, ?)
    `);
    for (const r of receptionists) {
      insertNotif.run(
        generateId('ntf'),
        user.company_id,
        r.id,
        `Job Completed · Awaiting Approval: ${job.job_number}`,
        `${user.name} completed "${job.job_title}"${cleanNotes ? ` — ${cleanNotes}` : ''}`,
        targetChatId,
        job.id,
        now
      );
    }

    db.prepare(`
      INSERT INTO job_card_audit_logs (id, company_id, job_card_id, actor_id, actor_name, action, changes_json, created_at)
      VALUES (?, ?, ?, ?, ?, 'complete_submit', ?, ?)
    `).run(generateId('jaud'), user.company_id, job.id, user.id, user.name, JSON.stringify({ cleanNotes, attCount: attIds.length }), now);
  });

  tx();

  const updatedRaw = db
    .prepare(
      `SELECT j.*, w.name AS assigned_worker_name, wc.name AS assigned_worker_category
       FROM job_cards j
       LEFT JOIN users w ON w.id = j.assigned_worker_id
       LEFT JOIN worker_categories wc ON wc.id = w.worker_category_id
       WHERE j.id = ?`
    )
    .get(job.id) as Record<string, unknown> & { company_id: string; client_id?: string | null; assigned_worker_id?: string | null };

  broadcastJobEvent(user.company_id, updatedRaw, 'job:updated');
  const enrichedMsg = loadEnrichedMessages(targetChatId, { role: 'receptionist' }).find((m) => m.id === msgId);
  if (enrichedMsg) {
    broadcastChatEvent(user.company_id, targetChatId, 'message:new', { message: enrichedMsg });
  }
  const supIds = (
    db.prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist', 'manager') AND deleted_at IS NULL").all(user.company_id) as {
      id: string;
    }[]
  ).map((x) => x.id);
  broadcastToUsers(user.company_id, supIds, 'notification:new', {
    kind: 'job_finished',
    title: `Job Completed: ${job.job_number}`,
    chatId: targetChatId,
    jobId: job.id,
  });

  res.json({ job: sanitizeJobCardForUser(updatedRaw, user) });
});

// Receptionist / Manager reviews worker completion (Approve / Request Corrections / Mark Delivered)
app.post('/api/jobs/:jobId/review', requireAuth, requireStaffOrPermission(['receptionist', 'manager'], 'job_card_management', 'approve'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const job = db
    .prepare('SELECT * FROM job_cards WHERE id = ? AND company_id = ?')
    .get(req.params.jobId, user.company_id) as
    | (Record<string, unknown> & { company_id: string; assigned_worker_id: string | null })
    | undefined;

  if (!job) {
    res.status(404).json({ error: 'Job card not found.' });
    return;
  }

  const { decision, reviewNotes } = req.body || {};
  const cleanNotes = typeof reviewNotes === 'string' ? reviewNotes.trim() : '';
  if (decision === 'request_corrections' && cleanNotes.length < 3) {
    res.status(400).json({ error: 'Provide clear instructions when requesting corrections.' });
    return;
  }

  let nextStatus = 'Approved';
  let nextReviewStatus = 'approved';
  let noticeBody = `✓ APPROVED: ${job.job_number} (${job.job_title}) approved by ${user.name}.`;

  if (decision === 'request_corrections') {
    nextStatus = 'Needs Corrections';
    nextReviewStatus = 'corrections_requested';
    noticeBody = `↻ CORRECTIONS REQUESTED: ${job.job_number} by ${user.name} — ${cleanNotes}`;
  } else if (decision === 'deliver') {
    nextStatus = 'Delivered';
    nextReviewStatus = 'approved';
    noticeBody = `✓ DELIVERED TO CUSTOMER: ${job.job_number} (${job.job_title}) marked Delivered by ${user.name}.`;
  }

  const now = Date.now();
  const targetChatId = String(job.workmate_chat_id || 'chat_workmate_general');
  const msgId = generateId('msg');

  const tx = db.transaction(() => {
    db.prepare(`
      UPDATE job_cards SET
        status = ?,
        review_status = ?,
        reviewed_by_id = ?,
        reviewed_at = ?,
        review_notes = COALESCE(NULLIF(?, ''), review_notes),
        edited_at = ?
      WHERE id = ?
    `).run(nextStatus, nextReviewStatus, user.id, now, cleanNotes, now, job.id);

    db.prepare(`
      INSERT INTO messages (
        id, company_id, chat_id, sender_id, sender_name, sender_role,
        message_type, body, job_card_id, delivered_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'system_notice', ?, ?, ?, ?)
    `).run(msgId, user.company_id, targetChatId, user.id, user.name, user.role, noticeBody, job.id, now, now);

    db.prepare('UPDATE chats SET last_message_at = ? WHERE id = ?').run(now, targetChatId);

    if (job.assigned_worker_id) {
      db.prepare(`
        INSERT INTO notifications (id, company_id, user_id, kind, title, body, link_chat_id, link_job_id, created_at)
        VALUES (?, ?, ?, 'job_review', ?, ?, ?, ?, ?)
      `).run(
        generateId('ntf'),
        user.company_id,
        job.assigned_worker_id,
        decision === 'request_corrections' ? `Corrections Requested: ${job.job_number}` : `Job ${nextStatus}: ${job.job_number}`,
        cleanNotes || `${user.name} updated status to ${nextStatus}.`,
        targetChatId,
        job.id,
        now
      );
    }

    db.prepare(`
      INSERT INTO job_card_audit_logs (id, company_id, job_card_id, actor_id, actor_name, action, changes_json, created_at)
      VALUES (?, ?, ?, ?, ?, 'review', ?, ?)
    `).run(generateId('jaud'), user.company_id, job.id, user.id, user.name, JSON.stringify({ decision, cleanNotes }), now);
  });

  tx();

  const updatedRaw = db
    .prepare(
      `SELECT j.*, w.name AS assigned_worker_name, wc.name AS assigned_worker_category
       FROM job_cards j
       LEFT JOIN users w ON w.id = j.assigned_worker_id
       LEFT JOIN worker_categories wc ON wc.id = w.worker_category_id
       WHERE j.id = ?`
    )
    .get(job.id) as Record<string, unknown> & { company_id: string; client_id?: string | null; assigned_worker_id?: string | null };

  broadcastJobEvent(user.company_id, updatedRaw, 'job:updated');
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
  broadcastChatEvent(user.company_id, targetChatId, 'message:new', { message: msg });
  if (job.assigned_worker_id) {
    broadcastToUsers(user.company_id, [String(job.assigned_worker_id)], 'notification:new', {
      title: `Job ${nextStatus}: ${job.job_number}`,
      chatId: targetChatId,
      jobId: job.id,
    });
  }
  res.json({ job: sanitizeJobCardForUser(updatedRaw, user) });
});

// Backward-compatible quick completion endpoint
app.post('/api/jobs/:jobId/tick-finished', requireAuth, requireRoles('worker', 'receptionist', 'manager'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const job = db
    .prepare('SELECT * FROM job_cards WHERE id = ? AND company_id = ?')
    .get(req.params.jobId, user.company_id) as
    | (Record<string, unknown> & { company_id: string; client_id: string | null; assigned_worker_id: string | null })
    | undefined;

  if (!job) {
    res.status(404).json({ error: 'Job card not found.' });
    return;
  }
  if (!canUserAccessJob(user, job)) {
    res.status(403).json({ error: 'This job card is assigned to another worker.' });
    return;
  }
  if (['Awaiting Approval', 'Approved', 'Finished', 'Printed', 'Delivered'].includes(String(job.status))) {
    res.status(409).json({ error: `Job card ${job.job_number} is already ${job.status}.` });
    return;
  }

  const now = Date.now();
  const targetChatId = String(job.workmate_chat_id || 'chat_workmate_general');
  const msgId = generateId('msg');

  const tx = db.transaction(() => {
    db.prepare(`UPDATE job_cards SET status = 'Awaiting Approval', review_status = 'pending', completed_by_id = ?, finished_at = ?, edited_at = ? WHERE id = ?`).run(
      user.id,
      now,
      now,
      job.id
    );

    db.prepare(`
      INSERT INTO messages (
        id, company_id, chat_id, sender_id, sender_name, sender_role,
        message_type, body, job_card_id, delivered_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'system_notice', ?, ?, ?, ?)
    `).run(
      msgId,
      user.company_id,
      targetChatId,
      user.id,
      user.name,
      user.role,
      `✓ FINISHED & AWAITING APPROVAL: ${job.job_number} (${job.job_title}) marked complete by ${user.name}.`,
      job.id,
      now,
      now
    );
    db.prepare('UPDATE chats SET last_message_at = ? WHERE id = ?').run(now, targetChatId);

    const receptionists = db
      .prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist', 'manager') AND deleted_at IS NULL")
      .all(user.company_id) as { id: string }[];
    const insertNotif = db.prepare(`
      INSERT INTO notifications (id, company_id, user_id, kind, title, body, link_chat_id, link_job_id, created_at)
      VALUES (?, ?, ?, 'job_finished', ?, ?, ?, ?, ?)
    `);
    for (const r of receptionists) {
      insertNotif.run(
        generateId('ntf'),
        user.company_id,
        r.id,
        `✓ Job Completed: ${job.job_number}`,
        `${user.name} completed "${job.job_title}" — awaiting reception approval.`,
        targetChatId,
        job.id,
        now
      );
    }
  });

  tx();

  const updatedRaw = db
    .prepare(
      `SELECT j.*, w.name AS assigned_worker_name
       FROM job_cards j LEFT JOIN users w ON w.id = j.assigned_worker_id WHERE j.id = ?`
    )
    .get(job.id) as Record<string, unknown> & { company_id: string; client_id?: string | null; assigned_worker_id?: string | null };

  broadcastJobEvent(user.company_id, updatedRaw, 'job:updated');
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
  broadcastChatEvent(user.company_id, targetChatId, 'message:new', { message: msg });

  res.json({ job: sanitizeJobCardForUser(updatedRaw, user) });
});

// Worker rejects a job card (requires written reason)
app.post('/api/jobs/:jobId/reject', requireAuth, requireRoles('worker', 'manager'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
  if (reason.length < 3) {
    res.status(400).json({ error: 'A clear reason is required when rejecting a job card.' });
    return;
  }

  const job = db
    .prepare('SELECT * FROM job_cards WHERE id = ? AND company_id = ?')
    .get(req.params.jobId, user.company_id) as
    | (Record<string, unknown> & { company_id: string; client_id: string | null; assigned_worker_id: string | null })
    | undefined;
  if (!job) {
    res.status(404).json({ error: 'Job card not found.' });
    return;
  }
  if (!canUserAccessJob(user, job)) {
    res.status(403).json({ error: 'You can only reject job cards assigned to you.' });
    return;
  }

  const now = Date.now();
  const targetChatId = String(job.workmate_chat_id || 'chat_workmate_general');
  const msgId = generateId('msg');

  const tx = db.transaction(() => {
    db.prepare(`UPDATE job_cards SET status = 'Rejected', rejection_reason = ?, edited_at = ? WHERE id = ?`).run(
      reason,
      now,
      job.id
    );

    db.prepare(`
      INSERT INTO messages (
        id, company_id, chat_id, sender_id, sender_name, sender_role,
        message_type, body, job_card_id, delivered_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'system_notice', ?, ?, ?, ?)
    `).run(
      msgId,
      user.company_id,
      targetChatId,
      user.id,
      user.name,
      user.role,
      `✕ REJECTED: ${job.job_number} (${job.job_title}) by ${user.name} — Reason: ${reason}`,
      job.id,
      now,
      now
    );

    const receptionists = db
      .prepare("SELECT id FROM users WHERE company_id = ? AND role IN ('receptionist', 'manager') AND deleted_at IS NULL")
      .all(user.company_id) as { id: string }[];
    const insertNotif = db.prepare(`
      INSERT INTO notifications (id, company_id, user_id, kind, title, body, link_chat_id, link_job_id, created_at)
      VALUES (?, ?, ?, 'job_rejected', ?, ?, ?, ?, ?)
    `);
    for (const r of receptionists) {
      insertNotif.run(
        generateId('ntf'),
        user.company_id,
        r.id,
        `Job Rejected: ${job.job_number}`,
        `${user.name}: ${reason}`,
        targetChatId,
        job.id,
        now
      );
    }
  });

  tx();

  const updatedRaw = db
    .prepare(
      `SELECT j.*, w.name AS assigned_worker_name
       FROM job_cards j LEFT JOIN users w ON w.id = j.assigned_worker_id WHERE j.id = ?`
    )
    .get(job.id) as Record<string, unknown> & { company_id: string; client_id?: string | null; assigned_worker_id?: string | null };

  broadcastJobEvent(user.company_id, updatedRaw, 'job:updated');
  const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId);
  broadcastChatEvent(user.company_id, targetChatId, 'message:new', { message: msg });

  res.json({ job: sanitizeJobCardForUser(updatedRaw, user) });
});

// Receptionist sends urgent/late reminder to assigned worker
app.post('/api/jobs/:jobId/remind', requireAuth, requireStaffOrPermission(['receptionist', 'manager'], 'job_card_management', 'edit'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const job = db
    .prepare('SELECT * FROM job_cards WHERE id = ? AND company_id = ?')
    .get(req.params.jobId, user.company_id) as Record<string, unknown> | undefined;
  if (!job) {
    res.status(404).json({ error: 'Job card not found.' });
    return;
  }

  const now = Date.now();
  db.prepare('UPDATE job_cards SET is_urgent = 1 WHERE id = ?').run(job.id);
  if (job.assigned_worker_id) {
    db.prepare(`
      INSERT INTO notifications (id, company_id, user_id, kind, title, body, link_chat_id, link_job_id, created_at)
      VALUES (?, ?, ?, 'urgent_job', ?, ?, ?, ?, ?)
    `).run(
      generateId('ntf'),
      user.company_id,
      String(job.assigned_worker_id),
      `URGENT REMINDER: ${job.job_number}`,
      `${user.name} flagged "${job.job_title}" as urgent / approaching deadline.`,
      String(job.workmate_chat_id || 'chat_workmate_general'),
      job.id,
      now
    );
    broadcastToUsers(user.company_id, [String(job.assigned_worker_id)], 'notification:new', {
      title: `URGENT REMINDER: ${job.job_number}`,
    });
  }

  res.json({ ok: true });
});

// ============================================================================
// PAYMENTS & MTN MOMO / AIRTEL MONEY API WEBHOOKS
// ============================================================================

app.get('/api/payments/job/:jobId', requireAuth, requireStaffOrPermission(['receptionist', 'manager', 'client'], 'financial_management', 'view'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const job = db
    .prepare('SELECT id, client_id FROM job_cards WHERE id = ? AND company_id = ?')
    .get(req.params.jobId, user.company_id) as { id: string; client_id: string | null } | undefined;

  if (!job) {
    res.status(404).json({ error: 'Job not found.' });
    return;
  }
  if (user.role === 'client' && job.client_id !== user.id) {
    res.status(403).json({ error: 'Access denied.' });
    return;
  }

  const payments = db
    .prepare('SELECT * FROM payments WHERE job_card_id = ? ORDER BY created_at DESC')
    .all(job.id);
  const customerPayments = db
    .prepare("SELECT * FROM customer_payments WHERE source_type = 'job_card' AND source_id = ? AND is_voided = 0 ORDER BY created_at DESC")
    .all(job.id);
  res.json({ payments, customerPayments });
});

app.post('/api/payments/record', requireAuth, requireStaffOrPermission(['receptionist', 'manager'], 'financial_management', 'record_payment'), (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const { jobId, provider, transactionRef, amountRwf, screenshotAttachmentId, notes } = req.body || {};

  if (!jobId || !amountRwf || Number(amountRwf) <= 0) {
    res.status(400).json({ error: 'Job ID and positive RWF amount are required.' });
    return;
  }

  const payMethod = ['momo', 'airtel', 'bank', 'cash'].includes(String(provider || '').toLowerCase())
    ? String(provider).toLowerCase()
    : 'cash';
  const ref = String(transactionRef || '').trim() || `${payMethod.toUpperCase()}-${Date.now().toString().slice(-6)}`;

  const job = db
    .prepare('SELECT * FROM job_cards WHERE id = ? AND company_id = ?')
    .get(jobId, user.company_id) as Record<string, unknown> | undefined;
  if (!job) {
    res.status(404).json({ error: 'Job card not found.' });
    return;
  }

  const amt = Math.round(Number(amountRwf));
  const now = Date.now();
  const payId = generateId('pay');
  const nextPaid = Number(job.amount_paid_rwf) + amt;
  const agreed = Number(job.agreed_price_rwf);
  const nextBalance = Math.max(0, agreed - nextPaid);
  const nextPaymentStatus = agreed === 0 ? 'price_pending' : nextBalance === 0 ? 'paid' : 'partial';
  const nextStatus =
    nextBalance === 0 && agreed > 0 && ['Assigned', 'Quoted'].includes(String(job.status))
      ? 'Paid'
      : String(job.status);
  const kigaliDate = getKigaliDateString(now);
  const kigaliDt = new Date(now).toLocaleString('sv-SE', { timeZone: 'Africa/Kigali' }).slice(0, 16).replace(' ', 'T');

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO payments (
        id, company_id, job_card_id, provider, transaction_ref, amount_rwf,
        screenshot_attachment_id, verification_source, status, verified_by_id, verified_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', 'verified', ?, ?, ?)
    `).run(
      payId,
      user.company_id,
      job.id,
      payMethod,
      ref,
      amt,
      screenshotAttachmentId || null,
      user.id,
      now,
      now
    );

    db.prepare('UPDATE job_cards SET amount_paid_rwf = ?, balance_rwf = ?, payment_status = ?, status = ?, edited_at = ? WHERE id = ?').run(
      nextPaid,
      nextBalance,
      nextPaymentStatus,
      nextStatus,
      now,
      job.id
    );

    db.prepare(`
      INSERT INTO customer_payments (
        id, company_id, source_type, source_id, source_ref, client_id, client_name, client_phone,
        department, agreed_amount_rwf, amount_rwf, payment_method, payment_reference,
        payment_date, payment_datetime, recorded_by_id, notes, is_voided, created_at
      ) VALUES (?, ?, 'job_card', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `).run(
      generateId('cpay'),
      user.company_id,
      String(job.id),
      String(job.job_number),
      job.client_id ? String(job.client_id) : null,
      String(job.client_name),
      job.client_phone ? String(job.client_phone) : null,
      job.card_type === 'photography' ? 'studio' : 'design',
      agreed,
      amt,
      payMethod,
      ref,
      kigaliDate,
      kigaliDt,
      user.id,
      typeof notes === 'string' && notes.trim() ? notes.trim() : `Payment recorded for ${job.job_number}`,
      now
    );
  });

  tx();
  logActivity({
    companyId: user.company_id,
    entityType: 'job_card',
    entityId: String(job.id),
    action: 'payment_recorded',
    summary: `Recorded ${amt.toLocaleString()} RWF (${payMethod.toUpperCase()}) on ${job.job_number}. Remaining balance: ${nextBalance.toLocaleString()} RWF.`,
    user,
    metadata: { amt, payMethod, ref, nextBalance },
  });

  broadcastToStaff(user.company_id, 'payment:verified', (recipient) =>
    recipient.role === 'worker' && !canUserAccessFinancials(recipient)
      ? { jobId: job.id }
      : { jobId: job.id, jobNumber: job.job_number, amountRwf: amt, provider: payMethod }
  );
  broadcastToStaff(user.company_id, 'balance:updated', (recipient) =>
    canUserAccessFinancials(recipient) ? { sourceType: 'job_card', sourceId: job.id } : null
  );
  broadcastToStaff(user.company_id, 'report:updated', (recipient) =>
    canUserAccessFinancials(recipient) ? { reportDate: kigaliDate, department: job.card_type === 'photography' ? 'studio' : 'design' } : null
  );

  res.json({ ok: true, amountPaidRwf: nextPaid, balanceRwf: nextBalance, paymentStatus: nextPaymentStatus, status: nextStatus });
});

function handleMobileMoneyWebhook(provider: 'momo' | 'airtel', req: express.Request, res: express.Response): void {
  const secretEnv = provider === 'momo' ? process.env.MOMO_WEBHOOK_SECRET : process.env.AIRTEL_WEBHOOK_SECRET;
  const providedSecret = req.headers['x-webhook-secret'];
  if (secretEnv && secretEnv.trim() && providedSecret !== secretEnv.trim()) {
    res.status(401).json({ error: 'Invalid webhook signature secret.' });
    return;
  }

  const { jobNumber, transactionRef, amountRwf, status } = req.body || {};
  if (!jobNumber || !transactionRef || !amountRwf) {
    res.status(400).json({ error: 'jobNumber, transactionRef, and amountRwf are required.' });
    return;
  }

  const job = db
    .prepare('SELECT * FROM job_cards WHERE job_number = ? LIMIT 1')
    .get(String(jobNumber).trim()) as Record<string, unknown> | undefined;
  if (!job) {
    res.status(404).json({ error: `Job card ${jobNumber} not found.` });
    return;
  }

  const isSuccess = !status || String(status).toUpperCase() === 'SUCCESSFUL' || String(status).toUpperCase() === 'SUCCESS';
  const amt = Math.round(Number(amountRwf));
  const now = Date.now();
  const payId = generateId('pay');

  const nextPaid = isSuccess ? Number(job.amount_paid_rwf) + amt : Number(job.amount_paid_rwf);
  const agreed = Number(job.agreed_price_rwf);
  const nextBalance = Math.max(0, agreed - nextPaid);
  const nextPaymentStatus = agreed === 0 ? 'price_pending' : nextBalance === 0 ? 'paid' : nextPaid > 0 ? 'partial' : 'unpaid';
  const nextStatus =
    isSuccess && (nextBalance === 0 || agreed === 0) ? 'Paid' : String(job.status);
  const kigaliDate = getKigaliDateString(now);
  const kigaliDt = new Date(now).toLocaleString('sv-SE', { timeZone: 'Africa/Kigali' }).slice(0, 16).replace(' ', 'T');

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO payments (
        id, company_id, job_card_id, provider, transaction_ref, amount_rwf,
        verification_source, status, raw_webhook_payload, verified_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'webhook', ?, ?, ?, ?)
    `).run(
      payId,
      String(job.company_id),
      String(job.id),
      provider,
      String(transactionRef).trim(),
      amt,
      isSuccess ? 'verified' : 'failed',
      JSON.stringify(req.body),
      isSuccess ? now : null,
      now
    );

    if (isSuccess) {
      db.prepare('UPDATE job_cards SET amount_paid_rwf = ?, balance_rwf = ?, payment_status = ?, status = ? WHERE id = ?').run(
        nextPaid,
        nextBalance,
        nextPaymentStatus,
        nextStatus,
        String(job.id)
      );

      db.prepare(`
        INSERT INTO customer_payments (
          id, company_id, source_type, source_id, source_ref, client_id, client_name, client_phone,
          department, agreed_amount_rwf, amount_rwf, payment_method, payment_reference,
          payment_date, payment_datetime, recorded_by_id, notes, is_voided, created_at
        ) VALUES (?, ?, 'job_card', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      `).run(
        generateId('cpay'),
        String(job.company_id),
        String(job.id),
        String(job.job_number),
        job.client_id ? String(job.client_id) : null,
        String(job.client_name),
        job.client_phone ? String(job.client_phone) : null,
        job.card_type === 'photography' ? 'studio' : 'design',
        agreed,
        amt,
        provider,
        String(transactionRef).trim(),
        kigaliDate,
        kigaliDt,
        String(job.receptionist_id),
        `${provider.toUpperCase()} Webhook payment on ${job.job_number}`,
        now
      );

      if (job.chat_id) {
        db.prepare(`
          INSERT INTO messages (
            id, company_id, chat_id, sender_id, sender_name, sender_role, message_type, body, created_at
          ) VALUES (?, ?, ?, NULL, 'Payment Verification', 'system', 'system_notice', ?, ?)
        `).run(
          generateId('msg'),
          String(job.company_id),
          String(job.chat_id),
          `✓ ${provider.toUpperCase()} Webhook Verified: ${amt.toLocaleString()} RWF received for ${job.job_number} (Ref: ${transactionRef}). Balance: ${nextBalance.toLocaleString()} RWF.`,
          now
        );
      }
    }
  });

  tx();

  if (isSuccess && job.chat_id) {
    const latestMsg = db
      .prepare('SELECT * FROM messages WHERE chat_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(String(job.chat_id));
    broadcastChatEvent(String(job.company_id), String(job.chat_id), 'message:new', { message: latestMsg });
  }

  broadcastToStaff(String(job.company_id), 'payment:verified', (recipient) =>
    !canUserAccessFinancials(recipient)
      ? { jobId: job.id }
      : { jobId: job.id, jobNumber: job.job_number, amountRwf: amt, provider }
  );
  if (isSuccess) {
    broadcastToStaff(String(job.company_id), 'balance:updated', (recipient) =>
      canUserAccessFinancials(recipient) ? { sourceType: 'job_card', sourceId: job.id } : null
    );
  }

  res.json({ ok: true, paymentId: payId, verified: isSuccess, balanceRwf: nextBalance });
}

app.post('/api/webhooks/momo', (req, res) => handleMobileMoneyWebhook('momo', req, res));
app.post('/api/webhooks/airtel', (req, res) => handleMobileMoneyWebhook('airtel', req, res));

// ============================================================================
// NOTIFICATIONS
// ============================================================================

app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const notifications = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? AND company_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(user.id, user.company_id);
  res.json({ notifications });
});

app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
  const user = req.authUser!;
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND company_id = ?').run(user.id, user.company_id);
  res.json({ ok: true });
});

  // Register messaging, client direct inquiry, voice notes, account settings & AI summarizer routes
  registerMessagingRoutes(app);
  // Register private chunked upload & 3-month file download routes
  registerUploadRoutes(app);
  // Register Stage 2 routes (Field Entries, Daily Reports, Studio Transactions, Analytics & Website Studio)
  registerStage2Routes(app);
  // Register Account Security, Sessions, Passkeys, Recovery & Admin Audit Monitor routes
  registerSecurityRoutes(app);
  // Register V2 Operational, Photo Delivery, Balance Due, Contractor, Agent & Today routes
  registerV2Routes(app);
  // Register Afro_cub AI Assistant, Translation, Mockup Studio, Voice & Management routes
  registerAiRoutes(app);

// Ensure unknown /api/* routes return JSON 404 instead of falling through to SPA HTML
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// ============================================================================
// HTTP + WEBSOCKET SERVER + VITE DEV MIDDLEWARE
// ============================================================================

async function startServer() {
  const httpServer = http.createServer(app);
  initWebSocketServer(httpServer);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`ONE AND ONLY DESIGNERS GROUP LTD server running on http://localhost:${PORT}`);
  });
}

startServer();
