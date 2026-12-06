import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  History,
  MessageSquare,
  Paperclip,
  Printer,
  RotateCcw,
  Truck,
  Upload,
  XCircle,
} from 'lucide-react';
import { apiRequest, uploadFileChunked } from '../lib/api';
import type { ActivityLog, JobCard, JobStatus, UserRole } from '../types';

interface JobCardBadgeProps {
  job: JobCard;
  viewerRole: UserRole;
  darkMode?: boolean;
  onTickFinished?: (jobId: string) => Promise<void>;
  onSubmitCompletion?: (
    jobId: string,
    payload: { completionNotes: string; completionAttachmentIds: string[]; photoCount?: number }
  ) => Promise<void>;
  onReviewJob?: (
    jobId: string,
    decision: 'approve' | 'request_corrections' | 'deliver',
    reviewNotes?: string
  ) => Promise<void>;
  onReject?: (jobId: string, reason: string) => Promise<void>;
  onUpdateStatus?: (jobId: string, status: JobStatus, extra?: Record<string, unknown>) => Promise<void>;
  onSendUrgentReminder?: (jobId: string) => Promise<void>;
  onOpenPaymentModal?: (job: JobCard) => void;
  onOpenJobChat?: (chatId: string) => void;
}

const lightStatusColorMap: Record<JobStatus, string> = {
  Quoted: 'text-stone-700',
  Assigned: 'text-sky-700',
  Paid: 'text-emerald-700',
  'In progress': 'text-blue-700',
  'Awaiting Approval': 'text-amber-700',
  'Needs Corrections': 'text-orange-700',
  Approved: 'text-emerald-800',
  Rejected: 'text-red-700',
  'Client review': 'text-amber-700',
  Finished: 'text-emerald-700',
  Printed: 'text-indigo-700',
  Delivered: 'text-stone-900',
};

const darkStatusColorMap: Record<JobStatus, string> = {
  Quoted: 'text-stone-300',
  Assigned: 'text-sky-300',
  Paid: 'text-emerald-400',
  'In progress': 'text-cyan-300',
  'Awaiting Approval': 'text-amber-300',
  'Needs Corrections': 'text-orange-300',
  Approved: 'text-emerald-400',
  Rejected: 'text-red-400',
  'Client review': 'text-amber-300',
  Finished: 'text-emerald-400',
  Printed: 'text-indigo-300',
  Delivered: 'text-white',
};

