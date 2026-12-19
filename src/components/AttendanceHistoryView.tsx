import React, { useEffect, useMemo, useState } from 'react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { Calendar, FileSpreadsheet, FileText } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { translateTrade, translations } from '../i18n/translations';
import { RNG_SITE_CONFIG, getIstDateAndMonth } from '../shared/geofence';
import type { AttendanceRecord, EmployeeProfile, Language } from '../types/attendance';
import {
  calculateWorkingHours,
  computeMonthlyWorkSummary,
  dedupeProfilesByEmployeeId,
} from '../utils/employeeHelpers';
import { exportAttendanceExcel, exportAttendancePDF } from '../utils/reportExport';
import { isSafeImageSrc } from './SelfieCameraModal';
import { SelfieLightbox } from './SelfieLightbox';
import { StatusLabel } from './StatusLabel';

interface AttendanceHistoryViewProps {
  profile: EmployeeProfile;
  lang: Language;
}

function formatShortIst(iso?: string): string {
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

export const AttendanceHistoryView: React.FC<AttendanceHistoryViewProps> = ({
  profile,
  lang,
}) => {
  const t = translations[lang];
  const isManager = profile.role === 'admin' || profile.role === 'supervisor';

  const [selectedMonth, setSelectedMonth] = useState(() => getIstDateAndMonth().month);
  const [selectedUid, setSelectedUid] = useState<string>('all');
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [employees, setEmployees] = useState<EmployeeProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [lightbox, setLightbox] = useState<{ src: string; title: string; meta: string } | null>(null);

  useEffect(() => {
    if (!isManager) return;
    const loadRoster = async () => {
      try {
        const q = query(
          collection(db, 'employee_profiles'),
          where('approvalStatus', '==', 'approved'),
          limit(200)
        );
        const snap = await getDocs(q);
        const list = dedupeProfilesByEmployeeId(
          snap.docs.map((d) => d.data() as EmployeeProfile)
        );
        setEmployees(list);
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'employee_profiles');
      }
    };
    void loadRoster();
  }, [isManager]);

  useEffect(() => {
    const loadMonth = async () => {
      setLoading(true);
      try {
        const baseRef = collection(db, 'attendance');
        const q = isManager
          ? selectedUid !== 'all'
            ? query(
                baseRef,
                where('uid', '==', selectedUid),
                where('month', '==', selectedMonth),
                limit(200)
              )
            : query(baseRef, where('month', '==', selectedMonth), limit(500))
          : query(
              baseRef,
              where('uid', '==', profile.uid),
              where('month', '==', selectedMonth),
              limit(100)
            );

        const snap = await getDocs(q);
        const items = snap.docs
          .map((d) => d.data() as AttendanceRecord)
          .sort((a, b) => b.date.localeCompare(a.date));
        setRecords(items);
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, 'attendance');
      } finally {
        setLoading(false);
      }
    };
    void loadMonth();
  }, [isManager, profile.uid, selectedMonth, selectedUid]);

  const summary = useMemo(() => computeMonthlyWorkSummary(records), [records]);

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Calendar className="w-5 h-5 text-[#0B1D3A]" />
            <h2 className="font-display text-lg font-bold text-slate-900">
              {t.monthlyHistoryTitle}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportAttendancePDF(records, selectedMonth, lang)}
              disabled={records.length === 0}
              className="min-h-[40px] flex items-center gap-1.5 rounded-xl bg-[#0B1D3A] hover:bg-[#132B52] disabled:opacity-40 px-3.5 py-2 text-xs font-semibold text-white transition-colors"
            >
              <FileText className="w-4 h-4 text-amber-400" />
              <span>{t.exportPdf}</span>
            </button>
            <button
              type="button"
              onClick={() => exportAttendanceExcel(records, selectedMonth)}
              disabled={records.length === 0}
              className="min-h-[40px] flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 px-3.5 py-2 text-xs font-semibold text-slate-800 transition-colors"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
              <span>{t.exportExcel}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              {t.selectMonth}
            </label>
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
            />
          </div>

          {isManager && (
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                {t.filterEmployee}
              </label>
              <select
                value={selectedUid}
                onChange={(e) => setSelectedUid(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
              >
                <option value="all">{t.allEmployees}</option>
                {employees.map((emp) => (
                  <option key={emp.uid} value={emp.uid}>
                    {emp.employeeId} — {emp.fullName}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-1">
          <div className="rounded-xl bg-[#0B1D3A] text-white p-3">
            <div className="text-xs font-medium text-amber-300">
              {t.totalWorkingDays}
            </div>
            <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
              {summary.totalWorkingDays}
            </div>
          </div>
          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3">
            <div className="text-xs font-medium text-emerald-800">
              {lang === 'hi' ? 'उपस्थित' : 'Present'}
            </div>
            <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-900">
              {summary.present}
            </div>
          </div>
          <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3">
            <div className="text-xs font-medium text-amber-800">
              {lang === 'hi' ? 'आधा दिन' : 'Half Day'}
            </div>
            <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-900">
              {summary.halfDay}
            </div>
          </div>
          <div className="rounded-xl bg-rose-50/70 border border-rose-200 p-3">
            <div className="text-xs font-medium text-rose-800">
              {lang === 'hi' ? 'अनुपस्थित' : 'Absent'}
            </div>
            <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-rose-900">
              {summary.absent}
            </div>
          </div>
          <div className="rounded-xl bg-sky-50/70 border border-sky-200 p-3">
            <div className="text-xs font-medium text-sky-800">
              {lang === 'hi' ? 'अवकाश' : 'Leave'}
            </div>
            <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-sky-900">
              {summary.leave}
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {lang === 'hi' ? 'इतिहास लोड हो रहा है...' : 'Loading attendance history...'}
          </div>
        ) : records.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {t.noRecordsFound}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {records.map((rec) => (
              <div
                key={rec.recordId}
                className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 hover:bg-slate-50/60 transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono font-bold text-slate-900 tabular-nums">
                      {rec.date}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{rec.employeeId}</span>
                    <span aria-hidden="true">·</span>
                    <span className="truncate">{translateTrade(rec.trade, lang)}</span>
                  </div>
                  <div className="mt-1 font-semibold text-sm text-slate-900 truncate">
                    {rec.employeeName}
                  </div>
                  {rec.notes && (
                    <p className="mt-0.5 text-xs text-slate-500 truncate">{rec.notes}</p>
                  )}
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 flex-wrap">
                  <div className="flex items-center gap-1.5">
                    {isSafeImageSrc(rec.checkInSelfie) && (
                      <button
                        type="button"
                        onClick={() =>
                          setLightbox({
                            src: rec.checkInSelfie!,
                            title: `${rec.employeeName} — ${t.selfieInLabel}`,
                            meta: `${rec.date} · ${formatShortIst(rec.checkInTime)}${
                              rec.checkInDistanceM !== undefined ? ` · ${rec.checkInDistanceM}m` : ''
                            }`,
                          })
                        }
                        className="w-9 h-9 rounded-lg overflow-hidden border border-slate-200 hover:border-amber-400 shrink-0"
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
                            title: `${rec.employeeName} — ${t.selfieOutLabel}`,
                            meta: `${rec.date} · ${formatShortIst(rec.checkOutTime)}${
                              rec.checkOutDistanceM !== undefined ? ` · ${rec.checkOutDistanceM}m` : ''
                            }`,
                          })
                        }
                        className="w-9 h-9 rounded-lg overflow-hidden border border-slate-200 hover:border-amber-400 shrink-0"
                        title={t.selfieOutLabel}
                      >
                        <img
                          src={rec.checkOutSelfie}
                          alt={t.selfieOutLabel}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    )}
                  </div>
                  <div className="text-right">
                    <div className="font-mono text-xs text-slate-600 tabular-nums">
                      {formatShortIst(rec.checkInTime)} — {formatShortIst(rec.checkOutTime)} ·{' '}
                      <span className="font-semibold text-[#0B1D3A]">
                        {calculateWorkingHours(rec.checkInTime, rec.checkOutTime)}
                      </span>
                    </div>
                    {(rec.checkInDistanceM !== undefined || rec.checkOutDistanceM !== undefined) && (
                      <div className="font-mono text-[10px] text-slate-400 tabular-nums">
                        {rec.checkInDistanceM !== undefined ? `In: ${rec.checkInDistanceM}m` : ''}
                        {rec.checkInDistanceM !== undefined && rec.checkOutDistanceM !== undefined ? ' · ' : ''}
                        {rec.checkOutDistanceM !== undefined ? `Out: ${rec.checkOutDistanceM}m` : ''}
                      </div>
                    )}
                  </div>
                  <StatusLabel status={rec.status} lang={lang} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <SelfieLightbox
        src={lightbox?.src ?? null}
        title={lightbox?.title}
        meta={lightbox?.meta}
        onClose={() => setLightbox(null)}
      />
    </div>
  );
};
