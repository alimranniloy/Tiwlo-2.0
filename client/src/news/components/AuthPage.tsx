import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  ExternalLink,
  KeyRound,
  LogIn,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { BRAND_LOGO_PATH, type SignedInUser } from '../types/news';
import { getAuthUrl } from '../../utils/navigation';

interface AuthPageProps {
  siteName?: string;
  initialMode?: 'login' | 'signup';
  onModeChange?: (mode: 'login' | 'signup') => void;
  onSignedIn: (user: SignedInUser) => void;
  onOpenReporterRegister: () => void;
  onCancel: () => void;
}

export function AuthPage({
  siteName = 'Daily Bulletin',
  initialMode = 'login',
  onModeChange,
  onSignedIn,
  onOpenReporterRegister,
  onCancel,
}: AuthPageProps) {
  const [tab, setTab] = useState<'login' | 'signup' | '2fa'>(initialMode);

  useEffect(() => {
    setTab((prev) => (prev === '2fa' ? prev : initialMode));
  }, [initialMode]);

  // Login fields
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  // 2FA challenge fields
  const [otpCode, setOtpCode] = useState('');
  const [otpEmail, setOtpEmail] = useState('');
  const [otpMode, setOtpMode] = useState<'login' | 'setup'>('login');

  // Signup fields (creates a real Tiwlo account via /api/auth/register)
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');

  // OAuth providers from Tiwlo Master DB
  const [socialProviders, setSocialProviders] = useState({ google: false, github: false });

  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetch('/api/auth/social/providers')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { google?: boolean; github?: boolean } | null) => {
        if (data) setSocialProviders({ google: Boolean(data.google), github: Boolean(data.github) });
      })
      .catch(() => {});
  }, []);

  const acceptTiwloAuthPayload = (data: {
    sessionToken?: string;
    user?: {
      id: string;
      name?: string;
      storeName?: string;
      email?: string;
      avatar?: string;
      role?: string;
    };
  }) => {
    if (!data?.user?.id) throw new Error('Could not verify Tiwlo session.');
    if (data.sessionToken) {
      localStorage.setItem('stockpro_session', data.sessionToken);
    }
    localStorage.setItem('stockpro_user', JSON.stringify(data.user));
    const role = String(data.user.role || 'owner');
    const isAdmin = role === 'admin' || role === 'super_admin';
    onSignedIn({
      id: data.user.id,
      name: data.user.name || data.user.storeName || data.user.email || 'Tiwlo Reader',
      email: data.user.email,
      avatar: data.user.avatar,
      role,
      isAdmin,
    });
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!identifier.trim() || !password) {
      setError('Enter your Tiwlo email / phone / username and password.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: identifier.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && (data.requires2FA || data.requires2FASetup)) {
        setOtpEmail(data.email || identifier.trim());
        setOtpMode(data.requires2FASetup ? 'setup' : 'login');
        setTab('2fa');
        setLoading(false);
        return;
      }

      if (!res.ok || !data.user) {
        setError(data?.error || data?.message || 'Invalid credentials.');
        setLoading(false);
        return;
      }

      acceptTiwloAuthPayload(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach Tiwlo Authentication.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!otpCode.trim()) {
      setError('Enter the verification code.');
      return;
    }
    setLoading(true);
    try {
      const endpoint = otpMode === 'setup' ? '/api/auth/setup-2fa' : '/api/auth/verify-2fa';
      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: otpEmail, otp: otpCode.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.user) {
        setError(data?.error || 'Invalid or expired verification code.');
        setLoading(false);
        return;
      }
      acceptTiwloAuthPayload(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!fullName.trim() || !email.trim() || signupPassword.length < 8) {
      setError('Full name, valid email, and a password of at least 8 characters are required.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: fullName.trim(),
          email: email.trim().toLowerCase(),
          password: signupPassword,
          storeName: fullName.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data?.error || data?.message || 'Registration could not be completed.');
        setLoading(false);
        return;
      }
      if (data.user) {
        acceptTiwloAuthPayload(data);
        return;
      }
      const base = window.location.pathname.startsWith('/newsroom') ? '/newsroom' : '';
      const returnTo = `${window.location.origin}${base || '/'}`;
      window.location.assign(getAuthUrl(`/login?return_to=${encodeURIComponent(returnTo)}&sso_login=1`));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create account.');
    } finally {
      setLoading(false);
    }
  };

  const handleSsoRedirect = (provider?: 'google' | 'github') => {
    const cleanPath = window.location.pathname.replace(/\/+$/, '');
    const isAuthPath = /\/(sign-in|signin|login|create-account|register|signup|account)$/i.test(cleanPath);
    const base = cleanPath.startsWith('/newsroom') ? '/newsroom' : '/';
    const returnTo = `${window.location.origin}${isAuthPath ? base : window.location.pathname}`;
    if (provider) {
      const target = getAuthUrl(`/api/auth/${provider}`);
      window.location.assign(`${target}?return_to=${encodeURIComponent(returnTo)}`);
      return;
    }
    const bridge = getAuthUrl(`/api/auth/sso/web-start?return_to=${encodeURIComponent(returnTo)}`);
    window.location.assign(bridge);
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-paper-soft px-4 py-10">
      <div className="w-full max-w-[460px]">
        <button
          type="button"
          onClick={onCancel}
          className="mb-5 inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-secondary hover:text-bulletin"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to {siteName}</span>
        </button>

        <div className="double-rule-top border border-rule bg-white p-7 shadow-sm sm:p-9">
          <div className="mb-6 flex flex-col items-center border-b border-rule pb-5 text-center">
            <img src={BRAND_LOGO_PATH} alt={siteName} className="h-9 w-auto" />
            <h1 className="mt-4 font-display text-2xl font-bold text-ink">
              {tab === '2fa'
                ? 'Two-Factor Verification'
                : tab === 'signup'
                  ? `Create Your ${siteName} Account`
                  : `Sign in to ${siteName}`}
            </h1>
            <p className="mt-1 font-serif text-xs text-ink-muted">
              Reader, Correspondent & Editorial Desk Access
            </p>
          </div>

          {tab !== '2fa' && (
            <>
              <div className="mb-5 space-y-2.5">
                <button
                  type="button"
                  onClick={() => handleSsoRedirect()}
                  className="flex w-full cursor-pointer items-center justify-center gap-2 border border-ink bg-ink px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-bulletin hover:border-bulletin"
                >
                  <ShieldCheck className="h-4 w-4" />
                  <span>Continue with Tiwlo</span>
                  <ExternalLink className="h-3.5 w-3.5 opacity-80" />
                </button>

                {(socialProviders.google || socialProviders.github) && (
                  <div className="grid grid-cols-2 gap-2.5">
                    {socialProviders.google && (
                      <button
                        type="button"
                        onClick={() => handleSsoRedirect('google')}
                        className="cursor-pointer border border-rule bg-white px-3 py-2 text-xs font-semibold text-ink hover:border-bulletin hover:text-bulletin"
                      >
                        Continue with Google
                      </button>
                    )}
                    {socialProviders.github && (
                      <button
                        type="button"
                        onClick={() => handleSsoRedirect('github')}
                        className="cursor-pointer border border-rule bg-white px-3 py-2 text-xs font-semibold text-ink hover:border-bulletin hover:text-bulletin"
                      >
                        Continue with GitHub
                      </button>
                    )}
                  </div>
                )}

                <div className="relative my-3 flex items-center justify-center">
                  <div className="absolute inset-0 flex items-center">
                    <div className="w-full border-t border-rule" />
                  </div>
                  <span className="relative bg-white px-3 text-[11px] font-medium text-ink-muted">
                    or continue with email
                  </span>
                </div>
              </div>

              <div className="mb-6 grid grid-cols-2 border border-rule bg-paper-soft p-1">
                <button
                  type="button"
                  onClick={() => {
                    setTab('login');
                    onModeChange?.('login');
                    setError('');
                  }}
                  className={`cursor-pointer py-2 text-xs font-semibold transition-colors ${
                    tab === 'login'
                      ? 'bg-white text-bulletin shadow-sm'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('signup');
                    onModeChange?.('signup');
                    setError('');
                  }}
                  className={`cursor-pointer py-2 text-xs font-semibold transition-colors ${
                    tab === 'signup'
                      ? 'bg-white text-bulletin shadow-sm'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  Create Account
                </button>
              </div>
            </>
          )}

          {error && (
            <div className="mb-4 border border-bulletin-rule bg-bulletin-tint px-3.5 py-2.5 text-xs font-medium text-bulletin">
              {error}
            </div>
          )}

          {tab === '2fa' ? (
            <form onSubmit={handleVerifyOtp} className="space-y-4">
              <p className="text-xs text-ink-secondary">
                Enter the 2FA verification code for <strong>{otpEmail}</strong>.
              </p>
              <input
                type="text"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                placeholder="6-digit code"
                className="w-full border border-rule px-3.5 py-2.5 text-center font-mono text-sm tracking-widest focus:border-bulletin focus:outline-none"
                required
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full cursor-pointer bg-bulletin py-2.5 text-sm font-semibold text-white hover:bg-bulletin-dark"
              >
                {loading ? 'Verifying…' : 'Verify & Continue'}
              </button>
            </form>
          ) : tab === 'login' ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-ink">
                  Email Address or Account ID
                </label>
                <input
                  type="text"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="Enter your email"
                  autoComplete="username"
                  className="w-full border border-rule px-3.5 py-2.5 text-sm text-ink focus:border-bulletin focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-ink">
                  Password
                </label>
                <div className="relative">
                  <KeyRound className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    autoComplete="current-password"
                    className="w-full border border-rule py-2.5 pl-10 pr-3.5 text-sm text-ink focus:border-bulletin focus:outline-none"
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full cursor-pointer items-center justify-center gap-2 bg-bulletin py-3 text-sm font-semibold text-white transition-colors hover:bg-bulletin-dark disabled:opacity-60"
              >
                <LogIn className="h-4 w-4" />
                <span>{loading ? 'Signing In…' : 'Sign In'}</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleSignup} className="space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Full Name</label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="e.g. Nadia Rahman"
                  className="w-full border border-rule px-3 py-2 text-sm focus:border-bulletin focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Email Address</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full border border-rule px-3 py-2 text-sm focus:border-bulletin focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Password</label>
                <input
                  type="password"
                  value={signupPassword}
                  onChange={(e) => setSignupPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="w-full border border-rule px-3 py-2 text-sm focus:border-bulletin focus:outline-none"
                  required
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full cursor-pointer items-center justify-center gap-2 bg-bulletin py-3 text-sm font-semibold text-white transition-colors hover:bg-bulletin-dark disabled:opacity-60"
              >
                <UserPlus className="h-4 w-4" />
                <span>{loading ? 'Creating Account…' : 'Create Account'}</span>
              </button>
            </form>
          )}

          <div className="mt-6 border-t border-rule pt-5 text-center">
            <p className="text-xs text-ink-muted">Are you an accredited journalist?</p>
            <button
              type="button"
              onClick={onOpenReporterRegister}
              className="mt-1.5 inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-bulletin hover:underline underline-offset-4"
            >
              <BadgeCheck className="h-4 w-4" />
              <span>Apply for Press ID & Journalist Profile →</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
