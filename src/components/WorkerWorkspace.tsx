import React, { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  Bot,
  Briefcase,
  CalendarClock,
  Camera,
  CheckCircle2,
  Home,
  Image as ImageIcon,
  MessageSquare,
  Plus,
  Search,
  Send,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { realtimeClient } from '../lib/ws';
import type {
  ChatThread,
  CompanyInfo,
  JobCard,
  JobStatus,
  NotificationItem,
  StaffMember,
  UserProfile,
} from '../types';
import { AfroCubAiPanel } from './AfroCubAiPanel';
import { ChatPanel } from './ChatPanel';
import { CompanyLogo } from './CompanyLogo';
import { FieldPanel } from './FieldPanel';
import { JobCardBadge } from './JobCardBadge';
import { TodayAndSearchPanel } from './TodayAndSearchPanel';
import { UndeliveredPhotosPanel } from './UndeliveredPhotosPanel';
import { UserAccountMenu } from './UserAccountMenu';

interface WorkerWorkspaceProps {
  user: UserProfile;
  company: CompanyInfo | null;
  onUserUpdated?: (user: UserProfile) => void;
  onBackToStorefront: () => void;
  onLogout: () => void;
}

export const WorkerWorkspace: React.FC<WorkerWorkspaceProps> = ({
  user,
  company,
  onUserUpdated,
  onBackToStorefront,
  onLogout,
}) => {
  const isPhotographer =
    user.worker_category_id === 'cat_photographer' ||
    (user.worker_category_name || '').toLowerCase().includes('photo');

  const [tab, setTab] = useState<
    'dashboard' | 'today' | 'chat' | 'jobs' | 'photos' | 'field' | 'ai' | 'notifications'
  >('dashboard');
  const [chats, setChats] = useState<ChatThread[]>([]);
  const [jobs, setJobs] = useState<JobCard[]>([]);
  const [workers, setWorkers] = useState<StaffMember[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [isAvailable, setIsAvailable] = useState(user.is_available === 1);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [quickPrompt, setQuickPrompt] = useState('');

  const [showNewThread, setShowNewThread] = useState(false);
  const [threadTitle, setThreadTitle] = useState('');
  const [threadPeerId, setThreadPeerId] = useState('');
  const [onlineIds, setOnlineIds] = useState<Set<string>>(() => realtimeClient.getOnlineUserIds());

  const loadAll = async () => {
    const [chatRes, jobRes, dirRes, notifRes] = await Promise.all([
      apiRequest<{ chats: ChatThread[] }>('/api/chats'),
      apiRequest<{ jobs: JobCard[] }>('/api/jobs'),
      apiRequest<{ staff: StaffMember[] }>('/api/workmates/directory').catch(() =>
        apiRequest<{ workers: StaffMember[] }>('/api/workers').then((r) => ({ staff: r.workers }))
      ),
      apiRequest<{ notifications: NotificationItem[] }>('/api/notifications'),
    ]);
    setChats(chatRes.chats);
    setJobs(jobRes.jobs);
    setWorkers(dirRes.staff || []);
    setNotifications(notifRes.notifications);
    if (!activeChatId && chatRes.chats.length > 0) {
      setActiveChatId(chatRes.chats[0].id);
    }
  };

  useEffect(() => {
    loadAll().catch(() => {});
    return realtimeClient.subscribePresence((ids) => setOnlineIds(ids));
  }, []);

  useEffect(() => {
    const unsub = realtimeClient.subscribe((evt) => {
      if (
        evt.type === 'chat:created' ||
        evt.type === 'job:created' ||
        evt.type === 'job:updated' ||
        evt.type === 'notification:new' ||
        evt.type === 'message:new' ||
        evt.type === 'chat:read'
      ) {
        loadAll().catch(() => {});
      }
    });
    return unsub;
  }, []);

  const toggleAvailability = async () => {
    const next = !isAvailable;
    setIsAvailable(next);
    await apiRequest('/api/workers/availability', {
      method: 'POST',
      body: JSON.stringify({ isAvailable: next }),
    });
  };

  const handleTickFinished = async (jobId: string) => {
    await apiRequest(`/api/jobs/${jobId}/tick-finished`, { method: 'POST' });
    await loadAll();
  };

  const handleSubmitCompletion = async (
    jobId: string,
    payload: { completionNotes: string; completionAttachmentIds: string[]; photoCount?: number }
  ) => {
    if (payload.photoCount !== undefined) {
      await apiRequest(`/api/jobs/${jobId}`, {
        method: 'PATCH',
        body: JSON.stringify({ photoCount: payload.photoCount }),
      }).catch(() => {});
    }
    await apiRequest(`/api/jobs/${jobId}/complete`, {
      method: 'POST',
      body: JSON.stringify({
        completionNotes: payload.completionNotes,
        completionAttachmentIds: payload.completionAttachmentIds,
      }),
    });
    await loadAll();
  };

  const handleReject = async (jobId: string, reason: string) => {
    await apiRequest(`/api/jobs/${jobId}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    await loadAll();
  };

  const handleUpdateStatus = async (jobId: string, status: JobStatus, extra?: Record<string, unknown>) => {
    await apiRequest(`/api/jobs/${jobId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, ...extra }),
    });
    await loadAll();
  };

  const handleCreateWorkmateChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiRequest<{ chat: ChatThread }>('/api/chats/workmate', {
      method: 'POST',
      body: JSON.stringify({ title: threadTitle, targetUserId: threadPeerId || undefined }),
    });
    setShowNewThread(false);
    setThreadTitle('');
    setThreadPeerId('');
    await loadAll();
    setActiveChatId(res.chat.id);
    setTab('chat');
  };

  const visibleChats = chats.filter(
    (c) => !searchQuery.trim() || c.title.toLowerCase().includes(searchQuery.toLowerCase())
  );
  const activeChat = chats.find((c) => c.id === activeChatId) || visibleChats[0] || chats[0] || null;
  const unreadCount = notifications.filter((n) => n.is_read === 0).length;

  const handleQuickSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (quickPrompt.trim() && activeChat) {
      await apiRequest(`/api/chats/${activeChat.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body: quickPrompt.trim(), messageType: 'text' }),
      });
      setQuickPrompt('');
    }
    setTab('chat');
  };

  const roleLabel = user.worker_category_name || 'Creative Staff';

  return (
    <div className="min-h-screen bg-[#0D0F13] text-stone-100 flex flex-col lg:flex-row pb-16 lg:pb-0">
      {/* Left Sidebar matching reference layout */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col justify-between border-r border-white/[0.08] bg-[#12141B] p-4">
        <div className="space-y-5">
          {/* Brand + Search */}
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <CompanyLogo
                className="h-8 w-auto"
                darkBackground
                onClick={onBackToStorefront}
                ariaLabel="Return to home page"
              />
              <span className="font-display text-xs font-semibold text-white truncate">
                {company?.name || 'ONE AND ONLY DESIGNERS GROUP LTD'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSearchOpen((v) => !v)}
              aria-label="Search workmate chats"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-stone-400 hover:bg-white/5 hover:text-white cursor-pointer"
            >
              <Search className="h-4 w-4" />
            </button>
          </div>

          {searchOpen && (
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter workmate chats..."
              className="w-full rounded-lg border border-white/10 bg-[#0D0F13] px-3 py-1.5 text-xs text-white placeholder:text-stone-500 focus:border-[#2EA5AF] focus:outline-none"
            />
          )}

          {/* Highlighted New Chat Button */}
          <button
            type="button"
            onClick={() => setShowNewThread(true)}
            className="flex w-full items-center gap-2.5 rounded-xl border border-white/15 bg-gradient-to-r from-[#242B35] to-[#191D26] px-3.5 py-2.5 text-xs font-medium text-white hover:border-white/25 transition-colors cursor-pointer"
          >
            <Plus className="h-4 w-4 text-[#7BD7DF]" />
            New Workmate Chat
          </button>

          {/* Features Navigation */}
          <div>
            <p className="px-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-stone-500">
              Features
            </p>
            <nav className="mt-2 space-y-0.5">
              {(
                [
                  ['dashboard', 'Dashboard', Home],
                  ['today', 'Today & Search', CalendarClock],
                  ['chat', `Chat (${chats.length})`, MessageSquare],
                  ['jobs', `Job Cards (${jobs.length})`, Briefcase],
                  ...(isPhotographer ? [['photos', 'Undelivered Photos', ImageIcon] as const] : []),
                  ['field', 'Field Work', Camera],
                  ['ai', 'Afro_cub AI', Bot],
                  ['notifications', `Notifications${unreadCount > 0 ? ` (${unreadCount})` : ''}`, Bell],
                ] as ReadonlyArray<readonly [typeof tab, string, React.ComponentType<{ className?: string }>]>
              ).map(([key, label, Icon]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                    tab === key
                      ? 'bg-white/[0.08] text-white'
                      : 'text-stone-400 hover:bg-white/[0.04] hover:text-stone-100'
                  }`}
                >
                  <Icon className={`h-4 w-4 ${tab === key ? 'text-[#7BD7DF]' : ''}`} />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </nav>
          </div>

          {/* YOUR CHATS (Workmates Only) */}
          <div>
            <p className="px-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-stone-500">
              Your Chats
            </p>
            <div className="mt-2 max-h-48 space-y-0.5 overflow-y-auto">
              {visibleChats.length === 0 ? (
                <p className="px-2.5 py-2 text-[11px] text-stone-500">No workmate chats yet</p>
              ) : (
                visibleChats.slice(0, 8).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setActiveChatId(c.id);
                      setTab('chat');
                    }}
                    className={`block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                      activeChat?.id === c.id && tab === 'chat'
                        ? 'bg-white/[0.08] text-white font-medium'
                        : 'text-stone-400 hover:bg-white/[0.04] hover:text-stone-200'
                    }`}
                  >
                    {c.title}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Bottom Status Card (mirrors bottom-left Pro card cleanly using live availability) */}
        <div className="mt-5 rounded-2xl border border-white/10 bg-gradient-to-br from-[#19262E] via-[#151A22] to-[#111319] p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <CheckCircle2 className={`h-4 w-4 ${isAvailable ? 'text-emerald-400' : 'text-amber-400'}`} />
            <span>{isAvailable ? 'Available for Jobs' : 'Marked Busy'}</span>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-stone-400">
            Role: <span className="text-stone-200">{roleLabel}</span>. Reception checks your status before sending new cards.
          </p>
          <button
            type="button"
            onClick={toggleAvailability}
            className="mt-3 w-full rounded-lg bg-white py-2 text-xs font-semibold text-[#0D0F13] hover:bg-stone-200 transition-colors cursor-pointer"
          >
            {isAvailable ? 'Switch to Busy' : 'Set Available'}
          </button>
        </div>
      </aside>

      {/* Main Panel */}
      <div className="relative flex-1 min-w-0 flex flex-col">
        {/* Top Atmospheric Teal Radial Mist */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_at_50%_0%,rgba(46,165,175,0.22),transparent_65%)]"
        />

        {/* Top Bar inside Main Panel */}
        <header className="relative z-10 flex items-center justify-between gap-4 px-5 py-4 sm:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <span className="rounded-full border border-white/10 bg-white/[0.05] px-3.5 py-1.5 text-xs font-medium text-stone-200 whitespace-nowrap truncate">
              {roleLabel}
            </span>
          </div>

          <nav className="flex items-center gap-5 text-xs text-stone-400">
            <button
              type="button"
              onClick={() => setTab('dashboard')}
              className={`hidden sm:inline hover:text-white cursor-pointer whitespace-nowrap ${
                tab === 'dashboard' ? 'text-white font-semibold' : ''
              }`}
            >
              Dashboard
            </button>
            <button
              type="button"
              onClick={() => setTab('field')}
              className={`hidden sm:inline hover:text-white cursor-pointer whitespace-nowrap ${
                tab === 'field' ? 'text-white font-semibold' : ''
              }`}
            >
              Field Work
            </button>
            <button
              type="button"
              onClick={onBackToStorefront}
              className="hidden sm:inline hover:text-white cursor-pointer whitespace-nowrap"
            >
              Public Site
            </button>
            <UserAccountMenu
              user={user}
              lang={user.preferred_language || 'en'}
              darkMode
              onChangeLang={(nextLang) => {
                apiRequest<{ user: UserProfile }>('/api/account/profile', {
                  method: 'PATCH',
                  body: JSON.stringify({ preferredLanguage: nextLang }),
                })
                  .then((r) => onUserUpdated?.(r.user))
                  .catch(() => {});
              }}
              onUserUpdated={(u) => onUserUpdated?.(u)}
              onLogout={onLogout}
            />
          </nav>
        </header>

        <main className="relative z-10 flex-1 px-5 pb-8 sm:px-8">
          {/* ============================================================== */}
          {/* VIEW 0: REFERENCE HERO DASHBOARD                                */}
          {/* ============================================================== */}
          {tab === 'dashboard' && (
            <div className="mx-auto flex max-w-3xl flex-col items-center pt-8 sm:pt-14 text-center">
              {/* Central Glowing Glass Orb */}
              <div
                aria-hidden="true"
                className="h-16 w-16 rounded-full bg-[radial-gradient(circle_at_30%_28%,#B8F5FA_0%,#3DB8C4_42%,#104B5A_75%,#09161D_100%)] shadow-[0_0_45px_rgba(46,165,175,0.45)] ring-1 ring-white/25"
              />
              <p className="mt-5 text-[11px] font-medium uppercase tracking-[0.22em] text-stone-400">
                Welcome Back
              </p>
              <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                Bring your creative work to life today
              </h1>

              {/* Central Quick Action Input Box */}
              <form
                onSubmit={handleQuickSend}
                className="mt-7 w-full rounded-2xl border border-white/10 bg-[#151821]/95 p-4 text-left shadow-xl"
              >
                <input
                  type="text"
                  value={quickPrompt}
                  onChange={(e) => setQuickPrompt(e.target.value)}
                  placeholder={
                    activeChat
                      ? `Send a message to ${activeChat.title} or pick an action below...`
                      : 'Open a workmate thread, check assigned job cards, or log field work...'
                  }
                  className="w-full bg-transparent text-sm text-white placeholder:text-stone-500 focus:outline-none"
                />

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowNewThread(true)}
                      title="New Workmate Chat"
                      className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-stone-300 hover:bg-white/10 hover:text-white cursor-pointer"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('jobs')}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-stone-200 hover:bg-white/10 cursor-pointer"
                    >
                      <Briefcase className="h-3.5 w-3.5 text-[#7BD7DF]" />
                      Job Cards ({jobs.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTab('field')}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-stone-200 hover:bg-white/10 cursor-pointer"
                    >
                      <Camera className="h-3.5 w-3.5 text-[#7BD7DF]" />
                      Log Field Shoot
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={toggleAvailability}
                      className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs text-stone-300 hover:bg-white/10 cursor-pointer"
                    >
                      {isAvailable ? 'Available' : 'Busy'}
                    </button>
                    <button
                      type="submit"
                      aria-label="Send or open chat"
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-[#0D0F13] hover:bg-stone-200 cursor-pointer"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </form>

              {/* 3 Glass Bento Action Cards */}
              <div className="mt-4 grid w-full grid-cols-1 gap-3.5 text-left sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() => setTab('chat')}
                  className="group rounded-2xl border border-white/10 bg-[#141720]/90 p-4 hover:border-[#2EA5AF]/50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-stone-200">
                      <MessageSquare className="h-4 w-4" />
                    </div>
                    <ArrowUpRight className="h-4 w-4 text-stone-500 group-hover:text-white transition-colors" />
                  </div>
                  <h3 className="mt-4 font-display text-sm font-semibold text-white">
                    Workmate Chat
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-stone-400">
                    Ask Reception questions, send design proof screenshots, and upload media files.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setTab('jobs')}
                  className="group rounded-2xl border border-white/10 bg-[#141720]/90 p-4 hover:border-[#2EA5AF]/50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-stone-200">
                      <Briefcase className="h-4 w-4" />
                    </div>
                    <ArrowUpRight className="h-4 w-4 text-stone-500 group-hover:text-white transition-colors" />
                  </div>
                  <h3 className="mt-4 font-display text-sm font-semibold text-white">
                    Assigned Job Cards
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-stone-400">
                    {jobs.length} assigned cards. Tick jobs finished or reject briefs with a reason.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setTab('field')}
                  className="group rounded-2xl border border-white/10 bg-[#141720]/90 p-4 hover:border-[#2EA5AF]/50 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-stone-200">
                      <Camera className="h-4 w-4" />
                    </div>
                    <ArrowUpRight className="h-4 w-4 text-stone-500 group-hover:text-white transition-colors" />
                  </div>
                  <h3 className="mt-4 font-display text-sm font-semibold text-white">
                    Field Work Logger
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-stone-400">
                    Log outside photo & video shoots directly into Reception daily reports.
                  </p>
                </button>
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* VIEW 1: WORKMATE CHAT                                          */}
          {/* ============================================================== */}
          {tab === 'chat' && (
            <div className="mt-2 grid grid-cols-1 gap-5 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-4">
                <div className="rounded-2xl border border-white/10 bg-[#13161D] p-4">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display text-sm font-semibold text-white">Workmates Only</h2>
                    <button
                      type="button"
                      onClick={() => setShowNewThread(true)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#7BD7DF] hover:underline cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" /> New Chat
                    </button>
                  </div>

                  <div className="mt-3 max-h-[380px] space-y-2 overflow-y-auto">
                    {visibleChats.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setActiveChatId(c.id)}
                        className={`w-full rounded-xl border px-3 py-2.5 text-left cursor-pointer ${
                          activeChat?.id === c.id
                            ? 'border-[#2EA5AF] bg-[#2EA5AF]/15 text-white'
                            : 'border-white/10 bg-[#0D0F13] text-stone-200 hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold truncate">{c.title}</p>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {(c.unread_count || 0) > 0 && (
                              <span className="rounded-full bg-[#2EA5AF] px-1.5 py-0.5 text-[10px] font-mono font-bold text-[#081214]">
                                {c.unread_count}
                              </span>
                            )}
                            {c.is_private_job === 1 && (
                              <span className="text-[10px] font-medium text-[#7BD7DF]">Private Job</span>
                            )}
                          </div>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-stone-400">
                          {c.last_message_preview || (c.is_private_job === 1 ? 'Private job chat' : 'Workmate channel')}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-2xl border border-white/10 bg-[#13161D] p-4">
                  <h3 className="font-display text-xs font-semibold text-stone-300">Colleagues (Live Presence)</h3>
                  <div className="mt-2 max-h-44 space-y-1.5 overflow-y-auto text-xs">
                    {workers.map((w) => {
                      const live = onlineIds.has(w.id) || !!w.is_online;
                      return (
                        <div key={w.id} className="flex items-center justify-between py-1 border-b border-white/10 last:border-0">
                          <span className="flex items-center gap-2 truncate text-white">
                            <span className={`h-2 w-2 rounded-full shrink-0 ${live ? 'bg-emerald-400' : 'bg-stone-500'}`} />
                            <span className="truncate">{w.name}</span>
                          </span>
                          <span className="text-[11px] text-stone-400 shrink-0">
                            {w.worker_category_name || w.role}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="lg:col-span-8">
                <ChatPanel
                  chat={activeChat}
                  user={user}
                  company={company}
                  darkMode
                  onUserUpdated={onUserUpdated}
                  onTickFinished={handleTickFinished}
                  onSubmitCompletion={handleSubmitCompletion}
                  onRejectJob={handleReject}
                  onUpdateJobStatus={handleUpdateStatus}
                  onOpenJobChat={(chatId) => {
                    setActiveChatId(chatId);
                    setTab('chat');
                  }}
                />
              </div>
            </div>
          )}

          {/* ============================================================== */}
          {/* VIEW 2: ASSIGNED JOB CARDS (NO MONEY)                          */}
          {/* ============================================================== */}
          {tab === 'jobs' && (
            <div className="mt-2 space-y-4">
              <h2 className="font-display text-xl font-semibold text-white">Assigned Job Cards</h2>
              {jobs.length === 0 ? (
                <div className="rounded-2xl border border-white/10 bg-[#13161D] p-8 text-center text-xs text-stone-400">
                  No job cards assigned to you yet. Reception will send private job cards into chat when work arrives.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {jobs.map((job) => (
                    <JobCardBadge
                      key={job.id}
                      job={job}
                      viewerRole="worker"
                      darkMode
                      onTickFinished={handleTickFinished}
                      onSubmitCompletion={handleSubmitCompletion}
                      onReject={handleReject}
                      onUpdateStatus={handleUpdateStatus}
                      onOpenJobChat={(chatId) => {
                        setActiveChatId(chatId);
                        setTab('chat');
                      }}
                    />
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ============================================================== */}
          {/* VIEW 0B: TODAY & GLOBAL SEARCH                                 */}
          {/* ============================================================== */}
          {tab === 'today' && (
            <div className="mt-2">
              <TodayAndSearchPanel
                user={user}
                darkMode
                onNavigateTab={(nextTab) => {
                  if (nextTab === 'photos' && !isPhotographer) {
                    setTab('jobs');
                  } else if (
                    nextTab === 'jobs' ||
                    nextTab === 'photos' ||
                    nextTab === 'chat'
                  ) {
                    setTab(nextTab);
                  }
                }}
                onOpenChat={(chatId) => {
                  setActiveChatId(chatId);
                  setTab('chat');
                }}
              />
            </div>
          )}

          {/* ============================================================== */}
          {/* VIEW 2B: UNDELIVERED PHOTOS (STRICTLY PHOTOGRAPHERS ONLY)      */}
          {/* ============================================================== */}
          {tab === 'photos' && isPhotographer && (
            <div className="mt-2">
              <UndeliveredPhotosPanel
                user={user}
                darkMode
                onOpenChat={(chatId) => {
                  setActiveChatId(chatId);
                  setTab('chat');
                }}
              />
            </div>
          )}

          {/* ============================================================== */}
          {/* VIEW 3: FIELD WORK LOGGER (NO MONEY)                           */}
          {/* ============================================================== */}
          {tab === 'field' && (
            <div className="mt-2">
              <FieldPanel viewerRole="worker" user={user} darkMode accent="teal" />
            </div>
          )}

          {/* ============================================================== */}
          {/* VIEW 3B: AFRO_CUB AI STUDIO                                    */}
          {/* ============================================================== */}
          {tab === 'ai' && (
            <div className="mt-2">
              <AfroCubAiPanel
                user={user}
                contextChatId={activeChat?.id || null}
                contextChatTitle={activeChat?.title || null}
                darkMode
              />
            </div>
          )}

          {/* ============================================================== */}
          {/* VIEW 4: NOTIFICATIONS                                          */}
          {/* ============================================================== */}
          {tab === 'notifications' && (
            <div className="mt-2 rounded-2xl border border-white/10 bg-[#13161D] p-6">
              <div className="flex items-center justify-between border-b border-white/10 pb-3">
                <h2 className="font-display text-lg font-semibold text-white">Notifications</h2>
                <button
                  type="button"
                  onClick={() => apiRequest('/api/notifications/read-all', { method: 'POST' }).then(() => loadAll())}
                  className="text-xs font-medium text-[#7BD7DF] hover:underline cursor-pointer"
                >
                  Mark all read
                </button>
              </div>
              <div className="mt-4 divide-y divide-white/10">
                {notifications.length === 0 ? (
                  <p className="py-6 text-center text-xs text-stone-400">No notifications yet.</p>
                ) : (
                  notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        if (n.is_read === 0) {
                          apiRequest(`/api/notifications/${n.id}/read`, { method: 'POST' })
                            .then(() => loadAll())
                            .catch(() => {});
                        }
                        if (n.link_chat_id) {
                          setActiveChatId(n.link_chat_id);
                          setTab('chat');
                        } else if (n.kind === 'photo_task' && isPhotographer) {
                          setTab('photos');
                        } else if (n.kind === 'field_entry') {
                          setTab('field');
                        } else if (n.link_job_id) {
                          setTab('jobs');
                        }
                      }}
                      className="flex w-full items-start justify-between gap-4 py-3 text-left hover:bg-white/[0.03] px-2 rounded-lg cursor-pointer"
                    >
                      <div>
                        <p className={`text-xs font-semibold ${n.is_read ? 'text-stone-400' : 'text-white'}`}>
                          {n.title}
                        </p>
                        <p className="mt-0.5 text-xs text-stone-400">{n.body}</p>
                      </div>
                      <span className="font-mono text-[11px] text-stone-500 shrink-0">
                        {new Date(n.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <nav className="fixed bottom-0 left-0 right-0 z-40 grid h-16 grid-cols-5 border-t border-white/10 bg-[#12141B]/95 backdrop-blur-md lg:hidden">
        {(
          [
            ['dashboard', 'Home', Home],
            ['chat', 'Chat', MessageSquare],
            ['jobs', 'Jobs', Briefcase],
            ['field', 'Field', Camera],
            ['notifications', 'Alerts', Bell],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`flex flex-col items-center justify-center min-h-[44px] ${
              tab === key ? 'text-[#7BD7DF] font-semibold' : 'text-stone-400'
            }`}
          >
            <Icon className="h-5 w-5" />
            <span className="mt-0.5 text-[10px]">{label}</span>
          </button>
        ))}
      </nav>

      {showNewThread && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => setShowNewThread(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-white/15 bg-[#141720] p-6 text-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <h3 className="font-display text-base font-semibold">New Workmate Thread</h3>
              <button
                type="button"
                onClick={() => setShowNewThread(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-stone-400 hover:bg-white/10 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreateWorkmateChat} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-stone-300">Thread Title</label>
                <input
                  type="text"
                  required
                  value={threadTitle}
                  onChange={(e) => setThreadTitle(e.target.value)}
                  placeholder="e.g. Reception Question — Banner Print"
                  className="mt-1 w-full rounded-lg border border-white/15 bg-[#0D0F13] px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-300">Optional Direct Colleague</label>
                <select
                  value={threadPeerId}
                  onChange={(e) => setThreadPeerId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-white/15 bg-[#0D0F13] px-3 py-2 text-sm text-white"
                >
                  <option value="">Shared group channel</option>
                  {workers
                    .filter((w) => w.id !== user.id)
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.worker_category_name || w.role})
                      </option>
                    ))}
                </select>
              </div>
              <button
                type="submit"
                className="w-full rounded-lg bg-[#2EA5AF] py-2 text-xs font-semibold text-[#081214] hover:bg-[#3cb9c4] cursor-pointer"
              >
                Create Channel
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
