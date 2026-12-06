import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Briefcase,
  Check,
  CheckCheck,
  Download,
  Edit3,
  Eye,
  FileArchive,
  FileText,
  Film,
  Image as ImageIcon,
  Languages,
  Link2,
  Mic,
  Moon,
  Paperclip,
  Pause,
  Play,
  Send,
  Settings2,
  Sparkles,
  Square,
  Sun,
  Trash2,
  UploadCloud,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, getAuthToken, uploadFileChunked } from '../lib/api';
import { realtimeClient } from '../lib/ws';
import type {
  AiChatSummary,
  AttachmentItem,
  ChatMessage,
  ChatThread,
  CompanyInfo,
  JobCard,
  JobStatus,
  MessageReadReceiptItem,
  MessageTemplate,
  UserProfile,
} from '../types';
import { AfroCubAiPanel, type ExtractedJobCardDraft } from './AfroCubAiPanel';
import { JobCardBadge } from './JobCardBadge';

interface ParticipantItem {
  id: string;
  name: string;
  role: string;
  avatar_url?: string | null;
  worker_category_name?: string | null;
  participant_role?: string;
  is_online?: boolean;
}

interface ChatPanelProps {
  chat: ChatThread | null;
  user: UserProfile;
  company: CompanyInfo | null;
  darkMode?: boolean;
  onUserUpdated?: (updated: UserProfile) => void;
  onOpenCreateJobCard?: () => void;
  onOpenJobChat?: (chatId: string) => void;
  onManageGroup?: (chat: ChatThread) => void;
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
  onRejectJob?: (jobId: string, reason: string) => Promise<void>;
  onUpdateJobStatus?: (jobId: string, status: JobStatus, extra?: Record<string, unknown>) => Promise<void>;
  onSendUrgentReminder?: (jobId: string) => Promise<void>;
  onOpenPaymentModal?: (job: JobCard) => void;
  onCreateJobCardFromDraft?: (draft: ExtractedJobCardDraft) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatDuration(sec: number | null | undefined): string {
  const s = Math.max(0, Math.round(sec || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

const VoiceNotePlayer: React.FC<{
  src: string;
  initialDuration?: number | null;
  isMine: boolean;
  isDark: boolean;
}> = ({ src, initialDuration, isMine, isDark }) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(initialDuration || 0);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (el.paused) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const pct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <div
      className={`flex items-center gap-2.5 rounded-xl border px-3 py-2 min-w-[210px] sm:min-w-[240px] ${
        isDark
          ? 'border-white/15 bg-black/25 text-white'
          : isMine
          ? 'border-white/20 bg-white/15 text-white'
          : 'border-stone-200 bg-stone-50 text-[#111315]'
      }`}
    >
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (d && isFinite(d)) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime);
        }}
      />

      <button
        type="button"
        onClick={togglePlay}
        aria-label={playing ? 'Pause voice note' : 'Play voice note'}
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors cursor-pointer ${
          isDark || isMine
            ? 'bg-[#22C55E] text-[#041812] hover:bg-[#34D399]'
            : 'bg-[#0E5D2D] text-white hover:bg-[#094722]'
        }`}
      >
        {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 ml-0.5" />}
      </button>

      <div className="flex-1 space-y-1">
        <div
          className={`h-1.5 w-full overflow-hidden rounded-full cursor-pointer ${
            isDark || isMine ? 'bg-white/20' : 'bg-stone-300'
          }`}
          onClick={(e) => {
            const el = audioRef.current;
            if (!el || !duration) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            el.currentTime = ratio * duration;
            setCurrentTime(el.currentTime);
          }}
        >
          <div
            className={`h-full transition-all ${isDark || isMine ? 'bg-[#4ADE80]' : 'bg-[#0E5D2D]'}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="flex items-center justify-between font-mono text-[10px] opacity-80 tabular-nums">
          <span>{playing ? formatDuration(currentTime) : 'Voice Note'}</span>
          <span>{formatDuration(duration)}</span>
        </div>
      </div>
    </div>
  );
};

