import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Building2,
  CalendarDays,
  CalendarOff,
  Camera,
  CheckCircle2,
  Clock,
  LogIn,
  LogOut,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  translateRole,
  translateStatus,
  translateTrade,
  translations,
} from '../i18n/translations';
import {
  RNG_SITE_CONFIG,
  calculateHaversineMeters,
  getIstDateAndMonth,
  type SiteConfig,
} from '../shared/geofence';
import type {
  AttendanceRecord,
  EmployeeProfile,
  GeoPositionState,
  Language,
  ServerValidationResponse,
} from '../types/attendance';
import { getApiUrl } from '../utils/apiConfig';
import {
  calculateWorkingHours,
  computeMonthlyWorkSummary,
} from '../utils/employeeHelpers';
import { DEFAULT_SITE_CONFIG, subscribeLiveSiteSettings } from '../utils/siteSettings';
import { GeofenceRadar } from './GeofenceRadar';
import { SelfieCameraModal, isSafeImageSrc } from './SelfieCameraModal';
import { SelfieLightbox } from './SelfieLightbox';
import { StatusLabel } from './StatusLabel';

interface WorkerAttendanceViewProps {
  profile: EmployeeProfile;
  lang: Language;
}

const MAX_CLIENT_GPS_ACCURACY_METERS = 500;
const MAX_CHECKOUT_GPS_ACCURACY_METERS = 2000;
const WARN_CLIENT_GPS_ACCURACY_METERS = 150;

function formatIstTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', {
    timeZone: RNG_SITE_CONFIG.timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export const WorkerAttendanceView: React.FC<WorkerAttendanceViewProps> = ({
  profile,
  lang,
}) => {
  const t = translations[lang];
  const [istNow, setIstNow] = useState(() => getIstDateAndMonth());
  const [todayRecord, setTodayRecord] = useState<AttendanceRecord | null>(null);
  const [loadingRecord, setLoadingRecord] = useState(true);
  const [monthRecords, setMonthRecords] = useState<AttendanceRecord[]>([]);
  const [loadingMonth, setLoadingMonth] = useState(true);

  const [siteConfig, setSiteConfig] = useState<SiteConfig>(DEFAULT_SITE_CONFIG);
  const [geo, setGeo] = useState<GeoPositionState | null>(null);
  const [geoLoading, setGeoLoading] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const [showLeaveForm, setShowLeaveForm] = useState(false);
  const [leaveReason, setLeaveReason] = useState('');
  const [selfieModalMode, setSelfieModalMode] = useState<'check-in' | 'check-out' | null>(null);
  const [lightbox, setLightbox] = useState<{ src: string; title: string; meta: string } | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setIstNow(getIstDateAndMonth());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeLiveSiteSettings((nextSite) => {
      setSiteConfig(nextSite);
      setGeo((prev) => {
        if (!prev) return null;
        const distanceMeters = calculateHaversineMeters(
          prev.lat,
          prev.lng,
          nextSite.latitude,
          nextSite.longitude
        );
        return {
          ...prev,
          distanceMeters,
          withinGeofence: distanceMeters <= nextSite.radiusMeters,
        };
      });
    });
    return unsubscribe;
  }, []);

  const refreshGps = useCallback(() => {
    if (!('geolocation' in navigator)) {
      setGeoError(t.gpsUnavailable);
      return;
    }
    setGeoLoading(true);
    setGeoError(null);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracy = Math.round(pos.coords.accuracy * 10) / 10;
        const distanceMeters = calculateHaversineMeters(
          lat,
          lng,
          siteConfig.latitude,
          siteConfig.longitude
        );
        setGeo({
          lat,
          lng,
          accuracy,
          distanceMeters,
          withinGeofence: distanceMeters <= siteConfig.radiusMeters,
          capturedAt: new Date().toISOString(),
        });
        setGeoLoading(false);
      },
      (err) => {
        setGeoLoading(false);
        if (err.code === err.PERMISSION_DENIED) {
          setGeoError(t.gpsDenied);
        } else if (err.code === err.TIMEOUT) {
          setGeoError(t.gpsTimeout);
        } else {
          setGeoError(t.gpsUnavailable);
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  }, [siteConfig.latitude, siteConfig.longitude, siteConfig.radiusMeters, t.gpsDenied, t.gpsTimeout, t.gpsUnavailable]);

  useEffect(() => {
    refreshGps();
  }, [refreshGps]);

  useEffect(() => {
    const recordId = `${istNow.date}_${profile.uid}`;
    const docRef = doc(db, 'attendance', recordId);
    setLoadingRecord(true);

    const unsubscribe = onSnapshot(
      docRef,
      (snap) => {
        if (snap.exists()) {
          setTodayRecord(snap.data() as AttendanceRecord);
        } else {
          setTodayRecord(null);
        }
        setLoadingRecord(false);
      },
      (err) => {
        setLoadingRecord(false);
        handleFirestoreError(err, OperationType.GET, `attendance/${recordId}`);
      }
    );

    return unsubscribe;
  }, [istNow.date, profile.uid]);

  useEffect(() => {
    setLoadingMonth(true);
    const q = query(
      collection(db, 'attendance'),
      where('uid', '==', profile.uid),
      where('month', '==', istNow.month),
      limit(45)
    );

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as AttendanceRecord)
          .sort((a, b) => b.date.localeCompare(a.date));
        setMonthRecords(list);
        setLoadingMonth(false);
      },
      (err) => {
        setLoadingMonth(false);
        handleFirestoreError(err, OperationType.LIST, 'attendance');
      }
    );

    return unsubscribe;
  }, [istNow.month, profile.uid]);

  const monthSummary = useMemo(
    () => computeMonthlyWorkSummary(monthRecords),
    [monthRecords]
  );

  const todayWorkingHours = useMemo(
    () => calculateWorkingHours(todayRecord?.checkInTime, todayRecord?.checkOutTime),
    [todayRecord?.checkInTime, todayRecord?.checkOutTime]
  );

  const isCriticallyInaccurate = Boolean(
    geo && geo.accuracy > MAX_CLIENT_GPS_ACCURACY_METERS
  );
  const isAccuracyWarning = Boolean(
    geo &&
      geo.accuracy > WARN_CLIENT_GPS_ACCURACY_METERS &&
      geo.accuracy <= MAX_CLIENT_GPS_ACCURACY_METERS
  );

  const startCheckInFlow = () => {
    setActionError(null);
    setActionSuccess(null);

    if (!geo) {
      refreshGps();
      setActionError(t.locatingGps);
      return;
    }
    if (geo.accuracy > MAX_CLIENT_GPS_ACCURACY_METERS) {
      setActionError(t.gpsTooInaccurateError.replace('{acc}', String(geo.accuracy)));
      return;
    }
    if (!geo.withinGeofence) {
      setActionError(
        t.outsideCheckInBlocked
          .replace('{dist}', String(geo.distanceMeters))
          .replace('{radius}', String(siteConfig.radiusMeters))
      );
      return;
    }
    setSelfieModalMode('check-in');
  };

  const startCheckOutFlow = () => {
    if (!todayRecord) return;
    setActionError(null);
    setActionSuccess(null);

    if (!geo) {
      refreshGps();
      setActionError(t.locatingGps);
      return;
    }
    if (geo.accuracy > MAX_CHECKOUT_GPS_ACCURACY_METERS) {
      setActionError(t.gpsTooInaccurateError.replace('{acc}', String(geo.accuracy)));
      return;
    }
    setSelfieModalMode('check-out');
  };

  const executeCheckIn = async (selfieDataUrl: string) => {
    if (!geo) return;
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    setSubmitting(true);
    try {
      const idToken = await currentUser.getIdToken();
      const response = await fetch(getApiUrl('/api/attendance/validate-check-in'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          lat: geo.lat,
          lng: geo.lng,
          accuracy: geo.accuracy,
          siteLat: siteConfig.latitude,
          siteLng: siteConfig.longitude,
          siteRadiusMeters: siteConfig.radiusMeters,
        }),
      });

      const validation = (await response.json()) as ServerValidationResponse;
      if (!response.ok || !validation.ok || !validation.signature) {
        setActionError(
          validation.message ||
            t.outsideCheckInBlocked
              .replace('{dist}', String(validation.distanceMeters ?? geo.distanceMeters))
              .replace('{radius}', String(validation.radiusMeters ?? siteConfig.radiusMeters))
        );
        return;
      }

      const recordId = `${validation.date}_${profile.uid}`;
      const recordRef = doc(db, 'attendance', recordId);

      try {
        await setDoc(recordRef, {
          recordId,
          uid: profile.uid,
          employeeId: profile.employeeId,
          employeeName: profile.fullName,
          trade: profile.trade,
          date: validation.date,
          month: validation.month ?? validation.date.slice(0, 7),
          status: 'present',
          siteId: RNG_SITE_CONFIG.siteId,
          appliedRadiusMeters: validation.radiusMeters ?? siteConfig.radiusMeters,
          checkInTime: validation.serverTimeIso,
          checkInLat: validation.lat ?? geo.lat,
          checkInLng: validation.lng ?? geo.lng,
          checkInAccuracy: geo.accuracy,
          checkInDistanceM: validation.distanceMeters,
          checkInSelfie: selfieDataUrl,
          checkInSignature: validation.signature,
          markedByUid: profile.uid,
          markedByRole: profile.role,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `attendance/${recordId}`);
      }

      setActionSuccess(
        lang === 'hi'
          ? `सेल्फ़ी व GPS चेक-इन दर्ज (${validation.distanceMeters} मी.)।`
          : `Check-In verified with selfie at ${validation.distanceMeters}m from site.`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Check-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const executeCheckOut = async (selfieDataUrl: string) => {
    if (!todayRecord || !geo) return;
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    setSubmitting(true);
    try {
      const idToken = await currentUser.getIdToken();
      const response = await fetch(getApiUrl('/api/attendance/validate-check-out'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          lat: geo.lat,
          lng: geo.lng,
          accuracy: geo.accuracy,
          checkInTime: todayRecord.checkInTime,
          siteLat: siteConfig.latitude,
          siteLng: siteConfig.longitude,
          siteRadiusMeters: siteConfig.radiusMeters,
        }),
      });

      const validation = (await response.json()) as ServerValidationResponse;
      if (!response.ok || !validation.ok || !validation.signature) {
        setActionError(validation.message || 'Check-out validation failed.');
        return;
      }

      const recordRef = doc(db, 'attendance', todayRecord.recordId);
      const nextStatus =
        validation.recommendedStatus === 'half_day' ? 'half_day' : 'present';

      try {
        await updateDoc(recordRef, {
          checkOutTime: validation.serverTimeIso,
          checkOutLat: validation.lat ?? geo.lat,
          checkOutLng: validation.lng ?? geo.lng,
          checkOutAccuracy: geo.accuracy,
          checkOutDistanceM: validation.distanceMeters,
          checkOutSelfie: selfieDataUrl,
          checkOutSignature: validation.signature,
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `attendance/${todayRecord.recordId}`);
      }

      setActionSuccess(
        lang === 'hi'
          ? `सेल्फ़ी व GPS चेक-आउट दर्ज (${validation.distanceMeters} मी. साइट से)।`
          : `Check-Out recorded with selfie (${validation.distanceMeters}m from site).`
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Check-out failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setActionSuccess(null);
    setSubmitting(true);

    try {
      const recordId = `${istNow.date}_${profile.uid}`;
      const recordRef = doc(db, 'attendance', recordId);
      const payload: Record<string, unknown> = {
        recordId,
        uid: profile.uid,
        employeeId: profile.employeeId,
        employeeName: profile.fullName,
        trade: profile.trade,
        date: istNow.date,
        month: istNow.month,
        status: 'leave',
        siteId: RNG_SITE_CONFIG.siteId,
        markedByUid: profile.uid,
        markedByRole: profile.role,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (leaveReason.trim().length > 0) {
        payload.notes = leaveReason.trim().slice(0, 240);
      }

      try {
        await setDoc(recordRef, payload);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `attendance/${recordId}`);
      }

      setShowLeaveForm(false);
      setLeaveReason('');
      setActionSuccess(
        lang === 'hi' ? 'आज का अवकाश दर्ज हो गया।' : 'Leave marked for today.'
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not mark leave.');
    } finally {
      setSubmitting(false);
    }
  };

  const hasCheckedIn = Boolean(todayRecord?.checkInTime);
  const hasCheckedOut = Boolean(todayRecord?.checkOutTime);
  const isLeaveOrAbsent =
    todayRecord?.status === 'leave' || todayRecord?.status === 'absent';
  const assignedSite = profile.assignedSite?.trim() || siteConfig.siteName || t.defaultSiteName;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 space-y-5">
          <GeofenceRadar
            lang={lang}
            siteConfig={siteConfig}
            assignedSite={assignedSite}
            geo={geo}
            geoLoading={geoLoading}
            geoError={geoError}
            onRefreshGps={refreshGps}
          />

          <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono text-xs font-bold text-[#0B1D3A]">
                  {profile.employeeId}
                </p>
                <h2 className="font-display text-lg font-bold text-slate-900 mt-0.5 truncate">
                  {profile.fullName}
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  {translateTrade(profile.trade, lang)} · {translateRole(profile.role, lang)}
                </p>
              </div>
              <div className="text-right shrink-0">
                <div className="font-mono text-lg font-bold tabular-nums text-[#0B1D3A]">
                  {istNow.timeFormatted}
                </div>
                <div className="font-mono text-xs text-slate-500 tabular-nums">
                  {istNow.date} IST
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center gap-2 text-xs text-slate-700">
              <Building2 className="w-4 h-4 text-[#0B1D3A] shrink-0" />
              <span className="text-slate-500">{t.assignedSiteLabel}:</span>
              <span className="font-semibold text-slate-900 truncate">{assignedSite}</span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 space-y-5">
          <div className="rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 shadow-sm space-y-5">
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  {t.todayStatus}
                </h2>
                <p className="font-mono text-xs text-slate-500 tabular-nums mt-0.5">
                  {istNow.date}
                </p>
              </div>
              <StatusLabel status={todayRecord?.status ?? 'unmarked'} lang={lang} />
            </div>

            {isCriticallyInaccurate && geo && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>
                  {t.gpsTooInaccurateError.replace('{acc}', String(geo.accuracy))}
                </span>
              </div>
            )}

            {isAccuracyWarning && geo && (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  {t.gpsLowAccuracyBanner.replace('{acc}', String(geo.accuracy))}
                </span>
              </div>
            )}

            {loadingRecord ? (
              <div className="py-8 text-center text-sm text-slate-500">
                {lang === 'hi' ? 'डेटा लोड हो रहा है...' : 'Loading attendance record...'}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                      <LogIn className="w-3.5 h-3.5 text-emerald-600" />
                      <span>{t.checkedInAt}</span>
                    </div>
                    <div className="mt-1.5 font-mono text-lg font-bold tabular-nums text-slate-900">
                      {formatIstTime(todayRecord?.checkInTime)}
                    </div>
                    {todayRecord?.checkInDistanceM !== undefined && (
                      <div className="mt-1 font-mono text-[11px] text-slate-500 tabular-nums">
                        {todayRecord.checkInDistanceM} {t.metersUnit} · {t.serverVerified}
                      </div>
                    )}
                  </div>
                  {isSafeImageSrc(todayRecord?.checkInSelfie) && (
                    <button
                      type="button"
                      onClick={() =>
                        setLightbox({
                          src: todayRecord!.checkInSelfie!,
                          title: `${profile.fullName} — ${t.selfieInLabel}`,
                          meta: `${istNow.date} · ${formatIstTime(todayRecord!.checkInTime)}`,
                        })
                      }
                      className="w-12 h-12 rounded-xl overflow-hidden border border-slate-200 hover:border-amber-400 shrink-0"
                    >
                      <img
                        src={todayRecord!.checkInSelfie}
                        alt={t.selfieInLabel}
                        className="w-full h-full object-cover"
                      />
                    </button>
                  )}
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                      <LogOut className="w-3.5 h-3.5 text-amber-600" />
                      <span>{t.checkedOutAt}</span>
                    </div>
                    <div className="mt-1.5 font-mono text-lg font-bold tabular-nums text-slate-900">
                      {formatIstTime(todayRecord?.checkOutTime)}
                    </div>
                    {todayRecord?.checkOutDistanceM !== undefined && (
                      <div className="mt-1 font-mono text-[11px] text-slate-500 tabular-nums">
                        {t.distanceFromSiteShort.replace('{dist}', String(todayRecord.checkOutDistanceM))}
                      </div>
                    )}
                  </div>
                  {isSafeImageSrc(todayRecord?.checkOutSelfie) && (
                    <button
                      type="button"
                      onClick={() =>
                        setLightbox({
                          src: todayRecord!.checkOutSelfie!,
                          title: `${profile.fullName} — ${t.selfieOutLabel}`,
                          meta: `${istNow.date} · ${formatIstTime(todayRecord!.checkOutTime)}`,
                        })
                      }
                      className="w-12 h-12 rounded-xl overflow-hidden border border-slate-200 hover:border-amber-400 shrink-0"
                    >
                      <img
                        src={todayRecord!.checkOutSelfie}
                        alt={t.selfieOutLabel}
                        className="w-full h-full object-cover"
                      />
                    </button>
                  )}
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                    <Clock className="w-3.5 h-3.5 text-[#0B1D3A]" />
                    <span>{t.workingHours}</span>
                  </div>
                  <div className="mt-1.5 font-mono text-lg font-bold tabular-nums text-[#0B1D3A]">
                    {todayWorkingHours}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {hasCheckedIn && !hasCheckedOut
                      ? lang === 'hi'
                        ? 'ड्यूटी जारी'
                        : 'Shift in progress'
                      : translateStatus(todayRecord?.status ?? 'unmarked', lang)}
                  </div>
                </div>
              </div>
            )}

            {actionError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3.5 text-xs text-rose-800 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{actionError}</span>
              </div>
            )}

            {actionSuccess && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-800 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{actionSuccess}</span>
              </div>
            )}

            {!loadingRecord && !todayRecord && (
              <div className="space-y-3">
                {geo && !geo.withinGeofence && (
                  <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">
                    {t.outsideCheckInBlocked
                      .replace('{dist}', String(geo.distanceMeters))
                      .replace('{radius}', String(siteConfig.radiusMeters))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={startCheckInFlow}
                  disabled={
                    submitting || !geo || !geo.withinGeofence || isCriticallyInaccurate
                  }
                  className="w-full min-h-[52px] flex items-center justify-center gap-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:bg-slate-200 disabled:text-slate-500 px-5 py-3 text-base font-bold text-slate-950 shadow-sm active:scale-[0.99] transition-all"
                >
                  <Camera className="w-5 h-5" />
                  <span>{submitting ? t.checkingIn : t.checkInBtn}</span>
                </button>

                {!showLeaveForm ? (
                  <button
                    type="button"
                    onClick={() => setShowLeaveForm(true)}
                    className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-4 py-2.5 text-sm font-semibold text-slate-700 transition-colors"
                  >
                    <CalendarOff className="w-4 h-4" />
                    <span>{t.applyLeaveBtn}</span>
                  </button>
                ) : (
                  <form
                    onSubmit={handleMarkLeave}
                    className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3"
                  >
                    <input
                      type="text"
                      value={leaveReason}
                      onChange={(e) => setLeaveReason(e.target.value)}
                      placeholder={t.leaveNotePrompt}
                      maxLength={200}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                    />
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={submitting}
                        className="flex-1 min-h-[44px] rounded-xl bg-[#0B1D3A] text-white text-sm font-semibold hover:bg-[#132B52]"
                      >
                        {t.confirmLeave}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowLeaveForm(false)}
                        className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        {t.cancel}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {!loadingRecord &&
              hasCheckedIn &&
              !hasCheckedOut &&
              todayRecord?.status === 'present' && (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={startCheckOutFlow}
                    disabled={
                      submitting ||
                      !geo ||
                      Boolean(geo && geo.accuracy > MAX_CHECKOUT_GPS_ACCURACY_METERS)
                    }
                    className="w-full min-h-[52px] flex items-center justify-center gap-2.5 rounded-xl bg-[#0B1D3A] hover:bg-[#132B52] disabled:bg-slate-200 disabled:text-slate-500 px-5 py-3 text-base font-bold text-white shadow-sm active:scale-[0.99] transition-all"
                  >
                    <Camera className="w-5 h-5 text-amber-400" />
                    <span>{submitting ? t.checkingOut : t.checkOutBtn}</span>
                  </button>
                  <p className="text-[11px] text-center text-slate-500">
                    {t.checkOutAnywhereNote}
                  </p>
                </div>
              )}

            {!loadingRecord && (hasCheckedOut || isLeaveOrAbsent) && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 flex items-center gap-3 text-sm text-slate-700">
                {isLeaveOrAbsent ? (
                  <Clock className="w-5 h-5 text-slate-500 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                )}
                <span>
                  {todayRecord?.notes
                    ? `${t.alreadyCompleted} — ${todayRecord.notes}`
                    : t.alreadyCompleted}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Monthly Summary + Recent History inside Worker Dashboard */}
      <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-5 h-5 text-[#0B1D3A]" />
            <h3 className="font-display text-base font-bold text-slate-900">
              {t.monthlySummaryTitle}
            </h3>
          </div>
          <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
            {istNow.month}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-xl bg-[#0B1D3A] text-white p-3">
            <div className="text-xs font-medium text-amber-300">{t.totalWorkingDays}</div>
            <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
              {monthSummary.totalWorkingDays}
            </div>
          </div>
          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3">
            <div className="text-xs font-medium text-emerald-800">
              {translateStatus('present', lang)}
            </div>
            <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-900">
              {monthSummary.present}
            </div>
          </div>
          <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3">
            <div className="text-xs font-medium text-amber-800">
              {translateStatus('half_day', lang)}
            </div>
            <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-900">
              {monthSummary.halfDay}
            </div>
          </div>
          <div className="rounded-xl bg-sky-50/70 border border-sky-200 p-3">
            <div className="text-xs font-medium text-sky-800">
              {translateStatus('leave', lang)}
            </div>
            <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-sky-900">
              {monthSummary.leave}
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            {t.recentAttendanceTitle}
          </h4>
          {loadingMonth ? (
            <p className="text-xs text-slate-500 py-3">
              {lang === 'hi' ? 'डेटा लोड हो रहा है...' : 'Loading monthly records...'}
            </p>
          ) : monthRecords.length === 0 ? (
            <p className="text-xs text-slate-500 py-3">{t.noRecordsFound}</p>
          ) : (
            <div className="rounded-xl border border-slate-200 divide-y divide-slate-100">
              {monthRecords.slice(0, 10).map((rec) => (
                <div
                  key={rec.recordId}
                  className="p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-slate-900 tabular-nums">
                      {rec.date}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-slate-600 tabular-nums">
                      {formatIstTime(rec.checkInTime)} — {formatIstTime(rec.checkOutTime)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono font-semibold text-[#0B1D3A] tabular-nums">
                      {calculateWorkingHours(rec.checkInTime, rec.checkOutTime)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {isSafeImageSrc(rec.checkInSelfie) && (
                      <button
                        type="button"
                        onClick={() =>
                          setLightbox({
                            src: rec.checkInSelfie!,
                            title: `${profile.fullName} — ${t.selfieInLabel}`,
                            meta: `${rec.date} · ${formatIstTime(rec.checkInTime)}`,
                          })
                        }
                        className="w-8 h-8 rounded-lg overflow-hidden border border-slate-200 shrink-0"
                        title={t.selfieInLabel}
                      >
                        <img
                          src={rec.checkInSelfie}
                          alt={t.selfieInLabel}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    )}
                    {isSafeImageSrc(rec.checkOutSelfie) && (
                      <button
                        type="button"
                        onClick={() =>
                          setLightbox({
                            src: rec.checkOutSelfie!,
                            title: `${profile.fullName} — ${t.selfieOutLabel}`,
                            meta: `${rec.date} · ${formatIstTime(rec.checkOutTime)}`,
                          })
                        }
                        className="w-8 h-8 rounded-lg overflow-hidden border border-slate-200 shrink-0"
                        title={t.selfieOutLabel}
                      >
                        <img
                          src={rec.checkOutSelfie}
                          alt={t.selfieOutLabel}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    )}
                    <StatusLabel status={rec.status} lang={lang} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <SelfieCameraModal
        isOpen={selfieModalMode !== null}
        mode={selfieModalMode ?? 'check-in'}
        lang={lang}
        onCancel={() => setSelfieModalMode(null)}
        onCaptureComplete={(dataUrl) => {
          const mode = selfieModalMode;
          setSelfieModalMode(null);
          if (mode === 'check-in') {
            void executeCheckIn(dataUrl);
          } else if (mode === 'check-out') {
            void executeCheckOut(dataUrl);
          }
        }}
      />

      <SelfieLightbox
        src={lightbox?.src ?? null}
        title={lightbox?.title}
        meta={lightbox?.meta}
        onClose={() => setLightbox(null)}
      />
    </div>
  );
};
