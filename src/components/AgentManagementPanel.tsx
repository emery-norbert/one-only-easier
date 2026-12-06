import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Lock,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  UserPlus,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type {
  AgentActionKey,
  AgentModuleKey,
  AgentPermissionSet,
  PermissionAuditLog,
  StaffMember,
} from '../types';

const MODULE_META: Array<{ key: AgentModuleKey; label: string; desc: string }> = [
  { key: 'customer_management', label: 'Customer Management', desc: 'Client chats, new client onboarding, profiles' },
  { key: 'job_card_management', label: 'Job Card Management', desc: 'Create, assign, review & approve job cards' },
  { key: 'studio_management', label: 'Studio & Photo Delivery', desc: 'Studio cashier log, photo queue & final delivery' },
  { key: 'financial_management', label: 'Balances, Payments & Other Services', desc: 'Record payments, view RWF & contractors' },
  { key: 'employee_management', label: 'Staff & Contractors Directory', desc: 'Manage contractors & view employee availability' },
  { key: 'website_management', label: 'Website & Promotion Studio', desc: 'Edit sections, org chart, covers & promotions' },
  { key: 'ai_management', label: 'AI Management', desc: 'Configure Afro_cub AI controls & knowledge base' },
  { key: 'reporting', label: 'Daily Reports & Analytics', desc: 'View reports, export PDFs & department analytics' },
];

const ACTION_COLUMNS: Array<{ key: AgentActionKey; label: string }> = [
  { key: 'view', label: 'View' },
  { key: 'create', label: 'Create' },
  { key: 'edit', label: 'Edit' },
  { key: 'assign', label: 'Assign' },
  { key: 'approve', label: 'Approve' },
  { key: 'record_payment', label: 'Pay' },
  { key: 'deliver', label: 'Deliver' },
  { key: 'export', label: 'Export' },
];

function createPresetModules(preset: 'frontdesk' | 'cashier' | 'web_ai' | 'minimal'): AgentPermissionSet['modules'] {
  const base: AgentPermissionSet['modules'] = {
    customer_management: { enabled: false, actions: { view: false, create: false, edit: false } },
    job_card_management: { enabled: false, actions: { view: false, create: false, edit: false, assign: false, approve: false } },
    studio_management: { enabled: false, actions: { view: false, create: false, edit: false, assign: false, deliver: false } },
    financial_management: { enabled: false, actions: { view: false, create: false, record_payment: false, export: false } },
    employee_management: { enabled: false, actions: { view: false, create: false, edit: false } },
    website_management: { enabled: false, actions: { view: false, create: false, edit: false, publish: false } },
    ai_management: { enabled: false, actions: { view: false, create: false, edit: false } },
    reporting: { enabled: false, actions: { view: false, create: false, export: false } },
  };
  if (preset === 'frontdesk') {
    base.customer_management = { enabled: true, actions: { view: true, create: true, edit: true } };
    base.job_card_management = { enabled: true, actions: { view: true, create: true, edit: true, assign: true, approve: true } };
    base.studio_management = { enabled: true, actions: { view: true, create: true, edit: true, assign: true, deliver: true } };
  } else if (preset === 'cashier') {
    base.studio_management = { enabled: true, actions: { view: true, create: true, edit: false, deliver: false } };
    base.financial_management = { enabled: true, actions: { view: true, create: true, record_payment: true, export: true } };
    base.reporting = { enabled: true, actions: { view: true, create: true, export: true } };
  } else if (preset === 'web_ai') {
    base.website_management = { enabled: true, actions: { view: true, create: true, edit: true, publish: true } };
    base.ai_management = { enabled: true, actions: { view: true, create: true, edit: true } };
  } else {
    base.customer_management = { enabled: true, actions: { view: true } };
  }
  return base;
}

