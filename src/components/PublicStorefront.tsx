import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Globe,
  Layers,
  Mail,
  MapPin,
  MessageSquare,
  Moon,
  Phone,
  Sparkles,
  Sun,
  User,
  X,
} from 'lucide-react';
import { copy } from '../lib/i18n';
import type {
  CatalogItem,
  CompanyInfo,
  Language,
  PromotionAnimationConfig,
  PromotionItem,
  PromotionStyleConfig,
  UserProfile,
  WebsiteConfig,
} from '../types';
import { CompanyLogo } from './CompanyLogo';
import { OrgChartSection } from './OrgChartSection';

interface PublicStorefrontProps {
  company: CompanyInfo | null;
  catalog: CatalogItem[];
  promotions: PromotionItem[];
  lang: Language;
  onChangeLang: (lang: Language) => void;
  user: UserProfile | null;
  onOpenAuth: (mode: 'client' | 'staff' | 'admin', pendingItem?: CatalogItem) => void;
  onOrderItem: (item: CatalogItem) => void;
  onDirectContact: () => void;
  onOpenWorkspace: () => void;
  onLogout: () => void;
}

const DEFAULT_STYLE: PromotionStyleConfig = {
  layout: 'editorial',
  bgColor: '#6D0D13',
  textColor: '#ECFDF5',
  accentColor: '#F97316',
  fontScale: 'normal',
  imagePosition: 'right',
  textAlign: 'center',
  cornerRadius: 'rounded',
};

const DEFAULT_ANIM: PromotionAnimationConfig = {
  preset: 'crossfade',
  autoplay: true,
  durationMs: 6500,
  transitionMs: 450,
  expandOnHover: true,
  expandOnClick: true,
  advanceOnHover: false,
  pauseWhileReading: true,
  showControls: true,
  showIndicators: true,
};

const FALLBACK_PROMO: PromotionItem = {
  id: 'default-promo',
  eyebrow_en: 'LIMITED SEASON OFFER',
  eyebrow_rw: 'IGABANYWA RY’UKUBOZA',
  headline_en: 'December Discount',
  headline_rw: 'Igabanywa ry’Ukuboza',
  highlight_text: '10%',
  announcement_en: 'Active Promo: 10% December Discount on Design Products & Studio Cinematography',
  announcement_rw: 'Poromosiyo Iriho: Igabanywa rya 10% ku Bishushanyo no Gufata Amashusho muri Studio',
  full_description_en:
    'Enjoy seasonal savings on custom corporate branding, large-format banners, event photography, and 4K studio productions at ONE AND ONLY DESIGNERS GROUP LTD in Tyazo City.',
  full_description_rw:
    'Bonera inyungu ku gishushanyo cy’ibikorwa, ibyapa binini, gufotora ibirori n’amashusho ya 4K muri ONE AND ONLY DESIGNERS GROUP LTD i Tyazo.',
  cta_label_en: 'BOOK NOW',
  cta_label_rw: 'FATA GAHUNDA',
  cta_destination: 'department',
  cta_target_value: 'studio',
  banner_image_url: '/src/assets/images/service_portrait_studio_1796496174337.jpg',
  target_department: 'studio',
  is_active: 1,
  sort_order: 1,
  style_config: DEFAULT_STYLE,
  animation_config: DEFAULT_ANIM,
  created_at: 0,
};

function sanitizeExternalHref(url: string | undefined | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (/^(https?:\/\/|tel:|mailto:|\/)/i.test(trimmed)) return trimmed;
  return null;
}

function buildWhatsAppHref(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^0-9]/g, '');
  if (!digits) return null;
  return `https://wa.me/${digits}`;
}