export const ChatPanel: React.FC<ChatPanelProps> = ({
  chat,
  user,
  company,
  darkMode = false,
  onUserUpdated,
  onOpenCreateJobCard,
  onOpenJobChat,
  onManageGroup,
  onTickFinished,
  onSubmitCompletion,
  onReviewJob,
  onRejectJob,
  onUpdateJobStatus,
  onSendUrgentReminder,
  onOpenPaymentModal,
  onCreateJobCardFromDraft,
}) => {
  const [isDark, setIsDark] = useState<boolean>(
    user.theme_preference ? user.theme_preference === 'dark' : darkMode
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [draft, setDraft] = useState('');
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [uploadProgress, setUploadProgress] = useState<{ label: string; pct: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Presence & group participants & read receipts inspector
  const [onlineIds, setOnlineIds] = useState<Set<string>>(() => realtimeClient.getOnlineUserIds());
  const [receptionOnline, setReceptionOnline] = useState<boolean>(false);
  const [participants, setParticipants] = useState<ParticipantItem[]>([]);
  const [showParticipants, setShowParticipants] = useState(false);
  const [receiptModalMsg, setReceiptModalMsg] = useState<{
    messageId: string;
    receipts: MessageReadReceiptItem[];
  } | null>(null);

  // Voice note recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<{ blob: Blob; url: string; duration: number } | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef<number>(0);

  // Staff-only AI chat summary, Afro_cub AI drawer, templates, translate & transcribe state
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryData, setSummaryData] = useState<AiChatSummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [showAiDrawer, setShowAiDrawer] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [templatesLoaded, setTemplatesLoaded] = useState(false);
  const [translations, setTranslations] = useState<
    Record<string, { lang: 'en' | 'rw' | 'fr' | 'sw'; text: string; loading?: boolean }>
  >({});
  const [transcriptions, setTranscriptions] = useState<
    Record<string, { text: string; loading?: boolean; error?: string }>
  >({});

  const endRef = useRef<HTMLDivElement | null>(null);
  const generalFileRef = useRef<HTMLInputElement | null>(null);
  const proofFileRef = useRef<HTMLInputElement | null>(null);
  const finalDeliveryRef = useRef<HTMLInputElement | null>(null);

  const editWindowMs = (company?.edit_window_minutes || 60) * 60 * 1000;
  const isStaff = user.role !== 'client';

  useEffect(() => {
    const unsubPresence = realtimeClient.subscribePresence((ids) => setOnlineIds(ids));
    if (!isStaff) {
      apiRequest<{ receptionOnline?: boolean }>('/api/presence')
        .then((res) => setReceptionOnline(Boolean(res.receptionOnline)))
        .catch(() => {});
    }
    return unsubPresence;
  }, [isStaff]);

  useEffect(() => {
    if (user.theme_preference) {
      setIsDark(user.theme_preference === 'dark');
    } else {
      setIsDark(darkMode);
    }
  }, [user.theme_preference, darkMode]);

  const markChatRead = (targetChatId: string) => {
    apiRequest(`/api/chats/${targetChatId}/read`, { method: 'POST' }).catch(() => {});
  };

  useEffect(() => {
    setSummaryData(null);
    setSummaryError(null);
    setShowParticipants(false);
    setReceiptModalMsg(null);
    setShowTemplates(false);
    setTranslations({});
    setTranscriptions({});
    if (!chat) {
      setMessages([]);
      setParticipants([]);
      return;
    }
    setLoading(true);
    setError(null);
    apiRequest<{ messages: ChatMessage[] }>(`/api/chats/${chat.id}/messages`)
      .then((res) => {
        setMessages(res.messages);
        if (res.messages.some((m) => m.sender_id !== user.id && !m.read_at)) {
          markChatRead(chat.id);
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load chat.'))
      .finally(() => setLoading(false));

    if (chat.chat_type === 'workmate' && isStaff) {
      apiRequest<{ participants: ParticipantItem[] }>(`/api/chats/${chat.id}/participants`)
        .then((res) => setParticipants(res.participants || []))
        .catch(() => setParticipants([]));
    } else {
      setParticipants([]);
    }
  }, [chat?.id, isStaff]);

  useEffect(() => {
    const unsub = realtimeClient.subscribe((evt) => {
      if (!isStaff && evt.type === 'presence:update') {
        apiRequest<{ receptionOnline?: boolean }>('/api/presence')
          .then((res) => setReceptionOnline(Boolean(res.receptionOnline)))
          .catch(() => {});
      }
      if (!chat || evt.chatId !== chat.id) return;

      if (evt.type === 'message:new' && evt.message) {
        const incoming = evt.message as ChatMessage;
        setMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
        if (incoming.sender_id !== user.id) {
          markChatRead(chat.id);
        }
      } else if (evt.type === 'chat:read') {
        const readerId = String(evt.readerId || '');
        const readAt = Number(evt.readAt || Date.now());
        if (evt.isGroupChat) {
          apiRequest<{ messages: ChatMessage[] }>(`/api/chats/${chat.id}/messages`)
            .then((res) => setMessages(res.messages))
            .catch(() => {});
        } else if (readerId && readerId !== user.id) {
          setMessages((prev) =>
            prev.map((m) => (m.sender_id === user.id && !m.read_at ? { ...m, read_at: readAt } : m))
          );
        }
      } else if (evt.type === 'message:edited') {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === evt.messageId
              ? { ...m, body: String(evt.body), edited_at: Number(evt.editedAt) }
              : m
          )
        );
      } else if (evt.type === 'message:deleted') {
        setMessages((prev) => prev.filter((m) => m.id !== evt.messageId));
      } else if (evt.type === 'job:updated' && evt.job) {
        const updatedJob = evt.job as JobCard;
        setMessages((prev) =>
          prev.map((m) => (m.jobCard && m.jobCard.id === updatedJob.id ? { ...m, jobCard: updatedJob } : m))
        );
      }
    });
    return unsub;
  }, [chat?.id, user.id, isStaff]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (recordedBlob?.url) URL.revokeObjectURL(recordedBlob.url);
    };
  }, []);

  const handleToggleTheme = async () => {
    const nextDark = !isDark;
    setIsDark(nextDark);
    const themePreference = nextDark ? 'dark' : 'light';
    try {
      const res = await apiRequest<{ user: UserProfile }>('/api/account/profile', {
        method: 'PATCH',
        body: JSON.stringify({ themePreference }),
      });
      onUserUpdated?.(res.user);
    } catch {
      // local preference stays active even if offline
    }
  };

  const sendMessage = async (
    text: string,
    messageType: ChatMessage['message_type'] = 'text',
    attachmentIds: string[] = [],
    audioDurationSec?: number
  ) => {
    if (!chat) return;
    setError(null);
    try {
      const res = await apiRequest<{ message: ChatMessage }>(`/api/chats/${chat.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ body: text, messageType, attachmentIds, audioDurationSec }),
      });
      setMessages((prev) => (prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message.');
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    const body = draft.trim();
    setDraft('');
    await sendMessage(body, 'text');
  };

  const handleBatchUpload = async (
    files: FileList | null,
    kind: 'general' | 'payment_proof' | 'design_proof' | 'final_delivery'
  ) => {
    if (!files || files.length === 0 || !chat) return;
    if (files.length > 100) {
      setError('Maximum 100 files allowed per upload batch.');
      return;
    }
    setError(null);
    const uploadedIds: string[] = [];
    const fileArray = Array.from(files);

    try {
      for (let i = 0; i < fileArray.length; i++) {
        const file = fileArray[i];
        setUploadProgress({
          label: `Uploading ${i + 1}/${fileArray.length}: ${file.name}`,
          pct: 0,
        });
        const att = await uploadFileChunked(chat.id, file, kind, (pct) => {
          setUploadProgress({
            label: `Uploading ${i + 1}/${fileArray.length}: ${file.name}`,
            pct,
          });
        });
        uploadedIds.push(att.id);
      }

      const defaultBody =
        kind === 'payment_proof'
          ? 'Uploaded Mobile Money / Bank payment screenshot for verification.'
          : kind === 'design_proof'
          ? 'Design proof screenshot uploaded for client review.'
          : kind === 'final_delivery'
          ? 'Final files ready! Your secure download link remains active for 3 months.'
          : `Uploaded ${fileArray.length} file${fileArray.length > 1 ? 's' : ''}.`;

      const msgType =
        kind === 'payment_proof'
          ? 'payment_proof'
          : kind === 'design_proof'
          ? 'design_proof'
          : kind === 'final_delivery'
          ? 'final_delivery'
          : 'attachment_batch';

      await sendMessage(defaultBody, msgType, uploadedIds);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadProgress(null);
    }
  };

  // Voice Note Recording Helpers
  const startRecording = async () => {
    if (!chat) return;
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recordChunksRef.current = [];
      recordStartRef.current = Date.now();
      setRecordSeconds(0);
      setRecordedBlob(null);
      setIsRecording(true);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        setIsRecording(false);
        const elapsedSec = Math.max(1, Math.round((Date.now() - recordStartRef.current) / 1000));
        const finalType = recorder.mimeType || 'audio/webm';
        const blob = new Blob(recordChunksRef.current, { type: finalType });
        if (blob.size > 0) {
          const url = URL.createObjectURL(blob);
          setRecordedBlob({ blob, url, duration: elapsedSec });
        }
      };

      recorder.start(250);
      mediaRecorderRef.current = recorder;
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds(Math.floor((Date.now() - recordStartRef.current) / 1000));
      }, 400);
    } catch {
      setError('Microphone permission is required to record voice notes.');
      setIsRecording(false);
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const cancelRecordedAudio = () => {
    if (isRecording) {
      recordChunksRef.current = [];
      stopRecording();
    }
    if (recordedBlob?.url) URL.revokeObjectURL(recordedBlob.url);
    setRecordedBlob(null);
    setIsRecording(false);
  };

  const sendRecordedAudio = async () => {
    if (!chat || !recordedBlob) return;
    const ext = recordedBlob.blob.type.includes('mp4') ? 'm4a' : 'webm';
    const file = new File([recordedBlob.blob], `voice_note_${Date.now()}.${ext}`, {
      type: recordedBlob.blob.type || 'audio/webm',
    });

    setUploadProgress({ label: 'Sending voice note...', pct: 20 });
    try {
      const att = await uploadFileChunked(chat.id, file, 'voice_note', (pct) => {
        setUploadProgress({ label: 'Sending voice note...', pct });
      });
      await sendMessage('Voice note', 'voice_note', [att.id], recordedBlob.duration);
      URL.revokeObjectURL(recordedBlob.url);
      setRecordedBlob(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send voice note.');
    } finally {
      setUploadProgress(null);
    }
  };

  // Staff-only AI Summarization
  const handleAiSummarize = async () => {
    if (!chat || !isStaff) return;
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const res = await apiRequest<{ summary: AiChatSummary }>(`/api/chats/${chat.id}/summarize`, {
        method: 'POST',
      });
      setSummaryData(res.summary);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : 'Could not summarize conversation.');
    } finally {
      setSummaryLoading(false);
    }
  };

  const toggleTemplatesPopover = async () => {
    const next = !showTemplates;
    setShowTemplates(next);
    if (next && !templatesLoaded && isStaff) {
      try {
        const res = await apiRequest<{ templates: MessageTemplate[] }>('/api/templates');
        setTemplates((res.templates || []).filter((t) => t.is_active !== 0));
        setTemplatesLoaded(true);
      } catch {
        setTemplates([]);
      }
    }
  };

  const handleTranslateMessage = async (
    msgId: string,
    text: string,
    targetLanguage: 'en' | 'rw' | 'fr' | 'sw'
  ) => {
    if (!text.trim() || !isStaff) return;
    setTranslations((prev) => ({
      ...prev,
      [msgId]: { lang: targetLanguage, text: prev[msgId]?.text || '', loading: true },
    }));
    try {
      const res = await apiRequest<{ translatedText: string }>('/api/ai/translate', {
        method: 'POST',
        body: JSON.stringify({ text, targetLanguage, chatId: chat?.id }),
      });
      setTranslations((prev) => ({
        ...prev,
        [msgId]: { lang: targetLanguage, text: res.translatedText || '', loading: false },
      }));
    } catch (err) {
      setTranslations((prev) => ({
        ...prev,
        [msgId]: {
          lang: targetLanguage,
          text: err instanceof Error ? err.message : 'Translation failed.',
          loading: false,
        },
      }));
    }
  };

  const handleTranscribeVoiceNote = async (msgId: string, att: AttachmentItem) => {
    if (!isStaff) return;
    setTranscriptions((prev) => ({
      ...prev,
      [msgId]: { text: '', loading: true },
    }));
    try {
      const tok = getAuthToken();
      const fileUrl = `/api/files/${att.download_token}${tok ? `?auth=${encodeURIComponent(tok)}` : ''}`;
      const resp = await fetch(fileUrl, {
        credentials: 'include',
        headers: tok ? { Authorization: `Bearer ${tok}` } : undefined,
      });
      if (!resp.ok) throw new Error('Could not fetch audio file');
      const blob = await resp.blob();
      const dataUrl: string = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read audio'));
        reader.readAsDataURL(blob);
      });
      const res = await apiRequest<{ transcript: string }>('/api/ai/transcribe', {
        method: 'POST',
        body: JSON.stringify({
          audioBase64: dataUrl,
          mimeType: att.mime_type || blob.type || 'audio/webm',
        }),
      });
      setTranscriptions((prev) => ({
        ...prev,
        [msgId]: { text: res.transcript || '(No speech detected)', loading: false },
      }));
    } catch (err) {
      setTranscriptions((prev) => ({
        ...prev,
        [msgId]: {
          text: '',
          loading: false,
          error: err instanceof Error ? err.message : 'Transcription failed.',
        },
      }));
    }
  };

  const handleSaveEdit = async (msgId: string) => {
    if (!editDraft.trim()) return;
    try {
      await apiRequest(`/api/messages/${msgId}`, {
        method: 'PATCH',
        body: JSON.stringify({ body: editDraft.trim() }),
      });
      setEditingMsgId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Edit failed.');
    }
  };

  const handleDeleteMsg = async (msgId: string) => {
    try {
      await apiRequest(`/api/messages/${msgId}`, { method: 'DELETE' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleSendPaymentCode = async () => {
    const momo = company?.momo_pay_code || '*182*8*1*408219#';
    const airtel = company?.airtel_pay_code || '*182*8*2*408219#';
    await sendMessage(
      `Payment Codes — MTN MoMo Pay: ${momo} | Airtel Money: ${airtel}. After paying, please upload your payment screenshot here and share the transaction ID.`,
      'text'
    );
  };

  if (!chat) {
    return (
      <div
        className={`flex h-full min-h-[420px] items-center justify-center rounded-2xl border p-8 text-center ${
          isDark
            ? 'border-white/10 bg-[#13161D] text-stone-200'
            : 'border-stone-200 bg-white text-[#111315]'
        }`}
      >
        <div>
          <p className="font-display text-base font-semibold">Select a conversation</p>
          <p className={`mt-1 text-xs ${isDark ? 'text-stone-400' : 'text-stone-500'}`}>
            Real-time messages, voice notes, media batches (up to 100 images / 2 GB video), and job cards appear here.
          </p>
        </div>
      </div>
    );
  }

  const token = getAuthToken();

  const openReceiptInspector = async (messageId: string) => {
    try {
      const res = await apiRequest<{ receipts: MessageReadReceiptItem[] }>(`/api/messages/${messageId}/receipts`);
      setReceiptModalMsg({ messageId, receipts: res.receipts || [] });
    } catch {
      // ignore if unauthorized
    }
  };

  const peerOnline =
    chat.chat_type === 'client_reception'
      ? isStaff
        ? chat.client_id
          ? onlineIds.has(chat.client_id)
          : false
        : receptionOnline
      : participants.some((p) => p.id !== user.id && (onlineIds.has(p.id) || p.is_online));

  return (
    <div
      className={`relative flex h-[680px] max-h-[80vh] overflow-hidden rounded-2xl border shadow-sm transition-colors duration-200 ${
        isDark ? 'border-white/10 bg-[#12151C] text-stone-100' : 'border-stone-200 bg-white text-[#111315]'
      }`}
    >
      <div className="flex flex-1 min-w-0 flex-col overflow-hidden">
      {/* Chat Header */}
      <div
        className={`flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3 ${
          isDark ? 'border-white/10 bg-[#161922]' : 'border-stone-200 bg-stone-50/90'
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className={`h-2.5 w-2.5 rounded-full shrink-0 ${peerOnline ? 'bg-emerald-400' : 'bg-stone-500'}`}
              title={peerOnline ? 'Online now' : 'Offline'}
            />
            <h3 className={`font-display text-sm font-semibold truncate ${isDark ? 'text-white' : 'text-[#111315]'}`}>
              {chat.title}
            </h3>
          </div>
          <p className={`text-xs ${isDark ? 'text-stone-400' : 'text-stone-500'}`}>
            {chat.is_private_job === 1
              ? 'Private Employee Job Chat'
              : chat.chat_type === 'workmate'
              ? `Workmates Channel · ${participants.length > 0 ? `${participants.length} members` : 'Team Hub'}`
              : chat.is_walkin
              ? 'Walk-In Client Thread'
              : peerOnline
              ? 'Online now · Client & Reception Direct Chat'
              : 'Client & Reception Direct Chat'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {chat.chat_type === 'workmate' && isStaff && participants.length > 0 && (
            <button
              type="button"
              onClick={() => setShowParticipants((v) => !v)}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium cursor-pointer ${
                isDark
                  ? 'border-white/15 bg-white/[0.05] text-stone-200 hover:bg-white/10'
                  : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-100'
              }`}
            >
              <Users className="h-3.5 w-3.5 text-emerald-400" />
              <span>{participants.filter((p) => onlineIds.has(p.id) || p.is_online).length}/{participants.length}</span>
            </button>
          )}

          {user.role === 'manager' &&
            chat.chat_type === 'workmate' &&
            chat.is_private_job !== 1 &&
            onManageGroup && (
              <button
                type="button"
                onClick={() => onManageGroup(chat)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium cursor-pointer ${
                  isDark
                    ? 'border-white/15 bg-white/[0.05] text-stone-200 hover:bg-white/10'
                    : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-100'
                }`}
              >
                <Settings2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Manage Group</span>
              </button>
            )}

          {/* Light / Dark Chat Mode Toggle */}
          <button
            type="button"
            onClick={handleToggleTheme}
            aria-label={isDark ? 'Switch chat to Light Mode' : 'Switch chat to Dark Mode'}
            title={isDark ? 'Light Mode' : 'Dark Mode'}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium cursor-pointer transition-colors ${
              isDark
                ? 'border-white/15 bg-white/[0.05] text-stone-200 hover:bg-white/10'
                : 'border-stone-300 bg-white text-stone-700 hover:bg-stone-100'
            }`}
          >
            {isDark ? <Sun className="h-3.5 w-3.5 text-amber-300" /> : <Moon className="h-3.5 w-3.5 text-stone-700" />}
            <span className="hidden sm:inline">{isDark ? 'Light' : 'Dark'}</span>
          </button>

          {/* AI Summarize & Afro_cub AI Drawer — STRICTLY STAFF ONLY (Never rendered for clients) */}
          {isStaff && (
            <>
              <button
                type="button"
                disabled={summaryLoading}
                onClick={handleAiSummarize}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 ${
                  isDark
                    ? 'border-[#2EA5AF]/45 bg-[#2EA5AF]/15 text-[#7BD7DF] hover:bg-[#2EA5AF]/25'
                    : 'border-emerald-700/30 bg-emerald-50 text-[#0E5D2D] hover:bg-emerald-100'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                {summaryLoading ? 'Summarizing...' : 'AI Summarize'}
              </button>

              <button
                type="button"
                onClick={() => setShowAiDrawer((v) => !v)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  showAiDrawer
                    ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                    : isDark
                    ? 'border-white/15 bg-white/[0.05] text-stone-100 hover:bg-white/10'
                    : 'border-stone-300 bg-white text-[#0E5D2D] hover:bg-emerald-50'
                }`}
              >
                <img
                  src="/assets/aistudio/Afro_cub_AI_Mascot_42a815f2.png"
                  alt="Afro_cub AI"
                  className="h-4 w-4 rounded-full object-cover"
                />
                <span>Afro_cub AI</span>
              </button>
            </>
          )}

          {(user.role === 'receptionist' || user.role === 'manager') && chat.chat_type === 'client_reception' && (
            <>
              <button
                type="button"
                onClick={handleSendPaymentCode}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                  isDark
                    ? 'border-white/15 bg-white/[0.04] text-stone-100 hover:bg-white/10'
                    : 'border-stone-300 bg-white text-[#111315] hover:bg-stone-50'
                }`}
              >
                Send MoMo Code
              </button>
              <button
                type="button"
                onClick={() => finalDeliveryRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 cursor-pointer whitespace-nowrap shrink-0"
              >
                <UploadCloud className="h-3.5 w-3.5" />
                Send 3-Mo Link
              </button>
            </>
          )}

          {user.role === 'client' && (
            <button
              type="button"
              onClick={() => proofFileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0E5D2D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#094722] cursor-pointer whitespace-nowrap shrink-0"
            >
              <ImageIcon className="h-3.5 w-3.5" />
              Upload Payment Screenshot
            </button>
          )}

          {user.role === 'worker' && (
            <button
              type="button"
              onClick={() => proofFileRef.current?.click()}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                isDark
                  ? 'bg-[#2EA5AF] text-[#081214] font-semibold hover:bg-[#3cb9c4]'
                  : 'bg-[#0E5D2D] text-white hover:bg-[#094722]'
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              Send Design Proof
            </button>
          )}
        </div>
      </div>

      {/* Workmates Participants Drawer */}
      {showParticipants && participants.length > 0 && (
        <div
          className={`border-b px-4 py-3 text-xs ${
            isDark ? 'border-white/10 bg-[#141720] text-stone-200' : 'border-stone-200 bg-stone-50 text-[#111315]'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="font-semibold">Channel Participants ({participants.length})</span>
            <button type="button" onClick={() => setShowParticipants(false)} className="opacity-70 hover:opacity-100 cursor-pointer">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {participants.map((p) => {
              const live = onlineIds.has(p.id) || !!p.is_online;
              return (
                <div
                  key={p.id}
                  className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 ${
                    isDark ? 'border-white/10 bg-white/[0.04]' : 'border-stone-200 bg-white'
                  }`}
                >
                  <span className={`h-2 w-2 rounded-full ${live ? 'bg-emerald-400' : 'bg-stone-500'}`} />
                  <span className="font-medium">{p.name}</span>
                  <span className="text-[10px] opacity-70">{p.worker_category_name || p.role}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Staff-Only AI Conversation Summary Panel */}
      {isStaff && (summaryData || summaryError) && (
        <div
          className={`border-b px-4 py-3 text-xs ${
            isDark ? 'border-white/10 bg-[#142029] text-stone-100' : 'border-emerald-200 bg-emerald-50/70 text-[#111315]'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 font-semibold">
              <Sparkles className={`h-4 w-4 ${isDark ? 'text-[#7BD7DF]' : 'text-[#0E5D2D]'}`} />
              <span>AI Conversation Summary</span>
              {summaryData && (
                <span
                  className={`font-mono text-[10px] uppercase px-2 py-0.5 rounded ${
                    summaryData.urgencyLevel === 'high'
                      ? 'bg-red-500/20 text-red-400'
                      : isDark
                      ? 'bg-white/10 text-[#7BD7DF]'
                      : 'bg-white text-emerald-800 border border-emerald-200'
                  }`}
                >
                  {summaryData.urgencyLevel}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setSummaryData(null);
                setSummaryError(null);
              }}
              aria-label="Close summary"
              className="opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {summaryError ? (
            <p className={`mt-1.5 ${isDark ? 'text-red-300' : 'text-red-700'}`}>{summaryError}</p>
          ) : (
            summaryData && (
              <div className="mt-2 grid grid-cols-1 gap-2.5 md:grid-cols-2">
                <div className="md:col-span-2">
                  <p className="font-medium leading-relaxed">{summaryData.shortSummary}</p>
                </div>
                {summaryData.mainRequirements.length > 0 && (
                  <div>
                    <p className="font-semibold opacity-75 mb-1">Key Requirements</p>
                    <ul className="list-disc pl-4 space-y-0.5 opacity-90">
                      {summaryData.mainRequirements.map((req, idx) => (
                        <li key={idx}>{req}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {summaryData.instructionsAndDeadlines.length > 0 && (
                  <div>
                    <p className="font-semibold opacity-75 mb-1">Instructions &amp; Deadlines</p>
                    <ul className="list-disc pl-4 space-y-0.5 opacity-90">
                      {summaryData.instructionsAndDeadlines.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {summaryData.pendingQuestions.length > 0 && (
                  <div className="md:col-span-2">
                    <p className="font-semibold opacity-75 mb-1">Pending Questions / Action Needed</p>
                    <ul className="list-disc pl-4 space-y-0.5 opacity-90">
                      {summaryData.pendingQuestions.map((q, idx) => (
                        <li key={idx}>{q}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )
          )}
        </div>
      )}

      {/* Staff Transparency Notice */}
      {isStaff && (
        <div
          className={`border-b px-4 py-1.5 text-[11px] ${
            isDark
              ? 'border-white/10 bg-teal-950/30 text-teal-200/80'
              : 'border-stone-200 bg-amber-50/70 text-amber-950'
          }`}
        >
          Company Notice: The System Manager can read internal chats, and all message edits or deletions are logged
          (staff edit window: {company?.edit_window_minutes || 60} mins).
        </div>
      )}

      {/* Hidden Multi-File Inputs */}
      <input
        ref={generalFileRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          handleBatchUpload(e.target.files, 'general');
          e.target.value = '';
        }}
      />
      <input
        ref={proofFileRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          handleBatchUpload(e.target.files, user.role === 'client' ? 'payment_proof' : 'design_proof');
          e.target.value = '';
        }}
      />
      <input
        ref={finalDeliveryRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          handleBatchUpload(e.target.files, 'final_delivery');
          e.target.value = '';
        }}
      />

      {/* Messages Feed */}
      <div className={`flex-1 space-y-3 overflow-y-auto p-4 ${isDark ? 'bg-[#0C0E13]' : 'bg-[#F5F7F6]'}`}>
        {loading && (
          <p className={`text-center text-xs ${isDark ? 'text-stone-400' : 'text-stone-500'}`}>
            Loading messages...
          </p>
        )}
        {error && (
          <div
            className={`rounded-lg border px-3 py-2 text-xs ${
              isDark ? 'border-red-500/30 bg-red-500/10 text-red-300' : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            {error}
          </div>
        )}

        {messages.map((msg) => {
          const isMine = msg.sender_id === user.id;
          const isSystem = msg.message_type === 'system_notice';
          const canEditOrDelete =
            !isSystem &&
            (user.role === 'manager' || (isMine && Date.now() - msg.created_at <= editWindowMs));

          if (isSystem) {
            return (
              <div
                key={msg.id}
                className={`mx-auto max-w-xl rounded-xl border px-4 py-2 text-center text-xs ${
                  isDark
                    ? 'border-white/10 bg-[#161922] text-stone-300'
                    : 'border-stone-200 bg-white text-stone-700 shadow-xs'
                }`}
              >
                <span>{msg.body}</span>
                <span className={`ml-2 font-mono text-[10px] tabular-nums ${isDark ? 'text-stone-500' : 'text-stone-400'}`}>
                  {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
            );
          }

          if (msg.message_type === 'job_card' && msg.jobCard) {
            return (
              <div key={msg.id} className="max-w-xl">
                <div className={`mb-1 text-[11px] ${isDark ? 'text-stone-400' : 'text-stone-500'}`}>
                  {msg.sender_name} ·{' '}
                  <span className="font-mono tabular-nums">
                    {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <JobCardBadge
                  job={msg.jobCard}
                  viewerRole={user.role}
                  darkMode={isDark}
                  onTickFinished={onTickFinished}
                  onSubmitCompletion={onSubmitCompletion}
                  onReviewJob={onReviewJob}
                  onReject={onRejectJob}
                  onUpdateStatus={onUpdateJobStatus}
                  onSendUrgentReminder={onSendUrgentReminder}
                  onOpenPaymentModal={onOpenPaymentModal}
                  onOpenJobChat={onOpenJobChat}
                />
              </div>
            );
          }

          const bubbleCls = isDark
            ? isMine
              ? 'border-[#2EA5AF]/35 bg-[#1B333A] text-white'
              : 'border-white/10 bg-[#161922] text-stone-100'
            : isMine
            ? 'border-[#0E5D2D] bg-[#0E5D2D] text-white shadow-xs'
            : 'border-stone-200 bg-white text-[#111315] shadow-xs';

          return (
            <div key={msg.id} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
              <div className={`max-w-[85%] sm:max-w-[78%] rounded-2xl border px-4 py-2.5 text-sm ${bubbleCls}`}>
                <div className="mb-1 flex items-center justify-between gap-4 text-[11px] opacity-80">
                  <span className="font-medium">
                    {msg.sender_name} · {msg.sender_role}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                    {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    {msg.edited_at ? ' · Edited' : ''}
                    {isMine && (
                      <span
                        title={
                          msg.receipt_summary
                            ? `Seen by ${msg.receipt_summary.read_count}/${msg.receipt_summary.total_recipients}`
                            : msg.read_at
                            ? 'Read'
                            : msg.delivered_at
                            ? 'Delivered'
                            : 'Sent'
                        }
                        className="inline-flex items-center ml-0.5"
                      >
                        {msg.read_at ? (
                          <CheckCheck className={`h-3.5 w-3.5 ${isDark ? 'text-[#4ADE80]' : 'text-emerald-200'}`} />
                        ) : msg.delivered_at ? (
                          <CheckCheck className="h-3.5 w-3.5 opacity-70" />
                        ) : (
                          <Check className="h-3.5 w-3.5 opacity-60" />
                        )}
                      </span>
                    )}
                    {isStaff && msg.receipt_summary && msg.receipt_summary.total_recipients > 1 && (
                      <button
                        type="button"
                        onClick={() => openReceiptInspector(msg.id)}
                        className="ml-1 inline-flex items-center gap-0.5 rounded bg-black/20 px-1.5 py-0.5 text-[10px] hover:bg-black/35 cursor-pointer"
                        title="View detailed per-member read receipts"
                      >
                        <Eye className="h-2.5 w-2.5" />
                        <span>
                          {msg.receipt_summary.read_count}/{msg.receipt_summary.total_recipients}
                        </span>
                      </button>
                    )}
                  </span>
                </div>

                {editingMsgId === msg.id ? (
                  <div className="mt-1 space-y-2">
                    <input
                      type="text"
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      className="w-full rounded border border-stone-300 bg-white px-2 py-1 text-xs text-[#111315]"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingMsgId(null)}
                        className="text-xs underline cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSaveEdit(msg.id)}
                        className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-0.5 text-xs text-white cursor-pointer"
                      >
                        <Check className="h-3 w-3" /> Save
                      </button>
                    </div>
                  </div>
                ) : (
                  msg.message_type !== 'voice_note' && (
                    <>
                      <p className="whitespace-pre-wrap break-words leading-relaxed">
                        {msg.body.split(/(https?:\/\/\S+)/g).map((part, idx) =>
                          /^https?:\/\//.test(part) ? (
                            <a
                              key={idx}
                              href={part}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 underline underline-offset-2"
                            >
                              <Link2 className="h-3 w-3 inline" />
                              {part}
                            </a>
                          ) : (
                            <React.Fragment key={idx}>{part}</React.Fragment>
                          )
                        )}
                      </p>

                      {isStaff && msg.body?.trim() && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] opacity-85">
                          <span className="inline-flex items-center gap-1 opacity-70">
                            <Languages className="h-3 w-3" /> Translate:
                          </span>
                          {(['en', 'rw', 'fr', 'sw'] as const).map((tLang) => (
                            <button
                              key={tLang}
                              type="button"
                              onClick={() => handleTranslateMessage(msg.id, msg.body, tLang)}
                              className={`rounded px-1.5 py-0.5 uppercase font-mono cursor-pointer transition-colors ${
                                translations[msg.id]?.lang === tLang
                                  ? 'bg-[#2EA5AF] text-[#081214] font-bold'
                                  : isDark || isMine
                                  ? 'bg-white/10 hover:bg-white/20'
                                  : 'bg-stone-100 hover:bg-stone-200 text-stone-700'
                              }`}
                            >
                              {tLang}
                            </button>
                          ))}
                        </div>
                      )}

                      {isStaff && translations[msg.id] && (
                        <div
                          className={`mt-1.5 rounded-lg border px-2.5 py-1.5 text-xs ${
                            isDark || isMine
                              ? 'border-white/15 bg-black/25 text-emerald-100'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-950'
                          }`}
                        >
                          <span className="block font-mono text-[9px] uppercase opacity-75">
                            {translations[msg.id].loading
                              ? `Translating (${translations[msg.id].lang})...`
                              : `Translated → ${translations[msg.id].lang.toUpperCase()}`}
                          </span>
                          {!translations[msg.id].loading && (
                            <p className="mt-0.5 whitespace-pre-wrap">{translations[msg.id].text}</p>
                          )}
                        </div>
                      )}
                    </>
                  )
                )}

                {/* Attachments & Voice Note Rendering */}
                {msg.attachments && msg.attachments.length > 0 && (
                  <div className={`${msg.message_type === 'voice_note' ? 'mt-1' : 'mt-2.5'} space-y-2`}>
                    {msg.attachments.map((att) => {
                      const fileUrl = `/api/files/${att.download_token}${
                        token ? `?auth=${encodeURIComponent(token)}` : ''
                      }`;
                      const downloadUrl = `/api/files/${att.download_token}?download=1${
                        token ? `&auth=${encodeURIComponent(token)}` : ''
                      }`;
                      const isVoice = att.attachment_kind === 'voice_note' || att.mime_type.startsWith('audio/');
                      const isImg = att.mime_type.startsWith('image/');
                      const isVid = att.mime_type.startsWith('video/');
                      const isPdfOrDoc =
                        att.mime_type === 'application/pdf' ||
                        att.mime_type.includes('document') ||
                        att.mime_type.includes('word');

                      if (isVoice) {
                        const tr = transcriptions[msg.id];
                        return (
                          <div key={att.id} className="space-y-1.5">
                            <VoiceNotePlayer
                              src={fileUrl}
                              initialDuration={msg.audio_duration_sec}
                              isMine={isMine}
                              isDark={isDark}
                            />
                            {isStaff && (
                              <div className="space-y-1">
                                <button
                                  type="button"
                                  disabled={tr?.loading}
                                  onClick={() => handleTranscribeVoiceNote(msg.id, att)}
                                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium cursor-pointer disabled:opacity-50 ${
                                    isDark || isMine
                                      ? 'bg-white/10 text-emerald-200 hover:bg-white/20'
                                      : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                                  }`}
                                >
                                  <Sparkles className="h-2.5 w-2.5" />
                                  {tr?.loading ? 'Transcribing...' : tr?.text ? 'Re-transcribe' : 'Transcribe Voice Note'}
                                </button>
                                {(tr?.text || tr?.error) && (
                                  <div
                                    className={`rounded-lg border px-2.5 py-1.5 text-xs ${
                                      isDark || isMine
                                        ? 'border-white/15 bg-black/25 text-stone-100'
                                        : 'border-stone-200 bg-stone-50 text-[#111315]'
                                    }`}
                                  >
                                    {tr.error ? (
                                      <span className="text-red-400">{tr.error}</span>
                                    ) : (
                                      <p className="whitespace-pre-wrap">{tr.text}</p>
                                    )}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      }

                      return (
                        <div
                          key={att.id}
                          className={`rounded-lg border p-2 text-xs ${
                            isDark
                              ? 'border-white/10 bg-black/25 text-stone-100'
                              : isMine
                              ? 'border-white/20 bg-white/15 text-white'
                              : 'border-stone-200 bg-stone-50 text-[#111315]'
                          }`}
                        >
                          {isImg && (
                            <img
                              src={fileUrl}
                              alt={att.original_name}
                              referrerPolicy="no-referrer"
                              className="mb-2 max-h-56 w-full rounded object-cover"
                            />
                          )}
                          {isVid && (
                            <video controls className="mb-2 max-h-60 w-full rounded bg-black" src={fileUrl} />
                          )}
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2 truncate">
                              {isVid ? (
                                <Film className="h-4 w-4 shrink-0" />
                              ) : isPdfOrDoc ? (
                                <FileText className="h-4 w-4 shrink-0" />
                              ) : (
                                <FileArchive className="h-4 w-4 shrink-0" />
                              )}
                              <span className="truncate font-medium">{att.original_name}</span>
                              <span className="font-mono text-[10px] opacity-75 tabular-nums">
                                {formatBytes(att.size_bytes)}
                              </span>
                            </div>
                            <a
                              href={downloadUrl}
                              className="inline-flex items-center gap-1 rounded px-2 py-1 font-medium underline underline-offset-2 shrink-0"
                            >
                              <Download className="h-3.5 w-3.5" />
                              Download
                            </a>
                          </div>
                          {att.attachment_kind === 'final_delivery' && (
                            <p className="mt-1 font-mono text-[10px] opacity-80">
                              3-Month Link · Expires {new Date(att.expires_at).toLocaleDateString()}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {canEditOrDelete && editingMsgId !== msg.id && (
                  <div className="mt-1.5 flex items-center justify-end gap-3 text-[11px] opacity-75">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingMsgId(msg.id);
                        setEditDraft(msg.body);
                      }}
                      className="inline-flex items-center gap-1 hover:opacity-100 cursor-pointer"
                    >
                      <Edit3 className="h-3 w-3" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteMsg(msg.id)}
                      className="inline-flex items-center gap-1 hover:opacity-100 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" /> Delete
                    </button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      {/* Chunked Upload Progress Bar */}
      {uploadProgress && (
        <div
          className={`border-t px-4 py-2 text-xs ${
            isDark
              ? 'border-white/10 bg-[#16272B] text-cyan-200'
              : 'border-stone-200 bg-emerald-50 text-emerald-950'
          }`}
        >
          <div className="flex justify-between font-medium">
            <span>{uploadProgress.label}</span>
            <span className="font-mono tabular-nums">{uploadProgress.pct}%</span>
          </div>
          <div className={`mt-1 h-1.5 w-full overflow-hidden rounded-full ${isDark ? 'bg-white/10' : 'bg-emerald-200'}`}>
            <div
              className={`h-full transition-all ${isDark ? 'bg-[#2EA5AF]' : 'bg-[#0E5D2D]'}`}
              style={{ width: `${uploadProgress.pct}%` }}
            />
          </div>
        </div>
      )}

      {/* Voice Note Recording / Preview Bar */}
      {(isRecording || recordedBlob) && (
        <div
          className={`flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5 text-xs ${
            isDark ? 'border-white/10 bg-[#181D27] text-white' : 'border-stone-200 bg-emerald-50 text-[#111315]'
          }`}
        >
          {isRecording ? (
            <>
              <div className="flex items-center gap-2.5">
                <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" />
                <span className="font-medium">Recording voice note...</span>
                <span className="font-mono tabular-nums font-semibold">{formatDuration(recordSeconds)}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={cancelRecordedAudio}
                  className={`rounded-lg border px-2.5 py-1 text-xs cursor-pointer ${
                    isDark ? 'border-white/15 text-stone-300 hover:bg-white/10' : 'border-stone-300 bg-white'
                  }`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={stopRecording}
                  className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white hover:bg-red-500 cursor-pointer"
                >
                  <Square className="h-3 w-3" /> Stop
                </button>
              </div>
            </>
          ) : (
            recordedBlob && (
              <>
                <audio controls src={recordedBlob.url} className="h-8 max-w-[260px]" />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={cancelRecordedAudio}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer ${
                      isDark ? 'border-white/15 text-stone-300 hover:bg-white/10' : 'border-stone-300 bg-white'
                    }`}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Discard
                  </button>
                  <button
                    type="button"
                    onClick={sendRecordedAudio}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0E5D2D] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#094722] cursor-pointer"
                  >
                    <Send className="h-3.5 w-3.5" /> Send Voice ({formatDuration(recordedBlob.duration)})
                  </button>
                </div>
              </>
            )
          )}
        </div>
      )}

      {/* Staff Quick-Reply Templates Popover */}
      {isStaff && showTemplates && (
        <div
          className={`border-t px-4 py-3 text-xs ${
            isDark ? 'border-white/10 bg-[#141822] text-stone-100' : 'border-stone-200 bg-stone-50 text-[#111315]'
          }`}
        >
          <div className="flex items-center justify-between mb-2">
            <span className="font-semibold flex items-center gap-1.5">
              <BookOpen className="h-3.5 w-3.5 text-[#2EA5AF]" />
              Quick Reply Templates (EN / RW)
            </span>
            <button type="button" onClick={() => setShowTemplates(false)} className="opacity-70 hover:opacity-100 cursor-pointer">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {templates.length === 0 ? (
            <p className="text-[11px] opacity-70">No templates configured yet.</p>
          ) : (
            <div className="grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
              {templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className={`rounded-lg border p-2 ${
                    isDark ? 'border-white/10 bg-[#0C0E13]' : 'border-stone-200 bg-white'
                  }`}
                >
                  <p className="font-semibold truncate">{tpl.title_en}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setDraft((d) => (d ? `${d}\n${tpl.body_en}` : tpl.body_en));
                        setShowTemplates(false);
                      }}
                      className="rounded bg-[#2EA5AF]/20 px-2 py-0.5 text-[10px] font-semibold text-[#7BD7DF] hover:bg-[#2EA5AF]/30 cursor-pointer"
                    >
                      Insert EN
                    </button>
                    {tpl.body_rw && (
                      <button
                        type="button"
                        onClick={() => {
                          setDraft((d) => (d ? `${d}\n${tpl.body_rw}` : tpl.body_rw));
                          setShowTemplates(false);
                        }}
                        className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/30 cursor-pointer"
                      >
                        Insert RW
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={handleFormSubmit}
        className={`flex items-center gap-2 border-t p-3 ${
          isDark ? 'border-white/10 bg-[#161922]' : 'border-stone-200 bg-white'
        }`}
      >
        <button
          type="button"
          onClick={() => generalFileRef.current?.click()}
          title="Attach up to 100 images, documents, zip files, or videos up to 2 GB"
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border cursor-pointer ${
            isDark
              ? 'border-white/15 text-stone-300 hover:bg-white/10'
              : 'border-stone-200 text-stone-600 hover:bg-stone-50'
          }`}
        >
          <Paperclip className="h-4 w-4" />
        </button>

        {isStaff && (
          <button
            type="button"
            onClick={toggleTemplatesPopover}
            title="Insert Quick-Reply Template"
            className={`inline-flex h-10 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium cursor-pointer ${
              showTemplates
                ? 'border-[#2EA5AF] bg-[#2EA5AF]/20 text-[#7BD7DF]'
                : isDark
                ? 'border-white/15 text-stone-300 hover:bg-white/10'
                : 'border-stone-200 text-stone-600 hover:bg-stone-50'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Templates</span>
          </button>
        )}

        {/* Add Job Card button placed directly beside attachment button for Reception/Manager */}
        {(user.role === 'receptionist' || user.role === 'manager' || user.role === 'agent') &&
          chat.chat_type === 'client_reception' &&
          onOpenCreateJobCard && (
            <button
              type="button"
              onClick={onOpenCreateJobCard}
              title="Create & Assign Job Card from this client conversation"
              className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold cursor-pointer transition-colors ${
                isDark
                  ? 'border-[#2EA5AF]/50 bg-[#2EA5AF]/15 text-[#7BD7DF] hover:bg-[#2EA5AF]/25'
                  : 'border-[#0E5D2D]/30 bg-emerald-50 text-[#0E5D2D] hover:bg-emerald-100'
              }`}
            >
              <Briefcase className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Add Job Card</span>
            </button>
          )}

        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Write a message, record voice, or attach photos / documents / video..."
          className={`flex-1 min-w-0 rounded-lg border px-3 py-2 text-sm focus:outline-none ${
            isDark
              ? 'border-white/15 bg-[#0C0E13] text-white placeholder:text-stone-500 focus:border-[#2EA5AF]'
              : 'border-stone-200 bg-white text-[#111315] placeholder:text-stone-400 focus:border-[#0E5D2D]'
          }`}
        />

        {/* Microphone Voice Note Button */}
        <button
          type="button"
          onClick={isRecording ? stopRecording : startRecording}
          title={isRecording ? 'Stop recording' : 'Record a voice note'}
          aria-label={isRecording ? 'Stop recording voice note' : 'Record voice note'}
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border cursor-pointer transition-colors ${
            isRecording
              ? 'border-red-500 bg-red-600 text-white'
              : isDark
              ? 'border-white/15 text-stone-300 hover:bg-white/10'
              : 'border-stone-200 text-stone-600 hover:bg-stone-50'
          }`}
        >
          <Mic className="h-4 w-4" />
        </button>

        <button
          type="submit"
          className={`inline-flex h-10 items-center gap-1.5 rounded-lg px-4 text-xs font-semibold cursor-pointer shrink-0 ${
            isDark
              ? 'bg-white text-[#0D0F13] hover:bg-stone-200'
              : 'bg-[#0E5D2D] text-white hover:bg-[#094722]'
          }`}
        >
          <Send className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Send</span>
        </button>
      </form>

      {/* Read Receipts Inspector Modal for Workmate Group Messages */}
      {receiptModalMsg && (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
          onClick={() => setReceiptModalMsg(null)}
        >
          <div
            className={`w-full max-w-sm rounded-2xl border p-4 shadow-2xl ${
              isDark ? 'border-white/10 bg-[#141720] text-white' : 'border-stone-200 bg-white text-[#111315]'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <h4 className="font-display text-sm font-semibold">Message Read Receipts</h4>
              <button type="button" onClick={() => setReceiptModalMsg(null)} className="cursor-pointer opacity-70 hover:opacity-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-3 max-h-60 space-y-2 overflow-y-auto text-xs">
              {receiptModalMsg.receipts.length === 0 ? (
                <p className="opacity-70">No recipient receipt data yet.</p>
              ) : (
                receiptModalMsg.receipts.map((r) => (
                  <div
                    key={r.user_id}
                    className={`flex items-center justify-between rounded-lg border px-2.5 py-2 ${
                      isDark ? 'border-white/10 bg-white/[0.03]' : 'border-stone-200 bg-stone-50'
                    }`}
                  >
                    <div>
                      <p className="font-medium">{r.user_name}</p>
                      <p className="text-[10px] opacity-65 capitalize">{r.user_role}</p>
                    </div>
                    <div className="text-right font-mono text-[10px]">
                      {r.read_at ? (
                        <span className="text-emerald-400 font-semibold">
                          ✓✓ Read {new Date(r.read_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      ) : r.delivered_at ? (
                        <span className="opacity-75">✓✓ Delivered</span>
                      ) : (
                        <span className="opacity-50">Pending</span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
      </div>

      {/* Staff-Only Afro_cub AI Side Drawer */}
      {isStaff && showAiDrawer && (
        <div
          className={`w-full lg:w-[360px] xl:w-[400px] shrink-0 border-l overflow-y-auto ${
            isDark ? 'border-white/10 bg-[#10131A]' : 'border-stone-200 bg-stone-50'
          }`}
        >
          <AfroCubAiPanel
            user={user}
            contextChatId={chat.id}
            contextChatTitle={chat.title}
            darkMode={isDark}
            compactDrawer
            onClose={() => setShowAiDrawer(false)}
            onInsertDraft={(text) => setDraft((d) => (d ? `${d}\n${text}` : text))}
            onCreateJobCardFromDraft={onCreateJobCardFromDraft}
          />
        </div>
      )}
    </div>
  );
};
