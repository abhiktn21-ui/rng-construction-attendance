import React, { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithPopup,
  type ConfirmationResult,
} from 'firebase/auth';
import {
  ArrowLeft,
  HardHat,
  HelpCircle,
  KeyRound,
  Languages,
  MapPin,
  Phone,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { auth, googleProvider } from '../firebase';
import { translations } from '../i18n/translations';
import { RNG_SITE_CONFIG } from '../shared/geofence';
import type { Language } from '../types/attendance';
import { PWAInstallButton } from './PWAInstallButton';

const OTP_TIMEOUT_MS = 30000;
const RESEND_COOLDOWN_SEC = 60;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(Object.assign(new Error('timeout'), { code: 'rng/timeout' }));
    }, ms);
    promise.then(
      (val) => {
        window.clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

interface LoginScreenProps {
  lang: Language;
  onToggleLang: () => void;
  onOpenSetupGuide: () => void;
}

type LoginMode = 'worker' | 'admin';

export const LoginScreen: React.FC<LoginScreenProps> = ({
  lang,
  onToggleLang,
  onOpenSetupGuide,
}) => {
  const t = translations[lang];
  const [loginMode, setLoginMode] = useState<LoginMode>(() => {
    const saved =
      typeof window !== 'undefined' ? window.sessionStorage.getItem('rng_login_mode') : null;
    return saved === 'admin' ? 'admin' : 'worker';
  });

  const [countryCode, setCountryCode] = useState('+91');
  const [phoneDigits, setPhoneDigits] = useState('');
  const [otp, setOtp] = useState('');
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
  const [loadingOtp, setLoadingOtp] = useState(false);
  const [verifyingOtp, setVerifyingOtp] = useState(false);
  const [loadingGoogle, setLoadingGoogle] = useState(false);
  const [googleErrorMsg, setGoogleErrorMsg] = useState<string | null>(null);
  const [showGoogleSetupHint, setShowGoogleSetupHint] = useState(false);
  const [phoneErrorMsg, setPhoneErrorMsg] = useState<string | null>(null);
  const [showPhoneConfigHint, setShowPhoneConfigHint] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);

  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);
  const isNativeAndroid = Capacitor.isNativePlatform();

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setResendSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendSeconds]);

  useEffect(() => {
    return () => {
      if (recaptchaRef.current) {
        try {
          recaptchaRef.current.clear();
        } catch {
          // ignore cleanup failure
        }
        recaptchaRef.current = null;
      }
    };
  }, []);

  const switchMode = (nextMode: LoginMode) => {
    setLoginMode(nextMode);
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem('rng_login_mode', nextMode);
    }
    setGoogleErrorMsg(null);
    setPhoneErrorMsg(null);
  };

  const clearRecaptcha = () => {
    if (recaptchaRef.current) {
      try {
        recaptchaRef.current.clear();
      } catch {
        // ignore
      }
      recaptchaRef.current = null;
    }
  };

  const handleGoogleSignIn = async () => {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem('rng_login_mode', 'admin');
    }
    setGoogleErrorMsg(null);
    setShowGoogleSetupHint(false);
    setLoadingGoogle(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (
        code === 'auth/unauthorized-domain' ||
        code === 'auth/operation-not-allowed'
      ) {
        setShowGoogleSetupHint(true);
        setGoogleErrorMsg(
          lang === 'hi'
            ? `इस डोमेन को Firebase Console में Authorized Domains में जोड़ें (${code})।`
            : `Authorize this app domain in Firebase Console Authentication settings (${code}).`
        );
      } else if (code === 'auth/popup-blocked') {
        setGoogleErrorMsg(
          lang === 'hi'
            ? 'ब्राउज़र ने Google साइन-इन पॉपअप ब्लॉक किया है। कृपया पॉपअप की अनुमति दें।'
            : 'Browser blocked the Google sign-in popup. Please allow popups and try again.'
        );
      } else {
        setGoogleErrorMsg(
          err instanceof Error ? err.message : 'Google sign-in failed. Please try again.'
        );
      }
    } finally {
      setLoadingGoogle(false);
    }
  };

  const mapPhoneAuthError = (code: string, fallback: string): { msg: string; showGuide: boolean } => {
    switch (code) {
      case 'auth/invalid-phone-number':
        return { msg: t.otpInvalidPhone, showGuide: false };
      case 'auth/invalid-verification-code':
        return { msg: t.otpWrongCode, showGuide: false };
      case 'auth/code-expired':
        return { msg: t.otpExpired, showGuide: false };
      case 'auth/too-many-requests':
        return { msg: t.otpTooManyAttempts, showGuide: false };
      case 'auth/captcha-check-failed':
      case 'auth/invalid-app-credential':
        return { msg: t.otpRecaptchaError, showGuide: true };
      case 'auth/network-request-failed':
        return { msg: t.otpNetworkError, showGuide: false };
      case 'rng/timeout':
        return { msg: t.otpTimeout, showGuide: false };
      case 'auth/operation-not-allowed':
      case 'auth/unauthorized-domain':
      case 'auth/billing-not-enabled':
        return {
          msg:
            lang === 'hi'
              ? `Firebase Console में Phone Auth कॉन्फ़िगरेशन आवश्यक है (${code})। सेटअप गाइड देखें।`
              : `Firebase Console Phone Auth configuration required (${code}). See Setup Guide.`,
          showGuide: true,
        };
      default:
        return { msg: fallback, showGuide: false };
    }
  };

  const requestOtpForPhone = async () => {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem('rng_login_mode', 'worker');
    }
    setPhoneErrorMsg(null);
    setShowPhoneConfigHint(false);

    const cleanedDigits = phoneDigits.replace(/\D/g, '');
    if (cleanedDigits.length < 10 || cleanedDigits.length > 14) {
      setPhoneErrorMsg(t.otpInvalidPhone);
      return;
    }

    const fullPhone = `${countryCode.startsWith('+') ? countryCode : `+${countryCode}`}${cleanedDigits}`;
    setLoadingOtp(true);

    try {
      clearRecaptcha();
      const verifier = new RecaptchaVerifier(auth, 'rng-recaptcha-container', {
        size: 'invisible',
      });
      recaptchaRef.current = verifier;
      const result = await withTimeout(
        signInWithPhoneNumber(auth, fullPhone, verifier),
        OTP_TIMEOUT_MS
      );
      setConfirmationResult(result);
      setResendSeconds(RESEND_COOLDOWN_SEC);
    } catch (err) {
      clearRecaptcha();
      const code = (err as { code?: string })?.code ?? '';
      const mapped = mapPhoneAuthError(
        code,
        err instanceof Error ? err.message : t.otpNetworkError
      );
      setShowPhoneConfigHint(mapped.showGuide);
      setPhoneErrorMsg(mapped.msg);
    } finally {
      setLoadingOtp(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    await requestOtpForPhone();
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmationResult) return;
    setPhoneErrorMsg(null);

    const cleanOtp = otp.replace(/\D/g, '');
    if (cleanOtp.length !== 6) {
      setPhoneErrorMsg(
        lang === 'hi' ? 'कृपया 6 अंकों का ओटीपी दर्ज करें।' : 'Please enter the 6-digit OTP.'
      );
      return;
    }

    setVerifyingOtp(true);
    try {
      await withTimeout(confirmationResult.confirm(cleanOtp), OTP_TIMEOUT_MS);
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      const mapped = mapPhoneAuthError(code, t.otpWrongCode);
      setPhoneErrorMsg(mapped.msg);
      if (mapped.showGuide) setShowPhoneConfigHint(true);
    } finally {
      setVerifyingOtp(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-[#0B1D3A] text-white px-4 py-3 border-b border-amber-400/30">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center shrink-0">
              <HardHat className="w-5 h-5" />
            </div>
            <span className="font-display font-bold text-sm sm:text-base tracking-tight truncate">
              RNG CONSTRUCTION
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton lang={lang} />
            <button
              type="button"
              onClick={onToggleLang}
              className="min-h-[40px] flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/20 px-3 py-1.5 text-xs font-semibold text-white transition-colors whitespace-nowrap"
            >
              <Languages className="w-4 h-4 text-amber-400" />
              <span>{lang === 'en' ? 'हिन्दी' : 'English'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <section className="lg:col-span-5 rounded-2xl bg-[#0B1D3A] text-white p-6 flex flex-col justify-between shadow-sm">
            <div className="space-y-4">
              <p className="text-xs font-semibold text-amber-400 tracking-wide">
                {t.companyName}
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-bold leading-tight text-balance">
                {t.appTitle}
              </h1>
              <p className="text-sm text-slate-300 leading-relaxed">
                {t.tagline}
              </p>
            </div>

            <div className="mt-8 pt-5 border-t border-white/15 space-y-3 text-xs text-slate-300">
              <div className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-white">{t.siteLabel}</div>
                  <div className="font-mono tabular-nums text-slate-300 mt-0.5">
                    {RNG_SITE_CONFIG.latitude}, {RNG_SITE_CONFIG.longitude} · {RNG_SITE_CONFIG.radiusMeters}m
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={onOpenSetupGuide}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-white/10 hover:bg-white/15 px-3 py-2 text-xs font-semibold text-amber-300 transition-colors"
              >
                <HelpCircle className="w-4 h-4 shrink-0" />
                <span>{t.setupHelpLink}</span>
              </button>
            </div>
          </section>

          <section className="lg:col-span-7 rounded-2xl bg-white border border-slate-200 p-6 sm:p-8 shadow-sm flex flex-col justify-center space-y-6">
            {/* Separate Login Mode Tabs */}
            <div
              className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1"
              role="tablist"
              aria-label="Login mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={loginMode === 'worker'}
                onClick={() => switchMode('worker')}
                className={`min-h-[44px] flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs sm:text-sm font-bold transition-all ${
                  loginMode === 'worker'
                    ? 'bg-[#0B1D3A] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Smartphone className="w-4 h-4 shrink-0 text-amber-400" />
                <span>{t.tabWorkerLogin}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={loginMode === 'admin'}
                onClick={() => switchMode('admin')}
                className={`min-h-[44px] flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs sm:text-sm font-bold transition-all ${
                  loginMode === 'admin'
                    ? 'bg-[#0B1D3A] text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <ShieldCheck className="w-4 h-4 shrink-0 text-amber-400" />
                <span>{t.tabAdminLogin}</span>
              </button>
            </div>

            {loginMode === 'worker' ? (
              <div className="space-y-4">
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-700 leading-relaxed">
                  {t.workerPreRegNotice}
                </div>

                {!confirmationResult ? (
                  <form onSubmit={handleSendOtp} className="space-y-4">
                    <div>
                      <h2 className="font-display text-lg font-bold text-slate-900">
                        {t.mobileOtpTitle}
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-600 leading-relaxed">
                        {t.workerLoginSubtitle}
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        {t.mobileNumber}
                      </label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={countryCode}
                          onChange={(e) => setCountryCode(e.target.value)}
                          aria-label={t.countryCode}
                          className="w-20 min-h-[46px] rounded-xl border border-slate-300 bg-slate-50 px-3 text-center font-mono text-sm font-semibold text-slate-900 focus:border-[#0B1D3A] focus:outline-none focus:ring-2 focus:ring-[#0B1D3A]/20"
                        />
                        <div className="relative flex-1">
                          <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="tel"
                            inputMode="numeric"
                            value={phoneDigits}
                            onChange={(e) => setPhoneDigits(e.target.value)}
                            placeholder={t.phonePlaceholder}
                            required
                            className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-10 pr-4 font-mono text-base text-slate-900 placeholder:text-slate-400 focus:border-[#0B1D3A] focus:outline-none focus:ring-2 focus:ring-[#0B1D3A]/20"
                          />
                        </div>
                      </div>
                    </div>

                    <div id="rng-recaptcha-container" />

                    {phoneErrorMsg && (
                      <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800 space-y-2">
                        <div className="flex items-start gap-2">
                          <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                          <span>{phoneErrorMsg}</span>
                        </div>
                        {showPhoneConfigHint && (
                          <button
                            type="button"
                            onClick={onOpenSetupGuide}
                            className="inline-flex items-center gap-1 font-bold text-[#0B1D3A] underline"
                          >
                            {t.setupHelpLink}
                          </button>
                        )}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={loadingOtp}
                      className="w-full min-h-[48px] rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 px-4 py-3 text-sm font-bold text-slate-950 shadow-sm active:scale-[0.99] transition-all"
                    >
                      {loadingOtp ? t.sendingOtp : t.sendOtp}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyOtp} className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="font-display text-lg font-bold text-slate-900">
                          {t.enterOtp}
                        </h2>
                        <p className="mt-1 text-xs font-mono text-slate-600">
                          {t.otpSentTo} {countryCode} {phoneDigits}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmationResult(null);
                          setOtp('');
                          setPhoneErrorMsg(null);
                          clearRecaptcha();
                        }}
                        className="min-h-[44px] flex items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-[#0B1D3A] hover:bg-slate-100"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>{t.changeNumber}</span>
                      </button>
                    </div>

                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={otp}
                        onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                        placeholder="123456"
                        required
                        className="w-full min-h-[48px] rounded-xl border border-slate-300 bg-white pl-10 pr-4 font-mono text-xl tracking-[0.35em] text-slate-900 focus:border-[#0B1D3A] focus:outline-none focus:ring-2 focus:ring-[#0B1D3A]/20"
                      />
                    </div>

                    <div id="rng-recaptcha-container" />

                    {phoneErrorMsg && (
                      <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 space-y-2">
                        <div className="flex items-start gap-2">
                          <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                          <span>{phoneErrorMsg}</span>
                        </div>
                        {showPhoneConfigHint && (
                          <button
                            type="button"
                            onClick={onOpenSetupGuide}
                            className="inline-flex items-center gap-1 font-bold text-[#0B1D3A] underline"
                          >
                            {t.setupHelpLink}
                          </button>
                        )}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={verifyingOtp}
                      className="w-full min-h-[48px] rounded-xl bg-[#0B1D3A] hover:bg-[#132B52] disabled:opacity-60 px-4 py-3 text-sm font-bold text-white shadow-sm active:scale-[0.99] transition-all"
                    >
                      {verifyingOtp ? t.verifyingOtp : t.verifyOtp}
                    </button>

                    <div className="flex items-center justify-center">
                      {resendSeconds > 0 ? (
                        <span className="text-xs font-medium text-slate-500 tabular-nums">
                          {t.resendOtpIn.replace('{sec}', String(resendSeconds))}
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={loadingOtp}
                          onClick={() => void requestOtpForPhone()}
                          className="min-h-[40px] px-3 text-xs font-bold text-[#0B1D3A] hover:underline disabled:opacity-50"
                        >
                          {loadingOtp ? t.sendingOtp : t.resendOtp}
                        </button>
                      )}
                    </div>
                  </form>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                <div>
                  <h2 className="font-display text-xl font-bold text-slate-900">
                    {t.adminLoginTitle}
                  </h2>
                  <p className="mt-1 text-sm text-slate-600 leading-relaxed">
                    {t.adminLoginSubtitle}
                  </p>
                </div>

                {isNativeAndroid && (
                  <div className="rounded-xl bg-amber-50/80 border border-amber-200 p-3.5 text-xs text-amber-950 leading-relaxed">
                    {t.androidGoogleNotice}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn()}
                  disabled={loadingGoogle}
                  className="w-full min-h-[48px] rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 px-4 py-3 text-sm font-bold text-slate-950 shadow-sm flex items-center justify-center gap-2.5 active:scale-[0.99] transition-all"
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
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
                  <span>{loadingGoogle ? t.submitting : t.googleAdminSignIn}</span>
                </button>

                {googleErrorMsg && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800 space-y-2">
                    <div className="flex items-start gap-2">
                      <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>{googleErrorMsg}</span>
                    </div>
                    {showGoogleSetupHint && (
                      <button
                        type="button"
                        onClick={onOpenSetupGuide}
                        className="inline-flex items-center gap-1 font-bold text-[#0B1D3A] underline"
                      >
                        {t.setupHelpLink}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
};
