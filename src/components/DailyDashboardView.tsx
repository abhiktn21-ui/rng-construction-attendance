import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ClipboardCheck,
  Edit3,
  FileSpreadsheet,
  FileText,
  Search,
  Users,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { translateStatus, translateTrade, translations } from '../i18n/translations';
import { RNG_SITE_CONFIG, getIstDateAndMonth } from '../shared/geofence';
import type {
  AttendanceRecord,
  AttendanceStatus,
  EmployeeProfile,
  Language,
} from '../types/attendance';
import { dedupeProfilesByEmployeeId } from '../utils/employeeHelpers';
import { exportAttendanceExcel, exportAttendancePDF } from '../utils/reportExport';
import { isSafeImageSrc } from './SelfieCameraModal';
import { SelfieLightbox } from './SelfieLightbox';
import { StatusLabel } from './StatusLabel';

interface DailyDashboardViewProps {
  profile: EmployeeProfile;
  lang: Language;
  onOpenEmployeeManagement?: () => void;
}

function formatShortTime(iso?: string): string {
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

export const DailyDashboardView: React.FC<DailyDashboardViewProps> = ({
  profile,
  lang,
  onOpenEmployeeManagement,
}) => {
  const t = translations[lang];
  const [selectedDate, setSelectedDate] = useState(() => getIstDateAndMonth().date);
  const [searchQuery, setSearchQuery] = useState('');
  const [employees, setEmployees] = useState<EmployeeProfile[]>([]);
  const [recordsByUid, setRecordsByUid] = useState<Record<string, AttendanceRecord>>({});
  const [recordsByEmpId, setRecordsByEmpId] = useState<Record<string, AttendanceRecord>>({});
  const [loading, setLoading] = useState(true);

  const [editingEmp, setEditingEmp] = useState<EmployeeProfile | null>(null);
  const [editStatus, setEditStatus] = useState<AttendanceStatus>('present');
  const [editNotes, setEditNotes] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; title: string; meta: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const empQuery = query(
        collection(db, 'employee_profiles'),
        where('approvalStatus', '==', 'approved'),
        limit(250)
      );
      const attQuery = query(
        collection(db, 'attendance'),
        where('date', '==', selectedDate),
        limit(250)
      );

      const [empSnap, attSnap] = await Promise.all([getDocs(empQuery), getDocs(attQuery)]);

      const empList = dedupeProfilesByEmployeeId(
        empSnap.docs.map((d) => d.data() as EmployeeProfile)
      );
      setEmployees(empList);

      const mapUid: Record<string, AttendanceRecord> = {};
      const mapEmpId: Record<string, AttendanceRecord> = {};
      for (const d of attSnap.docs) {
        const rec = d.data() as AttendanceRecord;
        mapUid[rec.uid] = rec;
        mapEmpId[rec.employeeId] = rec;
      }
      setRecordsByUid(mapUid);
      setRecordsByEmpId(mapEmpId);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'attendance');
    } finally {
      setLoading(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter(
      (emp) =>
        emp.fullName.toLowerCase().includes(q) ||
        emp.employeeId.toLowerCase().includes(q) ||
        emp.trade.toLowerCase().includes(q)
    );
  }, [employees, searchQuery]);

  const dailyRecordsList = useMemo(
    () => Object.values(recordsByUid).sort((a, b) => a.employeeId.localeCompare(b.employeeId)),
    [recordsByUid]
  );

  const counts = useMemo(() => {
    let present = 0;
    let half_day = 0;
    let absent = 0;
    let leave = 0;
    let unmarked = 0;

    for (const emp of employees) {
      const rec = recordsByUid[emp.uid] ?? recordsByEmpId[emp.employeeId];
      if (!rec) unmarked += 1;
      else if (rec.status === 'present') present += 1;
      else if (rec.status === 'half_day') half_day += 1;
      else if (rec.status === 'absent') absent += 1;
      else if (rec.status === 'leave') leave += 1;
    }

    return { total: employees.length, present, half_day, absent, leave, unmarked };
  }, [employees, recordsByUid, recordsByEmpId]);

  const openEditor = (emp: EmployeeProfile) => {
    const existing = recordsByUid[emp.uid] ?? recordsByEmpId[emp.employeeId];
    setEditingEmp(emp);
    setEditStatus(existing?.status ?? 'present');
    setEditNotes(existing?.notes ?? '');
  };

  const handleSaveStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmp) return;
    setSavingEdit(true);

    const existing = recordsByUid[editingEmp.uid] ?? recordsByEmpId[editingEmp.employeeId];
    const recordId = existing?.recordId ?? `${selectedDate}_${editingEmp.uid}`;
    const recordRef = doc(db, 'attendance', recordId);

    try {
      if (existing) {
        const updatePayload: Record<string, unknown> = {
          status: editStatus,
          markedByUid: profile.uid,
          markedByRole: profile.role,
          notes: editNotes.trim().slice(0, 240),
          updatedAt: serverTimestamp(),
        };
        try {
          await updateDoc(recordRef, updatePayload);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `attendance/${recordId}`);
        }
      } else {
        const createPayload: Record<string, unknown> = {
          recordId,
          uid: editingEmp.uid,
          employeeId: editingEmp.employeeId,
          employeeName: editingEmp.fullName,
          trade: editingEmp.trade,
          date: selectedDate,
          month: selectedDate.slice(0, 7),
          status: editStatus,
          siteId: RNG_SITE_CONFIG.siteId,
          markedByUid: profile.uid,
          markedByRole: profile.role,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (editNotes.trim().length > 0) {
          createPayload.notes = editNotes.trim().slice(0, 240);
        }
        try {
          await setDoc(recordRef, createPayload);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `attendance/${recordId}`);
        }
      }
      setEditingEmp(null);
      await loadData();
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <ClipboardCheck className="w-5 h-5 text-[#0B1D3A]" />
            <h2 className="font-display text-lg font-bold text-slate-900">
              {t.dailyDashboardTitle}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {profile.role === 'admin' && onOpenEmployeeManagement && (
              <button
                type="button"
                onClick={onOpenEmployeeManagement}
                className="min-h-[40px] flex items-center gap-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 px-3.5 py-2 text-xs font-bold text-slate-950 shadow-sm transition-colors"
              >
                <Users className="w-4 h-4" />
                <span>{t.employeeMgmtBtn}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => exportAttendancePDF(dailyRecordsList, selectedDate, lang)}
              disabled={dailyRecordsList.length === 0}
              className="min-h-[40px] flex items-center gap-1.5 rounded-xl bg-[#0B1D3A] hover:bg-[#132B52] disabled:opacity-40 px-3.5 py-2 text-xs font-semibold text-white"
            >
              <FileText className="w-4 h-4 text-amber-400" />
              <span>{t.exportPdf}</span>
            </button>
            <button
              type="button"
              onClick={() => exportAttendanceExcel(dailyRecordsList, selectedDate)}
              disabled={dailyRecordsList.length === 0}
              className="min-h-[40px] flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 px-3.5 py-2 text-xs font-semibold text-slate-800"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
              <span>{t.exportExcel}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              {t.selectDate}
            </label>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              {t.totalApproved}: <span className="font-mono font-bold">{counts.total}</span>
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t.searchEmployee}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3">
            <div className="text-xs font-medium text-emerald-800">{translateStatus('present', lang)}</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-emerald-900">
              {counts.present}
            </div>
          </div>
          <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3">
            <div className="text-xs font-medium text-amber-800">{translateStatus('half_day', lang)}</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-amber-900">
              {counts.half_day}
            </div>
          </div>
          <div className="rounded-xl bg-rose-50/70 border border-rose-200 p-3">
            <div className="text-xs font-medium text-rose-800">{translateStatus('absent', lang)}</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-rose-900">
              {counts.absent}
            </div>
          </div>
          <div className="rounded-xl bg-sky-50/70 border border-sky-200 p-3">
            <div className="text-xs font-medium text-sky-800">{translateStatus('leave', lang)}</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-sky-900">
              {counts.leave}
            </div>
          </div>
          <div className="col-span-2 sm:col-span-1 rounded-xl bg-slate-100 border border-slate-200 p-3">
            <div className="text-xs font-medium text-slate-600">{translateStatus('unmarked', lang)}</div>
            <div className="mt-1 font-mono text-xl font-bold tabular-nums text-slate-900">
              {counts.unmarked}
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {lang === 'hi' ? 'कार्यबल सूची लोड हो रही है...' : 'Loading site register...'}
          </div>
        ) : filteredEmployees.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {t.noRecordsFound}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredEmployees.map((emp) => {
              const rec = recordsByUid[emp.uid] ?? recordsByEmpId[emp.employeeId];
              return (
                <div
                  key={emp.uid}
                  className="p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/60"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-bold text-[#0B1D3A]">{emp.employeeId}</span>
                      <span aria-hidden="true">·</span>
                      <span>{translateTrade(emp.trade, lang)}</span>
                    </div>
                    <div className="mt-0.5 text-sm font-bold text-slate-900 truncate">
                      {emp.fullName}
                    </div>
                    {rec && (
                      <div className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
                        In: {formatShortTime(rec.checkInTime)}
                        {rec.checkInDistanceM !== undefined ? ` (${rec.checkInDistanceM}m)` : ''}
                        {' · '}
                        Out: {formatShortTime(rec.checkOutTime)}
                      </div>
                    )}
                    {rec?.notes && (
                      <p className="mt-0.5 text-xs text-slate-500">{rec.notes}</p>
                    )}
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 flex-wrap">
                    {isSafeImageSrc(rec?.checkInSelfie) && (
                      <button
                        type="button"
                        onClick={() =>
                          setLightbox({
                            src: rec!.checkInSelfie!,
                            title: `${emp.fullName} — ${t.selfieInLabel}`,
                            meta: `${selectedDate} · ${formatShortTime(rec!.checkInTime)}${
                              rec!.checkInDistanceM !== undefined ? ` · ${rec!.checkInDistanceM}m` : ''
                            }`,
                          })
                        }
                        className="w-9 h-9 rounded-lg overflow-hidden border border-slate-200 hover:border-amber-400 shrink-0"
                        title={t.selfieInLabel}
                      >
                        <img
                          src={rec!.checkInSelfie}
                          alt={t.selfieInLabel}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    )}
                    {isSafeImageSrc(rec?.checkOutSelfie) && (
                      <button
                        type="button"
                        onClick={() =>
                          setLightbox({
                            src: rec!.checkOutSelfie!,
                            title: `${emp.fullName} — ${t.selfieOutLabel}`,
                            meta: `${selectedDate} · ${formatShortTime(rec!.checkOutTime)}${
                              rec!.checkOutDistanceM !== undefined ? ` · ${rec!.checkOutDistanceM}m` : ''
                            }`,
                          })
                        }
                        className="w-9 h-9 rounded-lg overflow-hidden border border-slate-200 hover:border-amber-400 shrink-0"
                        title={t.selfieOutLabel}
                      >
                        <img
                          src={rec!.checkOutSelfie}
                          alt={t.selfieOutLabel}
                          className="w-full h-full object-cover"
                        />
                      </button>
                    )}
                    <StatusLabel status={rec?.status ?? 'unmarked'} lang={lang} />
                    <button
                      type="button"
                      onClick={() => openEditor(emp)}
                      className="min-h-[40px] flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-800"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>{t.markStatus}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {editingEmp && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-sm sm:p-4">
          <form
            onSubmit={handleSaveStatus}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <p className="font-mono text-xs font-bold text-[#0B1D3A]">
                  {editingEmp.employeeId} · {selectedDate}
                </p>
                <h3 className="font-display text-lg font-bold text-slate-900">
                  {editingEmp.fullName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingEmp(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label={t.close}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              {(['present', 'half_day', 'absent', 'leave'] as AttendanceStatus[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setEditStatus(st)}
                  className={`min-h-[44px] rounded-xl border px-3 py-2 text-xs font-bold transition-colors ${
                    editStatus === st
                      ? 'border-[#0B1D3A] bg-[#0B1D3A] text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {translateStatus(st, lang)}
                </button>
              ))}
            </div>

            <div>
              <input
                type="text"
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder={t.notesPlaceholder}
                maxLength={240}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
              />
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setEditingEmp(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                {t.cancel}
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="flex-1 min-h-[44px] rounded-xl bg-amber-400 hover:bg-amber-300 text-sm font-bold text-slate-950"
              >
                {t.save}
              </button>
            </div>
          </form>
        </div>
      )}

      <SelfieLightbox
        src={lightbox?.src ?? null}
        title={lightbox?.title}
        meta={lightbox?.meta}
        onClose={() => setLightbox(null)}
      />
    </div>
  );
};
