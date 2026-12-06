import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Briefcase,
  CheckCircle2,
  ClipboardCopy,
  Download,
  Image as ImageIcon,
  Languages,
  Mic,
  MicOff,
  Plus,
  Send,
  Sparkles,
  Volume2,
  Wand2,
  AlertTriangle,
  X,
  RefreshCw,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type {
  AiChatMessage,
  AiConfig,
  AiQuickAction,
  ChatThread,
  UserProfile,
} from '../types';

export interface ExtractedJobCardDraft {
  cardType: 'design' | 'photography' | 'custom';
  jobTitle: string;
  sizeSpec: string;
  quantitySpec: string;
  requirements: string;
  description: string;
  deadlineDate: string;
  dueTime: string;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  agreedPriceRwf: number;
  missingFields: string[];
  clientId?: string | null;
  clientName?: string;
  clientPhone?: string;
  chatId?: string;
  jobDate?: string;
}

interface AfroCubAiPanelProps {
  user: UserProfile;
  contextChatId?: string | null;
  contextChatTitle?: string | null;
  darkMode?: boolean;
  compactDrawer?: boolean;
  onClose?: () => void;
  onInsertDraft?: (text: string) => void;
  onCreateJobCardFromDraft?: (draft: ExtractedJobCardDraft) => void;
}

type AiTabMode = 'chat' | 'translate' | 'extract' | 'mockup';

const PRODUCT_TYPES = [
  'T-Shirt / Hoodie',
  'Ceramic Mug',
  'Roll-up Banner',
  'Tote Bag',
  'Packaging Box',
  'Signboard / Billboard',
];

const PRODUCT_COLORS: Array<{ label: string; hex: string }> = [
  { label: 'Classic Black', hex: '#18181B' },
  { label: 'Pure White', hex: '#F8FAFC' },
  { label: 'Studio Forest', hex: '#14532D' },
  { label: 'Warm Gold', hex: '#D97706' },
  { label: 'Royal Navy', hex: '#1E3A8A' },
  { label: 'Crimson Red', hex: '#991B1B' },
];

