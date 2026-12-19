import React, { useState } from 'react';
import { Check, Copy, ExternalLink, ShieldCheck, Smartphone, X } from 'lucide-react';
import { firebaseProjectConfig } from '../firebase';
import { translations } from '../i18n/translations';
import type { Language } from '../types/attendance';

interface FirebaseSetupGuideProps {
  lang: Language;
  isOpen: boolean;
  onClose: () => void;
}

export const FirebaseSetupGuide: React.FC<FirebaseSetupGuideProps> = ({
  lang,
  isOpen,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);
  if (!isOpen) return null;

  const t = translations[lang];
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';

  const copyHostname = async () => {
    try {
      await navigator.clipboard.writeText(hostname);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-sm sm:p-4">
      <div className="w-full max-w-lg max-h-[88vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 shadow-2xl">
        <div className="sticky top-0 bg-[#0B1D3A] text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-amber-400 shrink-0" />
            <h2 className="text-base font-bold">{t.setupGuideTitle}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-white/10"
            aria-label={t.close}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5 text-sm text-slate-700">
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2">
            <p className="text-xs font-semibold text-slate-500">
              {lang === 'hi' ? 'कनेक्टेड फायरबेस प्रोजेक्ट' : 'Connected Firebase Project'}
            </p>
            <div className="grid grid-cols-1 gap-1.5 font-mono text-xs text-slate-800">
              <div>Project ID: {firebaseProjectConfig.projectId}</div>
              <div>Database ID: {firebaseProjectConfig.firestoreDatabaseId}</div>
              <div>Auth Domain: {firebaseProjectConfig.authDomain}</div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                {lang === 'hi'
                  ? '1. एडमिन और टेस्टिंग लॉगिन (Google Auth सक्रिय)'
                  : '1. Admin & Pre-Production Testing (Google Auth Active)'}
              </span>
            </div>
            <p className="text-slate-600 leading-relaxed">
              {lang === 'hi'
                ? 'अधिकृत एडमिन ईमेल (abhiktn21@gmail.com) से Google लॉगिन करने पर एडमिन खाता स्वतः सक्रिय हो जाता है। अन्य परीक्षकों के Google खातों को एडमिन द्वारा Employee Management से स्वीकृत किया जा सकता है।'
                : 'Sign in with Google using the authorized Admin email (abhiktn21@gmail.com) to activate Admin access immediately. Other testers signing in with Google stay Pending until approved in Employee Management.'}
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2 font-bold text-slate-900">
              <Smartphone className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                {lang === 'hi'
                  ? '2. Phone OTP सेटअप (लंबित — प्रोडक्शन से पहले सक्षम करें)'
                  : '2. Phone OTP Setup (Pending — Enable Before Production)'}
              </span>
            </div>
            <ol className="list-decimal pl-5 space-y-1.5 text-slate-600 leading-relaxed">
              <li>
                {lang === 'hi'
                  ? 'Firebase Console खोलें और प्रोजेक्ट चुनें:'
                  : 'Open Firebase Console and select project:'}{' '}
                <strong className="font-mono text-slate-900">{firebaseProjectConfig.projectId}</strong>
              </li>
              <li>
                {lang === 'hi'
                  ? 'Authentication → Sign-in method → Phone पर जाएँ और Enable करें।'
                  : 'Go to Authentication → Sign-in method → Phone and toggle Enable.'}
              </li>
              <li>
                {lang === 'hi'
                  ? 'त्वरित परीक्षण के लिए "Phone numbers for testing" में मोबाइल नंबर और 6-अंकीय टेस्ट OTP जोड़ें।'
                  : 'For zero-cost OTP testing, add a test phone number + 6-digit OTP under "Phone numbers for testing".'}
              </li>
            </ol>
          </div>

          <div className="space-y-2">
            <p className="font-bold text-slate-900">
              {lang === 'hi'
                ? '3. Authorized Domains में यह डोमेन जोड़ें'
                : '3. Add App Hostname to Authorized Domains'}
            </p>
            <p className="text-slate-600 leading-relaxed">
              {lang === 'hi'
                ? 'Authentication → Settings → Authorized domains में जाकर नीचे दिया गया डोमेन जोड़ें ताकि Google और Phone OTP लॉगिन दोनों काम करें:'
                : 'In Authentication → Settings → Authorized domains, ensure this hostname is listed so Google Sign-In and Phone OTP reCAPTCHA work:'}
            </p>
            <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-100 border border-slate-200 px-3 py-2">
              <span className="font-mono text-xs text-slate-900 truncate">{hostname}</span>
              <button
                type="button"
                onClick={() => void copyHostname()}
                className="min-h-[36px] flex items-center gap-1.5 rounded-lg bg-[#0B1D3A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#132B52] shrink-0"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-amber-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? t.copied : t.copyDomain}</span>
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <p className="font-bold text-slate-900">
              {lang === 'hi'
                ? '4. Android Chrome PWA और APK सेटअप'
                : '4. Android Chrome PWA & Capacitor APK Setup'}
            </p>
            <p className="text-slate-600 leading-relaxed">
              {lang === 'hi'
                ? 'Android Chrome में "Install App" दबाकर PWA इंस्टॉल करें। Android APK बिल्ड के लिए Firebase Console में Android ऐप (com.rngconstruction.attendance) जोड़ें, SHA-1/SHA-256 फ़िंगरप्रिंट रजिस्टर करें और android/app/google-services.json रखें।'
                : 'On Android Chrome, tap Install App for PWA mode. For Capacitor Android APK testing, register Android app com.rngconstruction.attendance in Firebase Console with SHA-1/SHA-256 fingerprints and place google-services.json in android/app/.'}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
            <a
              href={`https://console.firebase.google.com/project/${firebaseProjectConfig.projectId}/authentication/providers`}
              target="_blank"
              rel="noreferrer"
              className="flex-1 min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-xs font-bold text-slate-800 hover:bg-slate-50"
            >
              <ExternalLink className="w-4 h-4" />
              <span>Firebase Console</span>
            </a>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[44px] rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-amber-300"
            >
              {t.close}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