export const AgentManagementPanel: React.FC = () => {
  const [agents, setAgents] = useState<StaffMember[]>([]);
  const [logs, setLogs] = useState<PermissionAuditLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Create form
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newDept, setNewDept] = useState<AgentPermissionSet['assigned_department']>('all');
  const [newNotes, setNewNotes] = useState('');
  const [creating, setCreating] = useState(false);

  // Edit Permissions modal
  const [editingAgent, setEditingAgent] = useState<StaffMember | null>(null);
  const [editDept, setEditDept] = useState<AgentPermissionSet['assigned_department']>('all');
  const [editNotes, setEditNotes] = useState('');
  const [editDeptsScope, setEditDeptsScope] = useState<Array<'studio' | 'design' | 'other'>>(['studio', 'design', 'other']);
  const [editAllowPastReports, setEditAllowPastReports] = useState(false);
  const [editModules, setEditModules] = useState<AgentPermissionSet['modules']>(createPresetModules('frontdesk'));
  const [savingPerms, setSavingPerms] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [agentsRes, logsRes] = await Promise.all([
        apiRequest<{ agents: StaffMember[] }>('/api/manager/agents'),
        apiRequest<{ logs: PermissionAuditLog[] }>('/api/manager/permission-logs'),
      ]);
      setAgents(agentsRes.agents || []);
      setLogs(logsRes.logs || []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load agent accounts.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData().catch(() => {});
  }, []);

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedback(null);
    setCreating(true);
    try {
      await apiRequest('/api/manager/agents', {
        method: 'POST',
        body: JSON.stringify({
          name: newName,
          email: newEmail,
          phone: newPhone || undefined,
          password: newPassword,
          assignedDepartment: newDept,
          notes: newNotes,
          permissions: {
            modules: createPresetModules('frontdesk'),
            scope: { departments: ['studio', 'design', 'other'], allowPastReportsEdit: false },
          },
        }),
      });
      setShowCreate(false);
      setNewName('');
      setNewEmail('');
      setNewPhone('');
      setNewPassword('');
      setNewNotes('');
      setFeedback('Agent account created with customizable role permissions.');
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not create agent account.');
    } finally {
      setCreating(false);
    }
  };

  const openPermissionEditor = (agent: StaffMember) => {
    const p = agent.agent_permissions;
    setEditingAgent(agent);
    setEditDept(p?.assigned_department || 'all');
    setEditNotes(p?.notes || '');
    setEditDeptsScope(p?.scope?.departments || ['studio', 'design', 'other']);
    setEditAllowPastReports(Boolean(p?.scope?.allowPastReportsEdit));
    setEditModules(p?.modules ? JSON.parse(JSON.stringify(p.modules)) : createPresetModules('minimal'));
  };

  const toggleModuleEnabled = (modKey: AgentModuleKey) => {
    setEditModules((prev) => {
      const cur = prev[modKey] || { enabled: false, actions: {} };
      const nextEnabled = !cur.enabled;
      return {
        ...prev,
        [modKey]: {
          enabled: nextEnabled,
          actions: {
            ...cur.actions,
            view: nextEnabled ? true : false,
          },
        },
      };
    });
  };

  const toggleModuleAction = (modKey: AgentModuleKey, actKey: AgentActionKey) => {
    setEditModules((prev) => {
      const cur = prev[modKey] || { enabled: false, actions: {} };
      const nextVal = !cur.actions?.[actKey];
      return {
        ...prev,
        [modKey]: {
          enabled: nextVal ? true : cur.enabled,
          actions: {
            ...cur.actions,
            [actKey]: nextVal,
          },
        },
      };
    });
  };

  const handleSavePermissions = async () => {
    if (!editingAgent) return;
    setSavingPerms(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/manager/agents/${editingAgent.id}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({
          assignedDepartment: editDept,
          notes: editNotes,
          modules: editModules,
          scope: {
            departments: editDeptsScope,
            allowPastReportsEdit: editAllowPastReports,
          },
        }),
      });
      setFeedback(`Updated permissions for ${editingAgent.name} and pushed live to their session.`);
      setEditingAgent(null);
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update agent permissions.');
    } finally {
      setSavingPerms(false);
    }
  };

  const handleToggleLock = async (agent: StaffMember) => {
    setErrorMsg(null);
    try {
      await apiRequest(`/api/manager/staff/${agent.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isLocked: agent.is_locked === 0 }),
      });
      await loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to change account lock status.');
    }
  };

  const inputCls =
    'mt-1 w-full rounded-lg border border-white/15 bg-[#0D0F13] px-3 py-2 text-xs text-white focus:border-[#C7A6C7] focus:outline-none';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#14161B] p-5">
        <div>
          <h3 className="font-display text-base font-semibold text-white flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[#C7A6C7]" />
            Agent Accounts & Granular Permission Control
          </h3>
          <p className="text-xs text-stone-400">
            Assign flexible scoped authority per module and action. Permission updates sync immediately to active agent workspaces.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#C7A6C7] px-3.5 py-2 text-xs font-semibold text-[#0B0A0E] hover:bg-[#d8bdd8] cursor-pointer"
        >
          <UserPlus className="h-3.5 w-3.5" />
          New Agent Account
        </button>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-300">
          {errorMsg}
        </div>
      )}

      {/* Create Agent Form */}
      {showCreate && (
        <form onSubmit={handleCreateAgent} className="rounded-2xl border border-white/15 bg-[#14161B] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="font-display text-sm font-semibold text-white">Create Delegated Agent Account</h4>
            <button type="button" onClick={() => setShowCreate(false)} className="text-stone-400 hover:text-white cursor-pointer">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="block text-[11px] text-stone-400">Full Name *</label>
              <input type="text" required value={newName} onChange={(e) => setNewName(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className="block text-[11px] text-stone-400">Email *</label>
              <input type="email" required value={newEmail} onChange={(e) => setNewEmail(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className="block text-[11px] text-stone-400">Phone</label>
              <input type="text" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} placeholder="+25078..." className={inputCls} />
            </div>
            <div>
              <label className="block text-[11px] text-stone-400">Initial Password (min 6 chars) *</label>
              <input type="password" required minLength={6} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={inputCls} />
            </div>
            <div>
              <label className="block text-[11px] text-stone-400">Assigned Department</label>
              <select
                value={newDept}
                onChange={(e) => setNewDept(e.target.value as AgentPermissionSet['assigned_department'])}
                className={inputCls}
              >
                <option value="all">All Departments</option>
                <option value="studio">Cinematography / Studio</option>
                <option value="design">Designing Department</option>
                <option value="other">Other Services & Contractors</option>
                <option value="service">Front Desk Service</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-stone-400">Role Notes</label>
              <input type="text" value={newNotes} onChange={(e) => setNewNotes(e.target.value)} placeholder="e.g., Shift supervisor" className={inputCls} />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowCreate(false)} className="rounded-lg border border-white/15 px-3 py-2 text-xs text-stone-300 cursor-pointer">
              Cancel
            </button>
            <button type="submit" disabled={creating} className="rounded-lg bg-[#C7A6C7] px-4 py-2 text-xs font-semibold text-[#0B0A0E] cursor-pointer">
              {creating ? 'Creating...' : 'Create Agent Account'}
            </button>
          </div>
        </form>
      )}

      {/* Agent Accounts List */}
      <div className="rounded-2xl border border-white/10 bg-[#14161B] p-5 space-y-3">
        <h4 className="font-display text-sm font-semibold text-white">
          Configured Agents ({agents.length})
        </h4>
        {loading && agents.length === 0 ? (
          <p className="text-xs text-stone-400">Loading agent roster...</p>
        ) : agents.length === 0 ? (
          <p className="text-xs text-stone-400">No delegated Agent accounts yet.</p>
        ) : (
          <div className="space-y-2.5">
            {agents.map((ag) => {
              const mods = ag.agent_permissions?.modules;
              const enabledMods = mods
                ? MODULE_META.filter((m) => mods[m.key]?.enabled).map((m) => m.label)
                : [];
              return (
                <div
                  key={ag.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0D0F13] p-4 text-xs"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-white">{ag.name}</span>
                      <span className="font-mono text-[11px] text-stone-400">{ag.email}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          ag.is_locked
                            ? 'bg-red-500/20 text-red-300'
                            : ag.is_online
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-white/10 text-stone-300'
                        }`}
                      >
                        {ag.is_locked ? 'Locked' : ag.is_online ? 'Online' : 'Active'}
                      </span>
                      <span className="rounded bg-[#C7A6C7]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#E6CEE6]">
                        Dept: {ag.agent_permissions?.assigned_department || 'all'}
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-400">
                      Enabled modules: {enabledMods.length > 0 ? enabledMods.join(' · ') : 'None (Restricted)'}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openPermissionEditor(ag)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15 cursor-pointer"
                    >
                      <ShieldCheck className="h-3.5 w-3.5 text-[#C7A6C7]" />
                      Edit Permissions
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleLock(ag)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer ${
                        ag.is_locked
                          ? 'border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10'
                          : 'border-red-500/30 text-red-300 hover:bg-red-500/10'
                      }`}
                    >
                      {ag.is_locked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                      {ag.is_locked ? 'Unlock' : 'Lock'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Permission Audit Logs */}
      <div className="rounded-2xl border border-white/10 bg-[#14161B] p-5 space-y-3">
        <h4 className="font-display text-sm font-semibold text-white flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-amber-400" />
          Permission Change Audit Log ({logs.length})
        </h4>
        <div className="max-h-60 overflow-y-auto space-y-2 text-xs">
          {logs.length === 0 ? (
            <p className="text-stone-400">No permission changes recorded yet.</p>
          ) : (
            logs.map((l) => (
              <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#0D0F13] px-3 py-2">
                <div>
                  <span className="font-semibold text-white">{l.actor_name}</span>{' '}
                  <span className="text-stone-400">({l.action.replace('_', ' ')})</span> →{' '}
                  <span className="text-[#C7A6C7]">{l.target_user_name || l.target_user_id}</span>
                </div>
                <span className="font-mono text-[10px] text-stone-500">
                  {new Date(l.created_at).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Permission Matrix Modal */}
      {editingAgent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 overflow-y-auto">
          <div className="w-full max-w-4xl rounded-2xl border border-white/15 bg-[#14161B] p-5 text-white shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h4 className="font-display text-base font-semibold">
                  Permission Matrix — {editingAgent.name}
                </h4>
                <p className="text-xs text-stone-400">{editingAgent.email}</p>
              </div>
              <button type="button" onClick={() => setEditingAgent(null)} className="text-stone-400 hover:text-white cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="text-stone-400 font-medium">Quick Presets:</span>
              <button type="button" onClick={() => setEditModules(createPresetModules('frontdesk'))} className="rounded border border-white/15 bg-white/5 px-2.5 py-1 hover:bg-white/10 cursor-pointer">
                Front Desk Supervisor
              </button>
              <button type="button" onClick={() => setEditModules(createPresetModules('cashier'))} className="rounded border border-white/15 bg-white/5 px-2.5 py-1 hover:bg-white/10 cursor-pointer">
                Cashier & Balances
              </button>
              <button type="button" onClick={() => setEditModules(createPresetModules('web_ai'))} className="rounded border border-white/15 bg-white/5 px-2.5 py-1 hover:bg-white/10 cursor-pointer">
                Website & AI Admin
              </button>
              <button type="button" onClick={() => setEditModules(createPresetModules('minimal'))} className="rounded border border-white/15 bg-white/5 px-2.5 py-1 hover:bg-white/10 cursor-pointer">
                Minimal View-Only
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
              <div>
                <label className="block text-[11px] text-stone-400">Assigned Department</label>
                <select
                  value={editDept}
                  onChange={(e) => setEditDept(e.target.value as AgentPermissionSet['assigned_department'])}
                  className={inputCls}
                >
                  <option value="all">All Departments</option>
                  <option value="studio">Cinematography / Studio</option>
                  <option value="design">Designing Department</option>
                  <option value="other">Other Services</option>
                  <option value="service">Customer Service Desk</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-stone-400">Department Scope</label>
                <div className="mt-2 flex flex-wrap gap-3">
                  {(['studio', 'design', 'other'] as const).map((d) => (
                    <label key={d} className="flex items-center gap-1.5 text-[11px] capitalize cursor-pointer">
                      <input
                        type="checkbox"
                        checked={editDeptsScope.includes(d)}
                        onChange={(e) =>
                          setEditDeptsScope((prev) =>
                            e.target.checked ? [...prev, d] : prev.filter((x) => x !== d)
                          )
                        }
                      />
                      {d}
                    </label>
                  ))}
                </div>
              </div>
              <div className="flex items-end pb-1">
                <label className="flex items-center gap-2 text-[11px] text-stone-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editAllowPastReports}
                    onChange={(e) => setEditAllowPastReports(e.target.checked)}
                  />
                  Allow Editing Locked Past Reports
                </label>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-white/10">
              <table className="w-full text-left text-xs">
                <thead className="bg-white/5 text-[11px] uppercase text-stone-400">
                  <tr>
                    <th className="p-2.5">Module</th>
                    <th className="p-2.5 text-center">Enabled</th>
                    {ACTION_COLUMNS.map((ac) => (
                      <th key={ac.key} className="p-2.5 text-center">{ac.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {MODULE_META.map((mod) => {
                    const mPerm = editModules[mod.key] || { enabled: false, actions: {} };
                    return (
                      <tr key={mod.key} className="hover:bg-white/[0.02]">
                        <td className="p-2.5">
                          <div className="font-semibold text-white">{mod.label}</div>
                          <div className="text-[10px] text-stone-400">{mod.desc}</div>
                        </td>
                        <td className="p-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={Boolean(mPerm.enabled)}
                            onChange={() => toggleModuleEnabled(mod.key)}
                            className="h-4 w-4 cursor-pointer accent-[#C7A6C7]"
                          />
                        </td>
                        {ACTION_COLUMNS.map((ac) => (
                          <td key={ac.key} className="p-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={Boolean(mPerm.actions?.[ac.key])}
                              onChange={() => toggleModuleAction(mod.key, ac.key)}
                              className="h-3.5 w-3.5 cursor-pointer accent-emerald-400"
                            />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div>
              <label className="block text-[11px] text-stone-400">Manager Governance Notes</label>
              <input type="text" value={editNotes} onChange={(e) => setEditNotes(e.target.value)} className={inputCls} />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingAgent(null)}
                className="rounded-lg border border-white/15 px-4 py-2 text-xs text-stone-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingPerms}
                onClick={handleSavePermissions}
                className="rounded-lg bg-[#C7A6C7] px-5 py-2 text-xs font-semibold text-[#0B0A0E] hover:bg-[#d8bdd8] disabled:opacity-50 cursor-pointer"
              >
                {savingPerms ? 'Saving...' : 'Save & Apply Permissions Live'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
