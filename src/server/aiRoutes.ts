import { GoogleGenAI, Type } from '@google/genai';
import crypto from 'crypto';
import type { Express } from 'express';
import fs from 'fs';
import path from 'path';
import {
  canUserAccessChat,
  canUserAccessFinancials,
  getKigaliDateString,
  hasAgentPermission,
  requireAuth,
  requireRoles,
  requireStaffOrPermission,
  type AuthUser,
  type AuthedRequest,
} from './auth.ts';
import { db, generateId, UPLOADS_DIR } from './db.ts';

const PUBLIC_MEDIA_DIR = path.resolve(process.cwd(), 'data', 'public-media');

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getTtsGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  } as ConstructorParameters<typeof GoogleGenAI>[0]);
}

function getAiConfigForCompany(companyId: string) {
  const row = db.prepare('SELECT * FROM ai_config WHERE company_id = ?').get(companyId) as Record<string, unknown> | undefined;
  const fallbackCaps = {
    chat: true,
    translation: true,
    jobCardExtraction: true,
    mockupStudio: true,
    voiceTranscription: true,
    voiceTts: true,
    businessReporting: true,
  };
  const fallbackMods = {
    studio: true,
    design: true,
    otherServices: true,
    balances: true,
    contractors: true,
    fieldWork: true,
  };

  if (!row) {
    return {
      company_id: companyId,
      is_enabled: true,
      mascot_animation: true,
      tone_style: 'professional_concise',
      company_instructions: '',
      supported_languages: ['en', 'rw', 'fr', 'sw'],
      capabilities: fallbackCaps,
      module_access: fallbackMods,
      daily_request_limit: 500,
      daily_token_budget: 500000,
    };
  }

  let supported_languages = ['en', 'rw', 'fr', 'sw'];
  let capabilities = fallbackCaps;
  let module_access = fallbackMods;
  try {
    supported_languages = JSON.parse(String(row.supported_languages_json || '["en","rw","fr","sw"]'));
    capabilities = { ...fallbackCaps, ...JSON.parse(String(row.capabilities_json || '{}')) };
    module_access = { ...fallbackMods, ...JSON.parse(String(row.module_access_json || '{}')) };
  } catch {
    // ignore
  }

  return {
    company_id: companyId,
    is_enabled: row.is_enabled === 1,
    mascot_animation: row.mascot_animation !== 0,
    tone_style: String(row.tone_style || 'professional_concise'),
    company_instructions: String(row.company_instructions || ''),
    supported_languages,
    capabilities,
    module_access,
    daily_request_limit: Number(row.daily_request_limit || 500),
    daily_token_budget: Number(row.daily_token_budget || 500000),
  };
}

function resolveUserAiRoleScope(user: Pick<AuthUser, 'role' | 'worker_category_id' | 'worker_category_name'>): string {
  if (user.role === 'manager') return 'manager';
  if (user.role === 'receptionist') return 'receptionist';
  if (user.role === 'agent') return 'agent';
  if (
    user.role === 'worker' &&
    (user.worker_category_id === 'cat_photographer' ||
      (user.worker_category_name || '').toLowerCase().includes('photo'))
  ) {
    return 'photographer';
  }
  return 'designer';
}

