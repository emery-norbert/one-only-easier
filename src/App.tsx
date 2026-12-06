import { useCallback, useEffect, useState } from 'react';
import { AgentWorkspace } from './components/AgentWorkspace';
import { AuthModal } from './components/AuthModal';
import { ClientWorkspace } from './components/ClientWorkspace';
import { ManagerWorkspace } from './components/ManagerWorkspace';
import { PublicStorefront } from './components/PublicStorefront';
import { ReceptionWorkspace } from './components/ReceptionWorkspace';
import { WorkerWorkspace } from './components/WorkerWorkspace';
import { apiRequest, setAuthToken } from './lib/api';
import { realtimeClient } from './lib/ws';
import type { CatalogItem, CompanyInfo, Language, PromotionItem, UserProfile } from './types';

const VIEW_SESSION_KEY = 'oneandonly_active_view';

export default function App() {
  const [company, setCompany] = useState<CompanyInfo | null>(null);
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [promotions, setPromotions] = useState<PromotionItem[]>([]);
  const [lang, setLang] = useState<Language>('en');
  const [user, setUser] = useState<UserProfile | null>(null);
  const [view, setView] = useState<'storefront' | 'workspace'>(() => {
    try {
      const saved = sessionStorage.getItem(VIEW_SESSION_KEY);
      return saved === 'workspace' ? 'workspace' : 'storefront';
    } catch {
      return 'storefront';
    }
  });
  const [authModal, setAuthModal] = useState<{ open: boolean; mode: 'client' | 'staff' | 'admin' }>({
    open: false,
    mode: 'client',
  });
  const [pendingItem, setPendingItem] = useState<CatalogItem | null>(null);
  const [pendingDirectContact, setPendingDirectContact] = useState(false);
  const [activeClientChatId, setActiveClientChatId] = useState<string | null>(null);

  const persistView = useCallback((nextView: 'storefront' | 'workspace') => {
    setView(nextView);
    try {
      sessionStorage.setItem(VIEW_SESSION_KEY, nextView);
    } catch {
      // ignore storage errors
    }
  }, []);

  const loadStorefront = useCallback(async () => {
    try {
      const res = await apiRequest<{ company: CompanyInfo; catalog: CatalogItem[]; promotions: PromotionItem[] }>(
        '/api/public/storefront'
      );
      setCompany(res.company);
      setCatalog(res.catalog);
      setPromotions(res.promotions || []);
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    loadStorefront();
    apiRequest('/api/public/visit', {
      method: 'POST',
      body: JSON.stringify({ path: window.location.pathname }),
    }).catch(() => {});

    // Auto-restore persistent HttpOnly session cookie on page reload
    apiRequest<{ user: UserProfile; company: CompanyInfo }>('/api/auth/me')
      .then((me) => {
        if (me?.user) {
          setUser(me.user);
          if (me.company) setCompany(me.company);
          if (me.user.preferred_language) {
            setLang(me.user.preferred_language);
          }
          realtimeClient.connect(null);
        }
      })
      .catch(() => {
        // No active session cookie — stay on Public Storefront
      });
  }, [loadStorefront]);

  const openOrderChat = async (item: CatalogItem, targetLang: Language) => {
    const res = await apiRequest<{ chat: { id: string } }>('/api/chats/order', {
      method: 'POST',
      body: JSON.stringify({ itemId: item.id, lang: targetLang }),
    });
    setActiveClientChatId(res.chat.id);
    persistView('workspace');
  };

  const openDirectChat = async (targetLang: Language) => {
    const res = await apiRequest<{ chat: { id: string } }>('/api/chats/direct', {
      method: 'POST',
      body: JSON.stringify({ lang: targetLang }),
    });
    setActiveClientChatId(res.chat.id);
    persistView('workspace');
  };

  const handleAuthenticated = async (authedUser: UserProfile, token: string) => {
    let resolvedUser = authedUser;
    setUser(authedUser);
    setAuthToken(token);
    realtimeClient.connect(token);
    setAuthModal({ open: false, mode: 'client' });

    try {
      const me = await apiRequest<{ user: UserProfile; company: CompanyInfo }>('/api/auth/me');
      resolvedUser = me.user;
      setUser(me.user);
      setCompany(me.company);
      if (me.user.preferred_language) {
        setLang(me.user.preferred_language);
      }
    } catch {
      // keep authenticated user state
    }

    const effectiveLang = resolvedUser.preferred_language || lang;

    if (pendingItem && resolvedUser.role === 'client') {
      const itemToOrder = pendingItem;
      setPendingItem(null);
      setPendingDirectContact(false);
      await openOrderChat(itemToOrder, effectiveLang);
      return;
    }

    if (pendingDirectContact && resolvedUser.role === 'client') {
      setPendingDirectContact(false);
      await openDirectChat(effectiveLang);
      return;
    }

    setPendingItem(null);
    setPendingDirectContact(false);
    persistView('workspace');
  };

  const handleLogout = async () => {
    await apiRequest('/api/auth/logout', { method: 'POST' }).catch(() => {});
    realtimeClient.disconnect();
    setAuthToken(null);
    setUser(null);
    setPendingItem(null);
    setPendingDirectContact(false);
    setActiveClientChatId(null);
    persistView('storefront');
    loadStorefront();
  };

  if (view === 'workspace' && user) {
    if (user.role === 'client') {
      return (
        <ClientWorkspace
          user={user}
          company={company}
          lang={lang}
          onChangeLang={setLang}
          onUserUpdated={(updatedUser) => {
            setUser(updatedUser);
            if (updatedUser.preferred_language) {
              setLang(updatedUser.preferred_language);
            }
          }}
          initialChatId={activeClientChatId}
          onBackToStorefront={() => {
            loadStorefront();
            persistView('storefront');
          }}
          onLogout={handleLogout}
        />
      );
    }
    if (user.role === 'worker') {
      return (
        <WorkerWorkspace
          user={user}
          company={company}
          onUserUpdated={setUser}
          onBackToStorefront={() => {
            loadStorefront();
            persistView('storefront');
          }}
          onLogout={handleLogout}
        />
      );
    }
    if (user.role === 'manager') {
      return (
        <ManagerWorkspace
          user={user}
          company={company}
          catalog={catalog}
          onUserUpdated={setUser}
          onCompanyUpdated={(updated) => {
            setCompany(updated);
            loadStorefront();
          }}
          onWebsiteUpdated={loadStorefront}
          onBackToStorefront={() => {
            loadStorefront();
            persistView('storefront');
          }}
          onLogout={handleLogout}
        />
      );
    }
    if (user.role === 'agent') {
      return (
        <AgentWorkspace
          user={user}
          company={company}
          catalog={catalog}
          promotions={promotions}
          lang={lang}
          onLangChange={setLang}
          onUserUpdated={setUser}
          onCompanyUpdated={(updated) => {
            setCompany(updated);
            loadStorefront();
          }}
          onStorefrontReload={loadStorefront}
          onNavigateHome={() => {
            loadStorefront();
            persistView('storefront');
          }}
          onLogout={handleLogout}
        />
      );
    }
    return (
      <ReceptionWorkspace
        user={user}
        company={company}
        catalog={catalog}
        onUserUpdated={setUser}
        onBackToStorefront={() => {
          loadStorefront();
          persistView('storefront');
        }}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <>
      <PublicStorefront
        company={company}
        catalog={catalog}
        promotions={promotions}
        lang={lang}
        onChangeLang={setLang}
        user={user}
        onOpenAuth={(mode, item) => {
          setPendingDirectContact(false);
          setPendingItem(item || null);
          setAuthModal({ open: true, mode });
        }}
        onOrderItem={(item) => {
          openOrderChat(item, lang).catch(() => {});
        }}
        onDirectContact={() => {
          if (!user) {
            setPendingItem(null);
            setPendingDirectContact(true);
            setAuthModal({ open: true, mode: 'client' });
            return;
          }
          if (user.role === 'client') {
            openDirectChat(lang).catch(() => {});
            return;
          }
          persistView('workspace');
        }}
        onOpenWorkspace={() => persistView('workspace')}
        onLogout={handleLogout}
      />

      {authModal.open && (
        <AuthModal
          initialMode={authModal.mode}
          lang={lang}
          onClose={() => {
            setPendingItem(null);
            setPendingDirectContact(false);
            setAuthModal({ open: false, mode: 'client' });
          }}
          onAuthenticated={handleAuthenticated}
        />
      )}
    </>
  );
}
