import React, { useEffect, useState } from 'react';
import { startAuthentication } from '@simplewebauthn/browser';
import { ArrowRight, Fingerprint, KeyRound, ShieldCheck, Unlock, UserPlus, X } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import { signInWithGooglePopup } from '../lib/firebase';
import type { Language, UserProfile } from '../types';
import { CompanyLogo } from './CompanyLogo';

interface AuthModalProps {
  initialMode: 'client' | 'staff' | 'admin';
  lang: Language;
  onClose: () => void;
  onAuthenticated: (user: UserProfile, token: string) => void;
}

interface AuthStatusResponse {
  companyName: string;
  managerClaimed: boolean;
  hasStaff: boolean;
  strictLoginOnly: boolean;
  requiresPasscodeEnv: boolean;
}

type TopPortal = 'client' | 'staff' | 'admin';
type StaffPortal = 'receptionist' | 'designer' | 'photographer' | 'agent';
type ActionTab = 'signin' | 'signup';
type AdminRecoveryMode = 'none' | 'backup_code';

export const AuthModal: React.FC<AuthModalProps> = ({
  initialMode,
  lang,
  onClose,
  onAuthenticated,
}) => {
  const [portal, setPortal] = useState<TopPortal>(initialMode);
  const [staffType, setStaffType] = useState<StaffPortal>('receptionist');
  const [actionTab, setActionTab] = useState<ActionTab>('signin');
  const [showTeamSetup, setShowTeamSetup] = useState(false);
  const [adminRecoveryMode, setAdminRecoveryMode] = useState<AdminRecoveryMode>('none');

  const [status, setStatus] = useState<AuthStatusResponse | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [recoveryNewPassword, setRecoveryNewPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [includeStarterTeam, setIncludeStarterTeam] = useState(true);
  const [teamPassword, setTeamPassword] = useState('');
  const [keepSignedIn, setKeepSignedIn] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    apiRequest<AuthStatusResponse>('/api/auth/status')
      .then((res) => setStatus(res))
      .catch(() => {});
  }, []);

  const resolvedTargetPortal: 'client' | StaffPortal | 'admin' =
    portal === 'client' ? 'client' : portal === 'staff' ? staffType : 'admin';

  const openLoginAllowed = !status?.strictLoginOnly;

  const handleQuickEnter = async (target: 'client' | StaffPortal | 'admin') => {
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/quick-access', {
        method: 'POST',
        body: JSON.stringify({ portal: target }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Quick access failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify({
          name,
          email,
          phone,
          password,
          portal: resolvedTargetPortal,
          keepSignedIn,
        }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign up failed.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email,
          password,
          expectedPortal: resolvedTargetPortal,
          keepSignedIn,
        }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      const idToken = await signInWithGooglePopup();
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasskeySignIn = async () => {
    setError(null);
    if (!window.PublicKeyCredential) {
      setError('Passkey sign-in is not supported in this browser or embedded iframe. Use Backup Code or Google recovery.');
      return;
    }
    setLoading(true);
    try {
      const { options, challengeId } = await apiRequest<{ options: Record<string, unknown>; challengeId: string }>(
        '/api/auth/passkey/login-options',
        {
          method: 'POST',
          body: JSON.stringify({
            email: email.trim() || undefined,
            expectedPortal: resolvedTargetPortal,
          }),
        }
      );
      const assertion = await startAuthentication({ optionsJSON: options as never });
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/passkey/login-verify', {
        method: 'POST',
        body: JSON.stringify({
          challengeId,
          response: assertion,
          expectedPortal: resolvedTargetPortal,
        }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Passkey authentication failed.';
      if (/NotAllowedError|SecurityError|iframe|cross-origin/i.test(msg)) {
        setError('Passkey prompt was cancelled or restricted in this iframe. Please use your Backup Recovery Code or Linked Google Account.');
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRecoveryCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/recovery-code-login', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim(),
          code: recoveryCode.trim(),
          newPassword: recoveryNewPassword.trim() || undefined,
        }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid backup recovery code.');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminGoogleRecovery = async () => {
    setError(null);
    setLoading(true);
    try {
      const idToken = await signInWithGooglePopup();
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/admin-google-recovery', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin Google recovery failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSetupManager = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/setup-manager', {
        method: 'POST',
        body: JSON.stringify({
          name,
          email,
          password,
          passcode: passcode || undefined,
          includeStarterTeam,
          teamPassword: teamPassword || password,
        }),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setLoading(false);
    }
  };

  const portalRoleLabel =
    resolvedTargetPortal === 'client'
      ? lang === 'rw'
        ? 'Umukiriya'
        : 'Client'
      : resolvedTargetPortal === 'receptionist'
      ? 'Receptionist'
      : resolvedTargetPortal === 'designer'
      ? 'Graphic Designer'
      : resolvedTargetPortal === 'photographer'
      ? 'Photographer'
      : resolvedTargetPortal === 'agent'
      ? 'Agent (Custom Role)'
      : 'Admin';

  const canSignUpCurrentPortal = portal === 'client' || openLoginAllowed;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm overflow-y-auto"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-stone-200 bg-white p-6 shadow-2xl my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <CompanyLogo className="h-10 w-10" />
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-[#0E5D2D] truncate">
                ONE AND ONLY DESIGNERS GROUP LTD
              </h2>
              <p className="text-[11px] text-stone-500">
                {lang === 'rw' ? 'Injira cyangwa Fungura Konti' : 'Sign In or Create Account'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* ONLY 3 Portals: 1. Client Login, 2. Staff Login, 3. Admin */}
        <div className="mt-4 grid grid-cols-3 gap-1 rounded-lg bg-stone-100 p-1">
          <button
            type="button"
            onClick={() => {
              setError(null);
              setShowTeamSetup(false);
              setPortal('client');
            }}
            className={`rounded-md py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              portal === 'client' ? 'bg-white text-[#111315] shadow-sm' : 'text-stone-600 hover:text-[#111315]'
            }`}
          >
            Client Login
          </button>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setShowTeamSetup(false);
              setPortal('staff');
            }}
            className={`rounded-md py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              portal === 'staff' ? 'bg-white text-[#111315] shadow-sm' : 'text-stone-600 hover:text-[#111315]'
            }`}
          >
            Staff Login
          </button>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setShowTeamSetup(false);
              setPortal('admin');
            }}
            className={`rounded-md py-2 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              portal === 'admin' ? 'bg-white text-[#111315] shadow-sm' : 'text-stone-600 hover:text-[#111315]'
            }`}
          >
            Admin
          </button>
        </div>

        {/* Staff Sub-Roles Selector (Receptionist, Graphic Designer, Photographer, Agent) */}
        {portal === 'staff' && (
          <div className="mt-3">
            <span className="block text-[11px] font-medium text-stone-600 mb-1">Select Staff Role</span>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 rounded-lg bg-stone-100 p-1">
              {(
                [
                  ['receptionist', 'Receptionist'],
                  ['designer', 'Graphic Designer'],
                  ['photographer', 'Photographer'],
                  ['agent', 'Agent'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStaffType(key);
                  }}
                  className={`rounded-md px-2 py-2 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    staffType === key
                      ? 'bg-[#0E5D2D] text-white shadow-sm'
                      : 'text-stone-600 hover:text-[#111315]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        {error && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        {/* Barrier-free Direct Entry (Active until Admin turns on strict signing) */}
        {openLoginAllowed && !showTeamSetup && (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
            <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-900">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <Unlock className="h-3.5 w-3.5 text-[#0E5D2D]" />
                {lang === 'rw' ? 'Kwinjira ako kanya' : 'Direct Open Access Enabled'}
              </span>
              <span className="text-emerald-700">No password barrier yet</span>
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={() => handleQuickEnter(resolvedTargetPortal)}
              className="mt-2.5 flex w-full min-h-[42px] items-center justify-center gap-2 rounded-lg bg-[#0E5D2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#094722] transition-colors cursor-pointer disabled:opacity-50"
            >
              <span>
                {loading
                  ? 'Opening...'
                  : lang === 'rw'
                  ? `Injira nka ${portalRoleLabel}`
                  : `Enter as ${portalRoleLabel} (No Password)`}
              </span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Google Sign-In on Client Portal */}
        {portal === 'client' && (
          <button
            type="button"
            disabled={loading}
            onClick={handleGoogleSignIn}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-stone-300 bg-white px-4 py-2.5 text-xs font-medium text-[#111315] hover:bg-stone-50 transition-colors cursor-pointer disabled:opacity-50"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
              />
              <path
                fill="#34A853"
                d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
              />
              <path
                fill="#FBBC05"
                d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
              />
              <path
                fill="#EA4335"
                d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
              />
            </svg>
            {lang === 'rw' ? 'Komeza na Google' : 'Continue with Google'}
          </button>
        )}

        {/* Sign In / Sign Up Switcher */}
        {!showTeamSetup && (
          <>
            <div className="my-4 flex items-center gap-3 text-[11px] text-stone-400">
              <div className="h-px flex-1 bg-stone-200" />
              <span>{lang === 'rw' ? 'cyangwa Email na Password' : 'or Email & Password'}</span>
              <div className="h-px flex-1 bg-stone-200" />
            </div>

            {canSignUpCurrentPortal && (
              <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg border border-stone-200 bg-stone-50 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setActionTab('signin');
                  }}
                  className={`rounded-md py-1.5 text-xs font-medium cursor-pointer ${
                    actionTab === 'signin'
                      ? 'bg-[#111315] text-white'
                      : 'text-stone-600 hover:text-[#111315]'
                  }`}
                >
                  {lang === 'rw' ? 'Injira (Sign In)' : 'Sign In'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setActionTab('signup');
                  }}
                  className={`inline-flex items-center justify-center gap-1 rounded-md py-1.5 text-xs font-medium cursor-pointer ${
                    actionTab === 'signup'
                      ? 'bg-[#0E5D2D] text-white'
                      : 'text-stone-600 hover:text-[#111315]'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  {lang === 'rw' ? 'Iyandikishe (Sign Up)' : 'Sign Up'}
                </button>
              </div>
            )}

            {actionTab === 'signin' || !canSignUpCurrentPortal ? (
              <form onSubmit={handlePasswordLogin} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-stone-700">Email</label>
                  <input
                    type="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={`email@oneandonly.rw`}
                    className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-[#0E5D2D] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700">Password</label>
                  <input
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-[#0E5D2D] focus:outline-none"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={keepSignedIn}
                    onChange={(e) => setKeepSignedIn(e.target.checked)}
                  />
                  <span>Keep Me Signed In (30-day persistent session)</span>
                </label>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-lg bg-[#111315] py-2.5 text-xs font-semibold text-white hover:bg-stone-800 cursor-pointer disabled:opacity-50"
                >
                  {loading ? 'Signing in...' : `Sign In as ${portalRoleLabel}`}
                </button>
              </form>
            ) : (
              <form onSubmit={handleSignUp} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-stone-700">
                    {lang === 'rw' ? 'Amazina yuzuye' : 'Full Name'}
                  </label>
                  <input
                    type="text"
                    autoComplete="name"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Full Name"
                    className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-[#0E5D2D] focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-stone-700">Email</label>
                    <input
                      type="email"
                      autoComplete="username"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@example.rw"
                      className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-[#0E5D2D] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-stone-700">
                      {lang === 'rw' ? 'Telefoni' : 'Phone'}
                    </label>
                    <input
                      type="tel"
                      autoComplete="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+250 78..."
                      className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-[#0E5D2D] focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-stone-700">Password (min 6 chars)</label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm focus:border-[#0E5D2D] focus:outline-none"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={keepSignedIn}
                    onChange={(e) => setKeepSignedIn(e.target.checked)}
                  />
                  <span>Keep Me Signed In (30-day persistent session)</span>
                </label>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-lg bg-[#0E5D2D] py-2.5 text-xs font-semibold text-white hover:bg-[#094722] cursor-pointer disabled:opacity-50"
                >
                  {loading ? 'Creating account...' : `Create ${portalRoleLabel} Account`}
                </button>
              </form>
            )}

            {/* Staff & Admin Passkey + Admin Recovery Controls */}
            {portal !== 'client' && (
              <div className="mt-4 border-t border-stone-200 pt-3 space-y-2.5">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handlePasskeySignIn}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 text-[11px] font-medium text-[#111315] hover:bg-stone-100 cursor-pointer disabled:opacity-50"
                  >
                    <Fingerprint className="h-3.5 w-3.5 text-[#0E5D2D]" />
                    Sign In with Passkey
                  </button>
                  {portal === 'admin' && (
                    <>
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() =>
                          setAdminRecoveryMode((m) => (m === 'backup_code' ? 'none' : 'backup_code'))
                        }
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-900 hover:bg-amber-100 cursor-pointer disabled:opacity-50"
                      >
                        <KeyRound className="h-3.5 w-3.5 text-amber-700" />
                        Use Backup Code
                      </button>
                      <button
                        type="button"
                        disabled={loading}
                        onClick={handleAdminGoogleRecovery}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-2 text-[11px] font-medium text-stone-700 hover:bg-stone-50 cursor-pointer disabled:opacity-50"
                      >
                        Recover Admin Access via Verified Linked Google Account
                      </button>
                    </>
                  )}
                </div>

                {portal === 'admin' && adminRecoveryMode === 'backup_code' && (
                  <form
                    onSubmit={handleRecoveryCodeSubmit}
                    className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2"
                  >
                    <p className="text-[11px] font-semibold text-amber-950">
                      One-Time Admin Backup Recovery Code
                    </p>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Admin account email"
                      className="w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      required
                      value={recoveryCode}
                      onChange={(e) => setRecoveryCode(e.target.value)}
                      placeholder="Backup code (e.g. XXXX-XXXX)"
                      className="w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-mono uppercase"
                    />
                    <input
                      type="password"
                      minLength={6}
                      value={recoveryNewPassword}
                      onChange={(e) => setRecoveryNewPassword(e.target.value)}
                      placeholder="Optional new password to set immediately"
                      className="w-full rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setAdminRecoveryMode('none')}
                        className="px-2.5 py-1 text-[11px] text-stone-600 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={loading}
                        className="rounded-lg bg-amber-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-amber-800 cursor-pointer"
                      >
                        Verify Code &amp; Sign In
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </>
        )}

        {/* Optional First-Run Full Team Provisioning for Admin */}
        {portal === 'admin' && status && !status.managerClaimed && (
          <div className="mt-4 border-t border-stone-200 pt-3">
            {!showTeamSetup ? (
              <button
                type="button"
                onClick={() => setShowTeamSetup(true)}
                className="flex w-full items-center justify-center gap-1.5 text-[11px] font-medium text-stone-600 hover:text-[#0E5D2D] cursor-pointer"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Provision full starter team roster (2 Receptionists, 5 Designers, 4 Photographers)
              </button>
            ) : (
              <form onSubmit={handleSetupManager} className="space-y-2.5">
                <div className="flex items-center justify-between text-xs font-semibold text-[#0E5D2D]">
                  <span>Full Starter Team Setup</span>
                  <button
                    type="button"
                    onClick={() => setShowTeamSetup(false)}
                    className="text-stone-500 hover:text-black underline cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
                {status.requiresPasscodeEnv && (
                  <input
                    type="password"
                    required
                    placeholder="Server Admin Passcode"
                    value={passcode}
                    onChange={(e) => setPasscode(e.target.value)}
                    className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
                  />
                )}
                <input
                  type="text"
                  required
                  placeholder="Admin Full Name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
                />
                <input
                  type="email"
                  required
                  placeholder="admin@oneandonly.rw"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  placeholder="Admin Password (min 6 chars)"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
                />
                <label className="flex items-center gap-2 text-[11px] text-stone-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeStarterTeam}
                    onChange={(e) => setIncludeStarterTeam(e.target.checked)}
                  />
                  <span>Create 2 Receptionists, 5 Designers & 4 Photographers</span>
                </label>
                {includeStarterTeam && (
                  <input
                    type="password"
                    minLength={6}
                    placeholder="Optional staff password (defaults to Admin password)"
                    value={teamPassword}
                    onChange={(e) => setTeamPassword(e.target.value)}
                    className="w-full rounded-lg border border-stone-300 px-3 py-2 text-xs"
                  />
                )}
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-lg bg-[#111315] py-2 text-xs font-semibold text-white hover:bg-stone-800 cursor-pointer disabled:opacity-50"
                >
                  {loading ? 'Provisioning...' : 'Provision Admin & Team Roster'}
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
