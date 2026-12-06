import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Bot,
  CheckCircle2,
  Plus,
  Save,
  Sliders,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { AiConfig, AiKnowledgeArticle, AiQuickAction } from '../types';

interface AiUsageLogItem {
  id: string;
  user_id: string;
  user_name?: string;
  user_role: string;
  action_type: string;
  model_used: string;
  success: number;
  error_message: string | null;
  tokens_estimated: number;
  created_at: number;
}

export const AiManagementPanel: React.FC = () => {
  const [config, setConfig] = useState<AiConfig | null>(null);
  const [quickActions, setQuickActions] = useState<AiQuickAction[]>([]);
  const [knowledge, setKnowledge] = useState<AiKnowledgeArticle[]>([]);
  const [logs, setLogs] = useState<AiUsageLogItem[]>([]);
  const [subTab, setSubTab] = useState<'controls' | 'actions' | 'knowledge' | 'logs'>('controls');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // New Quick Action
  const [qaScope, setQaScope] = useState<AiQuickAction['role_scope']>('all');
  const [qaType, setQaType] = useState<AiQuickAction['action_type']>('chat');
  const [qaLabelEn, setQaLabelEn] = useState('');
  const [qaLabelRw, setQaLabelRw] = useState('');
  const [qaPrompt, setQaPrompt] = useState('');

  // New Knowledge Article
  const [kbCategory, setKbCategory] = useState('Services & Pricing');
  const [kbTitle, setKbTitle] = useState('');
  const [kbContent, setKbContent] = useState('');

  const loadAll = async () => {
    try {
      const [cfgRes, logsRes] = await Promise.all([
        apiRequest<{ config: AiConfig; quickActions: AiQuickAction[]; knowledge: AiKnowledgeArticle[] }>(
          '/api/manager/ai-config'
        ),
        apiRequest<{ logs: AiUsageLogItem[] }>('/api/manager/ai-logs'),
      ]);
      setConfig(cfgRes.config);
      setQuickActions(cfgRes.quickActions || []);
      setKnowledge(cfgRes.knowledge || []);
      setLogs(logsRes.logs || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not load AI Management config.');
    }
  };

  useEffect(() => {
    loadAll().catch(() => {});
  }, []);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!config) return;
    setSaving(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await apiRequest<{ config: AiConfig }>('/api/manager/ai-config', {
        method: 'PATCH',
        body: JSON.stringify({
          is_enabled: Boolean(config.is_enabled),
          mascot_animation: Boolean(config.mascot_animation),
          tone_style: config.tone_style,
          company_instructions: config.company_instructions || '',
          supported_languages: config.supported_languages,
          capabilities: config.capabilities,
          module_access: config.module_access,
          daily_request_limit: Number(config.daily_request_limit || 500),
          daily_token_budget: Number(config.daily_token_budget || 500000),
        }),
      });
      setConfig(res.config);
      setFeedback('Afro_cub AI governance rules & capabilities updated live.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save AI configuration.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddAction = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await apiRequest('/api/manager/ai-actions', {
        method: 'POST',
        body: JSON.stringify({
          roleScope: qaScope,
          actionType: qaType,
          labelEn: qaLabelEn.trim(),
          labelRw: qaLabelRw.trim() || qaLabelEn.trim(),
          instructionPrompt: qaPrompt.trim(),
        }),
      });
      setQaLabelEn('');
      setQaLabelRw('');
      setQaPrompt('');
      setFeedback('Quick Action added to Afro_cub AI.');
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not add Quick Action.');
    }
  };

  const handleMoveAction = async (idx: number, dir: -1 | 1) => {
    const swap = idx + dir;
    if (swap < 0 || swap >= quickActions.length) return;
    const next = [...quickActions];
    const [item] = next.splice(idx, 1);
    next.splice(swap, 0, item);
    setQuickActions(next);
    await apiRequest('/api/manager/ai-actions/reorder', {
      method: 'POST',
      body: JSON.stringify({ orderedIds: next.map((a) => a.id) }),
    });
  };

  const handleToggleAction = async (qa: AiQuickAction) => {
    await apiRequest(`/api/manager/ai-actions/${qa.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isEnabled: qa.is_enabled === 0 }),
    });
    await loadAll();
  };

  const handleDeleteAction = async (id: string) => {
    await apiRequest(`/api/manager/ai-actions/${id}`, { method: 'DELETE' });
    await loadAll();
  };

  const handleAddKnowledge = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      await apiRequest('/api/manager/ai-knowledge', {
        method: 'POST',
        body: JSON.stringify({
          category: kbCategory.trim(),
          title: kbTitle.trim(),
          content: kbContent.trim(),
        }),
      });
      setKbTitle('');
      setKbContent('');
      setFeedback('Knowledge article added to Afro_cub AI context.');
      await loadAll();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add knowledge article.');
    }
  };

  const handleToggleArticle = async (art: AiKnowledgeArticle) => {
    await apiRequest(`/api/manager/ai-knowledge/${art.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: art.is_active === 0 }),
    });
    await loadAll();
  };

  const handleDeleteArticle = async (id: string) => {
    await apiRequest(`/api/manager/ai-knowledge/${id}`, { method: 'DELETE' });
    await loadAll();
  };

  const cardCls = 'rounded-2xl border border-white/10 bg-[#141219] p-5 text-white';
  const subCls = 'rounded-xl border border-white/10 bg-[#0D0C11] p-4';
  const inputCls =
    'w-full rounded-lg border border-white/15 bg-[#0A090E] px-3 py-2 text-xs text-white placeholder-stone-500 focus:border-[#C7A6C7] focus:outline-none';
  const labelCls = 'block text-[11px] font-semibold uppercase tracking-wide text-stone-300 mb-1';

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className={`flex flex-wrap items-center justify-between gap-4 ${cardCls}`}>
        <div className="flex items-center gap-3">
          <img
            src="/assets/aistudio/Afro_cub_AI_Mascot_42a815f2.png"
            alt="Afro_cub AI"
            className="h-11 w-11 rounded-xl border border-white/15 bg-black/40 object-contain p-1 afro-cub-float"
          />
          <div>
            <h2 className="font-display text-lg font-semibold flex items-center gap-2">
              Afro_cub AI Governance &amp; Knowledge Base
            </h2>
            <p className="text-xs text-stone-400">
              Control staff AI capabilities, data module visibility, quick action prompts, company policies, and usage audit logs.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 text-xs">
          {(
            [
              ['controls', 'AI Controls & Limits'],
              ['actions', `Quick Actions (${quickActions.length})`],
              ['knowledge', `Knowledge Base (${knowledge.length})`],
              ['logs', `Usage Logs (${logs.length})`],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setSubTab(k)}
              className={`rounded-lg px-3 py-1.5 font-semibold cursor-pointer ${
                subTab === k ? 'bg-[#C7A6C7] text-[#0B0A0E]' : 'border border-white/15 text-stone-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-400">
          {errorMsg}
        </div>
      )}
      {feedback && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}

      {/* SUBTAB 1: CONTROLS */}
      {subTab === 'controls' && config && (
        <form onSubmit={handleSaveConfig} className={`${cardCls} space-y-5`}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <label className={`${subCls} flex items-center justify-between cursor-pointer`}>
              <div>
                <span className="text-xs font-semibold block">Enable Afro_cub AI Globally</span>
                <span className="text-[11px] text-stone-400">Staff &amp; authorized Agents</span>
              </div>
              <input
                type="checkbox"
                checked={Boolean(config.is_enabled)}
                onChange={(e) => setConfig({ ...config, is_enabled: e.target.checked })}
              />
            </label>

            <label className={`${subCls} flex items-center justify-between cursor-pointer`}>
              <div>
                <span className="text-xs font-semibold block">Animate Mascot</span>
                <span className="text-[11px] text-stone-400">Subtle floating effect</span>
              </div>
              <input
                type="checkbox"
                checked={Boolean(config.mascot_animation)}
                onChange={(e) => setConfig({ ...config, mascot_animation: e.target.checked })}
              />
            </label>

            <div className={subCls}>
              <label htmlFor="ai-tone" className={labelCls}>
                Response Tone Style
              </label>
              <select
                id="ai-tone"
                value={config.tone_style}
                onChange={(e) =>
                  setConfig({ ...config, tone_style: e.target.value as AiConfig['tone_style'] })
                }
                className={inputCls}
              >
                <option value="professional_concise">Professional &amp; Concise</option>
                <option value="warm_client">Warm Client Hospitality</option>
                <option value="executive_brief">Executive Brief (Bullets)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {/* Capabilities */}
            <div className={subCls}>
              <h3 className="font-display text-xs font-semibold uppercase text-[#C7A6C7] mb-3 flex items-center gap-1.5">
                <Bot className="h-3.5 w-3.5" /> Enabled AI Capabilities
              </h3>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                {(
                  [
                    ['chat', 'Assistant Chat'],
                    ['translation', 'EN/RW/FR/SW Translation'],
                    ['jobCardExtraction', 'Job Card Extraction'],
                    ['mockupStudio', 'Product Mockup Studio'],
                    ['voiceTranscription', 'Voice Note STT'],
                    ['voiceTts', 'Read Aloud TTS'],
                    ['businessReporting', 'Business Summaries'],
                  ] as Array<[keyof AiConfig['capabilities'], string]>
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(config.capabilities[key])}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          capabilities: { ...config.capabilities, [key]: e.target.checked },
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>

            {/* Module Access */}
            <div className={subCls}>
              <h3 className="font-display text-xs font-semibold uppercase text-[#2EA5AF] mb-3 flex items-center gap-1.5">
                <Sliders className="h-3.5 w-3.5" /> Database Snapshot Modules
              </h3>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                {(
                  [
                    ['studio', 'Studio Photography'],
                    ['design', 'Design & Print Jobs'],
                    ['otherServices', 'Other Services'],
                    ['balances', 'Customer Balances'],
                    ['contractors', 'Contractors'],
                    ['fieldWork', 'Field Reports'],
                  ] as Array<[keyof AiConfig['module_access'], string]>
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(config.module_access[key])}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          module_access: { ...config.module_access, [key]: e.target.checked },
                        })
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="md:col-span-2">
              <label htmlFor="ai-comp-inst" className={labelCls}>
                Company System Instructions
              </label>
              <textarea
                id="ai-comp-inst"
                rows={3}
                value={config.company_instructions || ''}
                onChange={(e) => setConfig({ ...config, company_instructions: e.target.value })}
                placeholder="Guidelines on company policies, turnaround times, payment terms, branding tone..."
                className={inputCls}
              />
            </div>
            <div className="space-y-3">
              <div>
                <label htmlFor="ai-req-limit" className={labelCls}>
                  Daily Request Quota
                </label>
                <input
                  id="ai-req-limit"
                  type="number"
                  min={10}
                  max={10000}
                  value={config.daily_request_limit}
                  onChange={(e) => setConfig({ ...config, daily_request_limit: Number(e.target.value || 500) })}
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div>
                <label htmlFor="ai-tok-limit" className={labelCls}>
                  Daily Token Budget
                </label>
                <input
                  id="ai-tok-limit"
                  type="number"
                  min={5000}
                  value={config.daily_token_budget}
                  onChange={(e) => setConfig({ ...config, daily_token_budget: Number(e.target.value || 500000) })}
                  className={`${inputCls} font-mono`}
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-[#C7A6C7] px-5 py-2.5 text-xs font-semibold text-[#0B0A0E] hover:bg-[#d8bdd8] cursor-pointer disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Saving AI Settings...' : 'Save AI Governance Settings'}
            </button>
          </div>
        </form>
      )}

      {/* SUBTAB 2: QUICK ACTIONS */}
      {subTab === 'actions' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form onSubmit={handleAddAction} className={`lg:col-span-5 ${cardCls} space-y-3`}>
            <h3 className="font-display text-sm font-semibold flex items-center gap-2">
              <Plus className="h-4 w-4 text-[#C7A6C7]" /> Create Role Quick Action
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className={labelCls}>Target Role Scope</label>
                <select
                  value={qaScope}
                  onChange={(e) => setQaScope(e.target.value as AiQuickAction['role_scope'])}
                  className={inputCls}
                >
                  <option value="all">All Internal Staff</option>
                  <option value="receptionist">Receptionist</option>
                  <option value="designer">Graphic Designer</option>
                  <option value="photographer">Photographer</option>
                  <option value="manager">Manager</option>
                  <option value="agent">Agent</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Action Mode</label>
                <select
                  value={qaType}
                  onChange={(e) => setQaType(e.target.value as AiQuickAction['action_type'])}
                  className={inputCls}
                >
                  <option value="chat">Prompt / Draft</option>
                  <option value="extract_job_card">Extract Job Card</option>
                  <option value="translate">Translate</option>
                  <option value="mockup">Mockup Studio</option>
                  <option value="report">Report Brief</option>
                </select>
              </div>
            </div>
            <div>
              <label className={labelCls}>Button Label (English) *</label>
              <input type="text" required value={qaLabelEn} onChange={(e) => setQaLabelEn(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Button Label (Kinyarwanda)</label>
              <input type="text" value={qaLabelRw} onChange={(e) => setQaLabelRw(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Instruction Prompt *</label>
              <textarea rows={3} required value={qaPrompt} onChange={(e) => setQaPrompt(e.target.value)} className={inputCls} />
            </div>
            <button type="submit" className="w-full rounded-lg bg-[#0E5D2D] py-2 text-xs font-semibold text-white cursor-pointer">
              Add Quick Action
            </button>
          </form>

          <div className={`lg:col-span-7 ${cardCls} space-y-2.5`}>
            <h3 className="font-display text-sm font-semibold">Configured Quick Actions</h3>
            {quickActions.map((qa, idx) => (
              <div key={qa.id} className={`${subCls} flex items-center justify-between gap-3 text-xs`}>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold">{qa.label_en}</span>
                    <span className="rounded bg-[#C7A6C7]/20 px-1.5 py-0.5 font-mono text-[10px] text-[#C7A6C7]">
                      {qa.role_scope}
                    </span>
                    <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px]">
                      {qa.action_type}
                    </span>
                  </div>
                  <p className="text-[11px] text-stone-400 truncate mt-0.5">{qa.instruction_prompt}</p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button type="button" onClick={() => handleMoveAction(idx, -1)} className="p-1 rounded border border-white/10 cursor-pointer">
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button type="button" onClick={() => handleMoveAction(idx, 1)} className="p-1 rounded border border-white/10 cursor-pointer">
                    <ArrowDown className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleAction(qa)}
                    className={`rounded border px-2 py-1 text-[10px] cursor-pointer ${
                      qa.is_enabled === 1 ? 'border-emerald-500/40 text-emerald-300' : 'border-white/15 text-stone-400'
                    }`}
                  >
                    {qa.is_enabled === 1 ? 'On' : 'Off'}
                  </button>
                  <button type="button" onClick={() => handleDeleteAction(qa.id)} className="p-1 rounded border border-red-500/30 text-red-400 cursor-pointer">
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUBTAB 3: KNOWLEDGE BASE */}
      {subTab === 'knowledge' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form onSubmit={handleAddKnowledge} className={`lg:col-span-5 ${cardCls} space-y-3`}>
            <h3 className="font-display text-sm font-semibold flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-[#2EA5AF]" /> Add Company Knowledge Article
            </h3>
            <div>
              <label className={labelCls}>Category</label>
              <input type="text" value={kbCategory} onChange={(e) => setKbCategory(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Title *</label>
              <input type="text" required value={kbTitle} onChange={(e) => setKbTitle(e.target.value)} placeholder="e.g. Print Turnaround SLA" className={inputCls} />
            </div>
            <div>
              <label className={labelCls}>Policy / SOP Content *</label>
              <textarea rows={4} required value={kbContent} onChange={(e) => setKbContent(e.target.value)} className={inputCls} />
            </div>
            <button type="submit" className="w-full rounded-lg bg-[#2EA5AF] py-2 text-xs font-semibold text-[#081214] cursor-pointer">
              Save Knowledge Article
            </button>
          </form>

          <div className={`lg:col-span-7 ${cardCls} space-y-2.5`}>
            <h3 className="font-display text-sm font-semibold">Active Knowledge Articles ({knowledge.length})</h3>
            {knowledge.map((art) => (
              <div key={art.id} className={`${subCls} space-y-1.5 text-xs`}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="rounded bg-[#2EA5AF]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#2EA5AF] mr-2">
                      {art.category}
                    </span>
                    <span className="font-semibold">{art.title}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleToggleArticle(art)}
                      className={`rounded border px-2 py-0.5 text-[10px] cursor-pointer ${
                        art.is_active === 1 ? 'border-emerald-500/40 text-emerald-300' : 'border-white/15 text-stone-400'
                      }`}
                    >
                      {art.is_active === 1 ? 'Active' : 'Disabled'}
                    </button>
                    <button type="button" onClick={() => handleDeleteArticle(art.id)} className="p-1 text-red-400 cursor-pointer">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <p className="text-stone-300 leading-relaxed">{art.content}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SUBTAB 4: USAGE LOGS */}
      {subTab === 'logs' && (
        <div className={cardCls}>
          <h3 className="font-display text-sm font-semibold mb-3 flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-400" /> Recent Afro_cub AI Usage Audit Logs
          </h3>
          {logs.length === 0 ? (
            <p className="text-xs text-stone-400">No AI requests logged yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/10 text-[11px] uppercase text-stone-400">
                  <tr>
                    <th className="py-2 pr-3">Time</th>
                    <th className="py-2 pr-3">Staff</th>
                    <th className="py-2 pr-3">Action</th>
                    <th className="py-2 pr-3">Model</th>
                    <th className="py-2 pr-3 text-right">Est. Tokens</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10 font-mono">
                  {logs.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 pr-3 text-[11px] text-stone-400">
                        {new Date(l.created_at).toLocaleString()}
                      </td>
                      <td className="py-2 pr-3 font-sans">
                        {l.user_name || l.user_id} <span className="text-stone-400">({l.user_role})</span>
                      </td>
                      <td className="py-2 pr-3">{l.action_type}</td>
                      <td className="py-2 pr-3 text-[11px] text-[#C7A6C7]">{l.model_used}</td>
                      <td className="py-2 pr-3 text-right">{l.tokens_estimated}</td>
                      <td className="py-2">
                        {l.success === 1 ? (
                          <span className="text-emerald-400">OK</span>
                        ) : (
                          <span className="text-red-400" title={l.error_message || ''}>
                            ERR
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
