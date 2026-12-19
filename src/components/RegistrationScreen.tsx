import React, { useEffect, useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  Clock,
  HardHat,
  LogOut,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  XCircle,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  TRADES,
  translateAccountStatus,
  translateRole,
  translateTrade,
  translations,
} from '../i18n/translations';
import type {
  EmployeeInvite,
  EmployeeProfile,
  Language,
  RequestedRole,
} from '../types/attendance';
import { normalizePhoneForInvite, resolveAccountStatus } from '../utils/employeeHelpers';
import { getDeviceSummary } from '../utils/soundAlert';

function tryGetCurrentGps(): Promise<{ lat: number; lng: number; accuracy: number } | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: Math.round(pos.coords.latitude * 1000000) / 1000000,
          lng: Math.round(pos.coords.longitude * 1000000) / 1000000,
          accuracy: Math.round(pos.coords.accuracy * 10) / 10,
        });
      },
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 4500, maximumAge: 60000 }
    );
  });
}

const BOOTSTRAP_ADMIN_EMAIL = 'abhiktn21@gmail.com';

function generateSuggestedEmployeeId(uid: string): string {
  const digits = uid.replace(/\D/g, '').slice(0, 3);
  if (digits.length === 3) return `RNG${digits}`;
  let hash = 0;
  for (let i = 0; i < uid.length; i += 1) {
    hash = (hash * 31 + uid.charCodeAt(i)) % 900;
  }
  return `RNG${String(100 + hash).padStart(3, '0')}`;
}

interface RegistrationScreenProps {
  user: User;
  existingProfile: EmployeeProfile | null;
  lang: Language;
  onRegistered: () => void;
  onRefreshStatus: () => void;
  onSignOut: () => void;
}

