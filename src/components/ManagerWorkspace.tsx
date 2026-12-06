import React, { useEffect, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Bell,
  Bot,
  Briefcase,
  CalendarClock,
  Camera,
  Eye,
  FileBarChart2,
  Globe,
  HardHat,
  Image as ImageIcon,
  Laptop,
  Layers,
  Lock,
  LogOut,
  MessageSquare,
  Plus,
  Search,
  Settings,
  Settings2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Unlock,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { realtimeClient } from '../lib/ws';
import type {
  CatalogItem,
  ChatThread,
  CompanyInfo,
  JobCard,
  JobStatus,
  Language,
  ManagerOverviewPayload,
  NotificationItem,
  PromotionItem,
  RecipientOption,
  StaffMember,
  UserProfile,
  WorkerCategory,
} from '../types';
import { AfroCubAiPanel, type ExtractedJobCardDraft } from './AfroCubAiPanel';
import { AgentManagementPanel } from './AgentManagementPanel';
import { AiManagementPanel } from './AiManagementPanel';
import { BalanceDuePanel } from './BalanceDuePanel';
import { ChatPanel } from './ChatPanel';
import { CompanyLogo } from './CompanyLogo';
import { ContractorsPanel } from './ContractorsPanel';
import { FieldPanel } from './FieldPanel';
import { JobCardBadge } from './JobCardBadge';
import { JobCardModal } from './JobCardModal';
import { ManagerAnalyticsPanel } from './ManagerAnalyticsPanel';
import { ManagerWebsiteStudio } from './ManagerWebsiteStudio';
import { OtherServicesPanel } from './OtherServicesPanel';
import { PaymentModal } from './PaymentModal';
import { ReportsPanel } from './ReportsPanel';
import { TodayAndSearchPanel } from './TodayAndSearchPanel';
import { UndeliveredPhotosPanel } from './UndeliveredPhotosPanel';
import { UserAccountMenu } from './UserAccountMenu';

interface ManagerWorkspaceProps {
  user: UserProfile;
  company: CompanyInfo | null;
  catalog?: CatalogItem[];
  onUserUpdated?: (user: UserProfile) => void;
  onCompanyUpdated: (company: CompanyInfo) => void;
  onWebsiteUpdated?: () => void;
  onBackToStorefront: () => void;
  onLogout: () => void;
}

interface AuditPayload {
  messageLogs: Array<{
    id: string;
    action: string;
    actor_name: string;
    previous_body: string;
    new_body: string | null;
    created_at: number;
  }>;
  jobLogs: Array<{
    id: string;
    job_number: string | null;
    actor_name: string;
    action: string;
    changes_json: string;
    created_at: number;
  }>;
}

interface SettingsPayload {
  company: CompanyInfo & { ai_active_from: string | null; ai_active_until: string | null };
  catalogPrices: Array<{
    id: string;
    department: string;
    title_en: string;
    title_rw: string;
    ai_fixed_price_rwf: number | null;
  }>;
}

interface ManagerAccountItem {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  role: string;
  auth_provider: string;
  worker_category_name: string | null;
  desk_focus: string | null;
  is_locked: number;
  is_online: boolean;
  has_password: number;
  has_google: number;
  active_sessions_count: number;
  total_logins: number;
  failed_logins: number;
  last_login_at: number | null;
  last_seen_at: number | null;
  created_at: number;
}

interface AccountActivityPayload {
  account: ManagerAccountItem;
  sessions: Array<{
    id: string;
    device_info: string | null;
    ip_address: string | null;
    last_active_at: number | null;
    created_at: number;
  }>;
  loginLogs: Array<{
    id: string;
    portal: string | null;
    auth_method: string;
    success: number;
    failure_reason: string | null;
    ip_address: string | null;
    created_at: number;
  }>;
  securityLogs: Array<{
    id: string;
    event_type: string;
    title: string;
    summary: string;
    actor_name: string | null;
    created_at: number;
  }>;
}

interface SecurityEventsPayload {
  loginLogs: Array<{
    id: string;
    user_name: string | null;
    user_role: string | null;
    email: string | null;
    portal: string | null;
    auth_method: string;
    success: number;
    failure_reason: string | null;
    ip_address: string | null;
    created_at: number;
  }>;
  securityLogs: Array<{
    id: string;
    event_type: string;
    title: string;
    summary: string;
    actor_name: string | null;
    target_name: string | null;
    created_at: number;
  }>;
}

interface WorkerJobsDrilldownPayload {
  worker: StaffMember;
  summary: {
    total: number;
    finished: number;
    inProgress: number;
    awaitingApproval: number;
    overdue: number;
  };
  jobs: JobCard[];
}

export const ManagerWorkspace: React.FC<ManagerWorkspaceProps> = ({
  user,
  company,
  catalog = [],
  onUserUpdated,
  onCompanyUpdated,
  onWebsiteUpdated,
  onBackToStorefront,
  onLogout,
}) => {
  const [nav, setNav] = useState<
    | 'dashboard'
    | 'today'
    | 'analytics'
    | 'website'
    | 'reports'
    | 'chats'
    | 'jobs'
    | 'photos'
    | 'balances'
    | 'other_services'
    | 'contractors'
    | 'field'
    | 'staff'
    | 'ai_manage'
    | 'ai'
    | 'settings'
  >('dashboard');
  const [jobFilter, setJobFilter] = useState<
    'all' | 'pending' | 'awaiting_approval' | 'approved' | 'rejected' | 'completed'
  >('all');
  const [period, setPeriod] = useState<'1d' | '7d' | '30d' | 'all'>('30d');
  const [watchlistTab, setWatchlistTab] = useState<'reception' | 'workers' | 'logins'>('reception');
  const [searchQuery, setSearchQuery] = useState('');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [darkMode, setDarkMode] = useState(user.theme_preference !== 'light');
  const [lang, setLang] = useState<Language>(user.preferred_language || 'en');
  const [onlineIds, setOnlineIds] = useState<Set<string>>(() => realtimeClient.getOnlineUserIds());

  const [overview, setOverview] = useState<ManagerOverviewPayload | null>(null);
  const [chats, setChats] = useState<ChatThread[]>([]);
  const [jobs, setJobs] = useState<JobCard[]>([]);
  const [workers, setWorkers] = useState<StaffMember[]>([]);
  const [categories, setCategories] = useState<WorkerCategory[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditPayload | null>(null);
  const [settingsData, setSettingsData] = useState<SettingsPayload | null>(null);
  const [promotionsList, setPromotionsList] = useState<PromotionItem[]>([]);

  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [showNotifDrawer, setShowNotifDrawer] = useState(false);
  const [showJobModal, setShowJobModal] = useState(false);
  const [draftForJobModal, setDraftForJobModal] = useState<ExtractedJobCardDraft | null>(null);
  const [paymentJob, setPaymentJob] = useState<JobCard | null>(null);

  // Quick Recipient Selector (Direct Chat)
  const [showRecipientPicker, setShowRecipientPicker] = useState(false);
  const [recipients, setRecipients] = useState<RecipientOption[]>([]);
  const [recipientFilter, setRecipientFilter] = useState<'all' | 'client' | 'staff'>('all');
  const [recipientSearch, setRecipientSearch] = useState('');

  // Create / Manage Team Group Modal
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<ChatThread | null>(null);
  const [groupTitle, setGroupTitle] = useState('');
  const [groupMemberIds, setGroupMemberIds] = useState<string[]>([]);
  const [groupSetDefault, setGroupSetDefault] = useState(false);
  const [groupAllowWorkers, setGroupAllowWorkers] = useState(true);
  const [groupMsg, setGroupMsg] = useState<string | null>(null);

  // Worker Drilldown Modal
  const [drilldownWorker, setDrilldownWorker] = useState<WorkerJobsDrilldownPayload | null>(null);

  // Staff Subtabs: Roster vs Agent RBAC vs Accounts & Sessions vs Security Logs
  const [staffSubTab, setStaffSubTab] = useState<'roster' | 'agents' | 'accounts' | 'security'>('roster');
  const [accountsList, setAccountsList] = useState<ManagerAccountItem[]>([]);
  const [accountSearch, setAccountSearch] = useState('');
  const [accountRoleFilter, setAccountRoleFilter] = useState('all');
  const [selectedActivity, setSelectedActivity] = useState<AccountActivityPayload | null>(null);
  const [securityEvents, setSecurityEvents] = useState<SecurityEventsPayload | null>(null);

  // Reception QA review form
  const [reviewRecId, setReviewRecId] = useState('');
  const [reviewRating, setReviewRating] = useState('5');
  const [reviewNote, setReviewNote] = useState('');

  // New category & staff forms
  const [newCatName, setNewCatName] = useState('');
  const [newCatTemplate, setNewCatTemplate] = useState<'design' | 'photography' | 'custom'>('custom');
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffPassword, setStaffPassword] = useState('');
  const [staffRole, setStaffRole] = useState<'worker' | 'receptionist' | 'manager'>('worker');
  const [staffCatId, setStaffCatId] = useState('');
  const [staffDeskFocus, setStaffDeskFocus] = useState<'studio' | 'design' | 'both'>('both');
  const [staffFeedback, setStaffFeedback] = useState<string | null>(null);

  // Settings form state
  const [cfgName, setCfgName] = useState('');
  const [cfgLocation, setCfgLocation] = useState('');
  const [cfgMomo, setCfgMomo] = useState('');
  const [cfgAirtel, setCfgAirtel] = useState('');
  const [cfgFallbackPhone, setCfgFallbackPhone] = useState('');
  const [cfgEditMinutes, setCfgEditMinutes] = useState('60');
  const [cfgAiEnabled, setCfgAiEnabled] = useState(false);
  const [cfgStrictLogin, setCfgStrictLogin] = useState(false);
  const [cfgPrices, setCfgPrices] = useState<Record<string, string>>({});
  const [settingsSavedMsg, setSettingsSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    const unsub = realtimeClient.subscribePresence((ids) => setOnlineIds(ids));
    return unsub;
  }, []);

  const loadAll = async (selectedPeriod = period) => {
    const [ov, ch, jb, wk, ntf, aud, stg, prm] = await Promise.all([
      apiRequest<ManagerOverviewPayload>(`/api/manager/overview?period=${selectedPeriod}`),
      apiRequest<{ chats: ChatThread[] }>('/api/chats'),
      apiRequest<{ jobs: JobCard[] }>('/api/jobs'),
      apiRequest<{ workers: StaffMember[]; categories: WorkerCategory[] }>('/api/workers'),
      apiRequest<{ notifications: NotificationItem[] }>('/api/notifications'),
      apiRequest<AuditPayload>('/api/manager/audit-logs'),
      apiRequest<SettingsPayload>('/api/manager/settings'),
      apiRequest<{ promotions: PromotionItem[] }>('/api/manager/promotions'),
    ]);
    setOverview(ov);
    setChats(ch.chats);
    setJobs(jb.jobs);
    setWorkers(wk.workers);
    setCategories(wk.categories);
    setNotifications(ntf.notifications);
    setAuditLogs(aud);
    setSettingsData(stg);
    setPromotionsList(prm.promotions || []);

    if (!activeChatId && ch.chats.length > 0) {
      setActiveChatId(ch.chats[0].id);
    }
    if (!staffCatId && wk.categories.length > 0) {
      setStaffCatId(wk.categories[0].id);
    }
    if (ov.receptionPerformance.receptionists.length > 0 && !reviewRecId) {
      setReviewRecId(ov.receptionPerformance.receptionists[0].id);
    }

    setCfgName(stg.company.name);
    setCfgLocation(stg.company.location);
    setCfgMomo(stg.company.momo_pay_code || '');
    setCfgAirtel(stg.company.airtel_pay_code || '');
    setCfgFallbackPhone(stg.company.fallback_phone || '');
    setCfgEditMinutes(String(stg.company.edit_window_minutes || 60));
    setCfgAiEnabled(stg.company.ai_enabled === 1);
    setCfgStrictLogin(stg.company.strict_login_only === 1);
    const priceMap: Record<string, string> = {};
    for (const item of stg.catalogPrices) {
      priceMap[item.id] = item.ai_fixed_price_rwf !== null ? String(item.ai_fixed_price_rwf) : '';
    }
    setCfgPrices(priceMap);
  };

  const loadAccountsAndSecurity = async () => {
    const [accRes, secRes] = await Promise.all([
      apiRequest<{ accounts: ManagerAccountItem[] }>('/api/manager/accounts'),
      apiRequest<SecurityEventsPayload>('/api/manager/security-events'),
    ]);
    setAccountsList(accRes.accounts || []);
    setSecurityEvents(secRes);
  };

  useEffect(() => {
    loadAll(period).catch(() => {});
  }, [period]);

  useEffect(() => {
    if (nav === 'staff') {
      loadAccountsAndSecurity().catch(() => {});
    }
  }, [nav]);

  useEffect(() => {
    const unsub = realtimeClient.subscribe((evt) => {
      if (
        evt.type === 'job:created' ||
        evt.type === 'job:updated' ||
        evt.type === 'payment:verified' ||
        evt.type === 'field:created' ||
        evt.type === 'report:updated' ||
        evt.type === 'notification:new' ||
        evt.type === 'message:new' ||
        evt.type === 'chat:read' ||
        evt.type === 'chat:created' ||
        evt.type === 'chat:updated' ||
        evt.type === 'chat:archived'
      ) {
        loadAll(period).catch(() => {});
        if (nav === 'staff') {
          loadAccountsAndSecurity().catch(() => {});
        }
      }
    });
    return unsub;
  }, [period, nav]);

  const firstName = user.name.split(' ')[0];
  const unreadCount = notifications.filter((n) => n.is_read === 0).length;

  const openRecipientPicker = async () => {
    setShowRecipientPicker(true);
    try {
      const res = await apiRequest<{ recipients: RecipientOption[] }>('/api/recipients');
      setRecipients(res.recipients || []);
    } catch {
      // ignore
    }
  };

  const handleOpenDirectRecipient = async (recId: string) => {
    const res = await apiRequest<{ chat: ChatThread }>('/api/chats/open-direct', {
      method: 'POST',
      body: JSON.stringify({ recipientId: recId }),
    });
    setShowRecipientPicker(false);
    await loadAll();
    setActiveChatId(res.chat.id);
    setNav('chats');
  };

  const openGroupModal = async (existing?: ChatThread | null) => {
    setGroupMsg(null);
    if (existing) {
      setEditingGroup(existing);
      setGroupTitle(existing.title);
      setGroupSetDefault(existing.is_default_group === 1);
      setGroupAllowWorkers(existing.allow_worker_posts !== 0);
      try {
        const res = await apiRequest<{ participants: Array<{ id: string }> }>(`/api/chats/${existing.id}/participants`);
        setGroupMemberIds(res.participants.map((p) => p.id));
      } catch {
        setGroupMemberIds([user.id]);
      }
    } else {
      setEditingGroup(null);
      setGroupTitle('');
      setGroupMemberIds([user.id]);
      setGroupSetDefault(false);
      setGroupAllowWorkers(true);
    }
    setGroupModalOpen(true);
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setGroupMsg(null);
    try {
      if (editingGroup) {
        await apiRequest(`/api/manager/groups/${editingGroup.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            title: groupTitle.trim(),
            memberIds: groupMemberIds,
            setAsDefault: groupSetDefault,
            allowWorkerPosts: groupAllowWorkers,
          }),
        });
      } else {
        const res = await apiRequest<{ chat: ChatThread }>('/api/manager/groups', {
          method: 'POST',
          body: JSON.stringify({
            title: groupTitle.trim(),
            memberIds: groupMemberIds,
            setAsDefault: groupSetDefault,
            allowWorkerPosts: groupAllowWorkers,
          }),
        });
        setActiveChatId(res.chat.id);
      }
      setGroupModalOpen(false);
      await loadAll();
    } catch (err) {
      setGroupMsg(err instanceof Error ? err.message : 'Failed to save group chat.');
    }
  };

  const handleArchiveGroup = async () => {
    if (!editingGroup) return;
    setGroupMsg(null);
    try {
      await apiRequest(`/api/manager/groups/${editingGroup.id}`, { method: 'DELETE' });
      setGroupModalOpen(false);
      setActiveChatId(null);
      await loadAll();
    } catch (err) {
      setGroupMsg(err instanceof Error ? err.message : 'Cannot archive this group.');
    }
  };

  const handleInspectWorker = async (workerId: string) => {
    try {
      const res = await apiRequest<WorkerJobsDrilldownPayload>(`/api/manager/workers/${workerId}/jobs`);
      setDrilldownWorker(res);
    } catch {
      // ignore
    }
  };

  const handleInspectAccountActivity = async (userId: string) => {
    try {
      const res = await apiRequest<AccountActivityPayload>(`/api/manager/accounts/${userId}/activity`);
      setSelectedActivity(res);
    } catch {
      // ignore
    }
  };

  const handleAdminRevokeSession = async (sessionId: string) => {
    if (!selectedActivity) return;
    try {
      await apiRequest(`/api/manager/sessions/${sessionId}/revoke`, { method: 'POST' });
      await handleInspectAccountActivity(selectedActivity.account.id);
      await loadAccountsAndSecurity();
    } catch {
      // ignore
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setStaffFeedback(null);
    try {
      await apiRequest('/api/manager/worker-categories', {
        method: 'POST',
        body: JSON.stringify({ name: newCatName, jobCardTemplate: newCatTemplate }),
      });
      setNewCatName('');
      setStaffFeedback(`Added worker category "${newCatName}".`);
      await loadAll();
    } catch (err) {
      setStaffFeedback(err instanceof Error ? err.message : 'Failed to create category.');
    }
  };

  const handleCreateStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setStaffFeedback(null);
    try {
      await apiRequest('/api/manager/staff', {
        method: 'POST',
        body: JSON.stringify({
          name: staffName,
          email: staffEmail,
          phone: staffPhone,
          password: staffPassword,
          role: staffRole,
          workerCategoryId: staffRole === 'worker' ? staffCatId : null,
          deskFocus: staffRole === 'receptionist' ? staffDeskFocus : null,
        }),
      });
      setStaffName('');
      setStaffEmail('');
      setStaffPhone('');
      setStaffPassword('');
      setStaffFeedback('Staff account created successfully.');
      await loadAll();
      await loadAccountsAndSecurity();
    } catch (err) {
      setStaffFeedback(err instanceof Error ? err.message : 'Failed to create staff.');
    }
  };

  const handleToggleLock = async (member: StaffMember) => {
    await apiRequest(`/api/manager/staff/${member.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ isLocked: member.is_locked === 0 }),
    });
    await loadAll();
    await loadAccountsAndSecurity();
  };

  const handleDeleteStaff = async (member: StaffMember) => {
    await apiRequest(`/api/manager/staff/${member.id}`, { method: 'DELETE' });
    await loadAll();
    await loadAccountsAndSecurity();
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewRecId || !reviewNote.trim()) return;
    await apiRequest('/api/manager/reception-reviews', {
      method: 'POST',
      body: JSON.stringify({
        receptionistId: reviewRecId,
        rating: Number(reviewRating),
        note: reviewNote.trim(),
      }),
    });
    setReviewNote('');
    await loadAll();
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsSavedMsg(null);
    const catalogPrices = Object.entries(cfgPrices).map(([id, val]) => ({
      id,
      aiFixedPriceRwf: val.trim() === '' ? null : Number(val),
    }));
    const res = await apiRequest<{ company: CompanyInfo }>('/api/manager/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        name: cfgName,
        location: cfgLocation,
        momoPayCode: cfgMomo,
        airtelPayCode: cfgAirtel,
        fallbackPhone: cfgFallbackPhone,
        editWindowMinutes: Number(cfgEditMinutes || 60),
        aiEnabled: cfgAiEnabled,
        strictLoginOnly: cfgStrictLogin,
        catalogPrices,
      }),
    });
    onCompanyUpdated(res.company);
    setSettingsSavedMsg('Company settings, login policy, and AI catalog prices updated.');
    await loadAll();
  };

  const handleTickFinished = async (jobId: string) => {
    await apiRequest(`/api/jobs/${jobId}/tick-finished`, { method: 'POST' });
    await loadAll();
  };

  const handleReviewJob = async (
    jobId: string,
    decision: 'approve' | 'request_corrections' | 'deliver',
    reviewNotes?: string
  ) => {
    await apiRequest(`/api/jobs/${jobId}/review`, {
      method: 'POST',
      body: JSON.stringify({ decision, reviewNotes }),
    });
    await loadAll();
  };

  const handleUpdateJobStatus = async (jobId: string, status: JobStatus, extra?: Record<string, unknown>) => {
    await apiRequest(`/api/jobs/${jobId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, ...extra }),
    });
    await loadAll();
  };

  const handleSendUrgent = async (jobId: string) => {
    await apiRequest(`/api/jobs/${jobId}/remind`, { method: 'POST' });
    await loadAll();
  };

  const handleNotificationClick = async (n: NotificationItem) => {
    if (n.is_read === 0) {
      await apiRequest(`/api/notifications/${n.id}/read`, { method: 'POST' }).catch(() => {});
    }
    setShowNotifDrawer(false);
    if (n.link_chat_id) {
      setActiveChatId(n.link_chat_id);
      setNav('chats');
    } else if (n.link_job_id) {
      setNav('jobs');
    } else if (n.kind?.includes('security')) {
      setNav('staff');
      setStaffSubTab('security');
    }
    loadAll().catch(() => {});
  };

  // Overview SVG Chart
  const series = overview?.series || [];
  const maxVal = Math.max(10, ...series.map((s) => Math.max(s.revenueRwf, s.received * 1000)));
  const chartW = 760;
  const chartH = 190;
  const padX = 24;
  const padY = 18;
  const innerW = chartW - padX * 2;
  const innerH = chartH - padY * 2;

  const points = series.map((s, idx) => {
    const x = series.length <= 1 ? padX + innerW / 2 : padX + (idx / (series.length - 1)) * innerW;
    const metric = s.revenueRwf > 0 ? s.revenueRwf : s.received * 1000;
    const y = padY + innerH - (metric / maxVal) * innerH;
    return { x, y, item: s };
  });

  const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath =
    points.length > 0
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(padY + innerH).toFixed(1)} L ${points[0].x.toFixed(1)} ${(padY + innerH).toFixed(1)} Z`
      : '';
  const activePt = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : points[Math.floor(points.length / 2)];

  const filteredChats = chats.filter(
    (c) => !searchQuery.trim() || c.title.toLowerCase().includes(searchQuery.toLowerCase())
  );
  const filteredJobs = jobs.filter((j) => {
    const matchesSearch =
      !searchQuery.trim() ||
      j.job_number.toLowerCase().includes(searchQuery.toLowerCase()) ||
      j.client_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      j.job_title.toLowerCase().includes(searchQuery.toLowerCase());
    if (!matchesSearch) return false;
    if (jobFilter === 'pending') return j.status === 'Assigned' || j.status === 'Quoted' || j.status === 'In progress';
    if (jobFilter === 'awaiting_approval') {
      return j.status === 'Awaiting Approval' || j.status === 'Client review' || j.status === 'Needs Corrections';
    }
    if (jobFilter === 'approved') return j.status === 'Paid' || j.status === 'Approved';
    if (jobFilter === 'rejected') return j.status === 'Rejected';
    if (jobFilter === 'completed') return j.status === 'Finished' || j.status === 'Printed' || j.status === 'Delivered';
    return true;
  });

  const filteredRecipients = recipients.filter((r) => {
    if (recipientFilter === 'client' && r.role !== 'client') return false;
    if (recipientFilter === 'staff' && r.role === 'client') return false;
    if (!recipientSearch.trim()) return true;
    const q = recipientSearch.toLowerCase();
    return (
      r.name.toLowerCase().includes(q) ||
      (r.email || '').toLowerCase().includes(q) ||
      (r.phone || '').toLowerCase().includes(q) ||
      (r.worker_category_name || '').toLowerCase().includes(q)
    );
  });

  const filteredAccounts = accountsList.filter((a) => {
    if (accountRoleFilter !== 'all' && a.role !== accountRoleFilter) return false;
    if (!accountSearch.trim()) return true;
    const q = accountSearch.toLowerCase();
    return (
      a.name.toLowerCase().includes(q) ||
      (a.email || '').toLowerCase().includes(q) ||
      (a.phone || '').toLowerCase().includes(q)
    );
  });

  const activeChat = chats.find((c) => c.id === activeChatId) || filteredChats[0] || null;
  const workmateChats = chats.filter((c) => c.chat_type === 'workmate');

  return (
    <div className="min-h-screen bg-[#09080C] text-stone-100 flex flex-col lg:flex-row">
      {/* Left Sidebar */}
      <aside className="w-full lg:w-60 shrink-0 border-b lg:border-b-0 lg:border-r border-white/10 bg-[#0D0C11] flex flex-col justify-between p-4">
        <div>
          <div className="flex items-center gap-2.5 px-2 py-2">
            <CompanyLogo
              className="h-8 w-auto"
              darkBackground
              onClick={onBackToStorefront}
              ariaLabel="Return to home page"
            />
            <span className="font-display text-xs font-semibold tracking-tight text-white truncate">
              {company?.name || 'ONE AND ONLY DESIGNERS GROUP LTD'}
            </span>
          </div>

          <nav className="mt-6 flex lg:flex-col gap-1 overflow-x-auto pb-2 lg:pb-0">
            {(
              [
                ['dashboard', 'Dashboard', Activity],
                ['today', 'Today & Search', CalendarClock],
                ['analytics', 'Analytics', BarChart3],
                ['website', 'Website Studio', ImageIcon],
                ['reports', 'Reports & PDF', FileBarChart2],
                ['chats', 'Chats & Groups', MessageSquare],
                ['jobs', `Job Cards (${jobs.length})`, Briefcase],
                ['photos', 'Undelivered Photos', Camera],
                ['balances', 'Balance Due', Wallet],
                ['other_services', 'Other Services', Layers],
                ['contractors', 'Contractors', HardHat],
                ['field', 'Field Logs', Camera],
                ['staff', 'Staff & Agents RBAC', Users],
                ['ai_manage', 'AI Governance', Sparkles],
                ['ai', 'Afro_cub AI', Bot],
              ] as ReadonlyArray<readonly [typeof nav, string, React.ComponentType<{ className?: string }>]>
            ).map(([key, label, Icon]) => {
              const active = nav === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setNav(key)}
                  className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-medium transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-gradient-to-r from-[#A682A6]/35 via-[#A682A6]/15 to-transparent text-white border border-white/10'
                      : 'text-stone-400 hover:text-white hover:bg-white/5 border border-transparent'
                  }`}
                >
                  <Icon className={`h-4 w-4 ${active ? 'text-[#DFC2DF]' : ''}`} />
                  {label}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="hidden lg:flex flex-col gap-1 border-t border-white/10 pt-4">
          <button
            type="button"
            onClick={() => setNav('settings')}
            className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-medium cursor-pointer ${
              nav === 'settings'
                ? 'bg-gradient-to-r from-[#A682A6]/35 via-[#A682A6]/15 to-transparent text-white border border-white/10'
                : 'text-stone-400 hover:text-white hover:bg-white/5'
            }`}
          >
            <Settings className="h-4 w-4" />
            Settings
          </button>
          <button
            type="button"
            onClick={onBackToStorefront}
            className="flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-medium text-stone-400 hover:text-white hover:bg-white/5 cursor-pointer"
          >
            <Globe className="h-4 w-4" />
            Public Website
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-medium text-stone-400 hover:text-red-300 hover:bg-white/5 cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
            Log out
          </button>
        </div>
      </aside>

      {/* Main Bento Canvas */}
      <div className="flex-1 min-w-0 p-5 sm:p-7">
        {/* Top Welcome & Account Bar */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
              Welcome, <span className="text-[#C7A6C7]">{firstName}</span>
            </h1>
            <p className="mt-0.5 text-xs text-stone-400">
              Here is your studio, design, reception, security, and website operations control panel.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setShowNotifDrawer((v) => !v)}
              aria-label="Notifications"
              className="relative flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-[#141219] text-stone-300 hover:text-white cursor-pointer"
            >
              <Bell className="h-4 w-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#C7A6C7] px-1 text-[10px] font-bold text-[#09080C]">
                  {unreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setNav('settings')}
              aria-label="Settings"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-[#141219] text-stone-300 hover:text-white cursor-pointer"
            >
              <Settings className="h-4 w-4" />
            </button>

            <UserAccountMenu
              user={user}
              lang={lang}
              darkMode={darkMode}
              onChangeLang={setLang}
              onToggleTheme={setDarkMode}
              onUserUpdated={(updated) => {
                onUserUpdated?.(updated);
              }}
              onLogout={onLogout}
            />
          </div>
        </header>

        {/* Sub-Toolbar */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-1.5 rounded-full bg-[#121117] border border-white/10 p-1 overflow-x-auto">
            {(
              [
                ['dashboard', 'Overview'],
                ['analytics', 'Analytics'],
                ['website', 'Website Studio'],
                ['reports', 'Reports'],
                ['chats', 'Chats'],
                ['jobs', 'Job Cards'],
                ['staff', 'Staff & Security'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setNav(key)}
                className={`rounded-full px-4 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  nav === key
                    ? 'bg-gradient-to-r from-[#8E6F8E]/60 to-[#5E475E]/60 text-white border border-white/15'
                    : 'text-stone-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search jobs, staff, or chats..."
              className="w-full rounded-full border border-white/10 bg-[#141219] py-2 pl-9 pr-4 text-xs text-white placeholder:text-stone-500 focus:border-[#C7A6C7] focus:outline-none"
            />
          </div>
        </div>

        {/* Notifications Slide Panel */}
        {showNotifDrawer && (
          <div className="mt-4 rounded-2xl border border-white/10 bg-[#141219] p-4">
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <span className="text-xs font-semibold text-white">Recent Alerts, Approvals & Security Events</span>
              <button
                type="button"
                onClick={() => apiRequest('/api/notifications/read-all', { method: 'POST' }).then(() => loadAll())}
                className="text-xs text-[#C7A6C7] hover:underline cursor-pointer"
              >
                Mark all read
              </button>
            </div>
            <div className="mt-2 max-h-48 space-y-2 overflow-y-auto text-xs">
              {notifications.length === 0 ? (
                <p className="text-stone-500 py-2">No notifications yet.</p>
              ) : (
                notifications.slice(0, 12).map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => handleNotificationClick(n)}
                    className={`w-full flex items-center justify-between gap-4 rounded-lg px-2.5 py-1.5 text-left hover:bg-white/5 cursor-pointer ${
                      n.is_read === 0 ? 'bg-white/[0.03]' : ''
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="font-medium text-white">{n.title}</span>
                      <span className="ml-2 text-stone-400">{n.body}</span>
                    </div>
                    <span className="font-mono text-[10px] text-stone-500 shrink-0">
                      {new Date(n.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        {/* VIEW 1: BENTO DASHBOARD OVERVIEW */}
        {nav === 'dashboard' && overview && (
          <div className="mt-6 space-y-5">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <div className="space-y-5 lg:col-span-4">
                <div className="rounded-2xl border border-white/10 bg-[#141219] p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-stone-300">Verified Intake</span>
                    <select
                      value={period}
                      onChange={(e) => setPeriod(e.target.value as typeof period)}
                      className="rounded-full border border-white/15 bg-[#0D0C11] px-3 py-1 text-[11px] font-mono text-stone-200 focus:outline-none cursor-pointer"
                    >
                      <option value="1d">Today</option>
                      <option value="7d">7D</option>
                      <option value="30d">30D</option>
                      <option value="all">All</option>
                    </select>
                  </div>
                  <p className="mt-4 font-mono text-3xl font-semibold tabular-nums text-white">
                    {overview.jobPerformance.totalPaidRwf.toLocaleString()} RWF
                  </p>
                  <div className="mt-3 flex items-center justify-between text-[11px] text-stone-400 border-t border-white/10 pt-3">
                    <span>
                      Agreed:{' '}
                      <strong className="font-mono text-stone-200">
                        {overview.jobPerformance.totalAgreedRwf.toLocaleString()} RWF
                      </strong>
                    </span>
                    <span>
                      Balance:{' '}
                      <strong className="font-mono text-[#C7A6C7]">
                        {overview.jobPerformance.totalBalanceRwf.toLocaleString()} RWF
                      </strong>
                    </span>
                  </div>
                </div>

                <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#141219] p-5">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-[radial-gradient(ellipse_at_bottom,rgba(199,166,199,0.28),transparent_72%)]"
                  />
                  <div className="relative">
                    <h2 className="font-display text-base font-semibold text-white">Studio Analytics & Policy</h2>
                    <p className="mt-1.5 text-xs leading-relaxed text-stone-400">
                      Edit window is <span className="font-mono text-stone-200">{settingsData?.company.edit_window_minutes || 60} mins</span>.
                      Strict login is <span className="text-stone-200">{settingsData?.company.strict_login_only ? 'Enforced' : 'Preview Mode'}</span>.
                    </p>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => setNav('analytics')}
                        className="rounded-full bg-[#B992B9] px-4 py-2 text-xs font-semibold text-[#0B0A0E] hover:bg-[#cca9cc] transition-colors cursor-pointer"
                      >
                        Open Department Analytics
                      </button>
                      <button
                        type="button"
                        onClick={() => setNav('settings')}
                        className="rounded-full border border-white/15 px-3.5 py-2 text-xs font-medium text-stone-200 hover:bg-white/10 cursor-pointer"
                      >
                        Policy
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Team Watchlist with Live Presence & Clickable Worker Drilldown */}
              <div className="rounded-2xl border border-white/10 bg-[#141219] p-5 lg:col-span-4 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-sm font-semibold text-white">Team Watchlist</h2>
                    <div className="flex items-center gap-1 rounded-full border border-white/10 bg-[#0D0C11] p-0.5 text-[11px]">
                      {(
                        [
                          ['reception', 'Reception'],
                          ['workers', 'Workers'],
                          ['logins', 'Logins'],
                        ] as const
                      ).map(([k, label]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setWatchlistTab(k)}
                          className={`rounded-full px-2.5 py-1 cursor-pointer ${
                            watchlistTab === k ? 'bg-white text-[#0B0A0E] font-semibold' : 'text-stone-400'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {watchlistTab === 'reception' && (
                    <div className="mt-4 space-y-3">
                      {overview.receptionPerformance.receptionists.map((rec) => {
                        const online = rec.is_online || onlineIds.has(rec.id);
                        return (
                          <div
                            key={rec.id}
                            className="flex items-center justify-between border-b border-white/10 pb-2.5 last:border-0 text-xs"
                          >
                            <div>
                              <p className="font-medium text-white flex items-center gap-2">
                                <span className={`h-2 w-2 rounded-full ${online ? 'bg-emerald-400' : 'bg-stone-500'}`} />
                                {rec.name}
                              </p>
                              <p className="text-[11px] text-stone-400">
                                Desk: {rec.desk_focus || 'all'} · {rec.messages_sent} msgs
                              </p>
                            </div>
                            <div className="text-right font-mono tabular-nums">
                              <p className="font-semibold text-white">{rec.jobs_created} cards</p>
                              <p className="text-[11px] text-emerald-400">
                                {overview.receptionPerformance.avgWaitMinutes}m avg wait
                              </p>
                            </div>
                          </div>
                        );
                      })}

                      <form onSubmit={handleSubmitReview} className="pt-2 border-t border-white/10 space-y-2">
                        <p className="text-[11px] text-stone-400">Log Reception Client-Treatment Note:</p>
                        <div className="flex gap-2">
                          <select
                            value={reviewRecId}
                            onChange={(e) => setReviewRecId(e.target.value)}
                            className="flex-1 rounded-lg border border-white/10 bg-[#0D0C11] px-2 py-1.5 text-[11px] text-white"
                          >
                            {overview.receptionPerformance.receptionists.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                          </select>
                          <select
                            value={reviewRating}
                            onChange={(e) => setReviewRating(e.target.value)}
                            className="w-16 rounded-lg border border-white/10 bg-[#0D0C11] px-2 py-1.5 text-[11px] text-white font-mono"
                          >
                            <option value="5">5/5</option>
                            <option value="4">4/5</option>
                            <option value="3">3/5</option>
                            <option value="2">2/5</option>
                            <option value="1">1/5</option>
                          </select>
                        </div>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={reviewNote}
                            onChange={(e) => setReviewNote(e.target.value)}
                            placeholder="Polite follow-up & quick MoMo check..."
                            className="flex-1 rounded-lg border border-white/10 bg-[#0D0C11] px-2.5 py-1.5 text-[11px] text-white"
                          />
                          <button
                            type="submit"
                            className="rounded-lg bg-[#C7A6C7] px-3 py-1.5 text-[11px] font-semibold text-[#0B0A0E] cursor-pointer"
                          >
                            Save
                          </button>
                        </div>
                      </form>
                    </div>
                  )}

                  {watchlistTab === 'workers' && (
                    <div className="mt-4 max-h-64 space-y-2.5 overflow-y-auto">
                      {overview.workerStats.map((w) => {
                        const online = w.is_online || onlineIds.has(w.id);
                        return (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => handleInspectWorker(w.id)}
                            className="w-full flex items-center justify-between border-b border-white/10 pb-2 text-left text-xs hover:bg-white/5 rounded-lg px-2 py-1 cursor-pointer"
                          >
                            <div>
                              <p className="font-medium text-white flex items-center gap-2">
                                <span className={`h-2 w-2 rounded-full ${online ? 'bg-emerald-400' : 'bg-stone-500'}`} />
                                {w.name}
                              </p>
                              <p className="text-[11px] text-stone-400">
                                {w.category_name || 'Staff'} · {online ? 'Online' : w.is_available ? 'Offline' : 'Busy'}
                              </p>
                            </div>
                            <div className="text-right font-mono tabular-nums">
                              <p className="text-white">
                                {w.finished_jobs}/{w.assigned_jobs}
                              </p>
                              <p className="text-[11px] text-[#C7A6C7]">View jobs →</p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {watchlistTab === 'logins' && (
                    <div className="mt-4 space-y-3 text-xs">
                      <p className="text-stone-400">Client accounts & login methods:</p>
                      {overview.traffic.clientAccountsByMethod.length === 0 ? (
                        <p className="text-stone-500">No registered clients yet.</p>
                      ) : (
                        overview.traffic.clientAccountsByMethod.map((item) => (
                          <div key={item.auth_provider} className="flex items-center justify-between border-b border-white/10 pb-2">
                            <span className="capitalize text-stone-200">{item.auth_provider} Auth</span>
                            <span className="font-mono font-semibold tabular-nums text-white">{item.cnt} clients</span>
                          </div>
                        ))
                      )}
                      {overview.traffic.loginEvents.map((ev) => (
                        <div key={ev.auth_method || 'other'} className="flex items-center justify-between border-b border-white/10 pb-2">
                          <span className="text-stone-400">Sign-in events ({ev.auth_method})</span>
                          <span className="font-mono tabular-nums text-[#C7A6C7]">{ev.cnt}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Right Column: Operations Grid */}
              <div className="rounded-2xl border border-white/10 bg-[#141219] p-5 lg:col-span-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-sm font-semibold text-white">Operations Grid</h2>
                  <button
                    type="button"
                    onClick={() => setNav('reports')}
                    className="inline-flex items-center gap-1 rounded-full border border-white/15 px-3 py-1 text-[11px] text-stone-200 hover:bg-white/5 cursor-pointer"
                  >
                    Reports
                    <ArrowUpRight className="h-3 w-3" />
                  </button>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-white/10 bg-[#0E0D12] p-3.5">
                    <p className="text-[11px] text-stone-400">Job Cards</p>
                    <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-white">
                      {overview.jobPerformance.finished}/{overview.jobPerformance.received}
                    </p>
                    <p className="mt-1 text-[11px] text-emerald-400 font-mono">
                      {overview.jobPerformance.awaitingApproval} awaiting · {overview.jobPerformance.deadlinesMissed} late
                    </p>
                  </div>

                  <div className="rounded-xl border border-white/10 bg-[#0E0D12] p-3.5">
                    <p className="text-[11px] text-stone-400">Website Visitors</p>
                    <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-white">
                      {overview.traffic.visitors.toLocaleString()}
                    </p>
                    <p className="mt-1 text-[11px] text-[#C7A6C7] font-mono">
                      {overview.traffic.loginEvents.reduce((a, b) => a + b.cnt, 0)} client logins
                    </p>
                  </div>

                  <div className="rounded-xl border border-white/10 bg-[#0E0D12] p-3.5">
                    <p className="text-[11px] text-stone-400">Reception Wait</p>
                    <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-white">
                      {overview.receptionPerformance.avgWaitMinutes}m
                    </p>
                    <p className="mt-1 text-[11px] text-amber-400 font-mono">
                      {overview.receptionPerformance.awaitingReplyCount} awaiting reply
                    </p>
                  </div>

                  <div className="rounded-xl border border-white/10 bg-[#0E0D12] p-3.5">
                    <p className="text-[11px] text-stone-400">Field Captures</p>
                    <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-white">
                      {overview.fieldSummary.total_entries}
                    </p>
                    <p className="mt-1 text-[11px] text-stone-300 font-mono">
                      {overview.fieldSummary.total_images} img · {overview.fieldSummary.total_videos} vid
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Full-Width Area Chart */}
            <div className="rounded-2xl border border-white/10 bg-[#141219] p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-base font-semibold text-white">Job Card & Revenue Performance</h2>
                  <p className="text-xs text-stone-400">Daily revenue collected (RWF) and job cards completed across the studio</p>
                </div>

                <div className="flex items-center gap-1 rounded-full border border-white/10 bg-[#0D0C11] p-1 text-[11px]">
                  {(
                    [
                      ['1d', '1D'],
                      ['7d', '7D'],
                      ['30d', '30D'],
                      ['all', 'All'],
                    ] as const
                  ).map(([p, label]) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPeriod(p)}
                      className={`rounded-full px-3 py-1 font-mono cursor-pointer ${
                        period === p ? 'bg-[#B992B9] text-[#0B0A0E] font-semibold' : 'text-stone-400 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="relative mt-4 w-full overflow-x-auto">
                {activePt && (
                  <div className="mb-2 inline-flex items-center gap-4 rounded-xl border border-white/10 bg-[#0D0C11] px-3.5 py-2 text-xs">
                    <span className="font-mono text-stone-300">{activePt.item.date}</span>
                    <span className="font-mono font-semibold text-white">{activePt.item.revenueRwf.toLocaleString()} RWF</span>
                    <span className="font-mono text-emerald-400">
                      {activePt.item.finished}/{activePt.item.received} jobs done
                    </span>
                  </div>
                )}

                <svg viewBox={`0 0 ${chartW} ${chartH}`} className="h-52 w-full min-w-[540px]">
                  <defs>
                    <linearGradient id="plumArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#C7A6C7" stopOpacity="0.45" />
                      <stop offset="100%" stopColor="#C7A6C7" stopOpacity="0.0" />
                    </linearGradient>
                  </defs>
                  {[0.25, 0.5, 0.75, 1].map((ratio) => {
                    const gy = padY + innerH * ratio;
                    return (
                      <line
                        key={ratio}
                        x1={padX}
                        y1={gy}
                        x2={chartW - padX}
                        y2={gy}
                        stroke="rgba(255,255,255,0.06)"
                        strokeDasharray="4 4"
                      />
                    );
                  })}
                  {areaPath && <path d={areaPath} fill="url(#plumArea)" />}
                  {linePath && <path d={linePath} fill="none" stroke="#DFC2DF" strokeWidth="2.5" />}
                  {points.map((pt, i) => (
                    <g key={pt.item.date} onMouseEnter={() => setHoverIdx(i)} className="cursor-pointer">
                      {activePt && activePt.item.date === pt.item.date && (
                        <>
                          <line
                            x1={pt.x}
                            y1={pt.y}
                            x2={pt.x}
                            y2={padY + innerH}
                            stroke="rgba(223,194,223,0.4)"
                            strokeDasharray="3 3"
                          />
                          <circle cx={pt.x} cy={pt.y} r="6" fill="#F4DDF4" stroke="#C7A6C7" strokeWidth="3" />
                        </>
                      )}
                      <circle cx={pt.x} cy={pt.y} r="10" fill="transparent" />
                      {(i % Math.max(1, Math.floor(points.length / 7)) === 0 || i === points.length - 1) && (
                        <text
                          x={pt.x}
                          y={chartH - 2}
                          textAnchor="middle"
                          fill="#9CA3AF"
                          fontSize="10"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {pt.item.label}
                        </text>
                      )}
                    </g>
                  ))}
                </svg>
              </div>
            </div>
          </div>
        )}

        {/* VIEW 1A: TODAY & GLOBAL SEARCH */}
        {nav === 'today' && (
          <div className="mt-6">
            <TodayAndSearchPanel
              user={user}
              darkMode
              onNavigateTab={(nextTab) => {
                if (nextTab === 'photos' || nextTab === 'balances' || nextTab === 'jobs' || nextTab === 'chats' || nextTab === 'other_services' || nextTab === 'contractors') {
                  setNav(nextTab);
                }
              }}
              onOpenChat={(chatId) => {
                setActiveChatId(chatId);
                setNav('chats');
              }}
            />
          </div>
        )}

        {/* VIEW 1B: DEPARTMENT ANALYTICS */}
        {nav === 'analytics' && (
          <div className="mt-6">
            <ManagerAnalyticsPanel workers={workers} darkMode onInspectWorker={handleInspectWorker} />
          </div>
        )}

        {/* VIEW 2: REPORTS & PDF */}
        {nav === 'reports' && (
          <div className="mt-6">
            <ReportsPanel user={user} company={company} workers={workers} darkMode />
          </div>
        )}

        {/* VIEW 3: CHATS, TEAM GROUPS, RECIPIENT SELECTOR & AUDIT */}
        {nav === 'chats' && (
          <div className="mt-6 space-y-6">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <div className="space-y-4 lg:col-span-4">
                <div className="rounded-2xl border border-white/10 bg-[#141219] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-sm font-semibold text-white">All Chats ({filteredChats.length})</h2>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={openRecipientPicker}
                        title="Direct message a client or staff"
                        className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[11px] font-medium text-white hover:bg-white/10 cursor-pointer"
                      >
                        <UserPlus className="h-3 w-3 text-[#C7A6C7]" /> Direct
                      </button>
                      <button
                        type="button"
                        onClick={() => openGroupModal(null)}
                        title="Create Team Group Chat"
                        className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2 py-1 text-[11px] font-medium text-white hover:bg-white/10 cursor-pointer"
                      >
                        <Users className="h-3 w-3 text-emerald-400" /> Group
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowJobModal(true)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#C7A6C7] px-2.5 py-1 text-[11px] font-semibold text-[#0B0A0E] cursor-pointer"
                      >
                        <Plus className="h-3 w-3" /> Job
                      </button>
                    </div>
                  </div>
                  <div className="mt-3 max-h-[480px] space-y-2 overflow-y-auto">
                    {filteredChats.map((c) => {
                      const isClientOnline = c.client_id ? onlineIds.has(c.client_id) : false;
                      return (
                        <div
                          key={c.id}
                          onClick={() => setActiveChatId(c.id)}
                          className={`w-full rounded-xl border px-3 py-2.5 text-left cursor-pointer ${
                            activeChat?.id === c.id
                              ? 'border-[#C7A6C7] bg-[#C7A6C7]/15 text-white'
                              : 'border-white/10 bg-[#0D0C11] text-stone-300 hover:bg-white/5'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-2 truncate text-xs font-semibold">
                              {c.chat_type === 'client_reception' && c.client_id && (
                                <span className={`h-2 w-2 shrink-0 rounded-full ${isClientOnline ? 'bg-emerald-400' : 'bg-stone-500'}`} />
                              )}
                              <span className="truncate">{c.title}</span>
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {(c.unread_count || 0) > 0 && (
                                <span className="rounded-full bg-[#C7A6C7] px-1.5 py-0.5 text-[10px] font-mono font-bold text-[#09080C]">
                                  {c.unread_count}
                                </span>
                              )}
                              {c.chat_type === 'workmate' && c.is_private_job !== 1 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openGroupModal(c);
                                  }}
                                  title="Manage Group"
                                  className="rounded p-0.5 text-stone-400 hover:bg-white/10 hover:text-white cursor-pointer"
                                >
                                  <Settings2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                              <span className="text-[10px] text-stone-400">
                                {c.is_default_group === 1
                                  ? 'Hub'
                                  : c.is_private_job === 1
                                  ? 'Job'
                                  : c.chat_type === 'workmate'
                                  ? 'Group'
                                  : 'Client'}
                              </span>
                            </div>
                          </div>
                          {c.last_message_preview && (
                            <p className="mt-0.5 truncate text-[11px] text-stone-400">{c.last_message_preview}</p>
                          )}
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
                  onOpenCreateJobCard={() => setShowJobModal(true)}
                  onOpenJobChat={(chatId) => {
                    setActiveChatId(chatId);
                    setNav('chats');
                  }}
                  onManageGroup={(c) => openGroupModal(c)}
                  onTickFinished={handleTickFinished}
                  onReviewJob={handleReviewJob}
                  onUpdateJobStatus={handleUpdateJobStatus}
                  onSendUrgentReminder={handleSendUrgent}
                  onOpenPaymentModal={(j) => setPaymentJob(j)}
                  onCreateJobCardFromDraft={(d) => {
                    setDraftForJobModal(d);
                    setShowJobModal(true);
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-[#141219] p-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display text-sm font-semibold text-white flex items-center gap-2">
                    <Briefcase className="h-4 w-4 text-[#C7A6C7]" />
                    Recent Job Cards ({filteredJobs.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => setNav('jobs')}
                    className="text-xs font-medium text-[#C7A6C7] hover:underline cursor-pointer"
                  >
                    Filter All →
                  </button>
                </div>
                <div className="mt-3 max-h-96 space-y-3 overflow-y-auto">
                  {filteredJobs.slice(0, 8).map((j) => (
                    <JobCardBadge
                      key={j.id}
                      job={j}
                      viewerRole="manager"
                      darkMode
                      onTickFinished={handleTickFinished}
                      onReviewJob={handleReviewJob}
                      onUpdateStatus={handleUpdateJobStatus}
                      onSendUrgentReminder={handleSendUrgent}
                      onOpenPaymentModal={(jobItem) => setPaymentJob(jobItem)}
                      onOpenJobChat={(chatId) => {
                        setActiveChatId(chatId);
                        setNav('chats');
                      }}
                    />
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-white/10 bg-[#141219] p-5">
                <h3 className="font-display text-sm font-semibold text-white flex items-center gap-2">
                  <Shield className="h-4 w-4 text-[#C7A6C7]" />
                  Edit & Deletion Audit Log
                </h3>
                <div className="mt-3 max-h-96 space-y-2.5 overflow-y-auto text-xs">
                  {(!auditLogs || auditLogs.messageLogs.length === 0) && (
                    <p className="text-stone-500">No message edits or deletions recorded yet.</p>
                  )}
                  {auditLogs?.messageLogs.map((log) => (
                    <div key={log.id} className="rounded-xl border border-white/10 bg-[#0D0C11] p-3">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#C7A6C7] uppercase">{log.action}</span>
                        <span className="font-mono text-[10px] text-stone-400">
                          {log.actor_name} · {new Date(log.created_at).toLocaleString()}
                        </span>
                      </div>
                      <p className="mt-1 text-stone-400 line-through">{log.previous_body}</p>
                      {log.new_body && <p className="mt-0.5 text-white">{log.new_body}</p>}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* VIEW 3B: JOB CARDS */}
        {nav === 'jobs' && (
          <div className="mt-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-xl font-semibold text-white">
                Job Cards Oversight ({filteredJobs.length})
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-full border border-white/10 bg-[#141219] p-1 text-xs overflow-x-auto">
                  {(
                    [
                      ['all', 'All'],
                      ['pending', 'In Production'],
                      ['awaiting_approval', 'Awaiting Approval'],
                      ['approved', 'Approved / Paid'],
                      ['rejected', 'Rejected'],
                      ['completed', 'Completed'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setJobFilter(key)}
                      className={`rounded-full px-3 py-1 font-medium cursor-pointer whitespace-nowrap ${
                        jobFilter === key ? 'bg-[#C7A6C7] text-[#09080C]' : 'text-stone-400 hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setShowJobModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#C7A6C7] px-4 py-1.5 text-xs font-semibold text-[#09080C] hover:bg-[#d8bdd8] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> New Job Card
                </button>
              </div>
            </div>

            {filteredJobs.length === 0 ? (
              <div className="rounded-2xl border border-white/10 bg-[#141219] p-8 text-center text-xs text-stone-400">
                No job cards match the current status or search filter.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {filteredJobs.map((j) => (
                  <JobCardBadge
                    key={j.id}
                    job={j}
                    viewerRole="manager"
                    darkMode
                    onTickFinished={handleTickFinished}
                    onReviewJob={handleReviewJob}
                    onUpdateStatus={handleUpdateJobStatus}
                    onSendUrgentReminder={handleSendUrgent}
                    onOpenPaymentModal={(jobItem) => setPaymentJob(jobItem)}
                    onOpenJobChat={(chatId) => {
                      setActiveChatId(chatId);
                      setNav('chats');
                    }}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {/* VIEW 3C: UNDELIVERED STUDIO PHOTOS */}
        {nav === 'photos' && (
          <div className="mt-6">
            <UndeliveredPhotosPanel
              user={user}
              darkMode
              onOpenChat={(chatId) => {
                setActiveChatId(chatId);
                setNav('chats');
              }}
            />
          </div>
        )}

        {/* VIEW 3D: UNIFIED BALANCE DUE TRACKER */}
        {nav === 'balances' && (
          <div className="mt-6">
            <BalanceDuePanel
              user={user}
              company={company}
              darkMode
              onOpenChat={(chatId) => {
                setActiveChatId(chatId);
                setNav('chats');
              }}
            />
          </div>
        )}

        {/* VIEW 3E: OTHER SERVICES & OUTSOURCING */}
        {nav === 'other_services' && (
          <div className="mt-6">
            <OtherServicesPanel user={user} darkMode />
          </div>
        )}

        {/* VIEW 3F: CONTRACTORS & SERVICE PROVIDERS */}
        {nav === 'contractors' && (
          <div className="mt-6">
            <ContractorsPanel user={user} company={company} darkMode />
          </div>
        )}

        {/* VIEW 4: FIELD ENTRIES CONTROL */}
        {nav === 'field' && (
          <div className="mt-6">
            <FieldPanel viewerRole="manager" user={user} workers={workers} darkMode />
          </div>
        )}

        {/* VIEW 5: STAFF, ACCOUNTS & SECURITY ACTIVITY */}
        {nav === 'staff' && (
          <div className="mt-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#141219] p-4">
              <h2 className="font-display text-base font-semibold text-white flex items-center gap-2">
                <Users className="h-4 w-4 text-[#C7A6C7]" />
                Staff Provisioning, Accounts & Security Monitor
              </h2>
              <div className="flex flex-wrap gap-1.5 rounded-full border border-white/10 bg-[#0D0C11] p-1 text-xs">
                {(
                  [
                    ['roster', 'Roster & Roles'],
                    ['agents', 'Agents & RBAC Permissions'],
                    ['accounts', `All Accounts & Sessions (${accountsList.length})`],
                    ['security', 'Login & Security Logs'],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setStaffSubTab(k)}
                    className={`rounded-full px-3.5 py-1.5 font-medium cursor-pointer inline-flex items-center gap-1.5 ${
                      staffSubTab === k ? 'bg-[#C7A6C7] text-[#0B0A0E]' : 'text-stone-400 hover:text-white'
                    }`}
                  >
                    {k === 'agents' && <ShieldCheck className="h-3.5 w-3.5" />}
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {staffFeedback && (
              <div className="rounded-xl border border-[#C7A6C7]/40 bg-[#C7A6C7]/15 px-4 py-2.5 text-xs text-white">
                {staffFeedback}
              </div>
            )}

            {staffSubTab === 'roster' && (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                <div className="space-y-5 lg:col-span-5">
                  <form onSubmit={handleCreateCategory} className="rounded-2xl border border-white/10 bg-[#141219] p-5 space-y-3">
                    <h3 className="font-display text-sm font-semibold text-white">Add New Worker Category</h3>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <input
                        type="text"
                        required
                        value={newCatName}
                        onChange={(e) => setNewCatName(e.target.value)}
                        placeholder="e.g. Videographer"
                        className="rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-xs text-white"
                      />
                      <select
                        value={newCatTemplate}
                        onChange={(e) => setNewCatTemplate(e.target.value as typeof newCatTemplate)}
                        className="rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-xs text-white"
                      >
                        <option value="custom">Custom Template</option>
                        <option value="design">Design Card Template</option>
                        <option value="photography">Photography Card Template</option>
                      </select>
                    </div>
                    <button
                      type="submit"
                      className="rounded-lg bg-[#C7A6C7] px-4 py-2 text-xs font-semibold text-[#0B0A0E] hover:bg-[#d6bad6] cursor-pointer"
                    >
                      Add Category
                    </button>
                  </form>

                  <form onSubmit={handleCreateStaff} className="rounded-2xl border border-white/10 bg-[#141219] p-5 space-y-3">
                    <h3 className="font-display text-sm font-semibold text-white">Create Staff Account</h3>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <input
                        type="text"
                        required
                        value={staffName}
                        onChange={(e) => setStaffName(e.target.value)}
                        placeholder="Full Name"
                        className="rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-xs text-white"
                      />
                      <input
                        type="email"
                        required
                        value={staffEmail}
                        onChange={(e) => setStaffEmail(e.target.value)}
                        placeholder="staff@oneandonly.rw"
                        className="rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-xs text-white"
                      />
                      <input
                        type="tel"
                        value={staffPhone}
                        onChange={(e) => setStaffPhone(e.target.value)}
                        placeholder="+250 78..."
                        className="rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-xs text-white"
                      />
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={staffPassword}
                        onChange={(e) => setStaffPassword(e.target.value)}
                        placeholder="Password (min 6 chars)"
                        className="rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-xs text-white"
                      />
                      <select
                        value={staffRole}
                        onChange={(e) => setStaffRole(e.target.value as typeof staffRole)}
                        className="rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-xs text-white"
                      >
                        <option value="worker">Creative Worker</option>
                        <option value="receptionist">Receptionist</option>
                        <option value="manager">System Manager</option>
                      </select>
                      {staffRole === 'worker' ? (
                        <select
                          value={staffCatId}
                          onChange={(e) => setStaffCatId(e.target.value)}
                          className="rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-xs text-white"
                        >
                          {categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      ) : staffRole === 'receptionist' ? (
                        <select
                          value={staffDeskFocus}
                          onChange={(e) => setStaffDeskFocus(e.target.value as typeof staffDeskFocus)}
                          className="rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-xs text-white"
                        >
                          <option value="studio">Studio Focus</option>
                          <option value="design">Design Focus</option>
                          <option value="both">Both Desks</option>
                        </select>
                      ) : null}
                    </div>
                    <button
                      type="submit"
                      className="rounded-lg bg-white px-4 py-2 text-xs font-semibold text-[#0B0A0E] hover:bg-stone-200 cursor-pointer"
                    >
                      Create Account
                    </button>
                  </form>
                </div>

                <div className="rounded-2xl border border-white/10 bg-[#141219] p-5 lg:col-span-7">
                  <h3 className="font-display text-sm font-semibold text-white">Staff Roster ({workers.length})</h3>
                  <div className="mt-4 divide-y divide-white/10">
                    {workers.map((member) => {
                      const online = member.is_online || onlineIds.has(member.id);
                      return (
                        <div key={member.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                          <div>
                            <p className="font-medium text-white flex items-center gap-2">
                              <span className={`h-2 w-2 rounded-full ${online ? 'bg-emerald-400' : 'bg-stone-500'}`} />
                              {member.name}
                              {member.is_locked === 1 && <span className="text-red-400 font-semibold">(Locked)</span>}
                            </p>
                            <p className="text-[11px] text-stone-400">
                              {member.email} · {member.worker_category_name || member.role} ·{' '}
                              {online ? 'Online' : 'Offline'}
                            </p>
                          </div>

                          <div className="flex items-center gap-2">
                            {member.role === 'worker' && (
                              <button
                                type="button"
                                onClick={() => handleInspectWorker(member.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-[11px] text-[#C7A6C7] hover:bg-white/10 cursor-pointer"
                              >
                                <Briefcase className="h-3 w-3" /> Jobs
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleInspectAccountActivity(member.id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-[11px] text-stone-200 hover:bg-white/10 cursor-pointer"
                            >
                              <Eye className="h-3 w-3" /> Sessions
                            </button>
                            {member.id !== user.id && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleToggleLock(member)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1.5 text-[11px] text-stone-200 hover:bg-white/10 cursor-pointer"
                                >
                                  {member.is_locked ? (
                                    <>
                                      <Unlock className="h-3 w-3 text-emerald-400" /> Unlock
                                    </>
                                  ) : (
                                    <>
                                      <Lock className="h-3 w-3 text-amber-400" /> Lock
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteStaff(member)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 px-2.5 py-1.5 text-[11px] text-red-400 hover:bg-red-500/10 cursor-pointer"
                                >
                                  Delete
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {staffSubTab === 'accounts' && (
              <div className="rounded-2xl border border-white/10 bg-[#141219] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={accountSearch}
                      onChange={(e) => setAccountSearch(e.target.value)}
                      placeholder="Search account name, email, phone..."
                      className="rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-1.5 text-xs text-white"
                    />
                    <select
                      value={accountRoleFilter}
                      onChange={(e) => setAccountRoleFilter(e.target.value)}
                      className="rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-1.5 text-xs text-white"
                    >
                      <option value="all">All Roles</option>
                      <option value="client">Clients</option>
                      <option value="receptionist">Receptionists</option>
                      <option value="worker">Creative Staff</option>
                      <option value="manager">Admins</option>
                    </select>
                  </div>
                  <span className="text-xs text-stone-400">{filteredAccounts.length} accounts shown</span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/10 text-[11px] uppercase text-stone-400">
                      <tr>
                        <th className="py-2 pr-3">Account</th>
                        <th className="py-2 px-3">Role / Dept</th>
                        <th className="py-2 px-3">Auth Methods</th>
                        <th className="py-2 px-3">Sessions</th>
                        <th className="py-2 px-3">Logins (OK/Fail)</th>
                        <th className="py-2 px-3">Last Login</th>
                        <th className="py-2 pl-3 text-right">Inspect</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {filteredAccounts.map((acc) => {
                        const online = acc.is_online || onlineIds.has(acc.id);
                        return (
                          <tr key={acc.id}>
                            <td className="py-2.5 pr-3">
                              <div className="flex items-center gap-2">
                                <span className={`h-2 w-2 rounded-full ${online ? 'bg-emerald-400' : 'bg-stone-500'}`} />
                                <div>
                                  <p className="font-medium text-white">
                                    {acc.name}{' '}
                                    {acc.is_locked === 1 && <span className="text-red-400 text-[10px]">(Locked)</span>}
                                  </p>
                                  <p className="text-[11px] text-stone-400">{acc.email || acc.phone || 'Walk-in'}</p>
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 capitalize text-stone-300">
                              {acc.worker_category_name || acc.role}
                            </td>
                            <td className="py-2.5 px-3 text-[11px]">
                              {acc.has_password ? <span className="mr-1 rounded bg-white/10 px-1.5 py-0.5">Pass</span> : null}
                              {acc.has_google ? <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-emerald-300">Google</span> : null}
                            </td>
                            <td className="py-2.5 px-3 font-mono">{acc.active_sessions_count} active</td>
                            <td className="py-2.5 px-3 font-mono">
                              <span className="text-emerald-400">{acc.total_logins}</span> /{' '}
                              <span className={acc.failed_logins > 0 ? 'text-red-400 font-bold' : 'text-stone-400'}>
                                {acc.failed_logins}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px] text-stone-400">
                              {acc.last_login_at ? new Date(acc.last_login_at).toLocaleString() : 'Never'}
                            </td>
                            <td className="py-2.5 pl-3 text-right">
                              <button
                                type="button"
                                onClick={() => handleInspectAccountActivity(acc.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 text-[11px] hover:bg-white/10 cursor-pointer"
                              >
                                <Eye className="h-3 w-3" /> Activity
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {staffSubTab === 'security' && securityEvents && (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <div className="rounded-2xl border border-white/10 bg-[#141219] p-5">
                  <h3 className="font-display text-sm font-semibold text-white flex items-center gap-2">
                    <ShieldAlert className="h-4 w-4 text-amber-400" />
                    Security Alerts & Account Changes
                  </h3>
                  <div className="mt-3 max-h-[460px] space-y-2.5 overflow-y-auto text-xs">
                    {securityEvents.securityLogs.length === 0 ? (
                      <p className="text-stone-500">No security events logged yet.</p>
                    ) : (
                      securityEvents.securityLogs.map((ev) => (
                        <div key={ev.id} className="rounded-xl border border-white/10 bg-[#0D0C11] p-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#C7A6C7]">{ev.title}</span>
                            <span className="font-mono text-[10px] text-stone-400">
                              {new Date(ev.created_at).toLocaleString()}
                            </span>
                          </div>
                          <p className="mt-1 text-stone-300">{ev.summary}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-2xl border border-white/10 bg-[#141219] p-5">
                  <h3 className="font-display text-sm font-semibold text-white flex items-center gap-2">
                    <Laptop className="h-4 w-4 text-emerald-400" />
                    Recent Login Attempts
                  </h3>
                  <div className="mt-3 max-h-[460px] space-y-2.5 overflow-y-auto text-xs">
                    {securityEvents.loginLogs.map((l) => (
                      <div key={l.id} className="rounded-xl border border-white/10 bg-[#0D0C11] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-white">
                            {l.user_name || l.email || 'Unknown'}{' '}
                            <span className="text-[10px] text-stone-400">({l.portal || l.user_role || '-'})</span>
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              l.success === 1 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-300'
                            }`}
                          >
                            {l.success === 1 ? 'SUCCESS' : 'FAILED'}
                          </span>
                        </div>
                        <p className="mt-1 font-mono text-[10px] text-stone-400">
                          {l.auth_method} · IP: {l.ip_address || 'Unknown'} · {new Date(l.created_at).toLocaleString()}
                          {l.failure_reason ? ` · ${l.failure_reason}` : ''}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {staffSubTab === 'agents' && <AgentManagementPanel />}
          </div>
        )}

        {/* VIEW 5B: AFRO_CUB AI GOVERNANCE */}
        {nav === 'ai_manage' && (
          <div className="mt-6">
            <AiManagementPanel />
          </div>
        )}

        {/* VIEW 5C: AFRO_CUB AI WORKBENCH */}
        {nav === 'ai' && (
          <div className="mt-6">
            <AfroCubAiPanel
              user={user}
              contextChatId={activeChat?.id || null}
              contextChatTitle={activeChat?.title || null}
              darkMode
              onCreateJobCardFromDraft={(d) => {
                setDraftForJobModal(d);
                setShowJobModal(true);
              }}
            />
          </div>
        )}

        {/* VIEW 6: PUBLIC WEBSITE & PROMOTION STUDIO */}
        {nav === 'website' && (
          <div className="mt-6">
            <ManagerWebsiteStudio
              company={company}
              catalog={catalog}
              promotionsList={promotionsList}
              onCompanyUpdated={onCompanyUpdated}
              onWebsiteUpdated={onWebsiteUpdated}
              onReload={loadAll}
            />
          </div>
        )}

        {/* VIEW 7: COMPANY SETTINGS & AI PRICING */}
        {nav === 'settings' && settingsData && (
          <form onSubmit={handleSaveSettings} className="mt-6 space-y-6">
            {settingsSavedMsg && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-400">
                {settingsSavedMsg}
              </div>
            )}

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-[#141219] p-5 space-y-3">
                <h2 className="font-display text-base font-semibold text-white">Company & Policy Settings</h2>
                <div>
                  <label className="block text-xs text-stone-400">Company Name (Multi-Tenant Isolated)</label>
                  <input
                    type="text"
                    value={cfgName}
                    onChange={(e) => setCfgName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="block text-xs text-stone-400">Studio Address</label>
                  <input
                    type="text"
                    value={cfgLocation}
                    onChange={(e) => setCfgLocation(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-sm text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-stone-400">MTN MoMo Pay Code</label>
                    <input
                      type="text"
                      value={cfgMomo}
                      onChange={(e) => setCfgMomo(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-sm font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-stone-400">Airtel Money Code</label>
                    <input
                      type="text"
                      value={cfgAirtel}
                      onChange={(e) => setCfgAirtel(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-sm font-mono text-white"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-stone-400">30-Min AI Escalation Call Number</label>
                    <input
                      type="text"
                      value={cfgFallbackPhone}
                      onChange={(e) => setCfgFallbackPhone(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-sm font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-stone-400">Message & Job Edit Window (Minutes)</label>
                    <input
                      type="number"
                      min={1}
                      max={10080}
                      value={cfgEditMinutes}
                      onChange={(e) => setCfgEditMinutes(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-sm font-mono text-white"
                    />
                  </div>
                </div>
                <label className="flex items-start gap-2.5 rounded-xl border border-white/10 bg-[#0D0C11] p-3 text-xs text-stone-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfgStrictLogin}
                    onChange={(e) => setCfgStrictLogin(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    <strong className="block text-white">Require Strict Password / Google Sign-In</strong>
                    <span className="text-[11px] text-stone-400">
                      Turn this on when ready to enforce passwords across all Client, Staff, and Admin portals.
                    </span>
                  </span>
                </label>
              </div>

              <div className="rounded-2xl border border-white/10 bg-[#141219] p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="font-display text-base font-semibold text-white">AI Receptionist & Fixed Prices</h2>
                    <p className="text-xs text-stone-400">Only prices entered here are quoted by the AI when active.</p>
                  </div>
                  <label className="flex items-center gap-2 text-xs text-white cursor-pointer">
                    <input type="checkbox" checked={cfgAiEnabled} onChange={(e) => setCfgAiEnabled(e.target.checked)} />
                    AI Active
                  </label>
                </div>

                <div className="mt-3 space-y-2.5 max-h-64 overflow-y-auto">
                  {settingsData.catalogPrices.map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-3 border-b border-white/10 pb-2 text-xs">
                      <span className="text-stone-200 truncate">{item.title_en}</span>
                      <input
                        type="number"
                        min={0}
                        value={cfgPrices[item.id] ?? ''}
                        onChange={(e) => setCfgPrices((prev) => ({ ...prev, [item.id]: e.target.value }))}
                        placeholder="No AI price (escalate)"
                        className="w-40 rounded-lg border border-white/15 bg-[#0D0C11] px-2.5 py-1.5 text-xs font-mono text-white"
                      />
                    </div>
                  ))}
                </div>

                <button
                  type="submit"
                  className="mt-3 rounded-lg bg-[#C7A6C7] px-5 py-2.5 text-xs font-semibold text-[#0B0A0E] hover:bg-[#d8bdd8] cursor-pointer"
                >
                  Save All Company & AI Settings
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* MODALS */}
      {showJobModal && (
        <JobCardModal
          chat={activeChat && activeChat.chat_type === 'client_reception' ? activeChat : null}
          workmateChats={workmateChats}
          workers={workers}
          catalog={catalog}
          initialDraft={draftForJobModal}
          onClose={() => {
            setShowJobModal(false);
            setDraftForJobModal(null);
          }}
          onCreated={() => {
            setShowJobModal(false);
            setDraftForJobModal(null);
            loadAll().catch(() => {});
          }}
        />
      )}

      {paymentJob && (
        <PaymentModal
          job={paymentJob}
          onClose={() => setPaymentJob(null)}
          onSuccess={() => loadAll().catch(() => {})}
        />
      )}

      {/* Quick Recipient Picker Modal */}
      {showRecipientPicker && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setShowRecipientPicker(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#141219] p-5 text-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="font-display text-sm font-semibold">Direct Message Customer or Staff</h3>
              <button type="button" onClick={() => setShowRecipientPicker(false)} className="text-stone-400 hover:text-white cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <input
                type="text"
                value={recipientSearch}
                onChange={(e) => setRecipientSearch(e.target.value)}
                placeholder="Search name, phone, email..."
                className="flex-1 rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-1.5 text-xs text-white"
              />
              {(['all', 'client', 'staff'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setRecipientFilter(f)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium capitalize cursor-pointer ${
                    recipientFilter === f ? 'bg-[#C7A6C7] text-[#0B0A0E]' : 'bg-[#0D0C11] text-stone-300'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
            <div className="mt-3 max-h-80 space-y-1.5 overflow-y-auto">
              {filteredRecipients.map((r) => {
                const online = r.is_online || onlineIds.has(r.id);
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => handleOpenDirectRecipient(r.id)}
                    className="w-full flex items-center justify-between rounded-xl border border-white/10 bg-[#0D0C11] px-3 py-2 text-left text-xs hover:border-[#C7A6C7] cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${online ? 'bg-emerald-400' : 'bg-stone-500'}`} />
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">{r.name}</p>
                        <p className="text-[11px] text-stone-400 truncate">
                          {r.worker_category_name || r.role} · {r.phone || r.email || 'Direct'}
                        </p>
                      </div>
                    </div>
                    <span className="text-[11px] text-[#C7A6C7] shrink-0">Message →</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Create / Manage Team Group Chat Modal */}
      {groupModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setGroupModalOpen(false)}
        >
          <form
            onSubmit={handleSaveGroup}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#141219] p-5 text-white shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="font-display text-sm font-semibold">
                {editingGroup ? `Manage Team Group: ${editingGroup.title}` : 'Create Team Group Chat'}
              </h3>
              <button type="button" onClick={() => setGroupModalOpen(false)} className="text-stone-400 hover:text-white cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            {groupMsg && <div className="rounded-lg bg-red-500/15 px-3 py-2 text-xs text-red-300">{groupMsg}</div>}

            <div>
              <label className="block text-xs text-stone-400">Group Name *</label>
              <input
                type="text"
                required
                minLength={2}
                value={groupTitle}
                onChange={(e) => setGroupTitle(e.target.value)}
                placeholder="e.g. Studio Photographers & Reception Sync"
                className="mt-1 w-full rounded-lg border border-white/15 bg-[#0D0C11] px-3 py-2 text-xs text-white"
              />
            </div>

            <div className="flex flex-wrap gap-4 text-xs text-stone-300">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={groupSetDefault}
                  onChange={(e) => setGroupSetDefault(e.target.checked)}
                />
                Set as Default Team Workmates Hub
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={groupAllowWorkers}
                  onChange={(e) => setGroupAllowWorkers(e.target.checked)}
                />
                Allow Workers to Post Messages
              </label>
            </div>

            <div>
              <p className="text-xs text-stone-400 mb-2">
                Select Staff Members ({groupMemberIds.length} selected)
              </p>
              <div className="max-h-52 space-y-1.5 overflow-y-auto rounded-xl border border-white/10 bg-[#0D0C11] p-2.5 text-xs">
                {workers
                  .filter((w) => w.is_locked === 0)
                  .map((w) => {
                    const checked = groupMemberIds.includes(w.id) || w.id === user.id;
                    const online = w.is_online || onlineIds.has(w.id);
                    return (
                      <label key={w.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-white/5 cursor-pointer">
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            disabled={w.id === user.id || groupSetDefault}
                            checked={checked || groupSetDefault}
                            onChange={(e) => {
                              if (e.target.checked) {
                                setGroupMemberIds((prev) => Array.from(new Set([...prev, w.id])));
                              } else {
                                setGroupMemberIds((prev) => prev.filter((id) => id !== w.id));
                              }
                            }}
                          />
                          <span className={`h-2 w-2 rounded-full ${online ? 'bg-emerald-400' : 'bg-stone-500'}`} />
                          <span>{w.name}</span>
                        </span>
                        <span className="text-[11px] text-stone-400">{w.worker_category_name || w.role}</span>
                      </label>
                    );
                  })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
              {editingGroup && editingGroup.is_default_group !== 1 ? (
                <button
                  type="button"
                  onClick={handleArchiveGroup}
                  className="rounded-lg border border-red-500/40 px-3 py-1.5 text-xs text-red-400 hover:bg-red-500/10 cursor-pointer"
                >
                  Archive Group
                </button>
              ) : (
                <span />
              )}
              <button
                type="submit"
                className="rounded-lg bg-[#C7A6C7] px-4 py-2 text-xs font-semibold text-[#0B0A0E] hover:bg-[#d8bdd8] cursor-pointer"
              >
                {editingGroup ? 'Save Group Changes' : 'Create Group Chat'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Worker Monitoring Drilldown Modal */}
      {drilldownWorker && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setDrilldownWorker(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl border border-white/15 bg-[#141219] p-5 text-white shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="font-display text-base font-semibold flex items-center gap-2">
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      drilldownWorker.worker.is_online || onlineIds.has(drilldownWorker.worker.id)
                        ? 'bg-emerald-400'
                        : 'bg-stone-500'
                    }`}
                  />
                  {drilldownWorker.worker.name} — Job Monitoring
                </h3>
                <p className="text-xs text-stone-400">
                  {drilldownWorker.worker.worker_category_name || drilldownWorker.worker.role} ·{' '}
                  {drilldownWorker.summary.total} total · {drilldownWorker.summary.finished} done ·{' '}
                  {drilldownWorker.summary.awaitingApproval} awaiting approval · {drilldownWorker.summary.overdue} overdue
                </p>
              </div>
              <button type="button" onClick={() => setDrilldownWorker(null)} className="text-stone-400 hover:text-white cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 flex-1 space-y-3 overflow-y-auto">
              {drilldownWorker.jobs.length === 0 ? (
                <p className="text-xs text-stone-400 py-8 text-center">No jobs assigned to this staff member yet.</p>
              ) : (
                drilldownWorker.jobs.map((j) => (
                  <JobCardBadge
                    key={j.id}
                    job={j}
                    viewerRole="manager"
                    darkMode
                    onTickFinished={handleTickFinished}
                    onReviewJob={handleReviewJob}
                    onUpdateStatus={handleUpdateJobStatus}
                    onSendUrgentReminder={handleSendUrgent}
                    onOpenPaymentModal={(jobItem) => setPaymentJob(jobItem)}
                    onOpenJobChat={(chatId) => {
                      setDrilldownWorker(null);
                      setActiveChatId(chatId);
                      setNav('chats');
                    }}
                  />
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Account Activity & Active Sessions Modal */}
      {selectedActivity && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setSelectedActivity(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl border border-white/15 bg-[#141219] p-5 text-white shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h3 className="font-display text-base font-semibold">
                  {selectedActivity.account.name} — Sessions & Login History
                </h3>
                <p className="text-xs text-stone-400">
                  {selectedActivity.account.email || 'Walk-in'} · Role: {selectedActivity.account.role}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedActivity(null)} className="text-stone-400 hover:text-white cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase text-stone-400 mb-2">
                Active Device Sessions ({selectedActivity.sessions.length})
              </h4>
              <div className="space-y-2 text-xs">
                {selectedActivity.sessions.length === 0 ? (
                  <p className="text-stone-500">No active sessions.</p>
                ) : (
                  selectedActivity.sessions.map((s) => (
                    <div key={s.id} className="flex items-center justify-between rounded-xl border border-white/10 bg-[#0D0C11] px-3 py-2">
                      <div>
                        <p className="font-medium text-white">{s.device_info || 'Browser Session'}</p>
                        <p className="text-[11px] font-mono text-stone-400">
                          IP: {s.ip_address || 'Unknown'} · Active:{' '}
                          {new Date(s.last_active_at || s.created_at).toLocaleString()}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAdminRevokeSession(s.id)}
                        className="rounded-lg border border-red-500/40 px-2.5 py-1 text-[11px] text-red-400 hover:bg-red-500/10 cursor-pointer"
                      >
                        Revoke
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold uppercase text-stone-400 mb-2">Recent Logins & Security Events</h4>
              <div className="space-y-2 max-h-60 overflow-y-auto text-xs">
                {selectedActivity.loginLogs.map((l) => (
                  <div key={l.id} className="flex items-center justify-between rounded-lg border border-white/10 bg-[#0D0C11] px-3 py-2">
                    <span>
                      <strong className={l.success ? 'text-emerald-400' : 'text-red-400'}>
                        {l.success ? 'OK' : 'FAIL'}
                      </strong>{' '}
                      {l.auth_method} ({l.portal}) {l.failure_reason ? `· ${l.failure_reason}` : ''}
                    </span>
                    <span className="font-mono text-[10px] text-stone-400">
                      {new Date(l.created_at).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
