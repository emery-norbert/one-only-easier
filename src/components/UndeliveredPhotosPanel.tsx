import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  HardDrive,
  History,
  Link2,
  Lock,
  Search,
  Send,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { realtimeClient } from '../lib/ws';
import type { ActivityLog, AttachmentItem, PhotoTask, StaffMember, UserProfile } from '../types';

interface UndeliveredPhotosPanelProps {
  user: UserProfile;
  darkMode?: boolean;
  onOpenChat?: (chatId: string) => void;
}

const DELIVERY_METHODS: Array<{ id: PhotoTask['delivery_method']; label: string }> = [
  { id: 'physical_flash', label: 'Customer Flash Drive (USB)' },
  { id: 'physical_disk', label: 'CD / DVD / External Disk' },
  { id: 'digital_link', label: '3-Month Secure Download Link (Client Chat)' },
  { id: 'physical_other', label: 'Printed Copies / Album Handover' },
  { id: 'other', label: 'Other Physical Method' },
];

export const UndeliveredPhotosPanel: React.FC<UndeliveredPhotosPanelProps> = ({
  user,
  darkMode = true,
  onOpenChat,
}) => {
  const [tasks, setTasks] = useState<PhotoTask[]>([]);
  const [counts, setCounts] = useState({ total: 0, undelivered: 0, overdue: 0 });
  const [photographers, setPhotographers] = useState<StaffMember[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('undelivered');
  const [photographerFilter, setPhotographerFilter] = useState<string>('all');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Photographer Complete Modal
  const [completeTask, setCompleteTask] = useState<PhotoTask | null>(null);
  const [completionNotes, setCompletionNotes] = useState('');
  const [uploadLinkUrl, setUploadLinkUrl] = useState('');
  const [photosReady, setPhotosReady] = useState('');
  const [uploadedAtts, setUploadedAtts] = useState<AttachmentItem[]>([]);
  const [uploading, setUploading] = useState(false);

  // Receptionist Final Delivery Modal (STRICT Receptionist or studio_management.deliver Agent)
  const [deliverTask, setDeliverTask] = useState<PhotoTask | null>(null);
  const [deliveryMethod, setDeliveryMethod] = useState<NonNullable<PhotoTask['delivery_method']>>('physical_flash');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [deliverLinkUrl, setDeliverLinkUrl] = useState('');
  const [deliverCount, setDeliverCount] = useState('');
  const [deliverAtts, setDeliverAtts] = useState<AttachmentItem[]>([]);

  // Activity Modal
  const [activityTask, setActivityTask] = useState<PhotoTask | null>(null);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);

  const canDeliver =
    user.role === 'receptionist' ||
    (user.role === 'agent' && Boolean(user.agent_permissions?.modules?.studio_management?.actions?.deliver));

  const isPhotographerOrSupervisor =
    user.role === 'manager' ||
    user.role === 'worker' ||
    (user.role === 'agent' && Boolean(user.agent_permissions?.modules?.studio_management?.actions?.edit));

  const loadTasks = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ status: statusFilter });
      if (photographerFilter !== 'all') qs.set('photographerId', photographerFilter);
      if (overdueOnly) qs.set('overdueOnly', '1');
      if (search.trim()) qs.set('search', search.trim());
      const res = await apiRequest<{ tasks: PhotoTask[]; counts: { total: number; undelivered: number; overdue: number } }>(
        `/api/photo-tasks?${qs.toString()}`
      );
      setTasks(res.tasks || []);
      setCounts(res.counts || { total: 0, undelivered: 0, overdue: 0 });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load photo queue.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    apiRequest<{ photographers: StaffMember[] }>('/api/staff/photographers')
      .then((res) => setPhotographers(res.photographers || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadTasks().catch(() => {});
  }, [statusFilter, photographerFilter, overdueOnly, search]);

  useEffect(() => {
    const unsub = realtimeClient.subscribe((evt) => {
      if (evt.type === 'photo_task:created' || evt.type === 'photo_task:updated') {
        loadTasks().catch(() => {});
      }
    });
    return unsub;
  }, [statusFilter, photographerFilter, overdueOnly, search]);

  const uploadChunkedFile = async (file: File, kind: string): Promise<AttachmentItem> => {
    const init = await apiRequest<{ uploadId: string }>('/api/uploads/init', {
      method: 'POST',
      body: JSON.stringify({
        originalName: file.name,
        mimeType: file.type || 'application/octet-stream',
        totalSize: file.size,
        attachmentKind: kind,
      }),
    });

    const chunkSize = 1024 * 1024 * 2;
    let offset = 0;
    let doneAtt: AttachmentItem | null = null;
    while (offset < file.size || file.size === 0) {
      const slice = file.slice(offset, offset + chunkSize);
      const buf = await slice.arrayBuffer();
      const b64 = btoa(String.fromCharCode(...new Uint8Array(buf)));
      const res = await apiRequest<{ completed?: boolean; attachment?: AttachmentItem }>(
        `/api/uploads/${init.uploadId}/chunk`,
        {
          method: 'POST',
          body: JSON.stringify({ chunkBase64: b64 }),
        }
      );
      offset += slice.size;
      if (res.attachment) doneAtt = res.attachment;
      if (file.size === 0) break;
    }
    if (!doneAtt) throw new Error('Upload failed to finalize.');
    return doneAtt;
  };

  const handleUploadFiles = async (files: FileList | null, target: 'complete' | 'deliver') => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setErrorMsg(null);
    try {
      const uploaded: AttachmentItem[] = [];
      for (const f of Array.from(files).slice(0, 12)) {
        const att = await uploadChunkedFile(f, 'final_delivery');
        uploaded.push(att);
      }
      if (target === 'complete') {
        setUploadedAtts((prev) => [...prev, ...uploaded]);
      } else {
        setDeliverAtts((prev) => [...prev, ...uploaded]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Photo upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleClaim = async (taskId: string) => {
    setErrorMsg(null);
    setFeedback(null);
    try {
      await apiRequest(`/api/photo-tasks/${taskId}/claim`, { method: 'POST', body: JSON.stringify({}) });
      setFeedback('Session claimed! Status moved to Editing.');
      await loadTasks();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not claim session.');
    }
  };

  const handleCompleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completeTask) return;
    setErrorMsg(null);
    try {
      await apiRequest(`/api/photo-tasks/${completeTask.id}/complete`, {
        method: 'POST',
        body: JSON.stringify({
          completionNotes: completionNotes.trim(),
          uploadLinkUrl: uploadLinkUrl.trim() || undefined,
          photosReady: photosReady ? Number(photosReady) : undefined,
          attachmentIds: uploadedAtts.map((a) => a.id),
        }),
      });
      setCompleteTask(null);
      setCompletionNotes('');
      setUploadLinkUrl('');
      setUploadedAtts([]);
      setFeedback('Editing submitted to Reception for final customer delivery.');
      await loadTasks();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit editing completion.');
    }
  };

  const handleDeliverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deliverTask) return;
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ task: PhotoTask }>(`/api/photo-tasks/${deliverTask.id}/deliver`, {
        method: 'POST',
        body: JSON.stringify({
          deliveryMethod,
          deliveryNotes: deliveryNotes.trim() || undefined,
          uploadLinkUrl: deliverLinkUrl.trim() || undefined,
          photosDeliveredCount: deliverCount ? Number(deliverCount) : undefined,
          attachmentIds: deliverAtts.map((a) => a.id),
        }),
      });
      setDeliverTask(null);
      setDeliveryNotes('');
      setDeliverLinkUrl('');
      setDeliverAtts([]);
      setFeedback(
        res.task.reception_chat_id
          ? `Delivered ${res.task.tx_ref} & posted secure 3-month link in Customer Chat.`
          : `Delivered ${res.task.tx_ref} to customer.`
      );
      await loadTasks();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to deliver photos.');
    }
  };

  const openActivity = async (task: PhotoTask) => {
    setActivityTask(task);
    try {
      const res = await apiRequest<{ logs: ActivityLog[] }>(`/api/activity/photo_task/${task.id}`);
      setActivityLogs(res.logs || []);
    } catch {
      setActivityLogs([]);
    }
  };

  const cardCls = darkMode
    ? 'rounded-2xl border border-white/10 bg-[#14161B] p-5 text-white'
    : 'rounded-2xl border border-stone-200 bg-white p-5 text-[#111315] shadow-sm';
  const inputCls = darkMode
    ? 'rounded-lg border border-white/15 bg-[#0A0C10] px-3 py-2 text-xs text-white placeholder-stone-500 focus:border-[#2EA5AF] focus:outline-none'
    : 'rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs text-[#111315] focus:border-[#0E5D2D] focus:outline-none';

  return (
    <div className="space-y-5">
      {/* Header & KPI Strip */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#2EA5AF]/15 text-[#2EA5AF]">
              <Camera className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-semibold">Undelivered Photos &amp; Editing Queue</h2>
              <p className={`text-xs ${darkMode ? 'text-stone-400' : 'text-stone-500'}`}>
                Sorted by nearest expected delivery deadline · Photographers edit &amp; upload; only Receptionists release final delivery.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
            <span className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-amber-300">
              {counts.undelivered} Undelivered
            </span>
            <span className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-1.5 text-red-300">
              {counts.overdue} Overdue
            </span>
          </div>
        </div>

        {/* Status Tabs & Search */}
        <div className="flex flex-wrap items-center gap-2">
          {[
            ['undelivered', 'All Undelivered'],
            ['Pending Editing', 'Pending Editing'],
            ['Editing', 'Editing'],
            ['Editing Completed', 'Editing Done'],
            ['Ready for Delivery', 'Ready for Delivery'],
            ['Delivered', 'Delivered'],
          ].map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setStatusFilter(k)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer transition-colors ${
                statusFilter === k
                  ? 'bg-[#2EA5AF] text-[#081214] font-semibold'
                  : darkMode
                  ? 'bg-white/[0.06] text-stone-300 hover:bg-white/10'
                  : 'bg-stone-100 text-stone-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-stone-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer, STX ref, phone, service..."
              className={`w-full pl-8 pr-3 ${inputCls}`}
            />
          </div>

          <select
            value={photographerFilter}
            onChange={(e) => setPhotographerFilter(e.target.value)}
            className={inputCls}
            aria-label="Filter by Photographer"
          >
            <option value="all">All Photographers</option>
            <option value="unassigned">Unclaimed Only</option>
            {photographers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setOverdueOnly((v) => !v)}
            className={`rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer ${
              overdueOnly
                ? 'border-red-500 bg-red-500/20 text-red-300'
                : darkMode
                ? 'border-white/15 bg-[#0A0C10] text-stone-300'
                : 'border-stone-300 bg-white text-stone-700'
            }`}
          >
            <AlertTriangle className="inline h-3.5 w-3.5 mr-1" />
            Overdue Only
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-400">
          {errorMsg}
        </div>
      )}
      {feedback && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-400">
          {feedback}
        </div>
      )}

      {/* Task Cards */}
      {loading && tasks.length === 0 ? (
        <div className={cardCls}>Loading photo editing queue...</div>
      ) : tasks.length === 0 ? (
        <div className={`${cardCls} text-center py-10`}>
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400 mb-2" />
          <p className="text-sm font-medium">No photo tasks matching your filter.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {tasks.map((t) => {
            const atts = t.delivered_attachments || t.attachments || [];
            const claimedByMe = t.claimed_by_id === user.id;
            const isDone = ['Editing Completed', 'Ready for Delivery', 'Delivered'].includes(t.status);
            return (
              <div
                key={t.id}
                className={`rounded-2xl border p-4 space-y-3 ${
                  t.is_overdue
                    ? 'border-red-500/45 bg-red-500/[0.05]'
                    : darkMode
                    ? 'border-white/10 bg-[#14161B]'
                    : 'border-stone-200 bg-white shadow-sm'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#2EA5AF]">{t.tx_ref}</span>
                      {t.is_overdue && (
                        <span className="inline-flex items-center gap-1 rounded bg-red-500/20 px-2 py-0.5 text-[10px] font-bold uppercase text-red-300">
                          <AlertTriangle className="h-3 w-3" /> OVERDUE
                        </span>
                      )}
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          t.status === 'Delivered'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : t.status === 'Ready for Delivery' || t.status === 'Editing Completed'
                            ? 'bg-sky-500/20 text-sky-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>
                    <h3 className="mt-1 text-sm font-semibold">{t.client_name}</h3>
                    <p className="text-xs text-stone-400">
                      {t.service_type} {t.client_phone ? `· ${t.client_phone}` : ''}
                    </p>
                  </div>

                  <div className="text-right font-mono text-[11px] tabular-nums">
                    <p className="text-stone-400 flex items-center justify-end gap-1">
                      <Clock className="h-3 w-3" /> Due:
                    </p>
                    <p className={t.is_overdue ? 'text-red-300 font-bold' : 'text-stone-200'}>
                      {t.expected_delivery_datetime.replace('T', ' ')}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 rounded-xl border border-white/10 bg-black/20 p-2.5 text-[11px]">
                  <div>
                    <span className="text-stone-400 block">Photos</span>
                    <span className="font-mono font-semibold">
                      {t.photos_captured} taken / {t.photos_to_deliver ?? '—'} out
                    </span>
                  </div>
                  <div>
                    <span className="text-stone-400 block">Photographer</span>
                    <span className="font-semibold">
                      {t.claimed_by_name || t.photographer_name || 'Unclaimed'}
                    </span>
                  </div>
                  <div>
                    <span className="text-stone-400 block">Files / Method</span>
                    <span className="font-mono">
                      {t.delivery_method ? t.delivery_method.replace('_', ' ') : `${atts.length} file(s)`}
                    </span>
                  </div>
                </div>

                {(t.session_notes || t.completion_notes || t.delivery_notes) && (
                  <p className="text-xs text-stone-300">
                    {t.completion_notes || t.delivery_notes || t.session_notes}
                  </p>
                )}

                {t.upload_link_url && (
                  <p className="text-xs text-sky-400 truncate flex items-center gap-1">
                    <Link2 className="h-3.5 w-3.5 shrink-0" />
                    <a href={t.upload_link_url} target="_blank" rel="noreferrer" className="underline">
                      {t.upload_link_url}
                    </a>
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openActivity(t)}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1 text-[11px] text-stone-300 hover:bg-white/10 cursor-pointer"
                    >
                      <History className="h-3 w-3" /> Timeline
                    </button>

                    {t.reception_chat_id && onOpenChat && (
                      <button
                        type="button"
                        onClick={() => onOpenChat(t.reception_chat_id!)}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1 text-[11px] text-sky-300 hover:bg-white/10 cursor-pointer"
                      >
                        Open Client Chat
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {t.status !== 'Delivered' && (!t.claimed_by_id || (!claimedByMe && user.role === 'worker')) && (
                      <button
                        type="button"
                        onClick={() => handleClaim(t.id)}
                        className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                      >
                        Claim Session
                      </button>
                    )}

                    {!isDone && isPhotographerOrSupervisor && (
                      <button
                        type="button"
                        onClick={() => {
                          setCompleteTask(t);
                          setCompletionNotes(t.completion_notes || '');
                          setUploadLinkUrl(t.upload_link_url || '');
                          setPhotosReady(String(t.photos_to_deliver ?? t.photos_captured ?? ''));
                          setUploadedAtts(atts);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#2EA5AF] px-3 py-1.5 text-xs font-semibold text-[#081214] hover:bg-[#3cb9c4] cursor-pointer"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Complete Editing
                      </button>
                    )}

                    {t.status !== 'Delivered' && canDeliver && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeliverTask(t);
                          setDeliverAtts(atts);
                          setDeliverLinkUrl(t.upload_link_url || '');
                          setDeliverCount(String(t.photos_to_deliver ?? t.photos_captured ?? ''));
                          setDeliveryMethod(atts.length > 0 || t.upload_link_url ? 'digital_link' : 'physical_flash');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#0E5D2D] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#094722] cursor-pointer"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Deliver to Customer
                      </button>
                    )}

                    {t.status !== 'Delivered' && !canDeliver && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-stone-400">
                        <Lock className="h-3 w-3" /> Reception delivers
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Photographer Complete Editing Modal */}
      {completeTask && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setCompleteTask(null)}
        >
          <form
            onSubmit={handleCompleteSubmit}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-lg rounded-2xl border p-5 space-y-4 ${cardCls}`}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <p className="font-mono text-xs text-[#2EA5AF]">{completeTask.tx_ref}</p>
                <h3 className="font-display text-base font-semibold">
                  Submit Editing Completion — {completeTask.client_name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCompleteTask(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Photos Ready for Customer</label>
              <input
                type="number"
                min={0}
                value={photosReady}
                onChange={(e) => setPhotosReady(e.target.value)}
                className={`w-full font-mono ${inputCls}`}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Upload Edited Photos / ZIP (Optional)</label>
              <input
                type="file"
                multiple
                onChange={(e) => handleUploadFiles(e.target.files, 'complete')}
                className="block w-full text-xs text-stone-300"
              />
              {uploading && <p className="mt-1 text-xs text-amber-300">Uploading files...</p>}
              {uploadedAtts.length > 0 && (
                <p className="mt-1 text-xs text-emerald-400">{uploadedAtts.length} file(s) attached</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">External Download Link (Optional)</label>
              <input
                type="url"
                value={uploadLinkUrl}
                onChange={(e) => setUploadLinkUrl(e.target.value)}
                placeholder="https://..."
                className={`w-full ${inputCls}`}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Completion Notes to Reception</label>
              <textarea
                rows={2}
                value={completionNotes}
                onChange={(e) => setCompletionNotes(e.target.value)}
                placeholder="Color graded & retouched; ready on studio PC / attached zip..."
                className={`w-full ${inputCls}`}
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCompleteTask(null)}
                className="rounded-lg border border-white/15 px-4 py-2 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={uploading}
                className="rounded-lg bg-[#2EA5AF] px-4 py-2 text-xs font-semibold text-[#081214] hover:bg-[#3cb9c4] cursor-pointer disabled:opacity-50"
              >
                Notify Reception &amp; Submit
              </button>
            </div>
          </form>
        </div>
      )}

      {/* STRICT Receptionist Final Delivery Modal */}
      {deliverTask && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setDeliverTask(null)}
        >
          <form
            onSubmit={handleDeliverSubmit}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-lg rounded-2xl border p-5 space-y-4 ${cardCls}`}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <p className="font-mono text-xs text-emerald-400">RECEPTION CUSTOMER RELEASE</p>
                <h3 className="font-display text-base font-semibold">
                  Deliver {deliverTask.tx_ref} — {deliverTask.client_name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeliverTask(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <span className="block text-xs font-semibold mb-1.5">Delivery Channel</span>
              <div className="space-y-1.5">
                {DELIVERY_METHODS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setDeliveryMethod(m.id!)}
                    className={`flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs cursor-pointer ${
                      deliveryMethod === m.id
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300 font-semibold'
                        : 'border-white/10 bg-black/20 text-stone-300'
                    }`}
                  >
                    <HardDrive className="h-3.5 w-3.5 shrink-0" />
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Photos Delivered Count</label>
                <input
                  type="number"
                  min={0}
                  value={deliverCount}
                  onChange={(e) => setDeliverCount(e.target.value)}
                  className={`w-full font-mono ${inputCls}`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Download Link (Optional)</label>
                <input
                  type="url"
                  value={deliverLinkUrl}
                  onChange={(e) => setDeliverLinkUrl(e.target.value)}
                  placeholder="https://..."
                  className={`w-full ${inputCls}`}
                />
              </div>
            </div>

            {deliveryMethod === 'digital_link' && (
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Attach Final Files for 3-Month Customer Chat Download
                </label>
                <input
                  type="file"
                  multiple
                  onChange={(e) => handleUploadFiles(e.target.files, 'deliver')}
                  className="block w-full text-xs text-stone-300"
                />
                {deliverAtts.length > 0 && (
                  <p className="mt-1 text-xs text-emerald-400">{deliverAtts.length} deliverable file(s) ready</p>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">Handover / Delivery Notes</label>
              <input
                type="text"
                value={deliveryNotes}
                onChange={(e) => setDeliveryNotes(e.target.value)}
                placeholder="Collected by customer on USB / sent in client portal chat..."
                className={`w-full ${inputCls}`}
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeliverTask(null)}
                className="rounded-lg border border-white/15 px-4 py-2 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={uploading}
                className="rounded-lg bg-[#0E5D2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#094722] cursor-pointer disabled:opacity-50"
              >
                Confirm Final Delivery
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Activity Timeline Modal */}
      {activityTask && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setActivityTask(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-md rounded-2xl border p-5 space-y-3 ${cardCls}`}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <h3 className="font-display text-sm font-semibold">Activity Timeline — {activityTask.tx_ref}</h3>
              <button
                type="button"
                onClick={() => setActivityTask(null)}
                className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {activityLogs.length === 0 ? (
              <p className="text-xs text-stone-400">No recorded events yet.</p>
            ) : (
              <div className="max-h-72 overflow-y-auto space-y-2 text-xs">
                {activityLogs.map((l) => (
                  <div key={l.id} className="rounded-lg border border-white/10 bg-black/20 p-2.5">
                    <p className="font-medium">{l.summary}</p>
                    <p className="mt-0.5 font-mono text-[10px] text-stone-400">
                      {new Date(l.created_at).toLocaleString()} · {l.actor_name || 'System'}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