export const RegistrationScreen: React.FC<RegistrationScreenProps> = ({
  user,
  existingProfile,
  lang,
  onRegistered,
  onRefreshStatus,
  onSignOut,
}) => {
  const t = translations[lang];
  const isBootstrapAdmin =
    user.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified;

  const suggestedId = useMemo(() => generateSuggestedEmployeeId(user.uid), [user.uid]);

  const [employeeId, setEmployeeId] = useState(suggestedId);
  const [fullName, setFullName] = useState(user.displayName ?? '');
  const [trade, setTrade] = useState<string>(isBootstrapAdmin ? 'Project Admin' : 'Mason');
  const [phoneNumber, setPhoneNumber] = useState(user.phoneNumber ?? '');
  const [requestedRole, setRequestedRole] = useState<RequestedRole>('worker');
  const [submitting, setSubmitting] = useState(false);
  const [claimingInvite, setClaimingInvite] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (existingProfile || !user.phoneNumber) return;
    const { e164, phoneKey } = normalizePhoneForInvite(user.phoneNumber);
    if (!phoneKey) return;

    let cancelled = false;
    const tryClaimInvite = async () => {
      setClaimingInvite(true);
      try {
        const inviteRef = doc(db, 'employee_invites', phoneKey);
        const invSnap = await getDoc(inviteRef);
        if (!invSnap.exists() || cancelled) return;

        const inv = invSnap.data() as EmployeeInvite;
        if (inv.phoneNumber !== user.phoneNumber && inv.phoneNumber !== e164) return;
        if (inv.claimedByUid && inv.claimedByUid !== user.uid) return;

        const batch = writeBatch(db);
        batch.set(doc(db, 'employee_profiles', user.uid), {
          uid: user.uid,
          employeeId: inv.employeeId,
          fullName: inv.fullName,
          trade: inv.trade,
          assignedSite: inv.assignedSite ?? 'RNG Main Construction Site',
          role: inv.role,
          approvalStatus: inv.approvalStatus,
          accountStatus: inv.accountStatus,
          inviteKey: inv.phoneKey,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        batch.set(doc(db, 'employees', user.uid), {
          uid: user.uid,
          employeeId: inv.employeeId,
          fullName: inv.fullName,
          phoneNumber: user.phoneNumber,
          role: inv.role,
          approvalStatus: inv.approvalStatus,
          accountStatus: inv.accountStatus,
          inviteKey: inv.phoneKey,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (!inv.claimedByUid) {
          batch.update(inviteRef, {
            claimedByUid: user.uid,
            updatedAt: serverTimestamp(),
          });
        }

        await batch.commit();
        if (!cancelled) {
          onRegistered();
        }
      } catch {
        // Fallback to manual registration if no invite or already claimed
      } finally {
        if (!cancelled) {
          setClaimingInvite(false);
        }
      }
    };

    void tryClaimInvite();
    return () => {
      cancelled = true;
    };
  }, [existingProfile, onRegistered, user.phoneNumber, user.uid]);

  if (claimingInvite) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="w-12 h-12 rounded-2xl bg-[#0B1D3A] text-amber-400 flex items-center justify-center mb-3">
          <HardHat className="w-6 h-6" />
        </div>
        <p className="text-sm font-semibold text-slate-800">
          {lang === 'hi' ? 'आपका कर्मचारी खाता सक्रिय किया जा रहा है...' : 'Activating your employee profile...'}
        </p>
      </div>
    );
  }

  if (existingProfile && resolveAccountStatus(existingProfile) !== 'active') {
    const accountStatus = resolveAccountStatus(existingProfile);
    const isInactive = accountStatus === 'inactive';
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-6 shadow-sm space-y-5">
          <div className="flex items-center gap-3">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                isInactive ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'
              }`}
            >
              {isInactive ? <XCircle className="w-6 h-6" /> : <Clock className="w-6 h-6" />}
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-slate-900">
                {isInactive ? t.rejectedTitle : t.pendingTitle}
              </h1>
              <p className="text-xs font-medium text-slate-500">
                {translateAccountStatus(accountStatus, lang)}
              </p>
            </div>
          </div>

          <p className="text-sm text-slate-600 leading-relaxed">
            {isInactive ? t.rejectedDesc : t.pendingDesc}
          </p>

          {!isInactive && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs font-medium text-amber-950 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse shrink-0" />
              <span>{t.listeningLiveApproval}</span>
            </div>
          )}

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">{t.employeeIdLabel}</span>
              <span className="font-mono font-bold text-slate-900">{existingProfile.employeeId}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">{t.fullNameLabel}</span>
              <span className="font-semibold text-slate-900">{existingProfile.fullName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">{t.tradeLabel}</span>
              <span className="font-medium text-slate-800">
                {translateTrade(existingProfile.trade, lang)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">{t.requestedRoleLabel}</span>
              <span className="font-medium text-slate-800">
                {translateRole(existingProfile.requestedRole ?? existingProfile.role, lang)}
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">{t.assignedSiteLabel}</span>
              <span className="font-medium text-slate-800">
                {existingProfile.assignedSite ?? t.defaultSiteName}
              </span>
            </div>
          </div>

          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={onRefreshStatus}
              className="flex-1 min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-[#0B1D3A] text-white text-sm font-semibold hover:bg-[#132B52]"
            >
              <RefreshCw className="w-4 h-4" />
              <span>{t.refreshStatus}</span>
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              <LogOut className="w-4 h-4" />
              <span>{t.signOut}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const normalizedEmpId = employeeId.trim().toUpperCase();
    const trimmedName = fullName.trim();
    const effectivePhone = user.phoneNumber ?? phoneNumber.trim();

    if (
      !/^(RNG[0-9]{3,6}|RNG-[A-Z0-9-]+)$/.test(normalizedEmpId) ||
      normalizedEmpId.length < 3 ||
      normalizedEmpId.length > 20
    ) {
      setErrorMsg(
        lang === 'hi'
          ? 'कर्मचारी आईडी RNG001 प्रारूप में होनी चाहिए (उदा. RNG001)।'
          : 'Employee ID must follow RNG001 format (e.g. RNG001).'
      );
      return;
    }

    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setErrorMsg(
        lang === 'hi'
          ? 'कृपया अपना पूरा नाम दर्ज करें (कम से कम 2 अक्षर)।'
          : 'Please enter your full name (2 to 80 characters).'
      );
      return;
    }

    setSubmitting(true);
    try {
      if (user.phoneNumber) {
        const { phoneKey } = normalizePhoneForInvite(user.phoneNumber);
        if (phoneKey) {
          const invSnap = await getDoc(doc(db, 'employee_invites', phoneKey));
          if (invSnap.exists()) {
            const inv = invSnap.data() as EmployeeInvite;
            if (!inv.claimedByUid || inv.claimedByUid === user.uid) {
              const claimBatch = writeBatch(db);
              claimBatch.set(doc(db, 'employee_profiles', user.uid), {
                uid: user.uid,
                employeeId: inv.employeeId,
                fullName: inv.fullName,
                trade: inv.trade,
                assignedSite: inv.assignedSite ?? 'RNG Main Construction Site',
                role: inv.role,
                approvalStatus: inv.approvalStatus,
                accountStatus: inv.accountStatus,
                inviteKey: inv.phoneKey,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              claimBatch.set(doc(db, 'employees', user.uid), {
                uid: user.uid,
                employeeId: inv.employeeId,
                fullName: inv.fullName,
                phoneNumber: user.phoneNumber,
                role: inv.role,
                approvalStatus: inv.approvalStatus,
                accountStatus: inv.accountStatus,
                inviteKey: inv.phoneKey,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              if (!inv.claimedByUid) {
                claimBatch.update(doc(db, 'employee_invites', phoneKey), {
                  claimedByUid: user.uid,
                  updatedAt: serverTimestamp(),
                });
              }
              await claimBatch.commit();
              onRegistered();
              return;
            }
          }
        }
      }

      const batch = writeBatch(db);
      const profileRef = doc(db, 'employee_profiles', user.uid);
      const privateRef = doc(db, 'employees', user.uid);

      const officialRole = isBootstrapAdmin ? 'admin' : 'worker';
      const approvalStatus = isBootstrapAdmin ? 'approved' : 'pending';
      const accountStatus = isBootstrapAdmin ? 'active' : 'pending';

      const deviceInfo = getDeviceSummary();
      const gpsSnapshot = isBootstrapAdmin ? null : await tryGetCurrentGps();

      const profilePayload: Record<string, unknown> = {
        uid: user.uid,
        employeeId: normalizedEmpId,
        fullName: trimmedName,
        trade,
        role: officialRole,
        approvalStatus,
        accountStatus,
        deviceInfo,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (gpsSnapshot) {
        profilePayload.requestLat = gpsSnapshot.lat;
        profilePayload.requestLng = gpsSnapshot.lng;
        profilePayload.requestAccuracy = gpsSnapshot.accuracy;
      }
      if (!isBootstrapAdmin) {
        profilePayload.requestedRole = requestedRole;
      } else {
        profilePayload.approvedBy = user.uid;
      }

      const privatePayload: Record<string, unknown> = {
        uid: user.uid,
        employeeId: normalizedEmpId,
        fullName: trimmedName,
        role: officialRole,
        approvalStatus,
        accountStatus,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (effectivePhone.length > 0) {
        privatePayload.phoneNumber = effectivePhone.slice(0, 24);
      }
      if (user.email) {
        privatePayload.email = user.email.slice(0, 160);
      }

      batch.set(profileRef, profilePayload);
      batch.set(privateRef, privatePayload);

      if (isBootstrapAdmin) {
        const adminRef = doc(db, 'admins', user.uid);
        batch.set(adminRef, {
          uid: user.uid,
          email: user.email ?? '',
          addedBy: user.uid,
          createdAt: serverTimestamp(),
        });
      }

      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `employee_profiles/${user.uid}`);
      }

      onRegistered();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 p-6 sm:p-8 shadow-sm space-y-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-[#0B1D3A] text-amber-400 flex items-center justify-center shrink-0">
              <HardHat className="w-6 h-6" />
            </div>
            <div>
              <h1 className="font-display text-xl font-bold text-slate-900">
                {t.registerTitle}
              </h1>
              <p className="text-xs text-slate-500">{t.companyName}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[40px] flex items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
          >
            <LogOut className="w-4 h-4" />
            <span>{t.signOut}</span>
          </button>
        </div>

        <p className="text-sm text-slate-600 leading-relaxed">
          {isBootstrapAdmin
            ? lang === 'hi'
              ? 'आप मुख्य एडमिन खाते से जुड़े हैं। सबमिट करने पर आपकी एडमिन प्रोफ़ाइल तुरंत सक्रिय हो जाएगी।'
              : 'Signed in with primary Admin email. Submitting activates your Admin account immediately.'
            : t.registerSubtitle}
        </p>

        {!isBootstrapAdmin && user.phoneNumber && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-950 space-y-1">
            <div className="flex items-center gap-2 font-bold text-amber-900">
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
              <span>{t.unregisteredPhoneTitle}</span>
            </div>
            <p className="leading-relaxed text-amber-900/90">{t.unregisteredPhoneDesc}</p>
          </div>
        )}

        {!isBootstrapAdmin &&
          !user.phoneNumber &&
          typeof window !== 'undefined' &&
          window.sessionStorage.getItem('rng_login_mode') === 'admin' && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-900 space-y-1">
              <div className="flex items-center gap-2 font-bold text-rose-800">
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{t.adminNotAuthorizedTitle}</span>
              </div>
              <p className="leading-relaxed">{t.adminNotAuthorizedDesc}</p>
            </div>
          )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {t.employeeIdLabel}
              </label>
              <input
                type="text"
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value.toUpperCase())}
                required
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-slate-50 px-3.5 font-mono text-sm font-bold text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {t.phoneLabel}
              </label>
              <input
                type="tel"
                value={user.phoneNumber ?? phoneNumber}
                onChange={(e) => {
                  if (!user.phoneNumber) setPhoneNumber(e.target.value);
                }}
                readOnly={Boolean(user.phoneNumber)}
                placeholder="+91 9876543210"
                className={`w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 font-mono text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none ${
                  user.phoneNumber ? 'bg-slate-100 cursor-not-allowed' : 'bg-white'
                }`}
              />
              {user.phoneNumber && (
                <p className="mt-1 text-[11px] text-slate-500">{t.otpPhoneLockedNote}</p>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              {t.fullNameLabel}
            </label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder={t.fullNamePlaceholder}
              required
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                {t.tradeLabel}
              </label>
              <select
                value={trade}
                onChange={(e) => setTrade(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
              >
                {TRADES.map((item) => (
                  <option key={item} value={item}>
                    {translateTrade(item, lang)}
                  </option>
                ))}
              </select>
            </div>

            {!isBootstrapAdmin && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  {t.requestedRoleLabel}
                </label>
                <select
                  value={requestedRole}
                  onChange={(e) => setRequestedRole(e.target.value as RequestedRole)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                >
                  <option value="worker">{translateRole('worker', lang)}</option>
                  <option value="supervisor">{translateRole('supervisor', lang)}</option>
                </select>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 px-4 py-3 text-sm font-bold text-slate-950 shadow-sm transition-all"
          >
            <UserCheck className="w-4 h-4" />
            <span>{submitting ? t.submitting : t.submitRegistration}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