export const JobCardBadge: React.FC<JobCardBadgeProps> = ({
  job,
  viewerRole,
  darkMode = false,
  onTickFinished,
  onSubmitCompletion,
  onReviewJob,
  onReject,
  onUpdateStatus,
  onSendUrgentReminder,
  onOpenPaymentModal,
  onOpenJobChat,
}) => {
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [showCompleteBox, setShowCompleteBox] = useState(false);
  const [completionNotes, setCompletionNotes] = useState('');
  const [completionFiles, setCompletionFiles] = useState<Array<{ id: string; name: string }>>([]);
  const [uploadingProof, setUploadingProof] = useState(false);

  const [showCorrectionsBox, setShowCorrectionsBox] = useState(false);
  const [correctionNotes, setCorrectionNotes] = useState('');

  const [photoCountInput, setPhotoCountInput] = useState(job.photo_count ? String(job.photo_count) : '');
  const [busy, setBusy] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [loadingActivity, setLoadingActivity] = useState(false);

  const isWorker = viewerRole === 'worker';
  const isReceptionOrManager = viewerRole === 'receptionist' || viewerRole === 'manager' || viewerRole === 'agent';

  const isTerminalOrWaiting = ['Awaiting Approval', 'Approved', 'Finished', 'Printed', 'Delivered'].includes(job.status);

  const toggleActivityTimeline = async () => {
    const next = !showActivity;
    setShowActivity(next);
    if (next && activityLogs.length === 0) {
      setLoadingActivity(true);
      try {
        const res = await apiRequest<{ logs: ActivityLog[] }>(`/api/activity/job_card/${job.id}`);
        setActivityLogs(res.logs || []);
      } catch {
        setActivityLogs([]);
      } finally {
        setLoadingActivity(false);
      }
    }
  };

  const handleRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onReject || rejectReason.trim().length < 3) return;
    setBusy(true);
    try {
      await onReject(job.id, rejectReason.trim());
      setShowRejectBox(false);
      setRejectReason('');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadCompletionFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setUploadingProof(true);
    try {
      for (const file of files.slice(0, 10)) {
        const uploaded = await uploadFileChunked(job.workmate_chat_id || null, file, 'final_delivery');
        setCompletionFiles((prev) => [...prev, { id: uploaded.id, name: uploaded.original_name }]);
      }
    } finally {
      setUploadingProof(false);
    }
  };

  const handleCompleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (onSubmitCompletion) {
        await onSubmitCompletion(job.id, {
          completionNotes: completionNotes.trim(),
          completionAttachmentIds: completionFiles.map((f) => f.id),
          photoCount: job.card_type === 'photography' && photoCountInput ? Number(photoCountInput) : undefined,
        });
      } else if (onTickFinished) {
        await onTickFinished(job.id);
      }
      setShowCompleteBox(false);
      setCompletionNotes('');
      setCompletionFiles([]);
    } finally {
      setBusy(false);
    }
  };

  const handleCorrectionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onReviewJob || correctionNotes.trim().length < 3) return;
    setBusy(true);
    try {
      await onReviewJob(job.id, 'request_corrections', correctionNotes.trim());
      setShowCorrectionsBox(false);
      setCorrectionNotes('');
    } finally {
      setBusy(false);
    }
  };

  const containerCls = darkMode
    ? 'rounded-xl border border-white/10 bg-[#161920] p-4 text-sm text-stone-100'
    : 'rounded-xl border border-stone-200 bg-white p-4 text-sm text-[#111315]';

  const dividerCls = darkMode ? 'border-white/10' : 'border-stone-100';
  const labelCls = darkMode ? 'text-xs text-stone-400' : 'text-xs text-stone-500';
  const valueCls = darkMode ? 'font-medium text-white' : 'font-medium text-[#111315]';
  const subValueCls = darkMode ? 'text-stone-200' : 'text-stone-800';
  const statusMap = darkMode ? darkStatusColorMap : lightStatusColorMap;

  return (
    <div className={containerCls}>
      <div className={`flex flex-wrap items-center justify-between gap-2 border-b pb-2.5 ${dividerCls}`}>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className={`font-mono font-semibold tabular-nums ${darkMode ? 'text-white' : 'text-[#111315]'}`}>
            {job.job_number}
          </span>
          <span aria-hidden="true" className={darkMode ? 'text-stone-500' : ''}>·</span>
          <span className={`capitalize ${darkMode ? 'text-stone-300' : 'text-stone-600'}`}>{job.card_type}</span>
          <span aria-hidden="true" className={darkMode ? 'text-stone-500' : ''}>·</span>
          <span className={`font-mono tabular-nums ${darkMode ? 'text-stone-400' : 'text-stone-500'}`}>
            {job.job_date}
          </span>
          {job.priority && job.priority !== 'normal' && (
            <>
              <span aria-hidden="true" className={darkMode ? 'text-stone-500' : ''}>·</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                  job.priority === 'urgent'
                    ? darkMode
                      ? 'bg-red-500/20 text-red-300'
                      : 'bg-red-100 text-red-700'
                    : darkMode
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-amber-100 text-amber-800'
                }`}
              >
                {job.priority}
              </span>
            </>
          )}
          {job.is_urgent === 1 && (
            <>
              <span aria-hidden="true" className={darkMode ? 'text-stone-500' : ''}>·</span>
              <span className={`inline-flex items-center gap-1 font-semibold ${darkMode ? 'text-red-400' : 'text-red-700'}`}>
                <AlertTriangle className="h-3.5 w-3.5" />
                Urgent
              </span>
            </>
          )}
        </div>

        <span className={`text-xs font-semibold ${statusMap[job.status] || (darkMode ? 'text-stone-300' : 'text-stone-700')}`}>
          {job.status === 'Finished' || job.status === 'Approved' ? `✓ ${job.status}` : job.status}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <p className={labelCls}>Client</p>
          <p className={valueCls}>{job.client_name}</p>
        </div>
        <div>
          <p className={labelCls}>Job / Service</p>
          <p className={valueCls}>{job.job_title}</p>
        </div>

        {job.size_spec && (
          <div>
            <p className={labelCls}>Size</p>
            <p className={`font-mono text-xs tabular-nums ${subValueCls}`}>{job.size_spec}</p>
          </div>
        )}
        {job.quantity_spec && (
          <div>
            <p className={labelCls}>Quantity / Spec</p>
            <p className={`text-xs font-medium ${subValueCls}`}>{job.quantity_spec}</p>
          </div>
        )}
        {(job.offered_time || job.due_time) && (
          <div>
            <p className={labelCls}>Schedule</p>
            <p className={`font-mono text-xs tabular-nums ${subValueCls}`}>
              Offered {job.offered_time || '—'} · End {job.due_time || '—'}
            </p>
          </div>
        )}
        {job.deadline_date && (
          <div>
            <p className={labelCls}>Deadline</p>
            <p className={`font-mono text-xs tabular-nums ${subValueCls}`}>{job.deadline_date}</p>
          </div>
        )}

        {job.card_type === 'photography' && (
          <div>
            <p className={labelCls}>Number of Photos</p>
            <p className={`font-mono text-xs tabular-nums ${subValueCls}`}>
              {job.photo_count !== null && job.photo_count !== undefined
                ? `${job.photo_count} photos`
                : 'To be filled after shoot'}
            </p>
          </div>
        )}

        <div>
          <p className={labelCls}>Assigned Staff</p>
          <p className={`text-xs font-medium ${subValueCls}`}>
            {job.assigned_worker_name || 'Unassigned'}
            {job.assigned_worker_category ? ` · ${job.assigned_worker_category}` : ''}
          </p>
        </div>
      </div>

      {(job.requirements || job.description) && (
        <div className={`mt-3 space-y-1 text-xs ${darkMode ? 'text-stone-300' : 'text-stone-600'}`}>
          {job.requirements && (
            <p>
              <span className={`font-medium ${darkMode ? 'text-stone-200' : 'text-stone-700'}`}>Requirements: </span>
              {job.requirements}
            </p>
          )}
          {job.description && (
            <p>
              <span className={`font-medium ${darkMode ? 'text-stone-200' : 'text-stone-700'}`}>Notes: </span>
              {job.description}
            </p>
          )}
        </div>
      )}

      {job.completion_notes && (
        <div
          className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
            darkMode
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
              : 'border-emerald-200 bg-emerald-50 text-emerald-900'
          }`}
        >
          <span className="font-semibold">Completion Note: </span>
          {job.completion_notes}
        </div>
      )}

      {job.review_notes && (
        <div
          className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
            job.status === 'Needs Corrections'
              ? darkMode
                ? 'border-orange-500/35 bg-orange-500/10 text-orange-200'
                : 'border-orange-200 bg-orange-50 text-orange-900'
              : darkMode
              ? 'border-white/10 bg-white/[0.04] text-stone-200'
              : 'border-stone-200 bg-stone-50 text-stone-800'
          }`}
        >
          <span className="font-semibold">Reception Review: </span>
          {job.review_notes}
        </div>
      )}

      {job.rejection_reason && (
        <div
          className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
            darkMode
              ? 'border-red-500/30 bg-red-500/10 text-red-300'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <span className="font-semibold">Rejection reason: </span>
          {job.rejection_reason}
        </div>
      )}

      {/* Financial details strictly hidden from Graphic Designers & Photographers */}
      {!isWorker && job.agreed_price_rwf !== undefined && (
        <div className={`mt-3 grid grid-cols-3 gap-2 border-t pt-3 text-xs ${dividerCls}`}>
          <div>
            <span className={`${labelCls} block`}>Agreed</span>
            {Number(job.agreed_price_rwf || 0) === 0 ? (
              <span className="inline-block rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-amber-500">
                Price Pending
              </span>
            ) : (
              <span className={`font-mono font-semibold tabular-nums ${darkMode ? 'text-white' : 'text-[#111315]'}`}>
                {job.agreed_price_rwf.toLocaleString()} RWF
              </span>
            )}
          </div>
          <div>
            <span className={`${labelCls} block`}>Paid</span>
            <span className={`font-mono font-semibold tabular-nums ${darkMode ? 'text-emerald-400' : 'text-emerald-700'}`}>
              {(job.amount_paid_rwf || 0).toLocaleString()} RWF
            </span>
          </div>
          <div>
            <span className={`${labelCls} block`}>Balance</span>
            <span className={`font-mono font-semibold tabular-nums ${darkMode ? 'text-amber-300' : 'text-amber-800'}`}>
              {(job.balance_rwf || 0).toLocaleString()} RWF
            </span>
          </div>
        </div>
      )}

      {/* Action Controls */}
      {(isWorker || isReceptionOrManager) && (
        <div className={`mt-3 flex flex-wrap items-center gap-2 border-t pt-3 ${dividerCls}`}>
          {onOpenJobChat && job.workmate_chat_id && (
            <button
              type="button"
              onClick={() => onOpenJobChat(job.workmate_chat_id!)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                darkMode
                  ? 'border-[#2EA5AF]/40 bg-[#2EA5AF]/10 text-[#7BD7DF] hover:bg-[#2EA5AF]/20'
                  : 'border-teal-600/30 bg-teal-50 text-teal-900 hover:bg-teal-100'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Private Job Chat
            </button>
          )}

          {/* Worker / Staff Completion Submission */}
          {(onSubmitCompletion || onTickFinished) && !isTerminalOrWaiting && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (onSubmitCompletion) {
                  setShowCompleteBox((v) => !v);
                } else if (onTickFinished) {
                  void onTickFinished(job.id);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 cursor-pointer whitespace-nowrap shrink-0"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {onSubmitCompletion ? 'Mark Completed / Submit' : 'Tick Finished'}
            </button>
          )}

          {isWorker && onReject && job.status !== 'Rejected' && !isTerminalOrWaiting && (
            <button
              type="button"
              onClick={() => setShowRejectBox((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                darkMode
                  ? 'border-red-500/35 bg-red-500/10 text-red-300 hover:bg-red-500/20'
                  : 'border-red-300 bg-white text-red-700 hover:bg-red-50'
              }`}
            >
              <XCircle className="h-3.5 w-3.5" />
              Reject Job
            </button>
          )}

          {/* Reception / Manager Approval Workflow */}
          {isReceptionOrManager && onReviewJob && job.status === 'Awaiting Approval' && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onReviewJob(job.id, 'approve')}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Check className="h-3.5 w-3.5" />
                Approve Completion
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowCorrectionsBox((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-orange-400/50 bg-orange-500/10 px-3 py-1.5 text-xs font-medium text-orange-400 hover:bg-orange-500/20 cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Request Corrections
              </button>
            </>
          )}

          {isReceptionOrManager && onOpenPaymentModal && (
            <button
              type="button"
              onClick={() => onOpenPaymentModal(job)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                darkMode
                  ? 'border-white/15 bg-white/[0.04] text-stone-100 hover:bg-white/10'
                  : 'border-stone-300 bg-white text-[#111315] hover:bg-stone-50'
              }`}
            >
              Record / Verify Payment
            </button>
          )}

          {isReceptionOrManager && onUpdateStatus && job.card_type === 'photography' && (
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={0}
                value={photoCountInput}
                onChange={(e) => setPhotoCountInput(e.target.value)}
                placeholder="# photos"
                className={`w-20 rounded-lg border px-2 py-1 text-xs font-mono tabular-nums ${
                  darkMode
                    ? 'border-white/15 bg-[#0D0F13] text-white'
                    : 'border-stone-300 bg-white text-[#111315]'
                }`}
              />
              <button
                type="button"
                onClick={() => onUpdateStatus(job.id, job.status, { photoCount: Number(photoCountInput || 0) })}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                  darkMode
                    ? 'border-white/15 text-stone-200 hover:bg-white/10'
                    : 'border-stone-300 hover:bg-stone-50'
                }`}
              >
                Save Photos
              </button>
            </div>
          )}

          {isReceptionOrManager && onUpdateStatus && (job.status === 'Finished' || job.status === 'Approved') && (
            <button
              type="button"
              onClick={() => onUpdateStatus(job.id, 'Printed')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Printer className="h-3.5 w-3.5" />
              Mark Printed
            </button>
          )}

          {isReceptionOrManager &&
            (onReviewJob || onUpdateStatus) &&
            (job.status === 'Printed' || job.status === 'Finished' || job.status === 'Approved') && (
              <button
                type="button"
                onClick={() => {
                  if (onReviewJob) {
                    void onReviewJob(job.id, 'deliver');
                  } else if (onUpdateStatus) {
                    void onUpdateStatus(job.id, 'Delivered');
                  }
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                  darkMode
                    ? 'bg-white text-[#0D0F13] hover:bg-stone-200'
                    : 'bg-[#111315] text-white hover:bg-stone-800'
                }`}
              >
                <Truck className="h-3.5 w-3.5" />
                Mark Delivered
              </button>
            )}

          {isReceptionOrManager && onSendUrgentReminder && !['Finished', 'Approved', 'Delivered'].includes(job.status) && (
            <button
              type="button"
              onClick={() => onSendUrgentReminder(job.id)}
              className={`inline-flex items-center gap-1 text-xs font-medium underline underline-offset-2 cursor-pointer ${
                darkMode ? 'text-amber-300 hover:text-amber-200' : 'text-amber-800 hover:text-amber-950'
              }`}
            >
              Flag Urgent
            </button>
          )}

          <button
            type="button"
            onClick={toggleActivityTimeline}
            className={`ml-auto inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
              darkMode
                ? 'border-white/15 text-stone-300 hover:bg-white/10'
                : 'border-stone-200 text-stone-600 hover:bg-stone-50'
            }`}
          >
            <History className="h-3 w-3" />
            {showActivity ? 'Hide Timeline' : 'Activity Timeline'}
          </button>
        </div>
      )}

      {showActivity && (
        <div className={`mt-3 space-y-2 border-t pt-3 text-xs ${dividerCls}`}>
          <p className={`text-[11px] font-semibold uppercase tracking-wider ${mutedTextCls(darkMode)}`}>
            Audit &amp; Activity Timeline
          </p>
          {loadingActivity ? (
            <p className={mutedTextCls(darkMode)}>Loading timeline...</p>
          ) : activityLogs.length === 0 ? (
            <p className={mutedTextCls(darkMode)}>No timeline entries logged yet.</p>
          ) : (
            <div className="max-h-40 space-y-1.5 overflow-y-auto">
              {activityLogs.map((log) => (
                <div
                  key={log.id}
                  className={`flex items-start justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                    darkMode ? 'border-white/10 bg-[#0D0F13]' : 'border-stone-200 bg-stone-50'
                  }`}
                >
                  <div>
                    <span className="font-semibold capitalize">{log.action.replace(/_/g, ' ')}</span>
                    {log.summary && <span className={`ml-1.5 ${mutedTextCls(darkMode)}`}>— {log.summary}</span>}
                    {log.actor_name && (
                      <span className={`block text-[10px] ${mutedTextCls(darkMode)}`}>By {log.actor_name}</span>
                    )}
                  </div>
                  <span className="font-mono text-[10px] text-stone-400 shrink-0">
                    {new Date(log.created_at).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Submit Completion Drawer */}
      {showCompleteBox && (
        <form onSubmit={handleCompleteSubmit} className={`mt-3 space-y-2.5 border-t pt-3 ${dividerCls}`}>
          <label className={`block text-xs font-semibold ${darkMode ? 'text-emerald-300' : 'text-emerald-800'}`}>
            Submit Completed Work to Reception for Approval
          </label>
          {job.card_type === 'photography' && (
            <div className="flex items-center gap-2">
              <label className={`text-xs ${mutedTextCls(darkMode)}`}>Final Photos Count:</label>
              <input
                type="number"
                min={0}
                value={photoCountInput}
                onChange={(e) => setPhotoCountInput(e.target.value)}
                placeholder="e.g. 24"
                className={`w-28 rounded-lg border px-2.5 py-1 text-xs font-mono ${
                  darkMode ? 'border-white/15 bg-[#0D0F13] text-white' : 'border-stone-300 bg-white'
                }`}
              />
            </div>
          )}
          <textarea
            rows={2}
            value={completionNotes}
            onChange={(e) => setCompletionNotes(e.target.value)}
            placeholder="Delivery notes, print readiness, or link summary for reception..."
            className={`w-full rounded-lg border px-3 py-2 text-xs focus:outline-none ${
              darkMode ? 'border-white/15 bg-[#0D0F13] text-white' : 'border-stone-300 bg-white text-[#111315]'
            }`}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs cursor-pointer ${
                darkMode
                  ? 'border-white/15 bg-white/[0.04] text-stone-200 hover:bg-white/10'
                  : 'border-stone-300 bg-stone-50 text-stone-700 hover:bg-stone-100'
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{uploadingProof ? 'Uploading...' : 'Attach Deliverable Files'}</span>
              <input type="file" multiple className="hidden" disabled={uploadingProof} onChange={handleUploadCompletionFile} />
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowCompleteBox(false)}
                className="rounded-lg px-3 py-1 text-xs text-stone-400 hover:text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || uploadingProof}
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Submitting...' : 'Submit for Approval'}
              </button>
            </div>
          </div>
          {completionFiles.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {completionFiles.map((f) => (
                <span
                  key={f.id}
                  className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] text-emerald-300"
                >
                  <Paperclip className="h-3 w-3" /> {f.name}
                </span>
              ))}
            </div>
          )}
        </form>
      )}

      {/* Request Corrections Drawer */}
      {showCorrectionsBox && (
        <form onSubmit={handleCorrectionSubmit} className={`mt-3 space-y-2 border-t pt-3 ${dividerCls}`}>
          <label className={`block text-xs font-medium ${darkMode ? 'text-orange-300' : 'text-orange-800'}`}>
            Correction instructions for {job.assigned_worker_name || 'worker'}:
          </label>
          <input
            type="text"
            required
            minLength={3}
            value={correctionNotes}
            onChange={(e) => setCorrectionNotes(e.target.value)}
            placeholder="Describe exact adjustments needed before approval..."
            className={`w-full rounded-lg border px-3 py-1.5 text-xs focus:outline-none ${
              darkMode ? 'border-orange-500/35 bg-[#0D0F13] text-white' : 'border-orange-300 bg-white text-[#111315]'
            }`}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCorrectionsBox(false)}
              className="rounded-lg px-3 py-1 text-xs text-stone-400 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-orange-600 px-3 py-1 text-xs font-medium text-white hover:bg-orange-500 cursor-pointer"
            >
              Send Correction Request
            </button>
          </div>
        </form>
      )}

      {showRejectBox && (
        <form onSubmit={handleRejectSubmit} className={`mt-3 space-y-2 border-t pt-3 ${dividerCls}`}>
          <label className={`block text-xs font-medium ${darkMode ? 'text-red-300' : 'text-red-800'}`}>
            Reason required for rejection:
          </label>
          <input
            type="text"
            required
            minLength={3}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="e.g. Missing client logo vector file or dimensions unclear"
            className={`w-full rounded-lg border px-3 py-1.5 text-xs focus:outline-none ${
              darkMode
                ? 'border-red-500/35 bg-[#0D0F13] text-white'
                : 'border-red-300 bg-white text-[#111315]'
            }`}
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowRejectBox(false)}
              className={`rounded-lg px-3 py-1 text-xs cursor-pointer ${
                darkMode ? 'text-stone-300 hover:bg-white/10' : 'text-stone-600 hover:bg-stone-100'
              }`}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-red-600 px-3 py-1 text-xs font-medium text-white hover:bg-red-500 cursor-pointer"
            >
              Confirm Reject
            </button>
          </div>
        </form>
      )}
    </div>
  );
};

function mutedTextCls(dark: boolean): string {
  return dark ? 'text-stone-400' : 'text-stone-500';
}
