import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Briefcase,
  Camera,
  CheckCircle2,
  Clock,
  MessageSquare,
  RefreshCw,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { TodayOverviewPayload, UserProfile } from '../types';

interface TodayAndSearchPanelProps {
  user: UserProfile;
  darkMode?: boolean;
  onNavigateTab?: (tab: string) => void;
  onOpenChat?: (chatId: string) => void;
}

interface SearchResultsPayload {
  results: {
    clients?: Array<{ id: string; name: string; phone: string | null; email: string | null }>;
    staff?: Array<{ id: string; name: string; role: string; email: string | null }>;
    jobs?: Array<{ id: string; job_number: string; client_name: string; job_title: string; status: string; job_date: string }>;
    studioTransactions?: Array<{ id: string; tx_ref: string; client_name: string; service_type: string; tx_date: string; balance_rwf: number }>;
    photoTasks?: Array<{ id: string; tx_ref: string; client_name: string; service_type: string; status: string; expected_delivery_datetime: string }>;
    contractors?: Array<{ id: string; name: string; phone: string; specialization: string }>;
    otherServices?: Array<{ id: string; tx_ref: string; client_name: string | null; contractor_name: string; service_description: string; work_date: string }>;
  };
}

export const TodayAndSearchPanel: React.FC<TodayAndSearchPanelProps> = ({
  user,
  darkMode = true,
  onNavigateTab,
  onOpenChat,
}) => {
  const [todayData, setTodayData] = useState<TodayOverviewPayload | null>(null);
  const [loadingToday, setLoadingToday] = useState(false);
  const [reminderStatus, setReminderStatus] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [searchRes, setSearchRes] = useState<SearchResultsPayload['results'] | null>(null);
  const [searching, setSearching] = useState(false);

  const loadToday = async () => {
    setLoadingToday(true);
    try {
      const res = await apiRequest<TodayOverviewPayload>('/api/today');
      setTodayData(res);
    } finally {
      setLoadingToday(false);
    }
  };

  useEffect(() => {
    loadToday().catch(() => {});
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setSearchRes(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setSearching(true);
      apiRequest<SearchResultsPayload>(`/api/search?q=${encodeURIComponent(q)}`)
        .then((res) => setSearchRes(res.results || {}))
        .catch(() => {})
        .finally(() => setSearching(false));
    }, 240);
    return () => window.clearTimeout(timer);
  }, [query]);

  const handleRunReminders = async () => {
    setReminderStatus(null);
    try {
      const res = await apiRequest<{ ok: boolean; remindersSent: number }>('/api/reminders/run', {
        method: 'POST',
      });
      setReminderStatus(`Deadline & overdue scan complete: ${res.remindersSent} new notifications dispatched.`);
    } catch (err) {
      setReminderStatus(err instanceof Error ? err.message : 'Could not run deadline check.');
    }
  };

  const cardCls = darkMode
    ? 'rounded-2xl border border-white/10 bg-[#14161B] p-5 text-white'
    : 'rounded-2xl border border-stone-200 bg-white p-5 text-[#111315] shadow-sm';
  const subCls = darkMode
    ? 'rounded-xl border border-white/10 bg-[#0D0F13] p-3.5'
    : 'rounded-xl border border-stone-200 bg-stone-50 p-3.5';

  const hasFinancialAccess =
    user.role === 'manager' ||
    user.role === 'receptionist' ||
    (user.role === 'agent' && Boolean(user.agent_permissions?.modules?.financial_management?.enabled));

  return (
    <div className="space-y-5">
      {/* Header + Global Permission-Aware Search */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold flex items-center gap-2">
              <Clock className="h-5 w-5 text-[#2EA5AF]" />
              Today Action Queue ({todayData?.kigaliToday || 'Africa/Kigali'})
            </h2>
            <p className="text-xs text-stone-400">
              Urgent orders, overdue deadlines, undelivered photo sessions, and unified permission-aware search.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRunReminders}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/25 cursor-pointer"
            >
              <BellRing className="h-3.5 w-3.5" /> Run Deadline Check
            </button>
            <button
              type="button"
              onClick={() => loadToday().catch(() => {})}
              disabled={loadingToday}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 px-3 py-1.5 text-xs hover:bg-white/10 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingToday ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        {reminderStatus && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{reminderStatus}</span>
          </div>
        )}

        {/* Global Search Input */}
        <div className="mt-4 relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-stone-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Global permission-aware search: Job # / STX # / OTH #, client, staff, contractor..."
            className={`w-full rounded-xl border py-2.5 pl-9 pr-9 text-xs ${
              darkMode
                ? 'border-white/15 bg-[#0A0C10] text-white placeholder-stone-500 focus:border-[#2EA5AF] focus:outline-none'
                : 'border-stone-300 bg-stone-50 text-[#111315] focus:outline-none'
            }`}
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-stone-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Live Search Results */}
        {searchRes && (
          <div className="mt-3 rounded-xl border border-[#2EA5AF]/30 bg-[#0A0C10] p-4 space-y-3 text-xs">
            <p className="text-[11px] font-semibold uppercase text-[#2EA5AF]">
              {searching ? 'Searching...' : `Search Matches for "${query.trim()}"`}
            </p>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {searchRes.jobs && searchRes.jobs.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-semibold text-stone-300">Job Cards ({searchRes.jobs.length})</p>
                  {searchRes.jobs.map((j) => (
                    <div key={j.id} className="rounded-lg border border-white/10 p-2">
                      <span className="font-mono text-emerald-400">{j.job_number}</span> · {j.client_name}
                      <p className="text-stone-400 truncate">{j.job_title} ({j.status})</p>
                    </div>
                  ))}
                </div>
              )}
              {searchRes.photoTasks && searchRes.photoTasks.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-semibold text-stone-300">Photo Tasks ({searchRes.photoTasks.length})</p>
                  {searchRes.photoTasks.map((pt) => (
                    <div key={pt.id} className="rounded-lg border border-white/10 p-2">
                      <span className="font-mono text-[#2EA5AF]">{pt.tx_ref}</span> · {pt.client_name}
                      <p className="text-stone-400 truncate">{pt.service_type} ({pt.status})</p>
                    </div>
                  ))}
                </div>
              )}
              {searchRes.clients && searchRes.clients.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-semibold text-stone-300">Customers ({searchRes.clients.length})</p>
                  {searchRes.clients.map((c) => (
                    <div key={c.id} className="rounded-lg border border-white/10 p-2">
                      <p className="font-medium">{c.name}</p>
                      <p className="font-mono text-stone-400">{c.phone || c.email || '—'}</p>
                    </div>
                  ))}
                </div>
              )}
              {searchRes.studioTransactions && searchRes.studioTransactions.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-semibold text-stone-300">Studio Ledger ({searchRes.studioTransactions.length})</p>
                  {searchRes.studioTransactions.map((st) => (
                    <div key={st.id} className="rounded-lg border border-white/10 p-2">
                      <span className="font-mono text-emerald-400">{st.tx_ref}</span> · {st.client_name}
                      <p className="font-mono text-stone-400">Bal: {st.balance_rwf.toLocaleString()} RWF</p>
                    </div>
                  ))}
                </div>
              )}
              {searchRes.contractors && searchRes.contractors.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-semibold text-stone-300">Contractors ({searchRes.contractors.length})</p>
                  {searchRes.contractors.map((ctr) => (
                    <div key={ctr.id} className="rounded-lg border border-white/10 p-2">
                      <p className="font-medium">{ctr.name}</p>
                      <p className="text-stone-400">{ctr.specialization} · {ctr.phone}</p>
                    </div>
                  ))}
                </div>
              )}
              {searchRes.otherServices && searchRes.otherServices.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-semibold text-stone-300">Other Services ({searchRes.otherServices.length})</p>
                  {searchRes.otherServices.map((o) => (
                    <div key={o.id} className="rounded-lg border border-white/10 p-2">
                      <span className="font-mono text-amber-400">{o.tx_ref}</span> · {o.contractor_name}
                      <p className="text-stone-400 truncate">{o.service_description}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* KPI Cards */}
      {todayData && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <button
              type="button"
              onClick={() => onNavigateTab?.('chats')}
              className={`${subCls} text-left hover:border-amber-500/40 cursor-pointer`}
            >
              <p className="text-[11px] text-stone-400">Urgent / Overdue Jobs</p>
              <p className="mt-1 font-mono text-lg font-bold text-amber-400 tabular-nums">
                {todayData.counts.urgentJobs} / {todayData.counts.overdueJobs}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab?.('chats')}
              className={`${subCls} text-left hover:border-[#C7A6C7]/40 cursor-pointer`}
            >
              <p className="text-[11px] text-stone-400">Awaiting Approval</p>
              <p className="mt-1 font-mono text-lg font-bold text-[#C7A6C7] tabular-nums">
                {todayData.counts.awaitingApproval}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab?.('undelivered')}
              className={`${subCls} text-left hover:border-[#2EA5AF]/40 cursor-pointer`}
            >
              <p className="text-[11px] text-stone-400">Undelivered Photos</p>
              <p className="mt-1 font-mono text-lg font-bold text-[#2EA5AF] tabular-nums">
                {todayData.counts.undeliveredPhotos}
                {todayData.counts.overduePhotos > 0 && (
                  <span className="ml-1.5 text-xs text-red-400">({todayData.counts.overduePhotos} late)</span>
                )}
              </p>
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab?.('chats')}
              className={`${subCls} text-left hover:border-emerald-500/40 cursor-pointer`}
            >
              <p className="text-[11px] text-stone-400">Unread Client Chats</p>
              <p className="mt-1 font-mono text-lg font-bold text-emerald-400 tabular-nums">
                {todayData.counts.unreadClientThreads}
              </p>
            </button>

            {hasFinancialAccess && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigateTab?.('balances')}
                  className={`${subCls} text-left hover:border-rose-500/40 cursor-pointer`}
                >
                  <p className="text-[11px] text-stone-400">Customer Balances Due</p>
                  <p className="mt-1 font-mono text-sm font-bold text-rose-400 tabular-nums">
                    {todayData.counts.totalCustomerBalancesDueRwf.toLocaleString()} RWF
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => onNavigateTab?.('contractors')}
                  className={`${subCls} text-left hover:border-amber-500/40 cursor-pointer`}
                >
                  <p className="text-[11px] text-stone-400">Contractor Payables</p>
                  <p className="mt-1 font-mono text-sm font-bold text-amber-300 tabular-nums">
                    {todayData.counts.contractorPayablesRwf.toLocaleString()} RWF
                  </p>
                </button>
              </>
            )}
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Priority Jobs */}
            <div className={cardCls}>
              <h3 className="font-display text-sm font-semibold flex items-center gap-2 mb-3">
                <Briefcase className="h-4 w-4 text-[#C7A6C7]" />
                Priority &amp; Overdue Job Cards ({todayData.urgentJobs.length})
              </h3>
              {todayData.urgentJobs.length === 0 ? (
                <p className="text-xs text-stone-400">No urgent or open job cards pending.</p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {todayData.urgentJobs.map((j) => {
                    const isOver = todayData.overdueJobs.some((oj) => oj.id === j.id);
                    return (
                      <div key={j.id} className={`${subCls} flex items-center justify-between gap-2 text-xs`}>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-semibold">{j.job_number}</span>
                            {Number(j.is_urgent) === 1 && (
                              <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] font-bold text-red-300">
                                URGENT
                              </span>
                            )}
                            {isOver && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                                <AlertTriangle className="h-3 w-3" /> OVERDUE
                              </span>
                            )}
                          </div>
                          <p className="font-medium truncate">{j.job_title} — {j.client_name}</p>
                          <p className="text-[11px] text-stone-400">
                            Assigned: {j.assigned_worker_name || 'Unassigned'} · Due: {j.deadline_date || j.job_date}
                          </p>
                        </div>
                        {j.chat_id && onOpenChat && (
                          <button
                            type="button"
                            onClick={() => onOpenChat(j.chat_id!)}
                            className="shrink-0 rounded-lg border border-white/15 px-2.5 py-1 text-[11px] hover:bg-white/10 cursor-pointer"
                          >
                            Open Chat
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Undelivered Photo Tasks */}
            <div className={cardCls}>
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-display text-sm font-semibold flex items-center gap-2">
                  <Camera className="h-4 w-4 text-[#2EA5AF]" />
                  Undelivered Studio Photos ({todayData.undeliveredPhotos.length})
                </h3>
                {onNavigateTab && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('undelivered')}
                    className="text-xs text-[#2EA5AF] underline cursor-pointer"
                  >
                    Open Full Queue
                  </button>
                )}
              </div>
              {todayData.undeliveredPhotos.length === 0 ? (
                <p className="text-xs text-stone-400">All studio photography sessions are delivered.</p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {todayData.undeliveredPhotos.map((pt) => (
                    <div key={pt.id} className={`${subCls} flex items-center justify-between gap-2 text-xs`}>
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-semibold text-[#2EA5AF]">{pt.tx_ref}</span>
                          {pt.is_overdue && (
                            <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] font-bold text-red-300">
                              OVERDUE
                            </span>
                          )}
                        </div>
                        <p className="font-medium">
                          {pt.client_name} · {pt.service_type}
                        </p>
                        <p className="text-[11px] font-mono text-stone-400">
                          Due: {pt.expected_delivery_datetime.replace('T', ' ')} · Photographer: {pt.photographer_name || 'Pool'}
                        </p>
                      </div>
                      <span className="rounded-lg bg-white/10 px-2 py-1 text-[10px] font-semibold">
                        {pt.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Unread Client Threads */}
            {todayData.unreadClientThreads.length > 0 && (
              <div className={cardCls}>
                <h3 className="font-display text-sm font-semibold flex items-center gap-2 mb-3">
                  <MessageSquare className="h-4 w-4 text-emerald-400" />
                  Unread Client Conversations ({todayData.unreadClientThreads.length})
                </h3>
                <div className="space-y-2">
                  {todayData.unreadClientThreads.map((ch) => (
                    <div key={ch.id} className={`${subCls} flex items-center justify-between gap-2 text-xs`}>
                      <div>
                        <p className="font-semibold">{ch.client_name || ch.title}</p>
                        <p className="text-[11px] text-stone-400">{ch.unread_count || 1} unread client messages</p>
                      </div>
                      {onOpenChat && (
                        <button
                          type="button"
                          onClick={() => onOpenChat(ch.id)}
                          className="rounded-lg bg-[#0E5D2D] px-3 py-1 text-[11px] font-semibold text-white cursor-pointer"
                        >
                          Reply
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Top Customer Balances Due */}
            {hasFinancialAccess && todayData.balancesDue.length > 0 && (
              <div className={cardCls}>
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-display text-sm font-semibold flex items-center gap-2">
                    <Wallet className="h-4 w-4 text-rose-400" />
                    Top Customer Balances Due
                  </h3>
                  {onNavigateTab && (
                    <button
                      type="button"
                      onClick={() => onNavigateTab('balances')}
                      className="text-xs text-rose-400 underline cursor-pointer"
                    >
                      Collect Payments
                    </button>
                  )}
                </div>
                <div className="space-y-2">
                  {todayData.balancesDue.slice(0, 6).map((b) => (
                    <div key={`${b.source_type}_${b.source_id}`} className={`${subCls} flex items-center justify-between text-xs font-mono`}>
                      <span>
                        <span className="text-emerald-400">{b.source_ref}</span> ·{' '}
                        <span className="font-sans font-medium">{b.client_name}</span>
                      </span>
                      <span className="font-bold text-rose-400 tabular-nums">
                        {b.balance_rwf.toLocaleString()} RWF
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