export const AfroCubAiPanel: React.FC<AfroCubAiPanelProps> = ({
  user,
  contextChatId,
  contextChatTitle,
  darkMode = true,
  compactDrawer = false,
  onClose,
  onInsertDraft,
  onCreateJobCardFromDraft,
}) => {
  const [mode, setMode] = useState<AiTabMode>('chat');
  const [config, setConfig] = useState<AiConfig | null>(null);
  const [roleScope, setRoleScope] = useState<string>('staff');
  const [quickActions, setQuickActions] = useState<AiQuickAction[]>([]);
  const [conversations, setConversations] = useState<Array<{ id: string; title: string; updated_at: number }>>([]);
  const [conversationId, setConversationId] = useState<string>('');
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [geminiConfigured, setGeminiConfigured] = useState<boolean>(true);
  const [prompt, setPrompt] = useState('');
  const [includeBusinessContext, setIncludeBusinessContext] = useState<boolean>(true);
  const [loadingChat, setLoadingChat] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Voice recording & TTS
  const [isRecording, setIsRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);

  // Translation state
  const [targetLang, setTargetLang] = useState<'en' | 'rw' | 'fr' | 'sw'>('rw');
  const [translateInput, setTranslateInput] = useState('');
  const [translateResult, setTranslateResult] = useState<{
    detectedSourceLanguage?: string;
    translatedText: string;
  } | null>(null);
  const [translating, setTranslating] = useState(false);

  // Job Card Extraction state
  const [availableChats, setAvailableChats] = useState<ChatThread[]>([]);
  const [extractChatId, setExtractChatId] = useState<string>(contextChatId || '');
  const [extractedDraft, setExtractedDraft] = useState<ExtractedJobCardDraft | null>(null);
  const [extracting, setExtracting] = useState(false);

  // Mockup Studio state
  const [productType, setProductType] = useState<string>(PRODUCT_TYPES[0]);
  const [productColorHex, setProductColorHex] = useState<string>(PRODUCT_COLORS[0].hex);
  const [productColorName, setProductColorName] = useState<string>(PRODUCT_COLORS[0].label);
  const [placement, setPlacement] = useState<string>('Chest Center');
  const [mockupInstructions, setMockupInstructions] = useState<string>('');
  const [baseImageDataUrl, setBaseImageDataUrl] = useState<string>('');
  const [logoImageDataUrl, setLogoImageDataUrl] = useState<string>('');
  const [logoScalePct, setLogoScalePct] = useState<number>(36);
  const [logoOpacityPct, setLogoOpacityPct] = useState<number>(92);
  const [mockupResultUrl, setMockupResultUrl] = useState<string>('');
  const [mockupDisclaimer, setMockupDisclaimer] = useState<string>(
    'Concept Mockup Preview Only — Confirm exact CMYK print colors, vector logo placement, and physical dimensions before print production.'
  );
  const [generatingMockup, setGeneratingMockup] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);

  const canBusinessContext =
    user.role === 'manager' ||
    user.role === 'receptionist' ||
    (user.role === 'agent' && Boolean(user.agent_permissions?.modules?.reporting?.enabled));

  useEffect(() => {
    setIncludeBusinessContext(canBusinessContext);
  }, [canBusinessContext]);

  useEffect(() => {
    if (contextChatId) setExtractChatId(contextChatId);
  }, [contextChatId]);

  const loadContext = async () => {
    try {
      const res = await apiRequest<{
        config: AiConfig;
        roleScope: string;
        quickActions: AiQuickAction[];
        conversations: Array<{ id: string; title: string; updated_at: number }>;
        geminiConfigured: boolean;
      }>('/api/ai/context');
      setConfig(res.config);
      setRoleScope(res.roleScope || user.role);
      setQuickActions(res.quickActions || []);
      setConversations(res.conversations || []);
      setGeminiConfigured(res.geminiConfigured);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load Afro_cub AI context.');
    }
  };

  const loadHistory = async (convId?: string) => {
    try {
      const qs = new URLSearchParams();
      if (convId) qs.set('conversationId', convId);
      else if (contextChatId) qs.set('contextChatId', contextChatId);
      const res = await apiRequest<{ conversationId: string; messages: AiChatMessage[] }>(
        `/api/ai/history${qs.toString() ? `?${qs.toString()}` : ''}`
      );
      if (res.conversationId) setConversationId(res.conversationId);
      setMessages(res.messages || []);
    } catch {
      // ignore initial empty history
    }
  };

  useEffect(() => {
    loadContext();
    loadHistory();
  }, [contextChatId]);

  useEffect(() => {
    if (mode === 'extract' && !contextChatId && user.role !== 'worker') {
      apiRequest<{ chats: ChatThread[] }>('/api/chats')
        .then((res) => {
          const clientChats = (res.chats || []).filter((c) => c.chat_type === 'client_reception');
          setAvailableChats(clientChats);
          if (!extractChatId && clientChats[0]) setExtractChatId(clientChats[0].id);
        })
        .catch(() => {});
    }
  }, [mode, contextChatId, user.role]);

  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, loadingChat]);

  const handleSendChat = async (customPrompt?: string, actionKey?: string) => {
    const text = (customPrompt ?? prompt).trim();
    if (!text || loadingChat) return;
    setErrorMsg(null);
    setLoadingChat(true);
    if (!customPrompt) setPrompt('');

    try {
      const res = await apiRequest<{
        conversationId: string;
        reply: string;
        messages: AiChatMessage[];
      }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          prompt: text,
          conversationId: conversationId || undefined,
          contextChatId: contextChatId || undefined,
          actionKey: actionKey || undefined,
          includeBusinessContext: canBusinessContext && includeBusinessContext,
        }),
      });
      setConversationId(res.conversationId);
      setMessages(res.messages || []);
      loadContext().catch(() => {});
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Afro_cub AI request failed.');
    } finally {
      setLoadingChat(false);
    }
  };

  const handleQuickAction = (qa: AiQuickAction) => {
    if (qa.action_type === 'extract_job_card') {
      setMode('extract');
      handleExtractJobCard(extractChatId || contextChatId || undefined);
      return;
    }
    if (qa.action_type === 'mockup') {
      setMode('mockup');
      return;
    }
    if (qa.action_type === 'translate') {
      setMode('translate');
      return;
    }
    setMode('chat');
    handleSendChat(qa.instruction_prompt, qa.id);
  };

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1800);
  };

  const toggleVoiceRecording = async () => {
    setErrorMsg(null);
    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 200) return;
        setTranscribing(true);
        try {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
            reader.readAsDataURL(blob);
          });
          const res = await apiRequest<{ transcript: string }>('/api/ai/transcribe', {
            method: 'POST',
            body: JSON.stringify({
              audioBase64: dataUrl,
              mimeType: blob.type || 'audio/webm',
            }),
          });
          if (res.transcript) {
            setPrompt((prev) => (prev ? `${prev} ${res.transcript}` : res.transcript));
          }
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'Voice transcription failed.');
        } finally {
          setTranscribing(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setErrorMsg('Microphone permission is required for voice-to-text instructions.');
    }
  };

  const handleReadAloud = async (msg: AiChatMessage) => {
    if (speakingMsgId === msg.id) {
      window.speechSynthesis?.cancel();
      setSpeakingMsgId(null);
      return;
    }
    setSpeakingMsgId(msg.id);
    setErrorMsg(null);
    try {
      const res = await apiRequest<{ audioBase64: string; mimeType: string }>('/api/ai/speak', {
        method: 'POST',
        body: JSON.stringify({ text: msg.content.slice(0, 1100) }),
      });
      const audio = new Audio(`data:${res.mimeType || 'audio/wav'};base64,${res.audioBase64}`);
      audio.onended = () => setSpeakingMsgId(null);
      audio.onerror = () => setSpeakingMsgId(null);
      await audio.play();
    } catch {
      // Fallback gracefully to browser SpeechSynthesis
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(msg.content);
        utt.onend = () => setSpeakingMsgId(null);
        utt.onerror = () => setSpeakingMsgId(null);
        window.speechSynthesis.speak(utt);
      } else {
        setSpeakingMsgId(null);
        setErrorMsg('Voice playback unavailable in this browser session.');
      }
    }
  };

  const handleTranslate = async (useActiveThread: boolean) => {
    setErrorMsg(null);
    setTranslating(true);
    try {
      const res = await apiRequest<{
        targetLanguage: string;
        detectedSourceLanguage?: string;
        translatedText: string;
      }>('/api/ai/translate', {
        method: 'POST',
        body: JSON.stringify({
          text: useActiveThread ? undefined : translateInput.trim(),
          chatId: useActiveThread ? (contextChatId || extractChatId || undefined) : undefined,
          targetLanguage: targetLang,
        }),
      });
      setTranslateResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Translation failed.');
    } finally {
      setTranslating(false);
    }
  };

  const handleExtractJobCard = async (targetChatId?: string) => {
    const cid = targetChatId || extractChatId || contextChatId;
    if (!cid) {
      setErrorMsg('Select or open a customer chat thread first to extract a Job Card.');
      return;
    }
    setErrorMsg(null);
    setExtracting(true);
    try {
      const res = await apiRequest<{ draft: ExtractedJobCardDraft }>('/api/ai/extract-job-card', {
        method: 'POST',
        body: JSON.stringify({ chatId: cid }),
      });
      setExtractedDraft(res.draft);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Job Card extraction failed.');
    } finally {
      setExtracting(false);
    }
  };

  const readFileAsDataUrl = (file: File, cb: (url: string) => void) => {
    const reader = new FileReader();
    reader.onload = () => cb(String(reader.result || ''));
    reader.readAsDataURL(file);
  };

  const handleCanvasCompositeMockup = async () => {
    setErrorMsg(null);
    const canvas = canvasRef.current || document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Background studio slate
    const grad = ctx.createLinearGradient(0, 0, 960, 720);
    grad.addColorStop(0, '#0F172A');
    grad.addColorStop(1, '#1E293B');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 960, 720);

    const loadImg = (src: string) =>
      new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
      });

    if (baseImageDataUrl) {
      try {
        const baseImg = await loadImg(baseImageDataUrl);
        const ratio = Math.min(820 / baseImg.width, 580 / baseImg.height);
        const w = baseImg.width * ratio;
        const h = baseImg.height * ratio;
        ctx.drawImage(baseImg, (960 - w) / 2, (660 - h) / 2 + 10, w, h);
      } catch {
        // draw vector fallback below
      }
    } else {
      // Clean Studio vector product silhouette
      ctx.save();
      ctx.fillStyle = productColorHex;
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 4;
      if (productType.includes('Mug')) {
        ctx.beginPath();
        ctx.roundRect(300, 180, 320, 360, 28);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(620, 360, 82, -Math.PI / 2, Math.PI / 2);
        ctx.lineWidth = 28;
        ctx.strokeStyle = productColorHex;
        ctx.stroke();
      } else if (productType.includes('Banner') || productType.includes('Signboard')) {
        ctx.beginPath();
        ctx.roundRect(220, 120, 520, 480, 16);
        ctx.fill();
        ctx.stroke();
      } else {
        // T-Shirt / Apparel silhouette
        ctx.beginPath();
        ctx.moveTo(310, 140);
        ctx.lineTo(410, 115);
        ctx.quadraticCurveTo(480, 160, 550, 115);
        ctx.lineTo(650, 140);
        ctx.lineTo(790, 255);
        ctx.lineTo(710, 340);
        ctx.lineTo(645, 290);
        ctx.lineTo(645, 600);
        ctx.lineTo(315, 600);
        ctx.lineTo(315, 290);
        ctx.lineTo(250, 340);
        ctx.lineTo(170, 255);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // Placement coordinates
    let anchorX = 480;
    let anchorY = 340;
    if (placement === 'Left Chest') {
      anchorX = 560;
      anchorY = 275;
    } else if (placement === 'Top Center') {
      anchorX = 480;
      anchorY = 235;
    } else if (placement === 'Lower Front') {
      anchorX = 480;
      anchorY = 445;
    }

    if (logoImageDataUrl) {
      try {
        const logoImg = await loadImg(logoImageDataUrl);
        const maxDim = (logoScalePct / 100) * 520;
        const r = Math.min(maxDim / logoImg.width, maxDim / logoImg.height);
        const lw = logoImg.width * r;
        const lh = logoImg.height * r;
        ctx.save();
        ctx.globalAlpha = Math.max(0.2, Math.min(1, logoOpacityPct / 100));
        ctx.drawImage(logoImg, anchorX - lw / 2, anchorY - lh / 2, lw, lh);
        ctx.restore();
      } catch {
        // ignore broken logo image
      }
    } else {
      ctx.save();
      ctx.strokeStyle = '#5CFF8D';
      ctx.setLineDash([8, 6]);
      ctx.lineWidth = 2;
      ctx.strokeRect(anchorX - 95, anchorY - 55, 190, 110);
      ctx.fillStyle = '#E2E8F0';
      ctx.font = 'bold 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('BRAND LOGO ZONE', anchorX, anchorY - 4);
      ctx.font = '13px monospace';
      ctx.fillStyle = '#94A3B8';
      ctx.fillText(`${placement} · ${logoScalePct}%`, anchorX, anchorY + 20);
      ctx.restore();
    }

    // Concept watermark footer
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(0, 670, 960, 50);
    ctx.fillStyle = '#FCD34D';
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(
      `CONCEPT MOCKUP PREVIEW — ${productType.toUpperCase()} (${productColorName}) · VERIFY PRINT SPECS BEFORE PRODUCTION`,
      480,
      700
    );

    setMockupResultUrl(canvas.toDataURL('image/png'));
  };

  const handleAiMockupGenerate = async () => {
    setErrorMsg(null);
    setGeneratingMockup(true);
    try {
      const res = await apiRequest<{
        imageUrl: string;
        isConceptMockup?: boolean;
        disclaimer?: string;
      }>('/api/ai/mockup', {
        method: 'POST',
        body: JSON.stringify({
          productType,
          productColor: productColorName,
          placement,
          instructions: mockupInstructions,
          baseImageDataUrl: baseImageDataUrl || undefined,
          logoImageDataUrl: logoImageDataUrl || undefined,
        }),
      });
      setMockupResultUrl(res.imageUrl);
      if (res.disclaimer) setMockupDisclaimer(res.disclaimer);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `${err.message} — You can still click "Instant Canvas Concept Preview" below.`
          : 'AI Mockup failed. Use Instant Canvas Preview below.'
      );
    } finally {
      setGeneratingMockup(false);
    }
  };

  const containerCls = darkMode
    ? 'rounded-2xl border border-white/10 bg-[#12141A] text-white'
    : 'rounded-2xl border border-stone-200 bg-white text-[#111315] shadow-sm';
  const surfaceCls = darkMode
    ? 'border-white/10 bg-[#0B0D11] text-white'
    : 'border-stone-200 bg-stone-50 text-[#111315]';
  const inputCls = darkMode
    ? 'w-full rounded-lg border border-white/15 bg-[#0B0D11] px-3 py-2 text-xs text-white focus:border-[#2EA5AF] focus:outline-none'
    : 'w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs text-[#111315] focus:border-[#2EA5AF] focus:outline-none';

  const visibleQuickActions = useMemo(
    () => quickActions.filter((q) => q.is_enabled === 1),
    [quickActions]
  );

  const mascotAnimated = Boolean(config?.mascot_animation ?? true);

  return (
    <div className={`flex flex-col ${compactDrawer ? 'h-full' : 'min-h-[640px]'} ${containerCls} overflow-hidden`}>
      {/* Header with Afro_cub Mascot */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3 bg-gradient-to-r from-[#0F2A24]/90 via-[#131C22] to-[#1A1624]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-emerald-400/40 bg-[#091512] p-1 shadow-md">
            <img
              src="/assets/aistudio/Afro_cub_AI_Mascot_42a815f2.png"
              alt="Afro_cub AI"
              className={`h-full w-full object-contain ${mascotAnimated ? 'afro-cub-float' : ''}`}
            />
            <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border border-[#091512] bg-emerald-400" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="font-display text-sm font-bold text-white truncate">Afro_cub AI</h3>
              <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] uppercase text-emerald-300">
                {roleScope}
              </span>
            </div>
            <p className="truncate text-[11px] text-stone-300">
              {contextChatTitle
                ? `Active chat: ${contextChatTitle}`
                : 'Drafting, EN/RW/FR/SW translation, Job Card extraction & Mockups'}
            </p>
          </div>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Afro_cub AI"
            className="rounded-lg border border-white/15 p-1.5 text-stone-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Mode Switcher */}
      <div className="flex flex-wrap gap-1 border-b border-white/10 px-3 py-2 bg-black/20">
        {(
          [
            ['chat', 'Assistant Chat', Bot],
            ['translate', 'Translate', Languages],
            ...(user.role !== 'worker' ? [['extract', 'Job Card AI', Briefcase] as const] : []),
            ['mockup', 'Mockup Studio', Wand2],
          ] as Array<[AiTabMode, string, React.ElementType]>
        ).map(([k, label, Icon]) => (
          <button
            key={k}
            type="button"
            onClick={() => setMode(k)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-medium cursor-pointer transition-colors ${
              mode === k
                ? 'bg-[#2EA5AF] text-[#091014] font-semibold'
                : 'text-stone-400 hover:bg-white/5 hover:text-white'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {!geminiConfigured && (
        <div className="mx-3 mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-300">
          GEMINI_API_KEY is not configured in server secrets. Canvas Mockup Preview works offline; live AI calls require an API key.
        </div>
      )}

      {config && !config.is_enabled && (
        <div className="mx-3 mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-300">
          Afro_cub AI is currently paused by the System Manager in AI Management.
        </div>
      )}

      {errorMsg && (
        <div className="mx-3 mt-2 flex items-start justify-between gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[11px] text-red-300">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="cursor-pointer opacity-70 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* MODE 1: ASSISTANT CHAT */}
      {mode === 'chat' && (
        <div className="flex flex-1 flex-col min-h-0">
          {/* Quick Actions + Thread Picker */}
          <div className="border-b border-white/10 px-3 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <select
                  value={conversationId}
                  onChange={(e) => loadHistory(e.target.value)}
                  className="max-w-[200px] rounded-md border border-white/15 bg-[#0B0D11] px-2 py-1 text-[11px] text-stone-200"
                >
                  <option value="">Current Workspace Thread</option>
                  {conversations.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    setConversationId(`aiconv_${Date.now()}`);
                    setMessages([]);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-white/15 px-2 py-1 text-[11px] text-stone-300 hover:bg-white/10 cursor-pointer"
                >
                  <Plus className="h-3 w-3" /> New
                </button>
              </div>
              {canBusinessContext && (
                <label className="flex items-center gap-1.5 text-[11px] text-stone-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeBusinessContext}
                    onChange={(e) => setIncludeBusinessContext(e.target.checked)}
                  />
                  Live Studio Context
                </label>
              )}
            </div>

            {visibleQuickActions.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {visibleQuickActions.map((qa) => (
                  <button
                    key={qa.id}
                    type="button"
                    onClick={() => handleQuickAction(qa)}
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                  >
                    <Sparkles className="h-3 w-3" />
                    {qa.label_en}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Chat Feed */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3 min-h-[240px]">
            {messages.length === 0 && (
              <div className={`rounded-xl border p-4 text-xs ${surfaceCls}`}>
                <p className="font-semibold flex items-center gap-1.5">
                  <Sparkles className="h-4 w-4 text-emerald-400" />
                  Hello {user.name}, how can Afro_cub AI help right now?
                </p>
                <p className="mt-1 text-[11px] text-stone-400">
                  Ask me to draft a bilingual EN/RW reply, check specs for banners or printing, summarize today&apos;s workload, or switch tabs to Translate, Extract Job Cards, or generate a Product Mockup.
                </p>
              </div>
            )}

            {messages.map((m) => (
              <div
                key={m.id}
                className={`rounded-xl border p-3 text-xs ${
                  m.role === 'user'
                    ? 'ml-6 border-[#2EA5AF]/30 bg-[#2EA5AF]/10'
                    : `mr-4 ${surfaceCls}`
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-stone-400">
                    {m.role === 'user' ? user.name : 'Afro_cub AI'}
                  </span>
                  {m.role === 'assistant' && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleReadAloud(m)}
                        title="Read Aloud"
                        className="rounded border border-white/15 p-1 text-stone-300 hover:bg-white/10 cursor-pointer"
                      >
                        <Volume2 className={`h-3 w-3 ${speakingMsgId === m.id ? 'text-emerald-400 animate-pulse' : ''}`} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopy(m.id, m.content)}
                        title="Copy"
                        className="inline-flex items-center gap-1 rounded border border-white/15 px-1.5 py-0.5 text-[10px] text-stone-300 hover:bg-white/10 cursor-pointer"
                      >
                        {copiedId === m.id ? <CheckCircle2 className="h-3 w-3 text-emerald-400" /> : <ClipboardCopy className="h-3 w-3" />}
                        {copiedId === m.id ? 'Copied' : 'Copy'}
                      </button>
                      {onInsertDraft && (
                        <button
                          type="button"
                          onClick={() => onInsertDraft(m.content)}
                          className="rounded bg-[#2EA5AF] px-2 py-0.5 text-[10px] font-semibold text-[#091014] hover:bg-[#49c2cd] cursor-pointer"
                        >
                          Insert into Reply
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
              </div>
            ))}
            {loadingChat && (
              <div className={`mr-6 rounded-xl border p-3 text-xs text-stone-400 ${surfaceCls}`}>
                Afro_cub AI is thinking...
              </div>
            )}
            <div ref={chatBottomRef} />
          </div>

          {/* Input Bar with Voice Note */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSendChat();
            }}
            className="border-t border-white/10 p-3 space-y-2 bg-black/20"
          >
            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={toggleVoiceRecording}
                disabled={transcribing}
                title={isRecording ? 'Stop Voice Input' : 'Record Voice Prompt (STT)'}
                className={`shrink-0 rounded-lg border p-2.5 cursor-pointer transition-colors ${
                  isRecording
                    ? 'border-red-500 bg-red-500/20 text-red-300 animate-pulse'
                    : 'border-white/15 bg-white/5 text-stone-300 hover:bg-white/10'
                }`}
              >
                {isRecording ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
              <textarea
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSendChat();
                  }
                }}
                placeholder={
                  transcribing
                    ? 'Transcribing voice instruction...'
                    : 'Ask Afro_cub AI to draft, summarize, quote specs, or assist...'
                }
                className={inputCls}
              />
              <button
                type="submit"
                disabled={loadingChat || !prompt.trim()}
                className="shrink-0 rounded-lg bg-[#2EA5AF] p-2.5 text-[#091014] hover:bg-[#48c4cf] disabled:opacity-40 cursor-pointer"
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODE 2: TRANSLATION (EN / RW / FR / SW) */}
      {mode === 'translate' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-medium text-stone-400 mb-1">Target Language</label>
              <select
                value={targetLang}
                onChange={(e) => setTargetLang(e.target.value as 'en' | 'rw' | 'fr' | 'sw')}
                className={inputCls}
              >
                <option value="rw">Kinyarwanda (RW)</option>
                <option value="en">English (EN)</option>
                <option value="fr">French / Français (FR)</option>
                <option value="sw">Swahili / Kiswahili (SW)</option>
              </select>
            </div>
            {(contextChatId || extractChatId) && (
              <div className="flex items-end">
                <button
                  type="button"
                  disabled={translating}
                  onClick={() => handleTranslate(true)}
                  className="w-full rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50 cursor-pointer"
                >
                  {translating ? 'Translating Chat...' : 'Translate Active Chat Thread'}
                </button>
              </div>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-medium text-stone-400 mb-1">
              Or Paste / Type Message to Translate
            </label>
            <textarea
              rows={4}
              value={translateInput}
              onChange={(e) => setTranslateInput(e.target.value)}
              placeholder="Type English, Kinyarwanda, French, or Swahili text..."
              className={inputCls}
            />
            <button
              type="button"
              disabled={translating || !translateInput.trim()}
              onClick={() => handleTranslate(false)}
              className="mt-2 rounded-lg bg-[#2EA5AF] px-4 py-2 text-xs font-semibold text-[#091014] hover:bg-[#49c2cd] disabled:opacity-40 cursor-pointer"
            >
              {translating ? 'Translating...' : 'Translate Text'}
            </button>
          </div>

          {translateResult && (
            <div className={`rounded-xl border p-4 space-y-2 ${surfaceCls}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] uppercase text-emerald-400">
                  Detected: {translateResult.detectedSourceLanguage || 'auto'} → {targetLang.toUpperCase()}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopy('tr', translateResult.translatedText)}
                    className="rounded border border-white/15 px-2 py-0.5 text-[10px] hover:bg-white/10 cursor-pointer"
                  >
                    {copiedId === 'tr' ? 'Copied' : 'Copy'}
                  </button>
                  {onInsertDraft && (
                    <button
                      type="button"
                      onClick={() => onInsertDraft(translateResult.translatedText)}
                      className="rounded bg-[#2EA5AF] px-2.5 py-0.5 text-[10px] font-semibold text-[#091014] cursor-pointer"
                    >
                      Insert into Reply
                    </button>
                  )}
                </div>
              </div>
              <p className="text-xs whitespace-pre-wrap leading-relaxed">{translateResult.translatedText}</p>
            </div>
          )}
        </div>
      )}

      {/* MODE 3: AI JOB CARD EXTRACTION */}
      {mode === 'extract' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className={`rounded-xl border p-3.5 space-y-3 ${surfaceCls}`}>
            <p className="text-xs text-stone-300">
              Extracts structured job specifications, size, quantity, deadline, and agreed price directly from customer chat messages without inventing missing facts.
            </p>
            {!contextChatId && (
              <div>
                <label className="block text-[11px] font-medium text-stone-400 mb-1">Select Client Chat Thread</label>
                <select
                  value={extractChatId}
                  onChange={(e) => setExtractChatId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Choose client conversation...</option>
                  {availableChats.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.client_name || c.title} ({c.title})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button
              type="button"
              disabled={extracting || !(contextChatId || extractChatId)}
              onClick={() => handleExtractJobCard()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#2EA5AF] px-4 py-2 text-xs font-semibold text-[#091014] hover:bg-[#49c2cd] disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${extracting ? 'animate-spin' : ''}`} />
              {extracting ? 'Analyzing Chat Conversation...' : 'Extract Job Card Draft from Chat'}
            </button>
          </div>

          {extractedDraft && (
            <div className={`rounded-xl border p-4 space-y-3 text-xs ${surfaceCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-display font-semibold text-white">Extracted Job Card Draft</span>
                <span className="rounded bg-white/10 px-2 py-0.5 font-mono text-[10px] uppercase">
                  {extractedDraft.cardType} · {extractedDraft.priority}
                </span>
              </div>

              {extractedDraft.missingFields && extractedDraft.missingFields.length > 0 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-300 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">Missing Details Detected (Confirm Before Assigning):</p>
                    <p>{extractedDraft.missingFields.join(', ')}</p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-[11px]">
                <div><span className="text-stone-400">Title:</span> <strong>{extractedDraft.jobTitle || 'Not specified'}</strong></div>
                <div><span className="text-stone-400">Size / Dimensions:</span> <strong>{extractedDraft.sizeSpec || 'Not specified'}</strong></div>
                <div><span className="text-stone-400">Quantity:</span> <strong>{extractedDraft.quantitySpec || 'Not specified'}</strong></div>
                <div><span className="text-stone-400">Deadline:</span> <strong className="font-mono">{extractedDraft.deadlineDate || 'Not specified'} {extractedDraft.dueTime || ''}</strong></div>
                <div><span className="text-stone-400">Agreed Price:</span> <strong className="font-mono">{extractedDraft.agreedPriceRwf > 0 ? `${extractedDraft.agreedPriceRwf.toLocaleString()} RWF` : 'Price Pending (0 RWF)'}</strong></div>
                <div><span className="text-stone-400">Client:</span> <strong>{extractedDraft.clientName || 'From Chat'}</strong></div>
              </div>

              {extractedDraft.requirements && (
                <div className="text-[11px]">
                  <span className="text-stone-400">Requirements:</span>
                  <p className="mt-0.5 whitespace-pre-wrap text-stone-200">{extractedDraft.requirements}</p>
                </div>
              )}

              {onCreateJobCardFromDraft && (
                <button
                  type="button"
                  onClick={() => onCreateJobCardFromDraft(extractedDraft)}
                  className="w-full rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-[#06120D] hover:bg-emerald-400 cursor-pointer"
                >
                  Open Job Card Form with These Extracted Specs
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* MODE 4: PRODUCT MOCKUP STUDIO (AI + Deterministic Canvas Composite) */}
      {mode === 'mockup' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-400" />
            <span>
              <strong>Concept Mockup vs Print-Ready Notice:</strong> {mockupDisclaimer}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] text-stone-400 mb-1">Product / Item Type</label>
              <select value={productType} onChange={(e) => setProductType(e.target.value)} className={inputCls}>
                {PRODUCT_TYPES.map((pt) => (
                  <option key={pt} value={pt}>{pt}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-stone-400 mb-1">Logo Placement</label>
              <select value={placement} onChange={(e) => setPlacement(e.target.value)} className={inputCls}>
                <option value="Chest Center">Chest Center / Front Center</option>
                <option value="Left Chest">Left Chest</option>
                <option value="Top Center">Top Center</option>
                <option value="Lower Front">Lower Front</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-stone-400 mb-1">Base Product Color</label>
              <div className="flex flex-wrap gap-1.5">
                {PRODUCT_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => {
                      setProductColorHex(c.hex);
                      setProductColorName(c.label);
                    }}
                    title={c.label}
                    style={{ backgroundColor: c.hex }}
                    className={`h-6 w-6 rounded-md border-2 cursor-pointer ${
                      productColorHex === c.hex ? 'border-[#2EA5AF] scale-110' : 'border-white/25'
                    }`}
                  />
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-stone-400 mb-1">
                Logo Scale ({logoScalePct}%) & Opacity ({logoOpacityPct}%)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={15}
                  max={65}
                  value={logoScalePct}
                  onChange={(e) => setLogoScalePct(Number(e.target.value))}
                  className="w-full"
                />
                <input
                  type="range"
                  min={35}
                  max={100}
                  value={logoOpacityPct}
                  onChange={(e) => setLogoOpacityPct(Number(e.target.value))}
                  className="w-full"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className={`flex flex-col gap-1 rounded-xl border border-dashed p-3 text-xs cursor-pointer ${surfaceCls}`}>
              <span className="font-medium flex items-center gap-1.5">
                <ImageIcon className="h-3.5 w-3.5 text-[#2EA5AF]" />
                {baseImageDataUrl ? 'Base Product Photo Loaded' : 'Upload Base Product Photo (Optional)'}
              </span>
              <span className="text-[10px] text-stone-400">Uses clean vector item if omitted</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) readFileAsDataUrl(f, setBaseImageDataUrl);
                }}
              />
            </label>

            <label className={`flex flex-col gap-1 rounded-xl border border-dashed p-3 text-xs cursor-pointer ${surfaceCls}`}>
              <span className="font-medium flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                {logoImageDataUrl ? 'Brand Logo / Artwork Loaded' : 'Upload Brand Logo / Artwork'}
              </span>
              <span className="text-[10px] text-stone-400">PNG with transparent background ideal</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) readFileAsDataUrl(f, setLogoImageDataUrl);
                }}
              />
            </label>
          </div>

          <div>
            <label className="block text-[11px] text-stone-400 mb-1">Styling / Lighting Instructions (for AI Render)</label>
            <input
              type="text"
              value={mockupInstructions}
              onChange={(e) => setMockupInstructions(e.target.value)}
              placeholder="e.g., Soft studio lighting on matte wood counter with subtle shadows"
              className={inputCls}
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleCanvasCompositeMockup}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
            >
              <ImageIcon className="h-3.5 w-3.5" />
              Instant Canvas Concept Preview
            </button>
            <button
              type="button"
              disabled={generatingMockup}
              onClick={handleAiMockupGenerate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#2EA5AF] px-3.5 py-2 text-xs font-semibold text-[#091014] hover:bg-[#49c2cd] disabled:opacity-40 cursor-pointer"
            >
              <Wand2 className="h-3.5 w-3.5" />
              {generatingMockup ? 'Generating AI Mockup...' : 'Generate AI Photorealistic Mockup'}
            </button>
          </div>

          <canvas ref={canvasRef} className="hidden" />

          {mockupResultUrl && (
            <div className={`rounded-xl border p-3 space-y-2 ${surfaceCls}`}>
              <img
                src={mockupResultUrl}
                alt="Concept Mockup Preview"
                className="w-full rounded-lg border border-white/10 object-contain max-h-[320px] bg-black/40"
              />
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="text-amber-300 font-medium">Concept Mockup — Not final print production file</span>
                <a
                  href={mockupResultUrl}
                  download={`concept-mockup-${Date.now()}.png`}
                  className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2.5 py-1 text-white hover:bg-white/20"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download PNG
                </a>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