export const PublicStorefront: React.FC<PublicStorefrontProps> = ({
  company,
  catalog,
  promotions,
  lang,
  onChangeLang,
  user,
  onOpenAuth,
  onOrderItem,
  onDirectContact,
  onOpenWorkspace,
  onLogout,
}) => {
  const t = copy[lang];
  const [darkTheme, setDarkTheme] = useState(true);
  const [activeView, setActiveView] = useState<'overview' | 'design' | 'studio'>('overview');
  const [promoIdx, setPromoIdx] = useState(0);
  const [promoPaused, setPromoPaused] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [selectedItem, setSelectedItem] = useState<CatalogItem | null>(null);
  const [expandedPromo, setExpandedPromo] = useState<PromotionItem | null>(null);
  const [legalModal, setLegalModal] = useState<'privacy' | 'terms' | null>(null);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const sectionRef = useRef<HTMLDivElement | null>(null);
  const touchStartX = useRef<number | null>(null);

  const brandName = company?.name || 'ONE AND ONLY DESIGNERS GROUP LTD';
  const slides = useMemo(() => (promotions.length > 0 ? promotions : [FALLBACK_PROMO]), [promotions]);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (mq) {
      setReducedMotion(mq.matches);
      const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
      mq.addEventListener?.('change', handler);
      return () => mq.removeEventListener?.('change', handler);
    }
  }, []);

  useEffect(() => {
    if (promoIdx >= slides.length) {
      setPromoIdx(0);
    }
  }, [slides.length, promoIdx]);

  const currentSlide = slides[promoIdx % slides.length] || FALLBACK_PROMO;
  const slideStyle: PromotionStyleConfig = { ...DEFAULT_STYLE, ...(currentSlide.style_config || {}) };
  const slideAnim: PromotionAnimationConfig = { ...DEFAULT_ANIM, ...(currentSlide.animation_config || {}) };

  useEffect(() => {
    if (reducedMotion || !slideAnim.autoplay || (slideAnim.pauseWhileReading && promoPaused) || slides.length <= 1) {
      return;
    }
    const ms = Math.max(2000, Math.min(20000, Number(slideAnim.durationMs || 6500)));
    const timer = window.setInterval(() => {
      setPromoIdx((prev) => (prev + 1) % slides.length);
    }, ms);
    return () => window.clearInterval(timer);
  }, [reducedMotion, slideAnim.autoplay, slideAnim.durationMs, slideAnim.pauseWhileReading, promoPaused, slides.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedItem(null);
        setExpandedPromo(null);
        setLegalModal(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const designCoverUrl = company?.design_cover_url || '/src/assets/images/service_graphic_branding_1796496175519.jpg';
  const cinemaCoverUrl = company?.cinema_cover_url || '/src/assets/images/service_event_photography_1796496175557.jpg';
  const locationLabel = company?.location || 'RWANDA - WEST PROVINCE - NYAMASHEKE DISTRICT - TYAZO CITY';
  const websiteCfg: Partial<WebsiteConfig> = company?.website_config || {};

  const designItems = catalog.filter((item) => item.department === 'design');
  const cinemaItems = catalog.filter((item) => item.department === 'studio');
  const activeItems = activeView === 'design' ? designItems : activeView === 'studio' ? cinemaItems : [];

  const handleOrderClick = (item: CatalogItem) => {
    setSelectedItem(null);
    if (!user) {
      onOpenAuth('client', item);
      return;
    }
    if (user.role === 'client') {
      onOrderItem(item);
      return;
    }
    onOpenWorkspace();
  };

  const navigateToCategory = (target: 'overview' | 'design' | 'studio') => {
    setActiveView(target);
    window.requestAnimationFrame(() => {
      sectionRef.current?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'nearest' });
    });
  };

  const handlePromoCtaAction = (slide: PromotionItem, openOrderDirect = false) => {
    const dest = slide.cta_destination || 'department';
    const val = (slide.cta_target_value || '').trim();

    if (dest === 'direct_chat') {
      setExpandedPromo(null);
      onDirectContact();
      return;
    }
    if (dest === 'catalog_item' && val) {
      const found = catalog.find((c) => c.id === val || c.slug === val);
      if (found) {
        setExpandedPromo(null);
        if (openOrderDirect) {
          handleOrderClick(found);
        } else {
          setSelectedItem(found);
        }
        return;
      }
    }
    if (dest === 'url' && val) {
      if (val.startsWith('#')) {
        setExpandedPromo(null);
        if (val === '#design') navigateToCategory('design');
        else if (val === '#cinema' || val === '#studio') navigateToCategory('studio');
        else document.querySelector(val)?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
        return;
      }
      const safe = sanitizeExternalHref(val);
      if (safe) {
        setExpandedPromo(null);
        window.location.href = safe;
        return;
      }
    }

    // Default: department navigation or direct booking
    setExpandedPromo(null);
    if (openOrderDirect) {
      const matchingItem = catalog.find((i) => i.department === slide.target_department) || catalog[0] || undefined;
      if (!user) {
        onOpenAuth('client', matchingItem);
        return;
      }
      if (user.role === 'client' && matchingItem) {
        onOrderItem(matchingItem);
        return;
      }
      onOpenWorkspace();
      return;
    }
    const targetDept = val === 'design' || val === 'studio' ? val : slide.target_department;
    navigateToCategory(targetDept);
  };

  const bgMain = darkTheme ? 'bg-[#041812] text-stone-100' : 'bg-[#F3F8F5] text-[#0D1E17]';
  const headerSurface = darkTheme
    ? 'border-white/25 bg-[#041812]/92 text-stone-100'
    : 'border-emerald-900/15 bg-white/95 text-[#0D1E17]';

  const cornerCls =
    slideStyle.cornerRadius === 'sharp'
      ? 'rounded-lg'
      : slideStyle.cornerRadius === 'soft'
      ? 'rounded-[34px]'
      : 'rounded-[26px]';

  const headlineSizeCls =
    slideStyle.fontScale === 'compact'
      ? 'text-xl sm:text-3xl'
      : slideStyle.fontScale === 'large'
      ? 'text-3xl sm:text-5xl'
      : 'text-2xl sm:text-4xl';

  const animDurationStyle = {
    transitionDuration: reducedMotion ? '0ms' : `${slideAnim.transitionMs || 450}ms`,
  };

  const footerDesc =
    lang === 'rw'
      ? websiteCfg.description_rw || websiteCfg.about_rw || t.aboutBody
      : websiteCfg.description_en || websiteCfg.about_en || t.aboutBody;
  const footerVision = lang === 'rw' ? websiteCfg.vision_rw : websiteCfg.vision_en;
  const footerMission = lang === 'rw' ? websiteCfg.mission_rw : websiteCfg.mission_en;
  const contactPhone = websiteCfg.phone || company?.fallback_phone || '';
  const contactWhatsapp = websiteCfg.whatsapp || contactPhone;
  const whatsappHref = buildWhatsAppHref(contactWhatsapp);
  const contactEmail = websiteCfg.email || '';
  const contactAddress = websiteCfg.address || locationLabel;
  const mapsHref = sanitizeExternalHref(websiteCfg.maps_url);
  const openingHours = websiteCfg.opening_hours || '';
  const workingDays = websiteCfg.working_days || '';
  const quickLinks = (websiteCfg.quick_links || []).filter((l) => l.label_en || l.label_rw);
  const socialLinks = (websiteCfg.social_links || []).filter((s) => sanitizeExternalHref(s.url));
  const copyrightLine =
    websiteCfg.legal_copyright || `© ${new Date().getFullYear()} ${brandName}. All rights reserved.`;

  const handleFooterNavClick = (target: string) => {
    if (target === '#design') {
      navigateToCategory('design');
      return;
    }
    if (target === '#cinema' || target === '#studio') {
      navigateToCategory('studio');
      return;
    }
    if (target === '#top' || target === '#overview') {
      navigateToCategory('overview');
      window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
      return;
    }
    if (target.startsWith('#')) {
      document.querySelector(target)?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
      return;
    }
    const safe = sanitizeExternalHref(target);
    if (safe) window.location.href = safe;
  };

  return (
    <div id="top" className={`min-h-screen relative transition-colors duration-300 ${bgMain}`}>
      {darkTheme && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 bg-[radial-gradient(circle_at_50%_42%,rgba(19,122,95,0.42)_0%,rgba(6,44,33,0.78)_45%,rgba(2,15,11,0.98)_85%)]"
        />
      )}

      {/* 1. STICKY HEADER — Consistently visible across all category interactions */}
      <header className={`sticky top-0 z-40 border-b backdrop-blur-md transition-colors duration-300 ${headerSurface}`}>
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <button
            type="button"
            onClick={() => navigateToCategory('overview')}
            className="flex items-center gap-3 min-w-0 text-left cursor-pointer group"
          >
            <CompanyLogo
              className="h-12 w-auto max-w-[96px] transition-transform duration-200 group-hover:scale-105"
              darkBackground={darkTheme}
            />

            <div className="min-w-0">
              <span className="block font-display text-sm font-bold tracking-wide text-[#22C55E] sm:text-xl md:text-2xl truncate">
                {brandName}
              </span>
              <span className={`hidden sm:block text-[11px] truncate ${darkTheme ? 'text-emerald-200/75' : 'text-emerald-900/75'}`}>
                {locationLabel}
              </span>
            </div>
          </button>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div
              className={`flex items-center rounded-lg border p-0.5 text-xs ${
                darkTheme ? 'border-white/15 bg-white/[0.04]' : 'border-emerald-900/15 bg-emerald-950/5'
              }`}
            >
              <button
                type="button"
                onClick={() => onChangeLang('en')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors cursor-pointer ${
                  lang === 'en'
                    ? 'bg-[#22C55E] text-[#041812]'
                    : darkTheme
                    ? 'text-stone-300 hover:text-white'
                    : 'text-stone-600 hover:text-[#0D1E17]'
                }`}
              >
                <Globe className="h-3 w-3 hidden sm:inline" />
                EN
              </button>
              <button
                type="button"
                onClick={() => onChangeLang('rw')}
                className={`rounded-md px-2 py-1 font-medium transition-colors cursor-pointer ${
                  lang === 'rw'
                    ? 'bg-[#22C55E] text-[#041812]'
                    : darkTheme
                    ? 'text-stone-300 hover:text-white'
                    : 'text-stone-600 hover:text-[#0D1E17]'
                }`}
              >
                RW
              </button>
            </div>

            <button
              type="button"
              onClick={() => setDarkTheme((d) => !d)}
              aria-label={darkTheme ? 'Switch to light theme' : 'Switch to dark emerald theme'}
              title={darkTheme ? 'Light theme' : 'Dark emerald theme'}
              className={`flex h-10 w-10 items-center justify-center rounded-full border transition-colors cursor-pointer ${
                darkTheme
                  ? 'border-white/15 bg-white/[0.04] text-white hover:bg-white/10'
                  : 'border-emerald-900/15 bg-white text-[#0D1E17] hover:bg-emerald-50'
              }`}
            >
              {darkTheme ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
            </button>

            <button
              type="button"
              onClick={onDirectContact}
              className="inline-flex h-10 items-center gap-2 rounded-full bg-[#22C55E] px-3.5 text-xs font-bold text-[#041812] hover:bg-[#34D399] transition-colors cursor-pointer whitespace-nowrap shrink-0 shadow-sm"
            >
              <MessageSquare className="h-4 w-4" />
              <span className="hidden md:inline">{lang === 'rw' ? 'Twandikire' : 'Contact Us'}</span>
              <span className="md:hidden">Chat</span>
            </button>

            {user ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenWorkspace}
                  className={`inline-flex h-10 items-center gap-2 rounded-full border px-3.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    darkTheme
                      ? 'border-white/25 bg-white/10 text-white hover:bg-white/20'
                      : 'border-emerald-900/20 bg-emerald-50 text-[#041812] hover:bg-emerald-100'
                  }`}
                >
                  <User className="h-4 w-4" />
                  <span>{t.openWorkspace}</span>
                </button>
                <button
                  type="button"
                  onClick={onLogout}
                  className={`text-xs underline underline-offset-2 cursor-pointer hidden md:inline ${
                    darkTheme ? 'text-stone-300 hover:text-white' : 'text-stone-600 hover:text-black'
                  }`}
                >
                  Log out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onOpenAuth('client')}
                aria-label="Open Sign In (Client, Staff, or Admin)"
                title="Client, Staff & Admin Sign In"
                className={`inline-flex h-10 items-center gap-2 rounded-full border px-3 text-xs font-semibold transition-all cursor-pointer ${
                  darkTheme
                    ? 'border-white/20 bg-white text-[#041812] hover:bg-emerald-100'
                    : 'border-emerald-950/20 bg-[#041812] text-white hover:bg-emerald-900'
                }`}
              >
                <User className="h-4 w-4" />
                <span className="hidden sm:inline">{t.signIn}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* 2. PERSISTENT PROMOTIONAL ANNOUNCEMENT & INTERACTIVE CAROUSEL BANNER */}
      <section
        aria-label="Active Promotions"
        className={`relative z-30 border-b transition-colors duration-300 ${
          darkTheme
            ? 'border-white/10 bg-[#03130E]/75 backdrop-blur-md'
            : 'border-emerald-900/10 bg-white/80 backdrop-blur-md'
        }`}
      >
        <div className="mx-auto max-w-6xl px-4 py-4 sm:px-6">
          {/* Active Promotional Announcement Line */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#F97316]" />
              <p className={`truncate font-medium ${darkTheme ? 'text-emerald-100' : 'text-emerald-950'}`}>
                {lang === 'rw' ? currentSlide.announcement_rw : currentSlide.announcement_en}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {!user && (
                <button
                  type="button"
                  onClick={() => onOpenAuth('staff')}
                  className={`text-xs font-medium underline underline-offset-4 cursor-pointer ${
                    darkTheme ? 'text-[#4ADE80] hover:text-emerald-200' : 'text-emerald-800 hover:text-emerald-950'
                  }`}
                >
                  Staff / Admin
                </button>
              )}
            </div>
          </div>

          {/* Interactive Promotional Carousel Banner */}
          <div
            tabIndex={0}
            role="region"
            aria-roledescription="carousel"
            aria-label={lang === 'rw' ? currentSlide.headline_rw : currentSlide.headline_en}
            onMouseEnter={() => {
              setPromoPaused(true);
              if (slideAnim.advanceOnHover && slides.length > 1) {
                setPromoIdx((prev) => (prev + 1) % slides.length);
              }
            }}
            onMouseLeave={() => setPromoPaused(false)}
            onFocus={() => setPromoPaused(true)}
            onBlur={() => setPromoPaused(false)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') setPromoIdx((prev) => (prev - 1 + slides.length) % slides.length);
              if (e.key === 'ArrowRight') setPromoIdx((prev) => (prev + 1) % slides.length);
            }}
            onTouchStart={(e) => {
              touchStartX.current = e.touches[0]?.clientX ?? null;
            }}
            onTouchEnd={(e) => {
              if (touchStartX.current === null || slides.length <= 1) return;
              const delta = (e.changedTouches[0]?.clientX ?? 0) - touchStartX.current;
              if (Math.abs(delta) > 45) {
                setPromoIdx((prev) => (delta > 0 ? (prev - 1 + slides.length) % slides.length : (prev + 1) % slides.length));
              }
              touchStartX.current = null;
            }}
            onClick={() => {
              if (slideAnim.expandOnClick) {
                setExpandedPromo(currentSlide);
              }
            }}
            style={{
              backgroundColor: slideStyle.bgColor,
              color: slideStyle.textColor,
              ...animDurationStyle,
            }}
            className={`group relative mx-auto max-w-4xl overflow-hidden border border-white/15 shadow-2xl transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22C55E] ${cornerCls} ${
              slideAnim.expandOnHover && !reducedMotion ? 'hover:scale-[1.015] hover:shadow-[0_26px_65px_rgba(0,0,0,0.45)]' : ''
            } ${slideAnim.expandOnClick ? 'cursor-pointer' : ''}`}
          >
            {/* Background Image or Split Thumbnail */}
            <img
              key={currentSlide.id}
              src={currentSlide.banner_image_url}
              alt={lang === 'rw' ? currentSlide.headline_rw : currentSlide.headline_en}
              referrerPolicy="no-referrer"
              style={animDurationStyle}
              className={`pointer-events-none absolute inset-0 h-full w-full object-cover object-center transition-all ${
                slideStyle.layout === 'minimal'
                  ? 'opacity-20'
                  : slideStyle.imagePosition === 'background'
                  ? 'opacity-45'
                  : 'opacity-40 mix-blend-luminosity'
              } ${slideAnim.preset === 'zoom' && !reducedMotion ? 'scale-105 group-hover:scale-110' : ''}`}
            />
            <div
              aria-hidden="true"
              style={{
                background: `linear-gradient(110deg, ${slideStyle.bgColor}EE 0%, ${slideStyle.bgColor}A6 55%, ${slideStyle.bgColor}D9 100%)`,
              }}
              className="pointer-events-none absolute inset-0"
            />

            <div className="relative z-10 flex items-center justify-between gap-3 px-3 py-5 sm:px-6 sm:py-7">
              {slideAnim.showControls && slides.length > 1 ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPromoIdx((prev) => (prev - 1 + slides.length) % slides.length);
                  }}
                  aria-label="Previous promotion"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/25 text-white hover:bg-white/40 transition-colors cursor-pointer"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              ) : (
                <div className="w-2 shrink-0" />
              )}

              <div
                className={`flex-1 px-2 flex flex-col ${
                  slideStyle.layout === 'split'
                    ? 'md:flex-row md:items-center md:justify-between md:gap-6 md:text-left'
                    : slideStyle.textAlign === 'left'
                    ? 'text-left items-start'
                    : 'text-center items-center'
                }`}
              >
                <div className={slideStyle.layout === 'split' ? 'flex-1' : 'w-full'}>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-amber-200">
                    {lang === 'rw' ? currentSlide.eyebrow_rw : currentSlide.eyebrow_en}
                  </p>
                  <h2 className={`mt-1 font-display font-extrabold uppercase tracking-tight drop-shadow ${headlineSizeCls}`}>
                    {lang === 'rw' ? currentSlide.headline_rw : currentSlide.headline_en}
                  </h2>
                  {slideStyle.layout === 'spotlight' && (
                    <p className="mt-1.5 text-xs sm:text-sm opacity-90 max-w-xl mx-auto">
                      {lang === 'rw' ? currentSlide.announcement_rw : currentSlide.announcement_en}
                    </p>
                  )}
                </div>

                <div
                  className={`mt-3 flex flex-wrap items-center gap-3 sm:gap-5 ${
                    slideStyle.layout === 'split'
                      ? 'md:mt-0 shrink-0'
                      : slideStyle.textAlign === 'left'
                      ? 'justify-start'
                      : 'justify-center'
                  }`}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePromoCtaAction(currentSlide, true);
                    }}
                    style={{ backgroundColor: slideStyle.accentColor }}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-full px-5 py-2 text-xs font-bold uppercase tracking-wider text-white shadow-lg hover:brightness-110 active:scale-[0.98] transition-all cursor-pointer"
                  >
                    {lang === 'rw' ? currentSlide.cta_label_rw || 'FATA GAHUNDA' : currentSlide.cta_label_en || 'BOOK NOW'}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  <span className="font-display text-3xl font-extrabold text-white drop-shadow sm:text-4xl tabular-nums">
                    {currentSlide.highlight_text}
                  </span>
                  {slideAnim.expandOnClick && (
                    <span className="hidden sm:inline-flex items-center rounded-full border border-white/25 bg-white/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-white/90">
                      {lang === 'rw' ? 'Kanda ubone byinshi' : 'Details'}
                    </span>
                  )}
                </div>
              </div>

              {slideAnim.showControls && slides.length > 1 ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPromoIdx((prev) => (prev + 1) % slides.length);
                  }}
                  aria-label="Next promotion"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/25 text-white hover:bg-white/40 transition-colors cursor-pointer"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              ) : (
                <div className="w-2 shrink-0" />
              )}
            </div>

            {slideAnim.showIndicators && slides.length > 1 && (
              <div className="relative z-10 flex justify-center gap-2 pb-3">
                {slides.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-label={`Show promotion ${idx + 1}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setPromoIdx(idx);
                    }}
                    className={`h-1.5 rounded-full transition-all cursor-pointer ${
                      promoIdx === idx ? 'w-6 bg-white' : 'w-2 bg-white/40 hover:bg-white/70'
                    }`}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 3. MAIN INTERACTIVE VIEWPORT */}
      <main ref={sectionRef} className="relative z-10 mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigateToCategory('overview')}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-4 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                activeView === 'overview'
                  ? 'border-[#22C55E] bg-[#22C55E] text-[#041812] font-semibold'
                  : darkTheme
                  ? 'border-white/20 bg-white/[0.04] text-stone-200 hover:bg-white/10'
                  : 'border-emerald-900/20 bg-white text-[#0D1E17] hover:bg-emerald-50'
              }`}
            >
              {activeView !== 'overview' && <ArrowLeft className="h-3.5 w-3.5" />}
              {lang === 'rw' ? 'Ibice Byose' : 'All Categories'}
            </button>

            <button
              type="button"
              onClick={() => navigateToCategory('design')}
              className={`min-h-[40px] rounded-full border px-4 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                activeView === 'design'
                  ? 'border-[#22C55E] bg-[#22C55E] text-[#041812] font-semibold'
                  : darkTheme
                  ? 'border-white/20 bg-white/[0.04] text-stone-200 hover:bg-white/10'
                  : 'border-emerald-900/20 bg-white text-[#0D1E17] hover:bg-emerald-50'
              }`}
            >
              Design Product ({designItems.length})
            </button>

            <button
              type="button"
              onClick={() => navigateToCategory('studio')}
              className={`min-h-[40px] rounded-full border px-4 py-1.5 text-xs font-medium transition-all cursor-pointer ${
                activeView === 'studio'
                  ? 'border-[#22C55E] bg-[#22C55E] text-[#041812] font-semibold'
                  : darkTheme
                  ? 'border-white/20 bg-white/[0.04] text-stone-200 hover:bg-white/10'
                  : 'border-emerald-900/20 bg-white text-[#0D1E17] hover:bg-emerald-50'
              }`}
            >
              Cinematography ({cinemaItems.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onDirectContact}
              className={`inline-flex min-h-[38px] items-center gap-2 rounded-full border px-4 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                darkTheme
                  ? 'border-[#22C55E]/60 bg-[#22C55E]/15 text-[#4ADE80] hover:bg-[#22C55E] hover:text-[#041812]'
                  : 'border-emerald-700/40 bg-emerald-50 text-emerald-900 hover:bg-emerald-700 hover:text-white'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              {lang === 'rw' ? 'Vugana n’Itsinda Ryacu' : 'Chat with Our Team'}
            </button>
            <p className={`hidden lg:block text-xs ${darkTheme ? 'text-stone-300' : 'text-stone-600'}`}>
              {t.heroKicker}
            </p>
          </div>
        </div>

        {/* OVERVIEW: TWO MAIN INTERACTIVE CATEGORY CARDS */}
        {activeView === 'overview' && (
          <div className="animate-[fadeIn_240ms_ease-out]">
            <div className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:gap-12">
              {/* Card 1: Design Product */}
              <div id="design" className="flex flex-col items-center">
                <h2 className={`mb-5 font-display text-2xl font-normal tracking-tight sm:text-3xl ${darkTheme ? 'text-white' : 'text-[#0D1E17]'}`}>
                  Design Product
                </h2>
                <button
                  type="button"
                  onClick={() => navigateToCategory('design')}
                  className={`group w-full rounded-[32px] border p-4 sm:p-5 text-left transition-all duration-300 ease-out cursor-pointer
                    active:scale-[0.98] md:hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22C55E]
                    ${
                      darkTheme
                        ? 'border-white/25 bg-white/[0.03] hover:border-[#22C55E] hover:bg-white/[0.06] hover:shadow-[0_24px_60px_rgba(34,197,94,0.22)]'
                        : 'border-emerald-900/20 bg-white shadow-sm hover:border-[#16A34A] hover:shadow-xl'
                    }`}
                >
                  <div className="relative aspect-[4/4.2] w-full overflow-hidden rounded-[22px] bg-[#0B231B]">
                    <img
                      src={designCoverUrl}
                      alt="Design Product - Engraving, Awards, Print & Branding"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent"
                    />
                    <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-3 p-5">
                      <div>
                        <p className="text-xs font-medium text-emerald-300">
                          {designItems.length} {lang === 'rw' ? 'Serivisi' : 'Services Available'}
                        </p>
                        <p className="mt-0.5 font-display text-lg font-semibold text-white">
                          {lang === 'rw' ? 'Ibyapa, Logo, Ibihembo & Sticker' : 'Engraving, Branding & Large Print'}
                        </p>
                      </div>
                      <span className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-[#22C55E] px-4 text-xs font-bold text-[#041812] transition-transform duration-300 group-hover:translate-x-1">
                        {lang === 'rw' ? 'Reba' : 'Explore'}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </div>
                </button>
              </div>

              {/* Card 2: Cinematography */}
              <div id="cinema" className="flex flex-col items-center">
                <h2 className={`mb-5 font-display text-2xl font-normal tracking-tight sm:text-3xl ${darkTheme ? 'text-white' : 'text-[#0D1E17]'}`}>
                  Cinematography
                </h2>
                <button
                  type="button"
                  onClick={() => navigateToCategory('studio')}
                  className={`group w-full rounded-[32px] border p-4 sm:p-5 text-left transition-all duration-300 ease-out cursor-pointer
                    active:scale-[0.98] md:hover:scale-[1.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#22C55E]
                    ${
                      darkTheme
                        ? 'border-white/25 bg-white/[0.03] hover:border-[#22C55E] hover:bg-white/[0.06] hover:shadow-[0_24px_60px_rgba(34,197,94,0.22)]'
                        : 'border-emerald-900/20 bg-white shadow-sm hover:border-[#16A34A] hover:shadow-xl'
                    }`}
                >
                  <div className="relative aspect-[4/4.2] w-full overflow-hidden rounded-[22px] bg-[#0B231B]">
                    <img
                      src={cinemaCoverUrl}
                      alt="Cinematography - Studio Camera Rig, Film & Event Photography"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-105"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/15 to-transparent"
                    />
                    <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-3 p-5">
                      <div>
                        <p className="text-xs font-medium text-emerald-300">
                          {cinemaItems.length} {lang === 'rw' ? 'Serivisi' : 'Services Available'}
                        </p>
                        <p className="mt-0.5 font-display text-lg font-semibold text-white">
                          {lang === 'rw' ? 'Studio Portraits, Ubukwe & Commercial 4K' : 'Studio Portraits, Events & 4K Film'}
                        </p>
                      </div>
                      <span className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-[#22C55E] px-4 text-xs font-bold text-[#041812] transition-transform duration-300 group-hover:translate-x-1">
                        {lang === 'rw' ? 'Reba' : 'Explore'}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </div>
                </button>
              </div>
            </div>

            <OrgChartSection orgChart={websiteCfg.org_chart} lang={lang} darkSurface={darkTheme} />
          </div>
        )}

        {/* DYNAMIC SECTIONS CMS RENDERER */}
        {activeView === 'overview' &&
          (websiteCfg.dynamic_sections || [])
            .filter((sec) => sec.is_visible)
            .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
            .map((sec) => {
              const title = lang === 'rw' ? sec.title_rw || sec.title_en : sec.title_en;
              const subtitle = lang === 'rw' ? sec.subtitle_rw || sec.subtitle_en : sec.subtitle_en;
              const body = lang === 'rw' ? sec.body_rw || sec.body_en : sec.body_en;
              const ctaLabel = lang === 'rw' ? sec.cta_label_rw || sec.cta_label_en : sec.cta_label_en;
              const spacingCls =
                sec.style?.spacing === 'compact'
                  ? 'mt-8 py-6'
                  : sec.style?.spacing === 'spacious'
                  ? 'mt-16 py-12'
                  : 'mt-12 py-8';
              const themeCls =
                sec.style?.theme === 'forest'
                  ? 'border-[#22C55E]/30 bg-gradient-to-br from-[#07291E] to-[#041A13] text-white'
                  : sec.style?.theme === 'dark'
                  ? 'border-white/15 bg-[#09110E] text-white'
                  : sec.style?.theme === 'cream'
                  ? 'border-amber-900/15 bg-[#FAF6EE] text-[#111315]'
                  : sec.style?.theme === 'light'
                  ? 'border-emerald-900/15 bg-white text-[#0D1E17]'
                  : darkTheme
                  ? 'border-white/15 bg-white/[0.02] text-white'
                  : 'border-emerald-900/15 bg-white text-[#0D1E17]';
              const isLightBox = sec.style?.theme === 'light' || sec.style?.theme === 'cream' || (!darkTheme && !sec.style?.theme);

              if (sec.type === 'org_chart') {
                return (
                  <div key={sec.id} className="mt-8">
                    <OrgChartSection orgChart={websiteCfg.org_chart} lang={lang} darkSurface={darkTheme} />
                  </div>
                );
              }

              return (
                <section key={sec.id} className={`rounded-2xl border px-6 sm:px-8 ${spacingCls} ${themeCls}`}>
                  <div className={sec.style?.align === 'center' ? 'text-center max-w-3xl mx-auto' : ''}>
                    {title && <h2 className="font-display text-2xl font-semibold">{title}</h2>}
                    {subtitle && (
                      <p className={`mt-1.5 text-sm font-medium ${isLightBox ? 'text-emerald-700' : 'text-[#22C55E]'}`}>
                        {subtitle}
                      </p>
                    )}
                    {body && (
                      <p className={`mt-3 whitespace-pre-wrap text-sm leading-relaxed ${isLightBox ? 'text-stone-700' : 'text-stone-300'}`}>
                        {body}
                      </p>
                    )}
                  </div>

                  {sec.image_url && (
                    <div
                      className={`mt-6 flex flex-col gap-6 md:items-center ${
                        sec.type === 'image_text' ? 'md:flex-row' : ''
                      } ${sec.style?.imagePosition === 'left' && sec.type === 'image_text' ? 'md:flex-row-reverse' : ''}`}
                    >
                      <img
                        src={sec.image_url}
                        alt={title || 'Studio highlight'}
                        referrerPolicy="no-referrer"
                        className={`rounded-xl object-cover ${
                          sec.type === 'full_width_image' ? 'w-full max-h-96' : 'w-full md:w-1/2 max-h-72'
                        }`}
                      />
                    </div>
                  )}

                  {sec.gallery_urls && sec.gallery_urls.length > 0 && (
                    <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
                      {sec.gallery_urls.map((gUrl, gi) => (
                        <img
                          key={gi}
                          src={gUrl}
                          alt={`${title || 'Gallery'} ${gi + 1}`}
                          referrerPolicy="no-referrer"
                          className="h-48 w-full rounded-xl object-cover"
                        />
                      ))}
                    </div>
                  )}

                  {sec.items && sec.items.length > 0 && (
                    <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
                      {sec.items.map((it, ii) => (
                        <div
                          key={ii}
                          className={`rounded-xl border p-4 ${
                            isLightBox ? 'border-emerald-900/10 bg-emerald-50/40' : 'border-white/10 bg-black/20'
                          }`}
                        >
                          {it.tag && (
                            <span className="inline-block rounded-full bg-[#22C55E]/20 px-2.5 py-0.5 text-[10px] font-bold uppercase text-[#22C55E]">
                              {it.tag}
                            </span>
                          )}
                          <h3 className="mt-1.5 font-display text-sm font-semibold">
                            {lang === 'rw' ? it.title_rw || it.title_en : it.title_en}
                          </h3>
                          <p className={`mt-1 text-xs leading-relaxed ${isLightBox ? 'text-stone-600' : 'text-stone-300'}`}>
                            {lang === 'rw' ? it.desc_rw || it.desc_en : it.desc_en}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}

                  {ctaLabel && sec.cta_target && (
                    <div className={`mt-6 ${sec.style?.align === 'center' ? 'text-center' : ''}`}>
                      <button
                        type="button"
                        onClick={() => handleFooterNavClick(sec.cta_target || '#top')}
                        className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-[#22C55E] px-5 py-2 text-xs font-bold text-[#041812] hover:bg-[#34D399] cursor-pointer"
                      >
                        {ctaLabel}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </section>
              );
            })}

        {/* CATEGORY DETAIL VIEW */}
        {activeView !== 'overview' && (
          <div className="animate-[fadeIn_240ms_ease-out] space-y-6">
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/15 pb-5">
              <div>
                <p className="text-xs font-semibold uppercase tracking-widest text-[#22C55E]">
                  {activeView === 'design' ? 'Design Product Catalog' : 'Cinematography & Photography Catalog'}
                </p>
                <h2 className={`mt-1 font-display text-2xl font-semibold sm:text-3xl ${darkTheme ? 'text-white' : 'text-[#0D1E17]'}`}>
                  {activeView === 'design'
                    ? lang === 'rw'
                      ? 'Ibicuruzwa by’Igishushanyo & Icapwa'
                      : 'Design Product & Large-Format Craft'
                    : lang === 'rw'
                    ? 'Sinema, Studio & Amafoto'
                    : 'Cinematography & Studio Production'}
                </h2>
                <p className={`mt-1.5 max-w-2xl text-sm ${darkTheme ? 'text-stone-300' : 'text-stone-600'}`}>
                  {t.catalogSubtitle}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {activeItems.map((item) => {
                const title = lang === 'rw' ? item.title_rw : item.title_en;
                const category = lang === 'rw' ? item.category_rw : item.category_en;
                const description = lang === 'rw' ? item.description_rw : item.description_en;
                const turnaround = lang === 'rw' ? item.turnaround_rw : item.turnaround_en;

                return (
                  <article
                    key={item.id}
                    onClick={() => setSelectedItem(item)}
                    className={`group flex flex-col overflow-hidden rounded-2xl border transition-all duration-300 cursor-pointer
                      active:scale-[0.99] md:hover:-translate-y-1 ${
                        darkTheme
                          ? 'border-white/15 bg-[#072219]/85 hover:border-[#22C55E]/70 hover:shadow-[0_16px_40px_rgba(34,197,94,0.16)]'
                          : 'border-emerald-900/15 bg-white shadow-sm hover:border-[#16A34A] hover:shadow-lg'
                      }`}
                  >
                    <div className="aspect-[4/3] w-full overflow-hidden bg-emerald-950/30">
                      {brokenImages[item.id] ? (
                        <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center text-stone-400">
                          <Layers className="h-8 w-8 mb-2" />
                          <span className="text-xs font-medium">{title}</span>
                        </div>
                      ) : (
                        <img
                          src={item.image_url}
                          alt={title}
                          referrerPolicy="no-referrer"
                          onError={() => setBrokenImages((prev) => ({ ...prev, [item.id]: true }))}
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      )}
                    </div>

                    <div className="flex flex-1 flex-col justify-between p-5">
                      <div>
                        <div className={`flex items-center gap-2 text-xs ${darkTheme ? 'text-emerald-200/75' : 'text-stone-500'}`}>
                          <span>{category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{turnaround}</span>
                        </div>
                        <h3 className={`mt-2 font-display text-lg font-semibold ${darkTheme ? 'text-white' : 'text-[#0D1E17]'}`}>
                          {title}
                        </h3>
                        <p className={`mt-2 text-sm leading-relaxed line-clamp-2 ${darkTheme ? 'text-stone-300' : 'text-stone-600'}`}>
                          {description}
                        </p>
                      </div>

                      <div className={`mt-5 flex items-center justify-between border-t pt-4 ${darkTheme ? 'border-white/10' : 'border-stone-100'}`}>
                        <span className={`text-xs ${darkTheme ? 'text-stone-400' : 'text-stone-500'}`}>{t.quoteNote}</span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOrderClick(item);
                          }}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full bg-[#22C55E] px-3.5 py-1.5 text-xs font-bold text-[#041812] hover:bg-[#34D399] cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {t.orderBookCta}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}

        {/* How Ordering Works */}
        <section className={`mt-14 border-t pt-12 ${darkTheme ? 'border-white/15' : 'border-emerald-900/15'}`}>
          <h2 className={`font-display text-xl font-semibold ${darkTheme ? 'text-white' : 'text-[#0D1E17]'}`}>
            {t.processTitle}
          </h2>
          <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-3">
            <div className={`rounded-2xl border p-5 ${darkTheme ? 'border-white/10 bg-white/[0.02]' : 'border-emerald-900/10 bg-white'}`}>
              <h3 className="font-display text-base font-semibold text-[#22C55E]">{t.process1Title}</h3>
              <p className={`mt-2 text-sm leading-relaxed ${darkTheme ? 'text-stone-300' : 'text-stone-600'}`}>
                {t.process1Body}
              </p>
            </div>
            <div className={`rounded-2xl border p-5 ${darkTheme ? 'border-white/10 bg-white/[0.02]' : 'border-emerald-900/10 bg-white'}`}>
              <h3 className="font-display text-base font-semibold text-[#22C55E]">{t.process2Title}</h3>
              <p className={`mt-2 text-sm leading-relaxed ${darkTheme ? 'text-stone-300' : 'text-stone-600'}`}>
                {t.process2Body}
              </p>
            </div>
            <div className={`rounded-2xl border p-5 ${darkTheme ? 'border-white/10 bg-white/[0.02]' : 'border-emerald-900/10 bg-white'}`}>
              <h3 className="font-display text-base font-semibold text-[#22C55E]">{t.process3Title}</h3>
              <p className={`mt-2 text-sm leading-relaxed ${darkTheme ? 'text-stone-300' : 'text-stone-600'}`}>
                {t.process3Body}
              </p>
            </div>
          </div>
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className={`rounded-xl border px-4 py-3 text-xs ${darkTheme ? 'border-white/10 bg-white/[0.03] text-stone-300' : 'border-emerald-900/10 bg-white text-stone-700'}`}>
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#22C55E]">MTN MoMo Pay</span>
              <span className="mt-1 block font-mono text-sm font-semibold tabular-nums">{company?.momo_pay_code || '*182*8*1*408219#'}</span>
            </div>
            <div className={`rounded-xl border px-4 py-3 text-xs ${darkTheme ? 'border-white/10 bg-white/[0.03] text-stone-300' : 'border-emerald-900/10 bg-white text-stone-700'}`}>
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#22C55E]">Airtel Money</span>
              <span className="mt-1 block font-mono text-sm font-semibold tabular-nums">{company?.airtel_pay_code || '*182*8*2*408219#'}</span>
            </div>
            <div className={`rounded-xl border px-4 py-3 text-xs ${darkTheme ? 'border-white/10 bg-white/[0.03] text-stone-300' : 'border-emerald-900/10 bg-white text-stone-700'}`}>
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-[#22C55E]">
                {lang === 'rw' ? 'Kuvana Dosiye Kuri Murandasi' : '3-Month Download Links'}
              </span>
              <span className="mt-1 block text-xs font-medium">
                {lang === 'rw' ? 'Dosiye za nyuma zimara amezi 3 zikora.' : 'Final deliveries stay downloadable for 3 months.'}
              </span>
            </div>
          </div>
        </section>

        {/* Direct Inquiry Banner */}
        <section
          className={`mt-12 rounded-2xl border p-6 sm:p-8 flex flex-wrap items-center justify-between gap-4 ${
            darkTheme
              ? 'border-[#22C55E]/30 bg-gradient-to-r from-[#07291E] to-[#041A13]'
              : 'border-emerald-900/15 bg-white shadow-sm'
          }`}
        >
          <div>
            <h3 className={`font-display text-lg font-semibold ${darkTheme ? 'text-white' : 'text-[#0D1E17]'}`}>
              {lang === 'rw'
                ? 'Ufite igitekerezo kihariye cyangwa ikibazo?'
                : 'Need a custom quote or have questions before ordering?'}
            </h3>
            <p className={`mt-1 text-sm ${darkTheme ? 'text-stone-300' : 'text-stone-600'}`}>
              {lang === 'rw'
                ? 'Tangira ikiganiro ako kanya na reception utiriwe uhitamo igicuruzwa mbere.'
                : 'Start a direct conversation with our reception team right now — no product selection required.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onDirectContact}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#22C55E] px-5 py-2.5 text-sm font-bold text-[#041812] hover:bg-[#34D399] transition-colors cursor-pointer shrink-0"
          >
            <MessageSquare className="h-4 w-4" />
            {lang === 'rw' ? 'Vugana n’Itsinda Ryacu' : 'Chat with Our Team'}
          </button>
        </section>
      </main>

      {/* CONFIGURABLE MULTI-COLUMN FOOTER */}
      <footer className={`relative z-10 border-t ${darkTheme ? 'border-white/15 bg-[#03120D]' : 'border-emerald-900/15 bg-white'}`}>
        <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
          <div className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-4">
            {/* Col 1: Brand, Description, Vision & Mission */}
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <CompanyLogo className="h-11 w-auto" darkBackground={darkTheme} />
                <p className="font-display text-sm font-bold text-[#22C55E]">{brandName}</p>
              </div>
              <p className={`text-xs leading-relaxed ${darkTheme ? 'text-stone-300' : 'text-stone-600'}`}>
                {footerDesc}
              </p>
              {footerVision && (
                <div className={`text-xs ${darkTheme ? 'text-stone-400' : 'text-stone-600'}`}>
                  <span className="font-semibold text-[#22C55E]">{lang === 'rw' ? 'Icyerekezo:' : 'Vision:'}</span>{' '}
                  {footerVision}
                </div>
              )}
              {footerMission && (
                <div className={`text-xs ${darkTheme ? 'text-stone-400' : 'text-stone-600'}`}>
                  <span className="font-semibold text-[#22C55E]">{lang === 'rw' ? 'Inshingano:' : 'Mission:'}</span>{' '}
                  {footerMission}
                </div>
              )}
            </div>

            {/* Col 2: Services & Quick Links */}
            {(websiteCfg.show_catalog_services !== false || (websiteCfg.show_quick_links !== false && quickLinks.length > 0)) && (
              <div className="space-y-3">
                <h4 className={`font-display text-xs font-bold uppercase tracking-wider ${darkTheme ? 'text-white' : 'text-[#0D1E17]'}`}>
                  {lang === 'rw' ? 'Serivisi & Aho Waca' : 'Services & Navigation'}
                </h4>
                <ul className="space-y-2 text-xs">
                  {websiteCfg.show_catalog_services !== false && (
                    <>
                      <li>
                        <button
                          type="button"
                          onClick={() => navigateToCategory('design')}
                          className="text-left text-[#22C55E] hover:underline cursor-pointer"
                        >
                          Design Product ({designItems.length})
                        </button>
                      </li>
                      <li>
                        <button
                          type="button"
                          onClick={() => navigateToCategory('studio')}
                          className="text-left text-[#22C55E] hover:underline cursor-pointer"
                        >
                          Cinematography & Photography ({cinemaItems.length})
                        </button>
                      </li>
                      <li>
                        <button
                          type="button"
                          onClick={onDirectContact}
                          className={`text-left hover:underline cursor-pointer ${darkTheme ? 'text-stone-300 hover:text-white' : 'text-stone-700'}`}
                        >
                          {lang === 'rw' ? 'Twandikire kuri Reception' : 'Direct Reception Chat'}
                        </button>
                      </li>
                    </>
                  )}
                  {websiteCfg.show_quick_links !== false &&
                    quickLinks.map((lnk) => (
                      <li key={lnk.id}>
                        <button
                          type="button"
                          onClick={() => handleFooterNavClick(lnk.target)}
                          className={`text-left hover:underline cursor-pointer ${darkTheme ? 'text-stone-300 hover:text-white' : 'text-stone-700'}`}
                        >
                          {lang === 'rw' ? lnk.label_rw || lnk.label_en : lnk.label_en}
                        </button>
                      </li>
                    ))}
                </ul>
              </div>
            )}

            {/* Col 3: Contact & Opening Hours */}
            <div className="space-y-3">
              <h4 className={`font-display text-xs font-bold uppercase tracking-wider ${darkTheme ? 'text-white' : 'text-[#0D1E17]'}`}>
                {lang === 'rw' ? 'Aho Dushobora Kuboneka' : 'Contact & Hours'}
              </h4>
              <div className="space-y-2 text-xs">
                {contactAddress && (
                  <p className={`flex items-start gap-2 ${darkTheme ? 'text-stone-300' : 'text-stone-600'}`}>
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-[#22C55E] mt-0.5" />
                    <span>
                      {contactAddress}
                      {mapsHref && (
                        <>
                          {' '}
                          <a
                            href={mapsHref}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 text-[#22C55E] hover:underline"
                          >
                            Map <ExternalLink className="h-3 w-3" />
                          </a>
                        </>
                      )}
                    </span>
                  </p>
                )}
                {contactPhone && (
                  <a
                    href={`tel:${contactPhone.replace(/\s+/g, '')}`}
                    className={`flex items-center gap-2 hover:text-[#22C55E] ${darkTheme ? 'text-stone-300' : 'text-stone-700'}`}
                  >
                    <Phone className="h-3.5 w-3.5 text-[#22C55E]" />
                    <span className="font-mono">{contactPhone}</span>
                  </a>
                )}
                {whatsappHref && (
                  <a
                    href={whatsappHref}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 rounded-full border border-[#22C55E]/40 bg-[#22C55E]/10 px-3 py-1 text-[11px] font-semibold text-[#22C55E] hover:bg-[#22C55E]/20"
                  >
                    <MessageSquare className="h-3 w-3" />
                    WhatsApp: {contactWhatsapp}
                  </a>
                )}
                {contactEmail && (
                  <a
                    href={`mailto:${contactEmail}`}
                    className={`flex items-center gap-2 hover:text-[#22C55E] ${darkTheme ? 'text-stone-300' : 'text-stone-700'}`}
                  >
                    <Mail className="h-3.5 w-3.5 text-[#22C55E]" />
                    <span>{contactEmail}</span>
                  </a>
                )}
                {(workingDays || openingHours) && (
                  <p className={`flex items-start gap-2 ${darkTheme ? 'text-stone-400' : 'text-stone-600'}`}>
                    <Clock className="h-3.5 w-3.5 shrink-0 text-[#22C55E] mt-0.5" />
                    <span>
                      {workingDays}
                      {workingDays && openingHours ? ' · ' : ''}
                      {openingHours}
                    </span>
                  </p>
                )}
              </div>
            </div>

            {/* Col 4: Social Links & Legal */}
            <div className="space-y-3">
              <h4 className={`font-display text-xs font-bold uppercase tracking-wider ${darkTheme ? 'text-white' : 'text-[#0D1E17]'}`}>
                {lang === 'rw' ? 'Imbuga Nkoranyambaga & Amategeko' : 'Connect & Policies'}
              </h4>
              {socialLinks.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {socialLinks.map((soc) => {
                    const href = sanitizeExternalHref(soc.url);
                    if (!href) return null;
                    return (
                      <a
                        key={soc.id}
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        className={`inline-flex items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-medium transition-colors ${
                          darkTheme
                            ? 'border-white/15 bg-white/5 text-stone-200 hover:border-[#22C55E] hover:text-[#22C55E]'
                            : 'border-emerald-900/15 bg-emerald-50 text-emerald-900 hover:border-[#16A34A]'
                        }`}
                      >
                        {soc.label || soc.platform}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    );
                  })}
                </div>
              ) : (
                <p className={`text-xs ${darkTheme ? 'text-stone-400' : 'text-stone-500'}`}>
                  {lang === 'rw'
                    ? 'Injira kuri porutari yacu kugira ngo udukurikire cyangwa udusabe serivisi.'
                    : 'Sign in to track your studio orders and creative briefs in real time.'}
                </p>
              )}

              <div className="flex flex-wrap gap-3 pt-1 text-xs">
                {(websiteCfg.legal_privacy_en || websiteCfg.legal_privacy_rw) && (
                  <button
                    type="button"
                    onClick={() => setLegalModal('privacy')}
                    className={`underline underline-offset-4 cursor-pointer ${darkTheme ? 'text-stone-400 hover:text-white' : 'text-stone-600 hover:text-black'}`}
                  >
                    {lang === 'rw' ? 'Politiki y’Ibanga' : 'Privacy Policy'}
                  </button>
                )}
                {(websiteCfg.legal_terms_en || websiteCfg.legal_terms_rw) && (
                  <button
                    type="button"
                    onClick={() => setLegalModal('terms')}
                    className={`underline underline-offset-4 cursor-pointer ${darkTheme ? 'text-stone-400 hover:text-white' : 'text-stone-600 hover:text-black'}`}
                  >
                    {lang === 'rw' ? 'Amategeko & Amabwiriza' : 'Terms of Service'}
                  </button>
                )}
              </div>
            </div>
          </div>

          <div
            className={`mt-8 flex flex-wrap items-center justify-between gap-4 border-t pt-5 text-xs ${
              darkTheme ? 'border-white/10 text-stone-400' : 'border-emerald-900/10 text-stone-600'
            }`}
          >
            <span>{copyrightLine}</span>
            <span className="font-mono text-[11px]">{locationLabel}</span>
          </div>
        </div>
      </footer>

      {/* EXPANDED PROMOTION DETAIL MODAL */}
      {expandedPromo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setExpandedPromo(null)}
        >
          <div
            className={`w-full max-w-2xl overflow-hidden rounded-2xl border shadow-2xl ${
              darkTheme ? 'border-white/20 bg-[#072219] text-white' : 'border-stone-200 bg-white text-[#0D1E17]'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative aspect-[16/9] w-full bg-black/40">
              <img
                src={expandedPromo.banner_image_url}
                alt={lang === 'rw' ? expandedPromo.headline_rw : expandedPromo.headline_en}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <span
                style={{ backgroundColor: expandedPromo.style_config?.accentColor || '#F97316' }}
                className="absolute bottom-4 left-5 rounded-full px-3.5 py-1 text-xs font-extrabold text-white shadow-lg"
              >
                {expandedPromo.highlight_text}
              </span>
              <button
                type="button"
                onClick={() => setExpandedPromo(null)}
                aria-label="Close promotion details"
                className="absolute top-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-widest text-[#22C55E]">
                  {lang === 'rw' ? expandedPromo.eyebrow_rw : expandedPromo.eyebrow_en}
                </p>
                <h3 className="mt-1 font-display text-2xl font-bold">
                  {lang === 'rw' ? expandedPromo.headline_rw : expandedPromo.headline_en}
                </h3>
              </div>

              <p className={`text-sm font-medium ${darkTheme ? 'text-emerald-200' : 'text-emerald-900'}`}>
                {lang === 'rw' ? expandedPromo.announcement_rw : expandedPromo.announcement_en}
              </p>

              {(expandedPromo.full_description_en || expandedPromo.full_description_rw) && (
                <p className={`text-sm leading-relaxed ${darkTheme ? 'text-stone-300' : 'text-stone-600'}`}>
                  {lang === 'rw'
                    ? expandedPromo.full_description_rw || expandedPromo.full_description_en
                    : expandedPromo.full_description_en || expandedPromo.full_description_rw}
                </p>
              )}

              {(expandedPromo.starts_at || expandedPromo.expires_at) && (
                <p className="font-mono text-xs text-stone-400">
                  {expandedPromo.starts_at ? `From: ${new Date(expandedPromo.starts_at).toLocaleDateString()} ` : ''}
                  {expandedPromo.expires_at ? `· Valid until: ${new Date(expandedPromo.expires_at).toLocaleDateString()}` : ''}
                </p>
              )}

              <div className={`flex flex-wrap items-center justify-between gap-3 border-t pt-4 ${darkTheme ? 'border-white/10' : 'border-stone-200'}`}>
                <button
                  type="button"
                  onClick={() => handlePromoCtaAction(expandedPromo, false)}
                  className={`rounded-full border px-4 py-2 text-xs font-semibold cursor-pointer ${
                    darkTheme ? 'border-white/20 text-white hover:bg-white/10' : 'border-emerald-900/20 text-[#0D1E17] hover:bg-emerald-50'
                  }`}
                >
                  {expandedPromo.target_department === 'design'
                    ? lang === 'rw'
                      ? 'Reba Ibishushanyo'
                      : 'Explore Design Services'
                    : lang === 'rw'
                    ? 'Reba Serivisi za Studio'
                    : 'Explore Cinematography'}
                </button>
                <button
                  type="button"
                  onClick={() => handlePromoCtaAction(expandedPromo, true)}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#22C55E] px-5 py-2 text-xs font-bold text-[#041812] hover:bg-[#34D399] cursor-pointer"
                >
                  {lang === 'rw' ? expandedPromo.cta_label_rw || 'FATA GAHUNDA' : expandedPromo.cta_label_en || 'BOOK NOW'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PRODUCT / SERVICE DETAIL MODAL */}
      {selectedItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setSelectedItem(null)}
        >
          <div
            className={`w-full max-w-2xl overflow-hidden rounded-2xl border shadow-2xl ${
              darkTheme ? 'border-white/20 bg-[#072219] text-white' : 'border-stone-200 bg-white text-[#0D1E17]'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative aspect-[16/9] w-full bg-black/40">
              <img
                src={selectedItem.image_url}
                alt={lang === 'rw' ? selectedItem.title_rw : selectedItem.title_en}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
              <button
                type="button"
                onClick={() => setSelectedItem(null)}
                aria-label="Close"
                className="absolute top-3 right-3 flex h-10 w-10 items-center justify-center rounded-full bg-black/70 text-white hover:bg-black cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6">
              <div className={`flex items-center gap-2 text-xs ${darkTheme ? 'text-emerald-300' : 'text-stone-500'}`}>
                <span>{lang === 'rw' ? selectedItem.category_rw : selectedItem.category_en}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {lang === 'rw' ? selectedItem.turnaround_rw : selectedItem.turnaround_en}
                </span>
              </div>
              <h3 className="mt-2 font-display text-2xl font-semibold">
                {lang === 'rw' ? selectedItem.title_rw : selectedItem.title_en}
              </h3>
              <p className={`mt-3 text-sm leading-relaxed ${darkTheme ? 'text-stone-300' : 'text-stone-600'}`}>
                {lang === 'rw' ? selectedItem.description_rw : selectedItem.description_en}
              </p>
              <p className={`mt-3 text-xs font-medium ${darkTheme ? 'text-emerald-200/80' : 'text-stone-500'}`}>
                {lang === 'rw' ? selectedItem.specs_rw : selectedItem.specs_en}
              </p>

              <div className={`mt-6 flex flex-wrap items-center justify-between gap-4 border-t pt-5 ${darkTheme ? 'border-white/10' : 'border-stone-100'}`}>
                <span className={`text-xs font-medium ${darkTheme ? 'text-stone-300' : 'text-stone-600'}`}>{t.quoteNote}</span>
                <button
                  type="button"
                  onClick={() => handleOrderClick(selectedItem)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#22C55E] px-5 py-2.5 text-sm font-bold text-[#041812] hover:bg-[#34D399] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  {t.orderBookCta}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* LEGAL PRIVACY / TERMS MODAL */}
      {legalModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setLegalModal(null)}
        >
          <div
            className={`w-full max-w-xl rounded-2xl border p-6 shadow-2xl ${
              darkTheme ? 'border-white/20 bg-[#072219] text-white' : 'border-stone-200 bg-white text-[#0D1E17]'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="font-display text-lg font-bold">
                {legalModal === 'privacy'
                  ? lang === 'rw'
                    ? 'Politiki y’Ibanga'
                    : 'Privacy Policy'
                  : lang === 'rw'
                  ? 'Amategeko & Amabwiriza'
                  : 'Terms of Service'}
              </h3>
              <button
                type="button"
                onClick={() => setLegalModal(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className={`mt-4 whitespace-pre-wrap text-sm leading-relaxed ${darkTheme ? 'text-stone-300' : 'text-stone-600'}`}>
              {legalModal === 'privacy'
                ? lang === 'rw'
                  ? websiteCfg.legal_privacy_rw || websiteCfg.legal_privacy_en
                  : websiteCfg.legal_privacy_en || websiteCfg.legal_privacy_rw
                : lang === 'rw'
                ? websiteCfg.legal_terms_rw || websiteCfg.legal_terms_en
                : websiteCfg.legal_terms_en || websiteCfg.legal_terms_rw}
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
