import { useEffect, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { collection, doc, getDoc, limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  BellRing,
  CalendarDays,
  ClipboardCheck,
  HardHat,
  HelpCircle,
  Languages,
  LogOut,
  MapPinCheck,
  Users,
  X,
} from 'lucide-react';
import { AttendanceHistoryView } from './components/AttendanceHistoryView';
import { DailyDashboardView } from './components/DailyDashboardView';
import { EmployeeManagementView } from './components/EmployeeManagementView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FirebaseSetupGuide } from './components/FirebaseSetupGuide';
import { LoginScreen } from './components/LoginScreen';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { RegistrationScreen } from './components/RegistrationScreen';
import { WorkerAttendanceView } from './components/WorkerAttendanceView';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { translateRole, translations } from './i18n/translations';
import type { AccountStatus, EmployeeProfile, Language } from './types/attendance';
import { resolveAccountStatus } from './utils/employeeHelpers';
import { triggerPendingApprovalAlert } from './utils/soundAlert';

type AppTab = 'checkin' | 'history' | 'daily' | 'approvals';

export default function App() {
  const [lang, setLang] = useState<Language>(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem('rng_lang') : null;
    return saved === 'hi' ? 'hi' : 'en';
  });

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<EmployeeProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<AppTab>('checkin');
  const [setupGuideOpen, setSetupGuideOpen] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [showPendingBanner, setShowPendingBanner] = useState(false);
  const [approvalFilterOverride, setApprovalFilterOverride] = useState<'all' | AccountStatus | undefined>(undefined);
  const seenPendingUidsRef = useRef<Set<string> | null>(null);

  const toggleLang = () => {
    setLang((prev) => {
      const next: Language = prev === 'en' ? 'hi' : 'en';
      window.localStorage.setItem('rng_lang', next);
      return next;
    });
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setProfile(null);
        setProfileLoading(false);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    const listenerPromise = CapacitorApp.addListener('backButton', () => {
      if (setupGuideOpen) {
        setSetupGuideOpen(false);
        return;
      }
      if (activeTab !== 'checkin') {
        setActiveTab('checkin');
        return;
      }
      void CapacitorApp.exitApp();
    });

    return () => {
      void listenerPromise.then((handle) => handle.remove());
    };
  }, [activeTab, setupGuideOpen]);

  const uid = user?.uid ?? null;

  useEffect(() => {
    if (!authReady || !uid) return;
    setProfileLoading(true);
    const profileRef = doc(db, 'employee_profiles', uid);
    const unsubscribe = onSnapshot(
      profileRef,
      (snap) => {
        if (snap.exists()) {
          setProfile(snap.data() as EmployeeProfile);
        } else {
          setProfile(null);
        }
        setProfileLoading(false);
      },
      (err) => {
        setProfileLoading(false);
        handleFirestoreError(err, OperationType.GET, `employee_profiles/${uid}`);
      }
    );
    return unsubscribe;
  }, [authReady, uid]);

  const isActiveAdmin =
    Boolean(profile) &&
    resolveAccountStatus(profile!) === 'active' &&
    profile!.role === 'admin';

  useEffect(() => {
    if (!authReady || !uid || !isActiveAdmin) {
      setPendingCount(0);
      setShowPendingBanner(false);
      seenPendingUidsRef.current = null;
      return;
    }

    const q = query(
      collection(db, 'employee_profiles'),
      where('approvalStatus', '==', 'pending'),
      limit(100)
    );

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const nextUids = new Set<string>();
        snap.forEach((docSnap) => {
          nextUids.add(docSnap.id);
        });
        setPendingCount(nextUids.size);

        if (seenPendingUidsRef.current === null) {
          seenPendingUidsRef.current = nextUids;
          if (nextUids.size > 0) {
            setShowPendingBanner(true);
          }
          return;
        }

        let hasNewArrival = false;
        nextUids.forEach((id) => {
          if (!seenPendingUidsRef.current!.has(id)) {
            hasNewArrival = true;
          }
        });
        seenPendingUidsRef.current = nextUids;

        if (hasNewArrival) {
          setShowPendingBanner(true);
          const currentT = translations[lang];
          triggerPendingApprovalAlert(
            currentT.newPendingAlertTitle,
            currentT.newPendingAlertDesc.replace('{count}', String(nextUids.size))
          );
        } else if (nextUids.size === 0) {
          setShowPendingBanner(false);
        }
      },
      () => {
        // non-fatal listener error
      }
    );
    return unsubscribe;
  }, [authReady, isActiveAdmin, lang, uid]);

  const handleRefreshProfile = async () => {
    if (!uid) return;
    try {
      const snap = await getDoc(doc(db, 'employee_profiles', uid));
      if (snap.exists()) {
        setProfile(snap.data() as EmployeeProfile);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `employee_profiles/${uid}`);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setActiveTab('checkin');
    setPendingCount(0);
    setShowPendingBanner(false);
    seenPendingUidsRef.current = null;
  };

  const t = translations[lang];

  const renderContent = () => {
    if (!authReady || (user && profileLoading)) {
      return (
        <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
          <div className="w-12 h-12 rounded-2xl bg-[#0B1D3A] text-amber-400 flex items-center justify-center mb-3">
            <HardHat className="w-6 h-6" />
          </div>
          <p className="text-sm font-semibold text-slate-700">RNG CONSTRUCTION</p>
          <p className="text-xs text-slate-500 mt-1">
            {lang === 'hi' ? 'सत्र लोड हो रहा है...' : 'Loading workspace...'}
          </p>
        </div>
      );
    }

    if (!user) {
      return (
        <LoginScreen
          lang={lang}
          onToggleLang={toggleLang}
          onOpenSetupGuide={() => setSetupGuideOpen(true)}
        />
      );
    }

    if (!profile || resolveAccountStatus(profile) !== 'active') {
      return (
        <RegistrationScreen
          user={user}
          existingProfile={profile}
          lang={lang}
          onRegistered={() => void handleRefreshProfile()}
          onRefreshStatus={() => void handleRefreshProfile()}
          onSignOut={() => void handleSignOut()}
        />
      );
    }

    const isSupervisorOrAdmin = profile.role === 'admin' || profile.role === 'supervisor';
    const isAdmin = profile.role === 'admin';

    const navItems: { id: AppTab; label: string; icon: typeof MapPinCheck }[] = [
      { id: 'checkin', label: t.tabCheckIn, icon: MapPinCheck },
      { id: 'history', label: t.tabHistory, icon: CalendarDays },
      ...(isSupervisorOrAdmin
        ? [{ id: 'daily' as AppTab, label: t.tabDaily, icon: ClipboardCheck }]
        : []),
      ...(isAdmin ? [{ id: 'approvals' as AppTab, label: t.tabTeam, icon: Users }] : []),
    ];

    const resolvedTab = navItems.some((item) => item.id === activeTab) ? activeTab : 'checkin';

    return (
      <div className="min-h-screen bg-slate-50 flex flex-col pb-20 md:pb-8">
        <OfflineIndicator lang={lang} />

        <header className="sticky top-0 z-30 h-14 bg-[#0B1D3A] text-white border-b border-amber-400/25 px-4">
          <div className="max-w-6xl mx-auto h-full flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-amber-400 text-slate-950 flex items-center justify-center shrink-0">
                <HardHat className="w-4 h-4" />
              </div>
              <span className="font-display font-bold text-sm sm:text-base tracking-tight whitespace-nowrap truncate">
                RNG CONSTRUCTION
              </span>
            </div>

            <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
              {navItems.map((item) => {
                const active = resolvedTab === item.id;
                const badge = item.id === 'approvals' ? pendingCount : 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.id === 'approvals') setApprovalFilterOverride(undefined);
                      setActiveTab(item.id);
                    }}
                    className={`relative whitespace-nowrap shrink-0 py-1 border-b-2 inline-flex items-center gap-1.5 transition-colors ${
                      active
                        ? 'border-amber-400 text-amber-300 font-semibold'
                        : 'border-transparent text-slate-300 hover:text-white'
                    }`}
                  >
                    <span>{item.label}</span>
                    {badge > 0 && (
                      <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="flex items-center gap-1.5 shrink-0">
              <PWAInstallButton lang={lang} />
              <button
                type="button"
                onClick={toggleLang}
                className="min-h-[40px] flex items-center gap-1 rounded-lg bg-white/10 hover:bg-white/20 px-2.5 text-xs font-semibold text-white whitespace-nowrap"
                aria-label="Switch language"
              >
                <Languages className="w-4 h-4 text-amber-400" />
                <span>{lang === 'en' ? 'हिन्दी' : 'EN'}</span>
              </button>
              <button
                type="button"
                onClick={() => setSetupGuideOpen(true)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 text-slate-200"
                aria-label={t.firebaseSetup}
                title={t.firebaseSetup}
              >
                <HelpCircle className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-white/10 hover:bg-rose-500/80 text-slate-200 hover:text-white transition-colors"
                aria-label={t.signOut}
                title={t.signOut}
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 w-full max-w-6xl mx-auto px-4 py-5 space-y-5">
          {isAdmin && showPendingBanner && pendingCount > 0 && resolvedTab !== 'approvals' && (
            <div
              role="alert"
              className="rounded-2xl bg-rose-600 text-white p-3.5 shadow-sm flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                  <BellRing className="w-4 h-4 text-amber-300 animate-pulse" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold">{t.newPendingAlertTitle}</div>
                  <div className="text-xs text-rose-100">
                    {t.newPendingAlertDesc.replace('{count}', String(pendingCount))}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setApprovalFilterOverride('pending');
                    setShowPendingBanner(false);
                    setActiveTab('approvals');
                  }}
                  className="min-h-[38px] rounded-xl bg-amber-400 hover:bg-amber-300 px-3.5 text-xs font-bold text-slate-950"
                >
                  {t.reviewNow}
                </button>
                <button
                  type="button"
                  onClick={() => setShowPendingBanner(false)}
                  className="min-h-[38px] min-w-[38px] rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center text-white"
                  aria-label={t.close}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono font-bold text-[#0B1D3A]">{profile.employeeId}</span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-slate-900 truncate">{profile.fullName}</span>
              <span aria-hidden="true">·</span>
              <span>{translateRole(profile.role, lang)}</span>
            </div>

            {isAdmin && resolvedTab !== 'approvals' && (
              <button
                type="button"
                onClick={() => {
                  setApprovalFilterOverride(pendingCount > 0 ? 'pending' : undefined);
                  setActiveTab('approvals');
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-[#0B1D3A] hover:bg-[#132B52] px-3 py-1.5 text-xs font-semibold text-white transition-colors"
              >
                <Users className="w-3.5 h-3.5 text-amber-400" />
                <span>{t.employeeMgmtBtn}</span>
                {pendingCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {pendingCount > 99 ? '99+' : pendingCount}
                  </span>
                )}
              </button>
            )}
          </div>

          {resolvedTab === 'checkin' && <WorkerAttendanceView profile={profile} lang={lang} />}
          {resolvedTab === 'history' && <AttendanceHistoryView profile={profile} lang={lang} />}
          {resolvedTab === 'daily' && isSupervisorOrAdmin && (
            <DailyDashboardView
              profile={profile}
              lang={lang}
              onOpenEmployeeManagement={
                isAdmin
                  ? () => {
                      setApprovalFilterOverride(pendingCount > 0 ? 'pending' : undefined);
                      setActiveTab('approvals');
                    }
                  : undefined
              }
            />
          )}
          {resolvedTab === 'approvals' && isAdmin && (
            <EmployeeManagementView
              adminProfile={profile}
              lang={lang}
              defaultFilter={approvalFilterOverride}
              onOpenSetupGuide={() => setSetupGuideOpen(true)}
            />
          )}
        </main>

        <nav
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-16 pb-safe bg-[#0B1D3A]/95 backdrop-blur-md border-t border-white/10"
          aria-label="Primary mobile navigation"
        >
          <div
            className="h-full grid items-center"
            style={{ gridTemplateColumns: `repeat(${navItems.length}, minmax(0, 1fr))` }}
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = resolvedTab === item.id;
              const badge = item.id === 'approvals' ? pendingCount : 0;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'approvals') setApprovalFilterOverride(undefined);
                    setActiveTab(item.id);
                  }}
                  className={`relative h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-1 transition-colors ${
                    active ? 'text-amber-400' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <div className="relative">
                    <Icon className="w-5 h-5 shrink-0" />
                    {badge > 0 && (
                      <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap truncate max-w-full">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    );
  };

  return (
    <ErrorBoundary>
      {renderContent()}
      <FirebaseSetupGuide
        lang={lang}
        isOpen={setupGuideOpen}
        onClose={() => setSetupGuideOpen(false)}
      />
    </ErrorBoundary>
  );
}
