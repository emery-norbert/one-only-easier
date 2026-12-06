import React, { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  Check,
  Clock,
  FileText,
  Filter,
  Flag,
  MapPin,
  Palette,
  Paperclip,
  Printer,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { apiRequest, getAuthToken, uploadFileChunked } from '../lib/api';
import { realtimeClient } from '../lib/ws';
import type { AttachmentItem, FieldEntry, StaffMember, UserProfile, UserRole } from '../types';

interface FieldPanelProps {
  viewerRole: UserRole;
  user?: UserProfile;
  workers?: StaffMember[];
  darkMode?: boolean;
  accent?: 'plum' | 'teal';
}

function computeClientDuration(start: string, end: string): { minutes: number; label: string } | null {
  const m1 = /^(\d{2}):(\d{2})$/.exec(start.trim());
  const m2 = /^(\d{2}):(\d{2})$/.exec(end.trim());
  if (!m1 || !m2) return null;
  const s = Number(m1[1]) * 60 + Number(m1[2]);
  let e = Number(m2[1]) * 60 + Number(m2[2]);
  const overnight = e < s;
  if (overnight) e += 24 * 60;
  const diff = e - s;
  if (diff <= 0) return null;
  const hrs = Math.floor(diff / 60);
  const mins = diff % 60;
  return {
    minutes: diff,
    label: `${hrs}h ${mins}m${overnight ? ' (+1 day overnight)' : ''}`,
  };
}

export const FieldPanel: React.FC<FieldPanelProps> = ({
  viewerRole,
  user,
  workers = [],
  darkMode = false,
  accent = 'plum',
}) => {
  const accentBtn =
    accent === 'teal'
      ? 'bg-[#2EA5AF] text-[#081214] hover:bg-[#3cb9c4]'
      : 'bg-[#C7A6C7] text-[#0B0A0E] hover:bg-[#d8bdd8]';

  const isWorkerPhoto = useMemo(() => {
    const cat = (user?.worker_category_name || '').toLowerCase();
    return cat.includes('photo');
  }, [user?.worker_category_name]);

  const [entries, setEntries] = useState<FieldEntry[]>([]);
  const [selectedEntry, setSelectedEntry] = useState<FieldEntry | null>(null);

  // Filters (Reception & Manager)
  const [filterDept, setFilterDept] = useState<'' | 'studio' | 'design'>('');
  const [filterWorkerId, setFilterWorkerId] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterStartDate, setFilterStartDate] = useState('');
  const [filterEndDate, setFilterEndDate] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  // Form fields (Workers & Manager)
  const [departmentChoice, setDepartmentChoice] = useState<'studio' | 'design'>(
    viewerRole === 'worker' ? (isWorkerPhoto ? 'studio' : 'design') : 'studio'
  );
  useEffect(() => {
    if (viewerRole === 'worker') {
      setDepartmentChoice(isWorkerPhoto ? 'studio' : 'design');
    }
  }, [viewerRole, isWorkerPhoto]);

  const [workDate, setWorkDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [location, setLocation] = useState('');
  const [clientOrEvent, setClientOrEvent] = useState('');
  const [workType, setWorkType] = useState('');
  const [startAt, setStartAt] = useState('08:00');
  const [endAt, setEndAt] = useState('16:00');
  const [fieldStatus, setFieldStatus] = useState<
    'Successfully Completed' | 'Partially Completed' | 'Not Completed'
  >('Successfully Completed');
  const [imagesCaptured, setImagesCaptured] = useState('');
  const [videosCaptured, setVideosCaptured] = useState('');
  const [tasksPerformed, setTasksPerformed] = useState('');
  const [quantitySpec, setQuantitySpec] = useState('');
  const [productionDetails, setProductionDetails] = useState('');
  const [commentsExperience, setCommentsExperience] = useState('');
  const [uploadedAttachments, setUploadedAttachments] = useState<AttachmentItem[]>([]);
  const [uploadPct, setUploadPct] = useState<number | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const liveDuration = useMemo(() => computeClientDuration(startAt, endAt), [startAt, endAt]);

  const buildQuery = () => {
    const params = new URLSearchParams();
    if (filterDept) params.set('department', filterDept);
    if (filterWorkerId) params.set('workerId', filterWorkerId);
    if (filterStatus) params.set('status', filterStatus);
    if (filterStartDate) params.set('startDate', filterStartDate);
    if (filterEndDate) params.set('endDate', filterEndDate);
    if (searchQuery.trim()) params.set('search', searchQuery.trim());
    const qs = params.toString();
    return qs ? `/api/field?${qs}` : '/api/field';
  };

  const loadEntries = async () => {
    const res = await apiRequest<{ entries: FieldEntry[] }>(buildQuery());
    setEntries(res.entries || []);
  };

  useEffect(() => {
    loadEntries().catch(() => {});
  }, [filterDept, filterWorkerId, filterStatus, filterStartDate, filterEndDate, searchQuery]);

  useEffect(() => {
    const unsub = realtimeClient.subscribe((evt) => {
      if (evt.type === 'field:created' || evt.type === 'field:updated') {
        loadEntries().catch(() => {});
      }
    });
    return unsub;
  }, [filterDept, filterWorkerId, filterStatus, filterStartDate, filterEndDate, searchQuery]);

  const handleUploadAttachments = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setError(null);
    setUploadPct(0);
    try {
      for (let i = 0; i < Math.min(files.length, 15); i += 1) {
        const uploaded = await uploadFileChunked(null, files[i], 'field_work', (pct) => {
          setUploadPct(Math.round(((i + pct / 100) / Math.min(files.length, 15)) * 100));
        });
        setUploadedAttachments((prev) => [...prev, uploaded]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploadPct(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (startAt && endAt && !liveDuration) {
      setError('Start Time and End Time must form a valid work duration.');
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest('/api/field', {
        method: 'POST',
        body: JSON.stringify({
          department: departmentChoice,
          workDate,
          location: location.trim(),
          clientOrEvent: clientOrEvent.trim(),
          workType: workType.trim() || undefined,
          startAt: startAt || undefined,
          endAt: endAt || undefined,
          fieldStatus,
          imagesCaptured: departmentChoice === 'studio' ? Number(imagesCaptured || 0) : 0,
          videosCaptured: departmentChoice === 'studio' ? Number(videosCaptured || 0) : 0,
          tasksPerformed: departmentChoice === 'design' ? tasksPerformed.trim() : undefined,
          quantitySpec: departmentChoice === 'design' ? quantitySpec.trim() : undefined,
          productionDetails: productionDetails.trim() || undefined,
          commentsExperience: commentsExperience.trim(),
          attachmentIds: uploadedAttachments.map((a) => a.id),
        }),
      });
      setLocation('');
      setClientOrEvent('');
      setWorkType('');
      setImagesCaptured('');
      setVideosCaptured('');
      setTasksPerformed('');
      setQuantitySpec('');
      setProductionDetails('');
      setCommentsExperience('');
      setUploadedAttachments([]);
      setMessage('Field Work report submitted to Reception & System Manager.');
      await loadEntries();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit field work report.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleManagerReview = async (entryId: string, status: 'approved' | 'flagged') => {
    const managerNote = status === 'flagged' ? window.prompt('Reason for flagging this field work entry:') || '' : '';
    await apiRequest(`/api/field/${entryId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status, managerNote }),
    });
    await loadEntries();
  };

  const handleDeleteEntry = async (entryId: string) => {
    if (!window.confirm('Delete this field work entry?')) return;
    await apiRequest(`/api/field/${entryId}`, { method: 'DELETE' });
    if (selectedEntry?.id === entryId) setSelectedEntry(null);
    await loadEntries();
  };

  const cardCls = darkMode
    ? 'rounded-2xl border border-white/10 bg-[#14161B] p-5 text-white'
    : 'rounded-2xl border border-stone-200 bg-white p-5 text-[#111315] shadow-sm';
  const inputCls = darkMode
    ? 'rounded-lg border border-white/15 bg-[#0D0F13] px-3 py-2 text-sm text-white placeholder-stone-500 focus:border-[#2EA5AF] focus:outline-none'
    : 'rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-[#111315] focus:border-[#0E5D2D] focus:outline-none';

  const canCreateField = viewerRole === 'worker' || viewerRole === 'manager';

  return (
    <div className="space-y-6">
      {canCreateField && (
        <form onSubmit={handleSubmit} className={cardCls}>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              {departmentChoice === 'studio' ? (
                <Camera className={`h-5 w-5 ${darkMode ? 'text-[#2EA5AF]' : 'text-[#0E5D2D]'}`} />
              ) : (
                <Palette className={`h-5 w-5 ${darkMode ? 'text-[#2EA5AF]' : 'text-[#0E5D2D]'}`} />
              )}
              <div>
                <h2 className="font-display text-lg font-semibold">
                  {departmentChoice === 'studio'
                    ? 'Submit Photographer Field Work Report'
                    : 'Submit Designer Field Work & Installation Report'}
                </h2>
                <p className={`text-xs ${darkMode ? 'text-stone-400' : 'text-stone-500'}`}>
                  Tracks outdoor/off-site production hours, output, file proofs, and field experience (zero pricing fields).
                </p>
              </div>
            </div>

            {viewerRole === 'manager' && (
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-white/5 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setDepartmentChoice('studio')}
                  className={`rounded-md px-3 py-1 font-medium cursor-pointer ${
                    departmentChoice === 'studio' ? 'bg-[#0E5D2D] text-white' : 'text-stone-400'
                  }`}
                >
                  Photography Field
                </button>
                <button
                  type="button"
                  onClick={() => setDepartmentChoice('design')}
                  className={`rounded-md px-3 py-1 font-medium cursor-pointer ${
                    departmentChoice === 'design' ? 'bg-[#0E5D2D] text-white' : 'text-stone-400'
                  }`}
                >
                  Graphic Design Field
                </button>
              </div>
            )}
          </div>

          {error && (
            <div className="mb-3 rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-red-400">
              {error}
            </div>
          )}
          {message && (
            <div className="mb-3 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-400">
              {message}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium mb-1 opacity-80">Work Date *</label>
              <input
                type="date"
                required
                value={workDate}
                onChange={(e) => setWorkDate(e.target.value)}
                className={`w-full font-mono ${inputCls}`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1 opacity-80">Field Location *</label>
              <input
                type="text"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Tyazo Parish / Rusizi Hotel"
                className={`w-full ${inputCls}`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1 opacity-80">Client or Event Name *</label>
              <input
                type="text"
                required
                value={clientOrEvent}
                onChange={(e) => setClientOrEvent(e.target.value)}
                placeholder={departmentChoice === 'studio' ? 'Wedding / School Graduation' : 'Shopfront Signage Install'}
                className={`w-full ${inputCls}`}
              />
            </div>
          </div>

          {/* Role-Adaptive Fields */}
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div>
              <label className="block text-xs font-medium mb-1 opacity-80">Start Time</label>
              <input
                type="time"
                value={startAt}
                onChange={(e) => setStartAt(e.target.value)}
                className={`w-full font-mono ${inputCls}`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1 opacity-80">End Time (supports overnight)</label>
              <input
                type="time"
                value={endAt}
                onChange={(e) => setEndAt(e.target.value)}
                className={`w-full font-mono ${inputCls}`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1 opacity-80">Auto Duration</label>
              <div
                className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-mono ${
                  darkMode ? 'border-white/10 bg-white/[0.03] text-emerald-300' : 'border-stone-200 bg-stone-50 text-[#0E5D2D]'
                }`}
              >
                <Clock className="h-3.5 w-3.5 shrink-0" />
                <span>{liveDuration ? liveDuration.label : 'Set valid hours'}</span>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1 opacity-80">Completion Status *</label>
              <select
                value={fieldStatus}
                onChange={(e) =>
                  setFieldStatus(e.target.value as 'Successfully Completed' | 'Partially Completed' | 'Not Completed')
                }
                className={`w-full ${inputCls}`}
              >
                <option value="Successfully Completed">Successfully Completed</option>
                <option value="Partially Completed">Partially Completed</option>
                <option value="Not Completed">Not Completed</option>
              </select>
            </div>
          </div>

          {departmentChoice === 'studio' ? (
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label className="block text-xs font-medium mb-1 opacity-80">Shoot Type</label>
                <input
                  type="text"
                  value={workType}
                  onChange={(e) => setWorkType(e.target.value)}
                  placeholder="Wedding / Corporate / Outdoor"
                  className={`w-full ${inputCls}`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1 opacity-80">Photos Captured</label>
                <input
                  type="number"
                  min={0}
                  value={imagesCaptured}
                  onChange={(e) => setImagesCaptured(e.target.value)}
                  placeholder="0"
                  className={`w-full font-mono tabular-nums ${inputCls}`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1 opacity-80">Videos / Clips Captured</label>
                <input
                  type="number"
                  min={0}
                  value={videosCaptured}
                  onChange={(e) => setVideosCaptured(e.target.value)}
                  placeholder="0"
                  className={`w-full font-mono tabular-nums ${inputCls}`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1 opacity-80">Gear / Backup Media Notes</label>
                <input
                  type="text"
                  value={productionDetails}
                  onChange={(e) => setProductionDetails(e.target.value)}
                  placeholder="Camera 2, drone, SD backup #3"
                  className={`w-full ${inputCls}`}
                />
              </div>
            </div>
          ) : (
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="block text-xs font-medium mb-1 opacity-80">Design Work Type *</label>
                <input
                  type="text"
                  required
                  value={workType}
                  onChange={(e) => setWorkType(e.target.value)}
                  placeholder="Billboard Installation / Site Measurement"
                  className={`w-full ${inputCls}`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1 opacity-80">Quantity / Dimensions Installed</label>
                <input
                  type="text"
                  value={quantitySpec}
                  onChange={(e) => setQuantitySpec(e.target.value)}
                  placeholder="e.g. 2x 4m Banner + Lightbox"
                  className={`w-full ${inputCls}`}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1 opacity-80">Materials &amp; Tasks Performed</label>
                <input
                  type="text"
                  value={tasksPerformed}
                  onChange={(e) => setTasksPerformed(e.target.value)}
                  placeholder="Measured fascia, mounted flex vinyl..."
                  className={`w-full ${inputCls}`}
                />
              </div>
            </div>
          )}

          <div className="mt-3">
            <label className="block text-xs font-medium mb-1 opacity-80">Comments &amp; Field Experience *</label>
            <textarea
              rows={3}
              required
              value={commentsExperience}
              onChange={(e) => setCommentsExperience(e.target.value)}
              placeholder="Document client feedback on site, weather/transport challenges, follow-up requirements, and deliverables..."
              className={`w-full ${inputCls}`}
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <label
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer ${
                  darkMode
                    ? 'border-white/15 bg-white/[0.04] text-stone-200 hover:bg-white/10'
                    : 'border-stone-300 bg-stone-50 text-[#111315] hover:bg-stone-100'
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                <span>{uploadPct !== null ? `Uploading ${uploadPct}%...` : 'Attach Field Photos / Proofs'}</span>
                <input
                  type="file"
                  multiple
                  className="hidden"
                  disabled={uploadPct !== null}
                  onChange={handleUploadAttachments}
                />
              </label>

              {uploadedAttachments.map((att) => (
                <span
                  key={att.id}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-400"
                >
                  <Paperclip className="h-3 w-3" />
                  <span className="max-w-[140px] truncate">{att.original_name}</span>
                  <button
                    type="button"
                    onClick={() => setUploadedAttachments((prev) => prev.filter((x) => x.id !== att.id))}
                    className="ml-1 text-stone-400 hover:text-white cursor-pointer"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>

            <button
              type="submit"
              disabled={submitting || uploadPct !== null}
              className={`rounded-lg px-5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50 ${accentBtn}`}
            >
              {submitting ? 'Submitting Report...' : 'Submit Field Report'}
            </button>
          </div>
        </form>
      )}

      {/* Entries & Supervisor Filters */}
      <div className={cardCls}>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h3 className="font-display text-base font-semibold">
            Field Work Log ({entries.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-stone-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search FLD ref, event, location..."
                className={`pl-8 pr-3 py-1.5 text-xs ${inputCls}`}
              />
            </div>

            {viewerRole !== 'worker' && (
              <>
                <select
                  value={filterDept}
                  onChange={(e) => setFilterDept(e.target.value as '' | 'studio' | 'design')}
                  className={`py-1.5 text-xs ${inputCls}`}
                >
                  <option value="">All Departments</option>
                  <option value="studio">Photography Studio</option>
                  <option value="design">Graphic Design</option>
                </select>

                {workers.length > 0 && (
                  <select
                    value={filterWorkerId}
                    onChange={(e) => setFilterWorkerId(e.target.value)}
                    className={`py-1.5 text-xs ${inputCls}`}
                  >
                    <option value="">All Field Staff</option>
                    {workers
                      .filter((w) => w.role === 'worker')
                      .map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                  </select>
                )}

                <select
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value)}
                  className={`py-1.5 text-xs ${inputCls}`}
                >
                  <option value="">All Review States</option>
                  <option value="pending">Pending</option>
                  <option value="approved">Approved</option>
                  <option value="flagged">Flagged</option>
                </select>
              </>
            )}

            <div className="flex items-center gap-1">
              <Filter className="h-3.5 w-3.5 text-stone-400" />
              <input
                type="date"
                value={filterStartDate}
                onChange={(e) => setFilterStartDate(e.target.value)}
                className={`py-1 px-2 text-xs font-mono ${inputCls}`}
                title="From date"
              />
              <span className="text-stone-400">–</span>
              <input
                type="date"
                value={filterEndDate}
                onChange={(e) => setFilterEndDate(e.target.value)}
                className={`py-1 px-2 text-xs font-mono ${inputCls}`}
                title="To date"
              />
            </div>
          </div>
        </div>

        <div className="space-y-3">
          {entries.length === 0 ? (
            <p className={`text-xs ${darkMode ? 'text-stone-400' : 'text-stone-500'}`}>
              No field work entries match the current filters.
            </p>
          ) : (
            entries.map((e) => {
              const durText = e.duration_minutes
                ? `${Math.floor(e.duration_minutes / 60)}h ${e.duration_minutes % 60}m`
                : null;
              return (
                <div
                  key={e.id}
                  className={`rounded-xl border p-4 text-xs ${
                    darkMode ? 'border-white/10 bg-[#0D0F13]' : 'border-stone-200 bg-stone-50'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {e.report_ref && (
                        <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[11px] font-semibold">
                          {e.report_ref}
                        </span>
                      )}
                      <span className="font-semibold">{e.worker_name}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          (e.department || 'studio') === 'design'
                            ? 'bg-sky-500/15 text-sky-400'
                            : 'bg-emerald-500/15 text-emerald-400'
                        }`}
                      >
                        {e.department === 'design' ? 'Design Field' : 'Photo Field'}
                      </span>
                      <span className="font-mono text-stone-400">{e.work_date}</span>
                      <span className="inline-flex items-center gap-1 text-stone-400">
                        <MapPin className="h-3 w-3" /> {e.location}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {e.field_status && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            e.field_status === 'Successfully Completed'
                              ? 'bg-emerald-500/20 text-emerald-400'
                              : e.field_status === 'Partially Completed'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-red-500/20 text-red-300'
                          }`}
                        >
                          {e.field_status}
                        </span>
                      )}
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium capitalize ${
                          e.status === 'approved'
                            ? 'bg-emerald-500/20 text-emerald-400'
                            : e.status === 'flagged'
                            ? 'bg-red-500/20 text-red-400'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {e.status}
                      </span>
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-1">
                      <p className="font-medium">
                        Event / Client: {e.client_or_event}
                        {e.work_type ? ` · ${e.work_type}` : ''}
                      </p>
                      {(e.comments_experience || e.notes) && (
                        <p className={darkMode ? 'text-stone-300' : 'text-stone-600'}>
                          <span className="font-semibold">Comments &amp; Field Experience: </span>
                          {e.comments_experience || e.notes}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                      {durText && (
                        <span className="text-stone-400">
                          {e.start_at}–{e.end_at} ({durText})
                        </span>
                      )}
                      {e.department === 'design' ? (
                        <span>{e.quantity_spec || e.tasks_performed || 'Design field work'}</span>
                      ) : (
                        <>
                          <span>{e.images_captured} photos</span>
                          <span>{e.videos_captured} videos</span>
                        </>
                      )}
                    </div>
                  </div>

                  {e.attachments && e.attachments.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {e.attachments.map((att) => (
                        <a
                          key={att.id}
                          href={`${att.download_url || `/api/files/${att.download_token}`}?auth=${encodeURIComponent(getAuthToken() || '')}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[11px] text-emerald-300 hover:underline"
                        >
                          <Paperclip className="h-3 w-3" /> {att.original_name}
                        </a>
                      ))}
                    </div>
                  )}

                  {e.manager_note && (
                    <p className="mt-2 rounded bg-red-500/10 px-2.5 py-1.5 text-red-300">
                      Manager Note: {e.manager_note}
                    </p>
                  )}

                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedEntry(e)}
                      className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] cursor-pointer ${
                        darkMode
                          ? 'border-white/15 text-stone-200 hover:bg-white/10'
                          : 'border-stone-300 text-stone-700 hover:bg-stone-100'
                      }`}
                    >
                      <FileText className="h-3 w-3" /> View Field Card
                    </button>

                    {viewerRole === 'manager' && (
                      <>
                        {e.status !== 'approved' && (
                          <button
                            type="button"
                            onClick={() => handleManagerReview(e.id, 'approved')}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] text-white cursor-pointer"
                          >
                            <Check className="h-3 w-3" /> Approve
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleManagerReview(e.id, 'flagged')}
                          className="inline-flex items-center gap-1 rounded-md border border-red-400/40 px-2.5 py-1 text-[11px] text-red-400 cursor-pointer"
                        >
                          <Flag className="h-3 w-3" /> Flag
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteEntry(e.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-stone-500/30 px-2.5 py-1 text-[11px] text-stone-400 hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" /> Delete
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Structured Printable Field Report Card Modal */}
      {selectedEntry && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => setSelectedEntry(null)}
        >
          <div
            className={`max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border p-6 shadow-2xl ${
              darkMode ? 'border-white/10 bg-[#14161B] text-white' : 'border-stone-200 bg-white text-[#111315]'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <p className="font-mono text-xs text-emerald-400">{selectedEntry.report_ref || selectedEntry.id}</p>
                <h3 className="font-display text-lg font-bold">Official Field Work Report Card</h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 px-3 py-1.5 text-xs hover:bg-white/10 cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" /> Print
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedEntry(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/10 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-stone-400 block">Staff Member</span>
                <span className="font-semibold">{selectedEntry.worker_name}</span>
              </div>
              <div>
                <span className="text-stone-400 block">Department</span>
                <span className="font-semibold capitalize">{selectedEntry.department || 'studio'}</span>
              </div>
              <div>
                <span className="text-stone-400 block">Date</span>
                <span className="font-mono">{selectedEntry.work_date}</span>
              </div>
              <div>
                <span className="text-stone-400 block">Shift Time &amp; Duration</span>
                <span className="font-mono">
                  {selectedEntry.start_at || '—'} – {selectedEntry.end_at || '—'}
                  {selectedEntry.duration_minutes
                    ? ` (${Math.floor(selectedEntry.duration_minutes / 60)}h ${selectedEntry.duration_minutes % 60}m)`
                    : ''}
                </span>
              </div>
              <div>
                <span className="text-stone-400 block">Location</span>
                <span>{selectedEntry.location}</span>
              </div>
              <div>
                <span className="text-stone-400 block">Client / Event</span>
                <span>{selectedEntry.client_or_event}</span>
              </div>
              {selectedEntry.work_type && (
                <div>
                  <span className="text-stone-400 block">Work Type</span>
                  <span>{selectedEntry.work_type}</span>
                </div>
              )}
              <div>
                <span className="text-stone-400 block">Completion Status</span>
                <span className="font-semibold">{selectedEntry.field_status || selectedEntry.status}</span>
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs space-y-1.5">
              {selectedEntry.department === 'design' ? (
                <>
                  {selectedEntry.quantity_spec && (
                    <p>
                      <strong className="text-stone-400">Quantity / Dimensions:</strong> {selectedEntry.quantity_spec}
                    </p>
                  )}
                  {selectedEntry.tasks_performed && (
                    <p>
                      <strong className="text-stone-400">Tasks Performed:</strong> {selectedEntry.tasks_performed}
                    </p>
                  )}
                </>
              ) : (
                <p className="font-mono">
                  <strong>Output:</strong> {selectedEntry.images_captured} Photos · {selectedEntry.videos_captured} Videos
                </p>
              )}
              {selectedEntry.production_details && (
                <p>
                  <strong className="text-stone-400">Production / Gear Details:</strong> {selectedEntry.production_details}
                </p>
              )}
              {(selectedEntry.comments_experience || selectedEntry.notes) && (
                <p>
                  <strong className="text-stone-400">Comments &amp; Field Experience:</strong>{' '}
                  {selectedEntry.comments_experience || selectedEntry.notes}
                </p>
              )}
            </div>

            {selectedEntry.attachments && selectedEntry.attachments.length > 0 && (
              <div className="mt-4">
                <p className="text-xs font-semibold mb-2">Attached Proofs ({selectedEntry.attachments.length})</p>
                <div className="flex flex-wrap gap-2">
                  {selectedEntry.attachments.map((att) => (
                    <a
                      key={att.id}
                      href={`${att.download_url || `/api/files/${att.download_token}`}?auth=${encodeURIComponent(getAuthToken() || '')}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-300 hover:underline"
                    >
                      <Paperclip className="h-3.5 w-3.5" /> {att.original_name}
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
