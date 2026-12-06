import React, { useEffect, useMemo, useState } from 'react';
import { Lock, Paperclip, Search, Users, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { realtimeClient } from '../lib/ws';
import type { AttachmentItem, CatalogItem, ChatMessage, ChatThread, JobCard, StaffMember } from '../types';

import type { ExtractedJobCardDraft } from './AfroCubAiPanel';

interface ClientOption {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
}

interface JobCardModalProps {
  chat: ChatThread | null;
  workmateChats?: ChatThread[];
  workers: StaffMember[];
  catalog?: CatalogItem[];
  initialDraft?: ExtractedJobCardDraft | null;
  onClose: () => void;
  onCreated: (job: JobCard) => void;
}

export const JobCardModal: React.FC<JobCardModalProps> = ({
  chat,
  workers,
  catalog = [],
  initialDraft = null,
  onClose,
  onCreated,
}) => {
  const matchedCatalog = catalog.find((c) => c.id === chat?.catalog_item_id);
  const [cardType, setCardType] = useState<'design' | 'photography'>(
    initialDraft?.cardType === 'photography' || matchedCatalog?.department === 'studio'
      ? 'photography'
      : 'design'
  );
  const [clientsList, setClientsList] = useState<ClientOption[]>([]);
  const [clientSearch, setClientSearch] = useState('');
  const [selectedClientId, setSelectedClientId] = useState(initialDraft?.clientId || chat?.client_id || '');
  const [clientName, setClientName] = useState(initialDraft?.clientName || chat?.client_name || '');
  const [clientPhone, setClientPhone] = useState(initialDraft?.clientPhone || '');

  const [serviceItemId, setServiceItemId] = useState(chat?.catalog_item_id || '');
  const [jobDate, setJobDate] = useState(() => initialDraft?.jobDate || new Date().toISOString().slice(0, 10));
  const [deadlineDate, setDeadlineDate] = useState(initialDraft?.deadlineDate || '');
  const [jobTitle, setJobTitle] = useState(initialDraft?.jobTitle || chat?.item_title_en || '');
  const [sizeSpec, setSizeSpec] = useState(initialDraft?.sizeSpec || '');
  const [quantitySpec, setQuantitySpec] = useState(initialDraft?.quantitySpec || '');
  const [requirements, setRequirements] = useState(initialDraft?.requirements || '');
  const [priority, setPriority] = useState<'low' | 'normal' | 'high' | 'urgent'>(initialDraft?.priority || 'normal');
  const [offeredTime, setOfferedTime] = useState('08:00');
  const [dueTime, setDueTime] = useState(initialDraft?.dueTime || '12:00');
  const [description, setDescription] = useState(initialDraft?.description || '');
  const [photoCount, setPhotoCount] = useState('');
  const [agreedPriceRwf, setAgreedPriceRwf] = useState(
    initialDraft?.agreedPriceRwf && initialDraft.agreedPriceRwf > 0 ? String(initialDraft.agreedPriceRwf) : ''
  );
  const [amountPaidRwf, setAmountPaidRwf] = useState('');

  // Dynamic worker category + staff filtering with live online status
  const [workerCategoryFilter, setWorkerCategoryFilter] = useState<string>('all');
  const [assignedWorkerId, setAssignedWorkerId] = useState('');
  const [onlineIds, setOnlineIds] = useState<Set<string>>(() => realtimeClient.getOnlineUserIds());
  const [isUrgent, setIsUrgent] = useState(false);

  const [chatAttachments, setChatAttachments] = useState<AttachmentItem[]>([]);
  const [selectedAttachmentIds, setSelectedAttachmentIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const unsub = realtimeClient.subscribePresence((ids) => setOnlineIds(ids));
    apiRequest<{ clients: ClientOption[] }>('/api/clients')
      .then((res) => setClientsList(res.clients || []))
      .catch(() => {});
    return unsub;
  }, []);

  // Only valid non-locked staff (Graphic Designers, Photographers, or Supervisors) can be assigned
  const eligibleStaff = useMemo(
    () =>
      workers.filter(
        (w) => w.is_locked === 0 && (w.role === 'worker' || w.role === 'receptionist')
      ),
    [workers]
  );

  const workerCategories = useMemo(() => {
    const map = new Map<string, string>();
    for (const w of eligibleStaff) {
      if (w.worker_category_id && w.worker_category_name) {
        map.set(w.worker_category_id, w.worker_category_name);
      } else if (w.role === 'receptionist') {
        map.set('__receptionist__', 'Receptionist Desk');
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [eligibleStaff]);

  const filteredStaff = useMemo(() => {
    if (workerCategoryFilter === 'all') return eligibleStaff;
    if (workerCategoryFilter === '__receptionist__') {
      return eligibleStaff.filter((w) => w.role === 'receptionist');
    }
    return eligibleStaff.filter((w) => w.worker_category_id === workerCategoryFilter);
  }, [eligibleStaff, workerCategoryFilter]);

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    if (!q) return clientsList.slice(0, 25);
    return clientsList
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.phone || '').toLowerCase().includes(q) ||
          (c.email || '').toLowerCase().includes(q)
      )
      .slice(0, 25);
  }, [clientsList, clientSearch]);

  // Auto-select matching category when switching Design vs Photography if user hasn't picked one yet
  useEffect(() => {
    const targetName = cardType === 'photography' ? 'photograph' : 'design';
    const match = workerCategories.find((c) => c.name.toLowerCase().includes(targetName));
    if (match) {
      setWorkerCategoryFilter(match.id);
    }
  }, [cardType, workerCategories.length]);

  // Clear assigned worker if category changes and current worker is no longer in list
  useEffect(() => {
    if (assignedWorkerId && !filteredStaff.some((w) => w.id === assignedWorkerId)) {
      setAssignedWorkerId('');
    }
  }, [filteredStaff, assignedWorkerId]);

  useEffect(() => {
    if (!chat) return;
    apiRequest<{ messages: ChatMessage[] }>(`/api/chats/${chat.id}/messages`)
      .then((res) => {
        const collected: AttachmentItem[] = [];
        const seen = new Set<string>();
        for (const msg of res.messages) {
          for (const att of msg.attachments || []) {
            if (att.attachment_kind !== 'payment_proof' && !seen.has(att.id)) {
              seen.add(att.id);
              collected.push(att);
            }
          }
        }
        setChatAttachments(collected);
      })
      .catch(() => {});
  }, [chat?.id]);

  const handleServiceSelected = (itemId: string) => {
    setServiceItemId(itemId);
    const found = catalog.find((c) => c.id === itemId);
    if (found) {
      setJobTitle(found.title_en);
      setCardType(found.department === 'studio' ? 'photography' : 'design');
    }
  };

  const handleClientPick = (cid: string) => {
    setSelectedClientId(cid);
    const found = clientsList.find((c) => c.id === cid);
    if (found) {
      setClientName(found.name);
      if (found.phone) setClientPhone(found.phone);
    }
  };

  const toggleAttachment = (attId: string) => {
    setSelectedAttachmentIds((prev) =>
      prev.includes(attId) ? prev.filter((id) => id !== attId) : [...prev, attId]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignedWorkerId) {
      setError('Please select the employee from the selected worker category.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ job: JobCard }>('/api/jobs', {
        method: 'POST',
        body: JSON.stringify({
          cardType,
          serviceItemId: serviceItemId || null,
          chatId: chat?.id || null,
          clientId: selectedClientId || chat?.client_id || null,
          clientName: clientName.trim(),
          clientPhone: clientPhone.trim() || null,
          assignedWorkerId,
          jobDate,
          deadlineDate: deadlineDate || null,
          jobTitle: jobTitle.trim(),
          sizeSpec: sizeSpec.trim() || null,
          quantitySpec: quantitySpec.trim() || null,
          requirements: requirements.trim() || null,
          priority: isUrgent ? 'urgent' : priority,
          offeredTime: cardType === 'design' ? offeredTime : null,
          dueTime: cardType === 'design' ? dueTime : null,
          description: description.trim() || null,
          photoCount: cardType === 'photography' && photoCount ? Number(photoCount) : null,
          agreedPriceRwf: Number(agreedPriceRwf || 0),
          amountPaidRwf: Number(amountPaidRwf || 0),
          isUrgent: isUrgent || priority === 'urgent',
          forwardAttachmentIds: selectedAttachmentIds,
        }),
      });
      onCreated(res.job);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create job card.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-stone-200 bg-white p-6 text-[#111315] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-stone-100 pb-3">
          <div>
            <h3 className="font-display text-lg font-semibold text-[#111315]">Create &amp; Assign Job Card</h3>
            <p className="text-[11px] text-stone-500">
              Automatically delivers to the assigned employee&apos;s Private Job Chat and Job Cards queue.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg bg-stone-100 p-1">
          <button
            type="button"
            onClick={() => setCardType('design')}
            className={`rounded-md py-1.5 text-xs font-medium cursor-pointer ${
              cardType === 'design' ? 'bg-white text-[#111315] shadow-sm' : 'text-stone-600'
            }`}
          >
            Design &amp; Print Job Card
          </button>
          <button
            type="button"
            onClick={() => setCardType('photography')}
            className={`rounded-md py-1.5 text-xs font-medium cursor-pointer ${
              cardType === 'photography' ? 'bg-white text-[#111315] shadow-sm' : 'text-stone-600'
            }`}
          >
            Photography / Studio Job Card
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          {/* Customer Selection (Registered Client Search or Walk-In Name) */}
          <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-semibold text-stone-800">Customer / Client</label>
              {clientsList.length > 0 && (
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 text-stone-400" />
                  <input
                    type="text"
                    value={clientSearch}
                    onChange={(e) => setClientSearch(e.target.value)}
                    placeholder="Filter saved clients..."
                    className="rounded-md border border-stone-300 bg-white pl-6 pr-2 py-1 text-[11px]"
                  />
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {clientsList.length > 0 && (
                <select
                  value={selectedClientId}
                  onChange={(e) => handleClientPick(e.target.value)}
                  className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">Walk-in / Custom Customer...</option>
                  {filteredClients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {c.phone ? `(${c.phone})` : ''}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                required
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Customer full name"
                className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm"
              />
              <input
                type="tel"
                value={clientPhone}
                onChange={(e) => setClientPhone(e.target.value)}
                placeholder="Phone (+250 78...)"
                className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {catalog.length > 0 && (
              <div>
                <label className="block text-xs font-medium text-stone-700">Catalog Service (Optional)</label>
                <select
                  value={serviceItemId}
                  onChange={(e) => handleServiceSelected(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-2.5 py-2 text-xs"
                >
                  <option value="">Custom job title...</option>
                  {catalog.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title_en} ({c.department === 'studio' ? 'Studio' : 'Design'})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className={catalog.length > 0 ? '' : 'sm:col-span-2'}>
              <label className="block text-xs font-medium text-stone-700">Job Title *</label>
              <input
                type="text"
                required
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder={cardType === 'design' ? 'Banner Printing / Logo' : 'Portrait Session'}
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700">Priority</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as 'low' | 'normal' | 'high' | 'urgent')}
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs"
              >
                <option value="low">Low</option>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="block text-xs font-medium text-stone-700">Job Date *</label>
              <input
                type="date"
                required
                value={jobDate}
                onChange={(e) => setJobDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700">Deadline Date</label>
              <input
                type="date"
                value={deadlineDate}
                onChange={(e) => setDeadlineDate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700">Size / Dimensions</label>
              <input
                type="text"
                value={sizeSpec}
                onChange={(e) => setSizeSpec(e.target.value)}
                placeholder="e.g. 2m x 1m / A3"
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700">Quantity / Copies</label>
              <input
                type="text"
                value={quantitySpec}
                onChange={(e) => setQuantitySpec(e.target.value)}
                placeholder="e.g. 50 pcs"
                className="mt-1 w-full rounded-lg border border-stone-300 px-2.5 py-2 text-xs"
              />
            </div>
          </div>

          {cardType === 'design' ? (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-stone-700">Offered Time</label>
                <input
                  type="time"
                  value={offeredTime}
                  onChange={(e) => setOfferedTime(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-700">Target End Time</label>
                <input
                  type="time"
                  value={dueTime}
                  onChange={(e) => setDueTime(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-stone-700">Expected Number of Photos</label>
              <input
                type="number"
                min={0}
                value={photoCount}
                onChange={(e) => setPhotoCount(e.target.value)}
                placeholder="e.g. 15"
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm font-mono"
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-stone-700">Client Requirements / Material</label>
              <input
                type="text"
                value={requirements}
                onChange={(e) => setRequirements(e.target.value)}
                placeholder="Glossy vinyl, eyelets, backdrop..."
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700">Reception Notes</label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Extra delivery instructions..."
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          {/* Worker Category Selector + Live Filtered Employee Roster */}
          <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-teal-950">
                <Users className="h-3.5 w-3.5 text-teal-700" />
                Assign Employee * (Filter by Worker Category)
              </label>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-800">
                <Lock className="h-3 w-3" /> Private to assigned staff
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select
                value={workerCategoryFilter}
                onChange={(e) => setWorkerCategoryFilter(e.target.value)}
                className="rounded-lg border border-teal-300 bg-white px-3 py-2 text-xs font-medium"
              >
                <option value="all">All Staff Categories ({eligibleStaff.length})</option>
                {workerCategories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>

              <select
                required
                value={assignedWorkerId}
                onChange={(e) => setAssignedWorkerId(e.target.value)}
                className="rounded-lg border border-teal-300 bg-white px-3 py-2 text-xs font-medium"
              >
                <option value="">Select staff member ({filteredStaff.length})...</option>
                {filteredStaff.map((w) => {
                  const isLive = onlineIds.has(w.id) || !!w.is_online;
                  return (
                    <option key={w.id} value={w.id}>
                      {isLive ? '● Online' : '○ Offline'} · {w.name} — {w.is_available ? 'Available' : 'Busy'} (
                      {w.active_jobs_count ?? 0} active)
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Live pill cards for instant visual presence & workload inspection */}
            {filteredStaff.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {filteredStaff.map((w) => {
                  const isLive = onlineIds.has(w.id) || !!w.is_online;
                  const selected = assignedWorkerId === w.id;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => setAssignedWorkerId(w.id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#0E5D2D] bg-[#0E5D2D] text-white'
                          : 'border-teal-200 bg-white text-teal-950 hover:border-teal-400'
                      }`}
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${
                          isLive ? 'bg-emerald-400' : 'bg-stone-400'
                        }`}
                      />
                      <span>{w.name.split(' ')[0]}</span>
                      <span className={`text-[10px] ${selected ? 'text-emerald-100' : 'text-stone-500'}`}>
                        {w.active_jobs_count ?? 0}j
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {chatAttachments.length > 0 && (
            <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 space-y-2">
              <p className="flex items-center gap-1.5 text-xs font-semibold text-stone-800">
                <Paperclip className="h-3.5 w-3.5 text-stone-600" />
                Forward Client Reference Files into Private Job Chat
              </p>
              <div className="max-h-28 space-y-1.5 overflow-y-auto">
                {chatAttachments.map((att) => (
                  <label
                    key={att.id}
                    className="flex items-center gap-2 rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs cursor-pointer hover:bg-stone-50"
                  >
                    <input
                      type="checkbox"
                      checked={selectedAttachmentIds.includes(att.id)}
                      onChange={() => toggleAttachment(att.id)}
                    />
                    <span className="truncate font-medium text-[#111315]">{att.original_name}</span>
                    <span className="ml-auto font-mono text-[10px] text-stone-500 shrink-0">
                      {(att.size_bytes / 1024).toFixed(0)} KB
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Money fields — only visible to Reception/Manager; stripped for workers */}
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-stone-200 bg-stone-50 p-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-stone-700">
                Agreed Price (RWF — 0 or blank = Price Pending)
              </label>
              <input
                type="number"
                min={0}
                value={agreedPriceRwf}
                onChange={(e) => setAgreedPriceRwf(e.target.value)}
                placeholder="0 (Price Pending)"
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700">Amount Paid Now (RWF)</label>
              <input
                type="number"
                min={0}
                value={amountPaidRwf}
                onChange={(e) => setAmountPaidRwf(e.target.value)}
                placeholder="0"
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-medium text-red-700 cursor-pointer">
            <input type="checkbox" checked={isUrgent} onChange={(e) => setIsUrgent(e.target.checked)} />
            Flag as Urgent / Tight Deadline (notifies assigned employee immediately)
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-stone-300 px-4 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-[#0E5D2D] px-5 py-2 text-xs font-semibold text-white hover:bg-[#094722] cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Creating Private Job...' : 'Create & Send Private Job Card'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