function logAiUsage(params: {
  companyId: string;
  userId: string;
  userRole: string;
  actionType: string;
  modelUsed: string;
  success: boolean;
  errorMessage?: string;
  tokensEstimated?: number;
}) {
  try {
    db.prepare(`
      INSERT INTO ai_usage_logs (
        id, company_id, user_id, user_role, action_type, model_used, success, error_message, tokens_estimated, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      generateId('ailog'),
      params.companyId,
      params.userId,
      params.userRole,
      params.actionType,
      params.modelUsed,
      params.success ? 1 : 0,
      params.errorMessage ? params.errorMessage.slice(0, 400) : null,
      params.tokensEstimated || 0,
      Date.now()
    );
  } catch {
    // ignore
  }
}

function checkAiAllowed(user: AuthUser, capabilityKey: keyof ReturnType<typeof getAiConfigForCompany>['capabilities']): { ok: boolean; error?: string; cfg: ReturnType<typeof getAiConfigForCompany> } {
  const cfg = getAiConfigForCompany(user.company_id);
  if (user.role === 'client') {
    return { ok: false, error: 'Afro_cub AI is reserved strictly for internal staff and authorized agents.', cfg };
  }
  if (!cfg.is_enabled && user.role !== 'manager') {
    return { ok: false, error: 'Afro_cub AI is currently paused by the System Manager.', cfg };
  }
  if (user.role === 'agent' && !hasAgentPermission(user, 'ai_management', 'view') && !hasAgentPermission(user, 'customer_management', 'view') && !hasAgentPermission(user, 'job_card_management', 'view') && !hasAgentPermission(user, 'studio_management', 'view')) {
    return { ok: false, error: 'Your Agent account does not have Afro_cub AI access.', cfg };
  }
  if (!cfg.capabilities[capabilityKey] && user.role !== 'manager') {
    return { ok: false, error: `The "${String(capabilityKey)}" AI capability is currently disabled by System Manager.`, cfg };
  }

  // Enforce daily request quota
  const todayStart = new Date(`${getKigaliDateString()}T00:00:00.000+02:00`).getTime();
  const usedToday = (
    db
      .prepare('SELECT COUNT(*) AS cnt FROM ai_usage_logs WHERE company_id = ? AND created_at >= ? AND success = 1')
      .get(user.company_id, todayStart) as { cnt: number }
  ).cnt;
  if (usedToday >= cfg.daily_request_limit) {
    return { ok: false, error: 'Daily Afro_cub AI request limit reached. Manager can adjust limits in AI Management.', cfg };
  }

  return { ok: true, cfg };
}

function buildRoleScopedBusinessSnapshot(user: AuthUser, cfg: ReturnType<typeof getAiConfigForCompany>): string {
  const today = getKigaliDateString();
  const lines: string[] = [`Today Date (Africa/Kigali): ${today}`];

  const isFinancialAllowed = canUserAccessFinancials(user);
  const canStudio = user.role !== 'agent' || hasAgentPermission(user, 'studio_management', 'view');
  const canJobs = user.role !== 'agent' || hasAgentPermission(user, 'job_card_management', 'view');

  if (isFinancialAllowed && cfg.module_access.studio) {
    const st = db
      .prepare(
        `SELECT COUNT(*) AS sessions,
                COALESCE(SUM(agreed_price_rwf), 0) AS agreed,
                COALESCE(SUM(amount_paid_rwf), 0) AS paid,
                COALESCE(SUM(balance_rwf), 0) AS balance,
                COALESCE(SUM(photos_captured), 0) AS photos_taken
         FROM studio_transactions WHERE company_id = ? AND tx_date = ? AND is_reversed = 0`
      )
      .get(user.company_id, today) as Record<string, number>;
    lines.push(
      `Studio Photography Today: ${st.sessions} sessions, ${st.photos_taken} photos taken, Agreed ${st.agreed} RWF, Received ${st.paid} RWF, Outstanding Balance ${st.balance} RWF.`
    );
  }

  if (canStudio && cfg.module_access.studio) {
    const pt = db
      .prepare(
        `SELECT status, COUNT(*) AS cnt FROM photo_tasks WHERE company_id = ? AND status != 'Delivered' GROUP BY status`
      )
      .all(user.company_id) as Array<{ status: string; cnt: number }>;
    lines.push(
      `Undelivered Photo Tasks Queue: ${pt.length ? pt.map((p) => `${p.status}: ${p.cnt}`).join(', ') : '0 pending'}.`
    );
  }

  if (canJobs && cfg.module_access.design) {
    const jobCond = user.role === 'worker' ? 'AND assigned_worker_id = ?' : '';
    const params = user.role === 'worker' ? [user.company_id, user.id] : [user.company_id];
    const jobs = db
      .prepare(
        `SELECT status, COUNT(*) AS cnt FROM job_cards WHERE company_id = ? ${jobCond} AND status NOT IN ('Delivered','Rejected') GROUP BY status`
      )
      .all(...params) as Array<{ status: string; cnt: number }>;
    lines.push(`Active Job Cards: ${jobs.length ? jobs.map((j) => `${j.status}: ${j.cnt}`).join(', ') : 'None open'}.`);
  }

  if (isFinancialAllowed && cfg.module_access.balances) {
    const stDue = (db.prepare('SELECT COALESCE(SUM(balance_rwf), 0) AS s FROM studio_transactions WHERE company_id = ? AND is_reversed = 0 AND balance_rwf > 0').get(user.company_id) as { s: number }).s;
    const jDue = (db.prepare("SELECT COALESCE(SUM(balance_rwf), 0) AS s FROM job_cards WHERE company_id = ? AND card_type != 'photography' AND status != 'Rejected' AND balance_rwf > 0").get(user.company_id) as { s: number }).s;
    const oDue = (db.prepare('SELECT COALESCE(SUM(customer_balance_rwf), 0) AS s FROM other_service_transactions WHERE company_id = ? AND is_reversed = 0 AND is_expense_only = 0 AND customer_balance_rwf > 0').get(user.company_id) as { s: number }).s;
    lines.push(
      `Total Customer Balances Due: ${(stDue + jDue + oDue).toLocaleString()} RWF (Studio ${stDue.toLocaleString()} RWF, Design ${jDue.toLocaleString()} RWF, Other Services ${oDue.toLocaleString()} RWF).`
    );
  }

  if (isFinancialAllowed && cfg.module_access.otherServices) {
    const oth = db
      .prepare(
        `SELECT COUNT(*) AS cnt,
                COALESCE(SUM(agreed_customer_rwf), 0) AS cust_agreed,
                COALESCE(SUM(customer_paid_rwf), 0) AS cust_paid,
                COALESCE(SUM(agreed_contractor_fee_rwf), 0) AS ctr_agreed,
                COALESCE(SUM(contractor_paid_rwf), 0) AS ctr_paid,
                COALESCE(SUM(contractor_balance_rwf), 0) AS ctr_payable,
                COALESCE(SUM(other_expenses_rwf), 0) AS other_exp
         FROM other_service_transactions WHERE company_id = ? AND work_date = ? AND is_reversed = 0`
      )
      .get(user.company_id, today) as Record<string, number>;
    const allPayable = (db.prepare('SELECT COALESCE(SUM(contractor_balance_rwf), 0) AS s FROM other_service_transactions WHERE company_id = ? AND is_reversed = 0 AND contractor_balance_rwf > 0').get(user.company_id) as { s: number }).s;
    lines.push(
      `Other Services Today: ${oth.cnt} items, Customer Paid ${oth.cust_paid} RWF, Contractor Paid ${oth.ctr_paid} RWF, Other Expenses ${oth.other_exp} RWF. Total Contractor Payables Overall: ${allPayable.toLocaleString()} RWF.`
    );
  }

  return lines.join('\n');
}

function buildKnowledgeContext(companyId: string): string {
  const articles = db
    .prepare('SELECT category, title, content FROM ai_knowledge_base WHERE company_id = ? AND is_active = 1 ORDER BY category ASC, created_at ASC')
    .all(companyId) as Array<{ category: string; title: string; content: string }>;
  if (articles.length === 0) return '';
  return articles.map((a) => `[${a.category}] ${a.title}: ${a.content}`).join('\n');
}

function loadAttachmentInlinePart(attId: string, companyId: string): { inlineData: { mimeType: string; data: string } } | null {
  const att = db
    .prepare('SELECT storage_path, mime_type, size_bytes FROM attachments WHERE id = ? AND company_id = ?')
    .get(attId, companyId) as { storage_path: string; mime_type: string; size_bytes: number } | undefined;
  if (!att) return null;
  const resolved = path.resolve(att.storage_path);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) return null;
  if (att.size_bytes > 10 * 1024 * 1024) return null;
  const mime = (att.mime_type || '').toLowerCase();
  if (!mime.startsWith('image/')) return null;
  const buf = fs.readFileSync(resolved);
  return { inlineData: { mimeType: mime, data: buf.toString('base64') } };
}

export function registerAiRoutes(app: Express): void {
  fs.mkdirSync(PUBLIC_MEDIA_DIR, { recursive: true });

  // ============================================================================
  // MANAGER AI GOVERNANCE & KNOWLEDGE BASE MANAGEMENT
  // ============================================================================

  app.get('/api/manager/ai-config', requireAuth, requireStaffOrPermission(['manager'], 'ai_management', 'view'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const config = getAiConfigForCompany(user.company_id);
    const quickActions = db
      .prepare('SELECT * FROM ai_quick_actions WHERE company_id = ? ORDER BY role_scope ASC, sort_order ASC, created_at ASC')
      .all(user.company_id);
    const knowledge = db
      .prepare('SELECT * FROM ai_knowledge_base WHERE company_id = ? ORDER BY category ASC, created_at DESC')
      .all(user.company_id);
    res.json({ config, quickActions, knowledge });
  });

  app.patch('/api/manager/ai-config', requireAuth, requireStaffOrPermission(['manager'], 'ai_management', 'edit'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const current = getAiConfigForCompany(user.company_id);
    const body = req.body || {};

    const nextEnabled = typeof body.is_enabled === 'boolean' ? (body.is_enabled ? 1 : 0) : current.is_enabled ? 1 : 0;
    const nextAnim = typeof body.mascot_animation === 'boolean' ? (body.mascot_animation ? 1 : 0) : current.mascot_animation ? 1 : 0;
    const nextTone = typeof body.tone_style === 'string' && body.tone_style.trim() ? body.tone_style.trim() : current.tone_style;
    const nextInst = body.company_instructions !== undefined ? String(body.company_instructions).trim() : current.company_instructions;
    const nextLangs = Array.isArray(body.supported_languages) ? body.supported_languages : current.supported_languages;
    const nextCaps = { ...current.capabilities, ...(body.capabilities || {}) };
    const nextMods = { ...current.module_access, ...(body.module_access || {}) };
    const nextReqLimit = body.daily_request_limit !== undefined ? Math.max(10, Math.min(10000, Number(body.daily_request_limit))) : current.daily_request_limit;
    const nextTokBudget = body.daily_token_budget !== undefined ? Math.max(5000, Math.min(10000000, Number(body.daily_token_budget))) : current.daily_token_budget;

    db.prepare(`
      INSERT INTO ai_config (
        company_id, is_enabled, mascot_animation, tone_style, company_instructions,
        supported_languages_json, capabilities_json, module_access_json,
        daily_request_limit, daily_token_budget, updated_by_id, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(company_id) DO UPDATE SET
        is_enabled = excluded.is_enabled,
        mascot_animation = excluded.mascot_animation,
        tone_style = excluded.tone_style,
        company_instructions = excluded.company_instructions,
        supported_languages_json = excluded.supported_languages_json,
        capabilities_json = excluded.capabilities_json,
        module_access_json = excluded.module_access_json,
        daily_request_limit = excluded.daily_request_limit,
        daily_token_budget = excluded.daily_token_budget,
        updated_by_id = excluded.updated_by_id,
        updated_at = excluded.updated_at
    `).run(
      user.company_id,
      nextEnabled,
      nextAnim,
      nextTone,
      nextInst,
      JSON.stringify(nextLangs),
      JSON.stringify(nextCaps),
      JSON.stringify(nextMods),
      nextReqLimit,
      nextTokBudget,
      user.id,
      Date.now()
    );

    res.json({ config: getAiConfigForCompany(user.company_id) });
  });

  app.post('/api/manager/ai-actions', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { roleScope, labelEn, labelRw, instructionPrompt, actionType } = req.body || {};
    if (!labelEn || !instructionPrompt) {
      res.status(400).json({ error: 'English label and instruction prompt are required.' });
      return;
    }
    const validScope = ['receptionist', 'designer', 'photographer', 'manager', 'agent', 'all'].includes(roleScope) ? roleScope : 'all';
    const id = generateId('aiqa');
    const maxOrder = (
      db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS m FROM ai_quick_actions WHERE company_id = ?').get(user.company_id) as { m: number }
    ).m;
    db.prepare(`
      INSERT INTO ai_quick_actions (
        id, company_id, role_scope, label_en, label_rw, instruction_prompt, action_type, sort_order, is_enabled, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(
      id,
      user.company_id,
      validScope,
      String(labelEn).trim(),
      String(labelRw || labelEn).trim(),
      String(instructionPrompt).trim(),
      ['chat', 'translate', 'extract_job_card', 'mockup', 'report'].includes(actionType) ? actionType : 'chat',
      maxOrder + 1,
      Date.now()
    );
    res.json({ action: db.prepare('SELECT * FROM ai_quick_actions WHERE id = ?').get(id) });
  });

  app.patch('/api/manager/ai-actions/:id', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { labelEn, labelRw, instructionPrompt, isEnabled, sortOrder, roleScope } = req.body || {};
    db.prepare(`
      UPDATE ai_quick_actions SET
        role_scope = COALESCE(?, role_scope),
        label_en = COALESCE(NULLIF(?, ''), label_en),
        label_rw = COALESCE(NULLIF(?, ''), label_rw),
        instruction_prompt = COALESCE(NULLIF(?, ''), instruction_prompt),
        is_enabled = COALESCE(?, is_enabled),
        sort_order = COALESCE(?, sort_order)
      WHERE id = ? AND company_id = ?
    `).run(
      roleScope ?? null,
      labelEn ? String(labelEn).trim() : '',
      labelRw ? String(labelRw).trim() : '',
      instructionPrompt ? String(instructionPrompt).trim() : '',
      typeof isEnabled === 'boolean' ? (isEnabled ? 1 : 0) : null,
      sortOrder !== undefined ? Number(sortOrder) : null,
      req.params.id,
      user.company_id
    );
    res.json({ action: db.prepare('SELECT * FROM ai_quick_actions WHERE id = ?').get(req.params.id) });
  });

  app.delete('/api/manager/ai-actions/:id', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    db.prepare('DELETE FROM ai_quick_actions WHERE id = ? AND company_id = ?').run(req.params.id, user.company_id);
    res.json({ ok: true });
  });

  app.post('/api/manager/ai-actions/reorder', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const orderedIds = Array.isArray(req.body?.orderedIds) ? req.body.orderedIds : [];
    const tx = db.transaction(() => {
      const stmt = db.prepare('UPDATE ai_quick_actions SET sort_order = ? WHERE id = ? AND company_id = ?');
      orderedIds.forEach((id: string, idx: number) => stmt.run(idx + 1, String(id), user.company_id));
    });
    tx();
    res.json({ ok: true });
  });

  app.post('/api/manager/ai-knowledge', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { category, title, content } = req.body || {};
    if (!title || !content) {
      res.status(400).json({ error: 'Article title and content are required.' });
      return;
    }
    const id = generateId('aikb');
    const now = Date.now();
    db.prepare(`
      INSERT INTO ai_knowledge_base (id, company_id, category, title, content, is_active, updated_by_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(id, user.company_id, String(category || 'General').trim(), String(title).trim(), String(content).trim(), user.id, now, now);
    res.json({ article: db.prepare('SELECT * FROM ai_knowledge_base WHERE id = ?').get(id) });
  });

  app.patch('/api/manager/ai-knowledge/:id', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { category, title, content, isActive } = req.body || {};
    db.prepare(`
      UPDATE ai_knowledge_base SET
        category = COALESCE(NULLIF(?, ''), category),
        title = COALESCE(NULLIF(?, ''), title),
        content = COALESCE(NULLIF(?, ''), content),
        is_active = COALESCE(?, is_active),
        updated_by_id = ?,
        updated_at = ?
      WHERE id = ? AND company_id = ?
    `).run(
      category ? String(category).trim() : '',
      title ? String(title).trim() : '',
      content ? String(content).trim() : '',
      typeof isActive === 'boolean' ? (isActive ? 1 : 0) : null,
      user.id,
      Date.now(),
      req.params.id,
      user.company_id
    );
    res.json({ article: db.prepare('SELECT * FROM ai_knowledge_base WHERE id = ?').get(req.params.id) });
  });

  app.delete('/api/manager/ai-knowledge/:id', requireAuth, requireRoles('manager'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    db.prepare('DELETE FROM ai_knowledge_base WHERE id = ? AND company_id = ?').run(req.params.id, user.company_id);
    res.json({ ok: true });
  });

  app.get('/api/manager/ai-logs', requireAuth, requireStaffOrPermission(['manager'], 'ai_management', 'view'), (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const logs = db
      .prepare(
        `SELECT l.*, u.name AS user_name
         FROM ai_usage_logs l LEFT JOIN users u ON u.id = l.user_id
         WHERE l.company_id = ?
         ORDER BY l.created_at DESC LIMIT 120`
      )
      .all(user.company_id);
    res.json({ logs });
  });

  // ============================================================================
  // RUNTIME AFRO_CUB AI ENDPOINTS (Strictly Internal Staff & Permitted Agents)
  // ============================================================================

  app.get('/api/ai/context', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'client') {
      res.status(403).json({ error: 'Customers cannot access internal Afro_cub AI.' });
      return;
    }

    const config = getAiConfigForCompany(user.company_id);
    const scope = resolveUserAiRoleScope(user);
    const quickActions = db
      .prepare(
        `SELECT * FROM ai_quick_actions
         WHERE company_id = ? AND is_enabled = 1 AND (role_scope = ? OR role_scope = 'all')
         ORDER BY sort_order ASC, created_at ASC`
      )
      .all(user.company_id, scope);

    const conversations = db
      .prepare(
        `SELECT id, context_chat_id, title, updated_at, created_at
         FROM ai_conversations
         WHERE company_id = ? AND user_id = ?
         ORDER BY updated_at DESC LIMIT 20`
      )
      .all(user.company_id, user.id);

    res.json({
      config,
      roleScope: scope,
      quickActions,
      conversations,
      geminiConfigured: Boolean(getGeminiClient()),
    });
  });

  app.get('/api/ai/history', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role === 'client') {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const conversationId = typeof req.query.conversationId === 'string' ? req.query.conversationId : '';
    const contextChatId = typeof req.query.contextChatId === 'string' ? req.query.contextChatId : '';

    let conv: { id: string } | undefined;
    if (conversationId) {
      conv = db
        .prepare('SELECT id FROM ai_conversations WHERE id = ? AND user_id = ? AND company_id = ?')
        .get(conversationId, user.id, user.company_id) as { id: string } | undefined;
    } else if (contextChatId) {
      conv = db
        .prepare('SELECT id FROM ai_conversations WHERE context_chat_id = ? AND user_id = ? AND company_id = ? ORDER BY updated_at DESC LIMIT 1')
        .get(contextChatId, user.id, user.company_id) as { id: string } | undefined;
    }

    if (!conv) {
      res.json({ conversationId: null, messages: [] });
      return;
    }

    const messages = db
      .prepare('SELECT * FROM ai_messages WHERE conversation_id = ? AND user_id = ? ORDER BY created_at ASC')
      .all(conv.id, user.id);

    res.json({ conversationId: conv.id, messages });
  });

  app.post('/api/ai/chat', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const check = checkAiAllowed(user, 'chat');
    if (!check.ok) {
      res.status(403).json({ error: check.error });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Afro_cub AI requires GEMINI_API_KEY configured in server environment secrets.',
      });
      return;
    }

    const { prompt, conversationId, contextChatId, actionKey, includeBusinessContext } = req.body || {};
    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Please enter a prompt or question for Afro_cub AI.' });
      return;
    }

    let chatTranscript = '';
    if (contextChatId) {
      if (!canUserAccessChat(user, String(contextChatId))) {
        res.status(403).json({ error: 'Access denied to referenced chat.' });
        return;
      }
      const chatMsgs = db
        .prepare(
          `SELECT sender_name, sender_role, message_type, body, created_at
           FROM messages WHERE chat_id = ? AND deleted_at IS NULL
           ORDER BY created_at DESC LIMIT 40`
        )
        .all(String(contextChatId)) as Array<{ sender_name: string; sender_role: string; message_type: string; body: string; created_at: number }>;
      if (chatMsgs.length > 0) {
        chatTranscript = chatMsgs
          .reverse()
          .map((m) => `[${m.sender_name} (${m.sender_role})]: ${m.body}`)
          .join('\n');
      }
    }

    const kb = buildKnowledgeContext(user.company_id);
    const snapshot = includeBusinessContext !== false ? buildRoleScopedBusinessSnapshot(user, check.cfg) : '';

    const systemInstruction = `${check.cfg.company_instructions}
Tone style: ${check.cfg.tone_style}.
Active employee: ${user.name} (${user.role}${user.worker_category_name ? ` - ${user.worker_category_name}` : ''}).
${!canUserAccessFinancials(user) ? 'CRITICAL SECURITY RULE: Never reveal or speculate on prices, RWF amounts, balances, or revenue to this role.' : 'Financial numbers you reference MUST come strictly from the verified database snapshot below; never invent figures.'}
Remember: You never auto-send messages into customer or staff chats; you only prepare helpful drafts, analyses, or answers for the employee.`;

    const fullPrompt = [
      kb ? `COMPANY KNOWLEDGE BASE:\n${kb}` : '',
      snapshot ? `VERIFIED LIVE DATABASE SNAPSHOT:\n${snapshot}` : '',
      chatTranscript ? `CURRENT CONVERSATION CONTEXT:\n${chatTranscript}` : '',
      `EMPLOYEE REQUEST:\n${prompt.trim()}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: fullPrompt,
        config: {
          systemInstruction,
        },
      });

      const answer = (response.text || '').trim();
      if (!answer) {
        throw new Error('Afro_cub AI returned an empty response.');
      }

      const now = Date.now();
      let convId = typeof conversationId === 'string' && conversationId.trim() ? conversationId.trim() : null;
      if (convId) {
        const own = db.prepare('SELECT id FROM ai_conversations WHERE id = ? AND user_id = ?').get(convId, user.id);
        if (!own) convId = null;
      }
      if (!convId) {
        convId = generateId('aicon');
        db.prepare(`
          INSERT INTO ai_conversations (id, company_id, user_id, context_chat_id, title, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(convId, user.company_id, user.id, contextChatId || null, prompt.trim().slice(0, 64), now, now);
      } else {
        db.prepare('UPDATE ai_conversations SET updated_at = ? WHERE id = ?').run(now, convId);
      }

      const userMsgId = generateId('aimsg');
      const aiMsgId = generateId('aimsg');
      const insertMsg = db.prepare(`
        INSERT INTO ai_messages (id, conversation_id, user_id, role, content, model_used, action_key, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      insertMsg.run(userMsgId, convId, user.id, 'user', prompt.trim(), 'gemini-4-hydrogen', actionKey || null, now);
      insertMsg.run(aiMsgId, convId, user.id, 'assistant', answer, 'gemini-4-hydrogen', actionKey || null, now + 1);

      logAiUsage({
        companyId: user.company_id,
        userId: user.id,
        userRole: user.role,
        actionType: actionKey || 'chat',
        modelUsed: 'gemini-4-hydrogen',
        success: true,
        tokensEstimated: Math.round((fullPrompt.length + answer.length) / 4),
      });

      res.json({
        conversationId: convId,
        reply: answer,
        messages: [
          { id: userMsgId, conversation_id: convId, role: 'user', content: prompt.trim(), created_at: now },
          { id: aiMsgId, conversation_id: convId, role: 'assistant', content: answer, created_at: now + 1 },
        ],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Afro_cub AI request failed.';
      logAiUsage({
        companyId: user.company_id,
        userId: user.id,
        userRole: user.role,
        actionType: actionKey || 'chat',
        modelUsed: 'gemini-4-hydrogen',
        success: false,
        errorMessage: msg,
      });
      res.status(/403|API_KEY_INVALID|PERMISSION_DENIED/i.test(msg) ? 402 : 502).json({ error: msg });
    }
  });

  app.post('/api/ai/translate', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const check = checkAiAllowed(user, 'translation');
    if (!check.ok) {
      res.status(403).json({ error: check.error });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'Translation requires GEMINI_API_KEY configured in server environment secrets.' });
      return;
    }

    const { text, targetLanguage, chatId, messageIds } = req.body || {};
    const langMap: Record<string, string> = {
      en: 'English',
      rw: 'Kinyarwanda',
      fr: 'French',
      sw: 'Swahili',
    };
    const targetName = langMap[String(targetLanguage)] || 'English';

    let sourceText = typeof text === 'string' ? text.trim() : '';
    if (!sourceText && chatId) {
      if (!canUserAccessChat(user, String(chatId))) {
        res.status(403).json({ error: 'Access denied to this conversation.' });
        return;
      }
      const rows = Array.isArray(messageIds) && messageIds.length > 0
        ? (db
            .prepare(
              `SELECT id, sender_name, body FROM messages WHERE chat_id = ? AND id IN (${messageIds.map(() => '?').join(',')}) AND deleted_at IS NULL ORDER BY created_at ASC`
            )
            .all(String(chatId), ...messageIds.map(String)) as Array<{ id: string; sender_name: string; body: string }>)
        : (db
            .prepare(
              `SELECT id, sender_name, body FROM messages WHERE chat_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 25`
            )
            .all(String(chatId)) as Array<{ id: string; sender_name: string; body: string }>).reverse();

      sourceText = rows.map((r) => `${r.sender_name}: ${r.body}`).join('\n');
    }

    if (!sourceText) {
      res.status(400).json({ error: 'Text or chat messages are required to translate.' });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Translate the following business communication accurately into ${targetName}.
Preserve all customer names, RWF amounts, print sizes, quantities, deadlines, and product specifications exactly without distortion.

Content to translate:
${sourceText}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detectedSourceLanguage: { type: Type.STRING },
              translatedText: { type: Type.STRING },
            },
            required: ['detectedSourceLanguage', 'translatedText'],
          },
        },
      });

      const parsed = JSON.parse(response.text || '{}') as {
        detectedSourceLanguage?: string;
        translatedText?: string;
      };

      logAiUsage({
        companyId: user.company_id,
        userId: user.id,
        userRole: user.role,
        actionType: 'translate',
        modelUsed: 'gemini-4-hydrogen',
        success: true,
        tokensEstimated: Math.round(sourceText.length / 2),
      });

      res.json({
        targetLanguage,
        detectedSourceLanguage: parsed.detectedSourceLanguage || 'auto',
        translatedText: parsed.translatedText || '',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Translation failed.';
      logAiUsage({
        companyId: user.company_id,
        userId: user.id,
        userRole: user.role,
        actionType: 'translate',
        modelUsed: 'gemini-4-hydrogen',
        success: false,
        errorMessage: msg,
      });
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/ai/extract-job-card', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const check = checkAiAllowed(user, 'jobCardExtraction');
    if (!check.ok) {
      res.status(403).json({ error: check.error });
      return;
    }
    if (user.role === 'worker') {
      res.status(403).json({ error: 'Only Receptionists, Manager, or authorized Agents can generate Job Cards from chat.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'AI Job Card extraction requires GEMINI_API_KEY configured in server secrets.' });
      return;
    }

    const { chatId } = req.body || {};
    if (!chatId || !canUserAccessChat(user, String(chatId))) {
      res.status(403).json({ error: 'Valid accessible conversation is required.' });
      return;
    }

    const chat = db
      .prepare(
        `SELECT c.*, u.name AS client_name, u.phone AS client_phone
         FROM chats c LEFT JOIN users u ON u.id = c.client_id WHERE c.id = ?`
      )
      .get(String(chatId)) as { id: string; title: string; client_id: string | null; client_name: string | null; client_phone: string | null } | undefined;

    const msgs = db
      .prepare(
        `SELECT sender_name, sender_role, message_type, body, created_at
         FROM messages WHERE chat_id = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 50`
      )
      .all(String(chatId)) as Array<{ sender_name: string; sender_role: string; message_type: string; body: string; created_at: number }>;

    if (msgs.length === 0) {
      res.status(400).json({ error: 'Conversation has no messages to extract a Job Card from.' });
      return;
    }

    const transcript = msgs.reverse().map((m) => `[${m.sender_name} (${m.sender_role})]: ${m.body}`).join('\n');

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Analyze this client conversation for ONE AND ONLY DESIGNERS GROUP LTD and extract a Job Card draft.
IMPORTANT RULES:
1. Never invent missing information. Leave strings empty or null if not explicitly discussed in the messages.
2. List missing details clearly in missingFields so the receptionist knows what to confirm before sending.
3. Today in Kigali is ${getKigaliDateString()}.

Known Client Name: ${chat?.client_name || ''}
Known Client Phone: ${chat?.client_phone || ''}
Transcript:
${transcript}`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              cardType: { type: Type.STRING, description: 'design, photography, or custom' },
              jobTitle: { type: Type.STRING },
              sizeSpec: { type: Type.STRING },
              quantitySpec: { type: Type.STRING },
              requirements: { type: Type.STRING },
              description: { type: Type.STRING },
              deadlineDate: { type: Type.STRING, description: 'YYYY-MM-DD if stated, else empty' },
              dueTime: { type: Type.STRING, description: 'HH:MM if stated, else empty' },
              priority: { type: Type.STRING, description: 'low, normal, high, or urgent' },
              agreedPriceRwf: { type: Type.NUMBER, description: '0 if not yet agreed' },
              missingFields: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['cardType', 'jobTitle', 'requirements', 'description', 'priority', 'missingFields'],
          },
        },
      });

      const draft = JSON.parse(response.text || '{}') as Record<string, unknown>;
      logAiUsage({
        companyId: user.company_id,
        userId: user.id,
        userRole: user.role,
        actionType: 'extract_job_card',
        modelUsed: 'gemini-4-hydrogen',
        success: true,
        tokensEstimated: Math.round(transcript.length / 3),
      });

      res.json({
        draft: {
          ...draft,
          clientId: chat?.client_id || null,
          clientName: chat?.client_name || '',
          clientPhone: chat?.client_phone || '',
          chatId: String(chatId),
          jobDate: getKigaliDateString(),
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Job Card extraction failed.';
      logAiUsage({
        companyId: user.company_id,
        userId: user.id,
        userRole: user.role,
        actionType: 'extract_job_card',
        modelUsed: 'gemini-4-hydrogen',
        success: false,
        errorMessage: msg,
      });
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/ai/mockup', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const check = checkAiAllowed(user, 'mockupStudio');
    if (!check.ok) {
      res.status(403).json({ error: check.error });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Product Mockup AI generation requires GEMINI_API_KEY (and a paid key for image generation) configured in Settings > Secrets.',
      });
      return;
    }

    const {
      productType,
      instructions,
      productColor,
      placement,
      aspectRatio,
      baseAttachmentId,
      logoAttachmentId,
      baseImageDataUrl,
      logoImageDataUrl,
    } = req.body || {};

    if (!instructions && !productType) {
      res.status(400).json({ error: 'Product type and mockup instructions are required.' });
      return;
    }

    const parts: Array<Record<string, unknown>> = [];

    const appendDataUrlPart = (durl: unknown) => {
      if (typeof durl !== 'string' || !durl.startsWith('data:image/')) return;
      const m = /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/.exec(durl);
      if (m) {
        parts.push({ inlineData: { mimeType: m[1], data: m[2] } });
      }
    };

    if (baseAttachmentId) {
      const p = loadAttachmentInlinePart(String(baseAttachmentId), user.company_id);
      if (p) parts.push(p);
    }
    if (logoAttachmentId) {
      const p = loadAttachmentInlinePart(String(logoAttachmentId), user.company_id);
      if (p) parts.push(p);
    }
    appendDataUrlPart(baseImageDataUrl);
    appendDataUrlPart(logoImageDataUrl);

    const promptText = `Create a photorealistic studio product mockup for ONE AND ONLY DESIGNERS GROUP LTD.
Product / Surface: ${productType || 'Custom branded item'}
Color / Material: ${productColor || 'as shown / commercial finish'}
Placement: ${placement || 'centered front placement'}
Design Instructions: ${instructions || 'Clean commercial branding'}
If reference product or logo images are attached above, preserve the customer logo identity cleanly on the product surface with natural lighting, fabric/material folds, and crisp studio shadows. Output ONLY the clean product mockup photograph.`;

    parts.push({ text: promptText });

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite-image',
        contents: { parts },
        config: {
          imageConfig: {
            aspectRatio: ['1:1', '3:4', '4:3', '16:9'].includes(aspectRatio) ? aspectRatio : '1:1',
          },
        } as Record<string, unknown>,
      });

      const candidates = response.candidates || [];
      let imageData: { data: string; mimeType: string } | null = null;
      for (const c of candidates) {
        for (const part of c.content?.parts || []) {
          const inline = (part as { inlineData?: { data?: string; mimeType?: string } }).inlineData;
          if (inline?.data && inline?.mimeType) {
            imageData = { data: inline.data, mimeType: inline.mimeType };
            break;
          }
        }
        if (imageData) break;
      }

      if (!imageData) {
        throw new Error('The image model did not return a generated mockup image.');
      }

      const ext = imageData.mimeType.includes('jpeg') ? 'jpg' : 'png';
      const fileName = `mockup_${crypto.randomUUID()}.${ext}`;
      const dest = path.resolve(PUBLIC_MEDIA_DIR, fileName);
      fs.writeFileSync(dest, Buffer.from(imageData.data, 'base64'));
      const imageUrl = `/api/public/media/${fileName}`;

      logAiUsage({
        companyId: user.company_id,
        userId: user.id,
        userRole: user.role,
        actionType: 'mockup_ai',
        modelUsed: 'gemini-3.1-flash-lite-image',
        success: true,
        tokensEstimated: 1500,
      });

      res.json({
        imageUrl,
        isConceptMockup: true,
        disclaimer:
          'Concept AI Mockup Preview: Confirm exact CMYK print colors, vector logo placement, and physical dimensions before print production.',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Mockup generation failed.';
      logAiUsage({
        companyId: user.company_id,
        userId: user.id,
        userRole: user.role,
        actionType: 'mockup_ai',
        modelUsed: 'gemini-3.1-flash-lite-image',
        success: false,
        errorMessage: msg,
      });
      const status = /RESOURCE_EXHAUSTED|429|paid|billing|PERMISSION_DENIED|403/i.test(msg) ? 402 : 502;
      res.status(status).json({
        error:
          status === 402
            ? `AI Image Generation requires a billing-enabled Gemini API key in Settings > Secrets. (${msg})`
            : `Mockup generation failed: ${msg}`,
      });
    }
  });

  app.post('/api/ai/transcribe', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const check = checkAiAllowed(user, 'voiceTranscription');
    if (!check.ok) {
      res.status(403).json({ error: check.error });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'Voice transcription requires GEMINI_API_KEY configured in server secrets.' });
      return;
    }

    const { audioBase64, mimeType } = req.body || {};
    if (!audioBase64 || typeof audioBase64 !== 'string') {
      res.status(400).json({ error: 'Audio recording payload is required.' });
      return;
    }
    const cleanBase64 = audioBase64.includes(',') ? audioBase64.split(',')[1] : audioBase64;
    const cleanMime = typeof mimeType === 'string' && mimeType.trim() ? mimeType.split(';')[0].trim() : 'audio/webm';

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            { inlineData: { mimeType: cleanMime, data: cleanBase64 } },
            { text: 'Transcribe this spoken staff instruction accurately (supports English, Kinyarwanda, French, or Swahili). Return ONLY the plain transcript text.' },
          ],
        },
      });
      const transcript = (response.text || '').trim();
      logAiUsage({
        companyId: user.company_id,
        userId: user.id,
        userRole: user.role,
        actionType: 'voice_transcribe',
        modelUsed: 'gemini-3.5-transcribe',
        success: true,
        tokensEstimated: 400,
      });
      res.json({ transcript });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Transcription failed.';
      logAiUsage({
        companyId: user.company_id,
        userId: user.id,
        userRole: user.role,
        actionType: 'voice_transcribe',
        modelUsed: 'gemini-3.5-transcribe',
        success: false,
        errorMessage: msg,
      });
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/ai/speak', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const check = checkAiAllowed(user, 'voiceTts');
    if (!check.ok) {
      res.status(403).json({ error: check.error });
      return;
    }

    const ttsAi = getTtsGeminiClient();
    if (!ttsAi) {
      res.status(503).json({ error: 'Voice playback requires GEMINI_API_KEY configured in server secrets.' });
      return;
    }

    const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 1200) : '';
    if (!text) {
      res.status(400).json({ error: 'Text is required for speech output.' });
      return;
    }

    try {
      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: text,
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        } as Record<string, unknown>,
      });

      const part = response.candidates?.[0]?.content?.parts?.[0] as
        | { inlineData?: { data?: string; mimeType?: string } }
        | undefined;
      if (!part?.inlineData?.data) {
        throw new Error('TTS returned no audio data.');
      }

      logAiUsage({
        companyId: user.company_id,
        userId: user.id,
        userRole: user.role,
        actionType: 'voice_tts',
        modelUsed: 'gemini-3.8-flash-lite-tts',
        success: true,
        tokensEstimated: 300,
      });

      res.json({
        audioBase64: part.inlineData.data,
        mimeType: part.inlineData.mimeType || 'audio/wav',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'TTS failed.';
      res.status(502).json({ error: msg });
    }
  });
}
