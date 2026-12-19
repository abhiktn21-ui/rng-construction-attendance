import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  CalendarDays,
  Check,
  Clock,
  Edit3,
  FileSpreadsheet,
  FileText,
  HelpCircle,
  LocateFixed,
  MapPin,
  Phone,
  Plus,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  TRADES,
  translateAccountStatus,
  translateRole,
  translateStatus,
  translateTrade,
  translations,
} from '../i18n/translations';
import { RNG_SITE_CONFIG, getIstDateAndMonth, type SiteConfig } from '../shared/geofence';
import type {
  AccountStatus,
  AttendanceRecord,
  EmployeeInvite,
  EmployeePrivate,
  EmployeeProfile,
  Language,
  UserRole,
} from '../types/attendance';
import {
  accountToApprovalStatus,
  calculateWorkingHours,
  computeMonthlyWorkSummary,
  dedupeProfilesByEmployeeId,
  findDuplicatePhoneOwner,
  generateNextEmployeeId,
  isValidNormalizedPhone,
  normalizePhoneForInvite,
  resolveAccountStatus,
} from '../utils/employeeHelpers';
import { exportAttendanceExcel, exportAttendancePDF } from '../utils/reportExport';
import { DEFAULT_SITE_CONFIG, subscribeLiveSiteSettings } from '../utils/siteSettings';
import { isSafeImageSrc } from './SelfieCameraModal';
import { SelfieLightbox } from './SelfieLightbox';
import { StatusLabel } from './StatusLabel';

interface EmployeeManagementViewProps {
  adminProfile: EmployeeProfile;
  lang: Language;
  defaultFilter?: 'all' | AccountStatus;
  onOpenSetupGuide: () => void;
}

interface MergedEmployee extends EmployeeProfile {
  phoneNumber?: string;
  email?: string;
  resolvedStatus: AccountStatus;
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

const AccountStatusBadge: React.FC<{ status: AccountStatus; lang: Language }> = ({
  status,
  lang,
}) => {
  const label = translateAccountStatus(status, lang);
  if (status === 'active') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 whitespace-nowrap">
        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  if (status === 'inactive') {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 whitespace-nowrap">
        <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
        <span>{label}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 whitespace-nowrap">
      <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
      <span>{label}</span>
    </span>
  );
};

export const EmployeeManagementView: React.FC<EmployeeManagementViewProps> = ({
  adminProfile,
  lang,
  defaultFilter,
  onOpenSetupGuide,
}) => {
  const t = translations[lang];

  const [profiles, setProfiles] = useState<EmployeeProfile[]>([]);
  const [privateByUid, setPrivateByUid] = useState<Record<string, EmployeePrivate>>({});
  const [invitesByEmpId, setInvitesByEmpId] = useState<Record<string, EmployeeInvite>>({});
  const [loading, setLoading] = useState(true);
  const [busyUid, setBusyUid] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | AccountStatus>(defaultFilter ?? 'all');
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all');

  useEffect(() => {
    if (defaultFilter) {
      setStatusFilter(defaultFilter);
    }
  }, [defaultFilter]);

  // Live Site Settings Editor State (default 500m)
  const [siteConfig, setSiteConfig] = useState<SiteConfig>(DEFAULT_SITE_CONFIG);
  const [showSiteModal, setShowSiteModal] = useState(false);
  const [siteNameDraft, setSiteNameDraft] = useState<string>(DEFAULT_SITE_CONFIG.siteName);
  const [siteLatDraft, setSiteLatDraft] = useState(String(DEFAULT_SITE_CONFIG.latitude));
  const [siteLngDraft, setSiteLngDraft] = useState(String(DEFAULT_SITE_CONFIG.longitude));
  const [siteRadiusDraft, setSiteRadiusDraft] = useState(String(DEFAULT_SITE_CONFIG.radiusMeters));
  const [siteError, setSiteError] = useState<string | null>(null);
  const [siteSavedMsg, setSiteSavedMsg] = useState<string | null>(null);
  const [savingSite, setSavingSite] = useState(false);
  const [locatingSite, setLocatingSite] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; title: string; meta: string } | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeLiveSiteSettings((nextSite) => {
      setSiteConfig(nextSite);
    });
    return unsubscribe;
  }, []);

  // Add New Employee Modal State (always defaults to Pending until Admin approval)
  const [showAddModal, setShowAddModal] = useState(false);
  const [newEmpId, setNewEmpId] = useState('RNG001');
  const [newFullName, setNewFullName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newTrade, setNewTrade] = useState<string>('Mason');
  const [newAssignedSite, setNewAssignedSite] = useState<string>('RNG Main Construction Site');
  const [newRole, setNewRole] = useState<UserRole>('worker');
  const [addError, setAddError] = useState<string | null>(null);
  const [confirmingAdd, setConfirmingAdd] = useState(false);
  const [checkingAdd, setCheckingAdd] = useState(false);
  const [savingAdd, setSavingAdd] = useState(false);

  // Edit Employee Modal State
  const [editingEmp, setEditingEmp] = useState<MergedEmployee | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editTrade, setEditTrade] = useState('Mason');
  const [editAssignedSite, setEditAssignedSite] = useState('RNG Main Construction Site');
  const [editRole, setEditRole] = useState<UserRole>('worker');
  const [editStatus, setEditStatus] = useState<AccountStatus>('pending');
  const [editError, setEditError] = useState<string | null>(null);
  const [confirmingEdit, setConfirmingEdit] = useState(false);
  const [checkingEdit, setCheckingEdit] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  // Quick Status Decision Confirmation Modal State (Approve / Reject / Activate / Deactivate)
  const [decisionTarget, setDecisionTarget] = useState<{
    emp: MergedEmployee;
    nextStatus: AccountStatus;
    nextRole: UserRole;
  } | null>(null);

  // Individual Attendance History Modal State
  const [historyEmp, setHistoryEmp] = useState<MergedEmployee | null>(null);
  const [historyMonth, setHistoryMonth] = useState(() => getIstDateAndMonth().month);
  const [historyRecords, setHistoryRecords] = useState<AttendanceRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [profSnap, privSnap, invSnap] = await Promise.all([
        getDocs(query(collection(db, 'employee_profiles'), limit(300))),
        getDocs(query(collection(db, 'employees'), limit(300))),
        getDocs(query(collection(db, 'employee_invites'), limit(300))),
      ]);

      const profList = profSnap.docs.map((d) => d.data() as EmployeeProfile);
      setProfiles(profList);

      const privMap: Record<string, EmployeePrivate> = {};
      for (const d of privSnap.docs) {
        const rec = d.data() as EmployeePrivate;
        privMap[rec.uid] = rec;
      }
      setPrivateByUid(privMap);

      const invMap: Record<string, EmployeeInvite> = {};
      for (const d of invSnap.docs) {
        const inv = d.data() as EmployeeInvite;
        invMap[inv.employeeId] = inv;
      }
      setInvitesByEmpId(invMap);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'employee_profiles');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const mergedEmployees = useMemo<MergedEmployee[]>(() => {
    const deduped = dedupeProfilesByEmployeeId(profiles);
    return deduped.map((p) => {
      const priv = privateByUid[p.uid];
      const inv = invitesByEmpId[p.employeeId];
      return {
        ...p,
        phoneNumber: priv?.phoneNumber ?? inv?.phoneNumber,
        email: priv?.email,
        resolvedStatus: resolveAccountStatus(p),
      };
    });
  }, [profiles, privateByUid, invitesByEmpId]);

  const counts = useMemo(() => {
    return {
      total: mergedEmployees.length,
      active: mergedEmployees.filter((e) => e.resolvedStatus === 'active').length,
      pending: mergedEmployees.filter((e) => e.resolvedStatus === 'pending').length,
      inactive: mergedEmployees.filter((e) => e.resolvedStatus === 'inactive').length,
    };
  }, [mergedEmployees]);

  const filteredEmployees = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mergedEmployees.filter((emp) => {
      if (statusFilter !== 'all' && emp.resolvedStatus !== statusFilter) return false;
      if (roleFilter !== 'all' && emp.role !== roleFilter) return false;
      if (!q) return true;
      return (
        emp.fullName.toLowerCase().includes(q) ||
        emp.employeeId.toLowerCase().includes(q) ||
        emp.trade.toLowerCase().includes(q) ||
        (emp.phoneNumber ?? '').toLowerCase().includes(q)
      );
    });
  }, [mergedEmployees, searchQuery, statusFilter, roleFilter]);

  const openAddModal = () => {
    const allIds = [
      ...profiles.map((p) => p.employeeId),
      ...Object.values(invitesByEmpId).map((i) => i.employeeId),
    ];
    setNewEmpId(generateNextEmployeeId(allIds));
    setNewFullName('');
    setNewPhone('');
    setNewTrade('Mason');
    setNewAssignedSite('RNG Main Construction Site');
    setNewRole('worker');
    setAddError(null);
    setConfirmingAdd(false);
    setShowAddModal(true);
  };

  const checkLiveDuplicatePhone = useCallback(
    async (
      e164: string,
      phoneKey: string,
      excludeEmployeeId?: string
    ): Promise<{ employeeId: string; fullName: string } | null> => {
      const localConflict = findDuplicatePhoneOwner(
        phoneKey,
        Object.values(privateByUid),
        Object.values(invitesByEmpId),
        excludeEmployeeId
      );
      if (localConflict) return localConflict;

      const [invSnap, privSnap] = await Promise.all([
        getDoc(doc(db, 'employee_invites', phoneKey)),
        getDocs(query(collection(db, 'employees'), where('phoneNumber', '==', e164), limit(5))),
      ]);

      if (invSnap.exists()) {
        const inv = invSnap.data() as EmployeeInvite;
        if (!excludeEmployeeId || inv.employeeId.toUpperCase() !== excludeEmployeeId.toUpperCase()) {
          return { employeeId: inv.employeeId, fullName: inv.fullName };
        }
      }

      for (const d of privSnap.docs) {
        const priv = d.data() as EmployeePrivate;
        if (!excludeEmployeeId || priv.employeeId.toUpperCase() !== excludeEmployeeId.toUpperCase()) {
          return { employeeId: priv.employeeId, fullName: priv.fullName };
        }
      }

      return null;
    },
    [privateByUid, invitesByEmpId]
  );

  const handleReviewAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);

    const normalizedEmpId = newEmpId.trim().toUpperCase();
    const trimmedName = newFullName.trim();
    const trimmedSite = newAssignedSite.trim() || 'RNG Main Construction Site';
    const { e164, phoneKey } = normalizePhoneForInvite(newPhone);

    if (
      !/^(RNG[0-9]{3,6}|RNG-[A-Z0-9-]+)$/.test(normalizedEmpId) ||
      normalizedEmpId.length < 3 ||
      normalizedEmpId.length > 20
    ) {
      setAddError(
        lang === 'hi'
          ? 'कर्मचारी आईडी RNG001 प्रारूप में होनी चाहिए (उदा. RNG001)।'
          : 'Employee ID must follow RNG001 format (e.g. RNG001).'
      );
      return;
    }

    if (trimmedSite.length < 2 || trimmedSite.length > 80) {
      setAddError(
        lang === 'hi'
          ? 'कृपया आवंटित साइट का मान्य नाम दर्ज करें (2-80 अक्षर)।'
          : 'Please enter a valid Assigned Construction Site (2 to 80 characters).'
      );
      return;
    }

    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setAddError(
        lang === 'hi'
          ? 'कृपया कम से कम 2 अक्षरों का पूरा नाम दर्ज करें।'
          : 'Please enter a valid full name (2 to 80 characters).'
      );
      return;
    }

    if (!isValidNormalizedPhone(phoneKey)) {
      setAddError(
        lang === 'hi'
          ? 'कृपया मान्य 10 अंकों का मोबाइल नंबर दर्ज करें (उदा. 9876543210)।'
          : 'Please enter a valid 10-digit mobile number (e.g. 9876543210).'
      );
      return;
    }

    setCheckingAdd(true);
    try {
      const duplicate = await checkLiveDuplicatePhone(e164, phoneKey);
      if (duplicate) {
        setAddError(
          lang === 'hi'
            ? `मोबाइल नंबर ${e164} पहले से ${duplicate.fullName} (${duplicate.employeeId}) के साथ पंजीकृत है।`
            : `Mobile number ${e164} is already registered to ${duplicate.fullName} (${duplicate.employeeId}).`
        );
        return;
      }

      const [freshProfiles, freshInvites] = await Promise.all([
        getDocs(query(collection(db, 'employee_profiles'), limit(300))),
        getDocs(query(collection(db, 'employee_invites'), limit(300))),
      ]);
      const freshIds = [
        ...freshProfiles.docs.map((d) => (d.data() as EmployeeProfile).employeeId),
        ...freshInvites.docs.map((d) => (d.data() as EmployeeInvite).employeeId),
      ];
      if (freshIds.some((id) => id.toUpperCase() === normalizedEmpId)) {
        const nextId = generateNextEmployeeId(freshIds);
        setAddError(
          lang === 'hi'
            ? `कर्मचारी आईडी ${normalizedEmpId} पहले से उपयोग में है। कृपया अगली आईडी ${nextId} उपयोग करें।`
            : `Employee ID ${normalizedEmpId} already exists. Updated suggestion to ${nextId}.`
        );
        setNewEmpId(nextId);
        return;
      }

      setConfirmingAdd(true);
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Unable to validate employee details.');
    } finally {
      setCheckingAdd(false);
    }
  };

  const handleConfirmCreateEmployee = async () => {
    setAddError(null);
    const normalizedEmpId = newEmpId.trim().toUpperCase();
    const trimmedName = newFullName.trim();
    const trimmedSite = newAssignedSite.trim() || 'RNG Main Construction Site';
    const { e164, phoneKey } = normalizePhoneForInvite(newPhone);

    setSavingAdd(true);
    try {
      const duplicate = await checkLiveDuplicatePhone(e164, phoneKey);
      if (duplicate) {
        setConfirmingAdd(false);
        setAddError(
          lang === 'hi'
            ? `मोबाइल नंबर ${e164} पहले से ${duplicate.fullName} (${duplicate.employeeId}) के साथ पंजीकृत है।`
            : `Mobile number ${e164} is already registered to ${duplicate.fullName} (${duplicate.employeeId}).`
        );
        return;
      }

      const docUid = `pre_${normalizedEmpId}`;
      const batch = writeBatch(db);

      const profileRef = doc(db, 'employee_profiles', docUid);
      const privateRef = doc(db, 'employees', docUid);
      const inviteRef = doc(db, 'employee_invites', phoneKey);

      batch.set(profileRef, {
        uid: docUid,
        employeeId: normalizedEmpId,
        fullName: trimmedName,
        trade: newTrade,
        assignedSite: trimmedSite,
        role: newRole,
        approvalStatus: 'pending',
        accountStatus: 'pending',
        inviteKey: phoneKey,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(privateRef, {
        uid: docUid,
        employeeId: normalizedEmpId,
        fullName: trimmedName,
        phoneNumber: e164,
        role: newRole,
        approvalStatus: 'pending',
        accountStatus: 'pending',
        inviteKey: phoneKey,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(inviteRef, {
        phoneKey,
        employeeDocId: docUid,
        employeeId: normalizedEmpId,
        fullName: trimmedName,
        trade: newTrade,
        assignedSite: trimmedSite,
        phoneNumber: e164,
        role: newRole,
        approvalStatus: 'pending',
        accountStatus: 'pending',
        createdBy: adminProfile.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `employee_profiles/${docUid}`);
      }

      setConfirmingAdd(false);
      setShowAddModal(false);
      await loadAll();
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Failed to create employee.');
    } finally {
      setSavingAdd(false);
    }
  };

  const handleQuickDecision = async (
    emp: MergedEmployee,
    nextStatus: AccountStatus,
    nextRole: UserRole
  ) => {
    setBusyUid(emp.uid);
    try {
      const approvalStatus = accountToApprovalStatus(nextStatus);
      const batch = writeBatch(db);
      const profileRef = doc(db, 'employee_profiles', emp.uid);
      const privateRef = doc(db, 'employees', emp.uid);
      const adminRef = doc(db, 'admins', emp.uid);

      batch.update(profileRef, {
        role: nextRole,
        approvalStatus,
        accountStatus: nextStatus,
        approvedBy: adminProfile.uid,
        updatedAt: serverTimestamp(),
      });

      batch.update(privateRef, {
        role: nextRole,
        approvalStatus,
        accountStatus: nextStatus,
        updatedAt: serverTimestamp(),
      });

      const inv = invitesByEmpId[emp.employeeId];
      if (inv) {
        const invRef = doc(db, 'employee_invites', inv.phoneKey);
        const freshInvSnap = await getDoc(invRef);
        batch.update(invRef, {
          role: nextRole,
          approvalStatus,
          accountStatus: nextStatus,
          updatedAt: serverTimestamp(),
        });

        const freshInv = freshInvSnap.exists() ? (freshInvSnap.data() as EmployeeInvite) : inv;
        if (emp.uid.startsWith('pre_') && freshInv.claimedByUid) {
          batch.update(doc(db, 'employee_profiles', freshInv.claimedByUid), {
            role: nextRole,
            approvalStatus,
            accountStatus: nextStatus,
            approvedBy: adminProfile.uid,
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'employees', freshInv.claimedByUid), {
            role: nextRole,
            approvalStatus,
            accountStatus: nextStatus,
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (!emp.uid.startsWith('pre_')) {
        if (nextRole === 'admin' && nextStatus === 'active') {
          batch.set(adminRef, {
            uid: emp.uid,
            addedBy: adminProfile.uid,
            createdAt: serverTimestamp(),
          });
        } else if (emp.uid !== adminProfile.uid) {
          batch.delete(adminRef);
        }
      }

      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `employee_profiles/${emp.uid}`);
      }

      setDecisionTarget(null);
      await loadAll();
    } finally {
      setBusyUid(null);
    }
  };

  const openEditModal = (emp: MergedEmployee) => {
    setEditingEmp(emp);
    setEditName(emp.fullName);
    setEditPhone(emp.phoneNumber ?? '');
    setEditTrade(emp.trade);
    setEditAssignedSite(emp.assignedSite ?? 'RNG Main Construction Site');
    setEditRole(
      emp.resolvedStatus === 'pending' && emp.requestedRole ? emp.requestedRole : emp.role
    );
    setEditStatus(emp.resolvedStatus);
    setEditError(null);
    setConfirmingEdit(false);
  };

  const handleReviewEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmp) return;
    setEditError(null);

    const trimmedName = editName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setEditError(
        lang === 'hi'
          ? 'कृपया मान्य पूरा नाम दर्ज करें।'
          : 'Please enter a valid full name (2 to 80 characters).'
      );
      return;
    }

    const { e164, phoneKey } = normalizePhoneForInvite(editPhone);
    if (editPhone.trim().length > 0 || editingEmp.uid.startsWith('pre_')) {
      if (!isValidNormalizedPhone(phoneKey)) {
        setEditError(
          lang === 'hi'
            ? 'कृपया मान्य 10 अंकों का मोबाइल नंबर दर्ज करें।'
            : 'Please enter a valid 10-digit mobile number.'
        );
        return;
      }
    }

    setCheckingEdit(true);
    try {
      if (phoneKey) {
        const duplicate = await checkLiveDuplicatePhone(
          e164,
          phoneKey,
          editingEmp.employeeId
        );
        if (duplicate) {
          setEditError(
            lang === 'hi'
              ? `मोबाइल नंबर ${e164} पहले से ${duplicate.fullName} (${duplicate.employeeId}) के साथ पंजीकृत है।`
              : `Mobile number ${e164} is already registered to ${duplicate.fullName} (${duplicate.employeeId}).`
          );
          return;
        }
      }
      setConfirmingEdit(true);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to validate employee details.');
    } finally {
      setCheckingEdit(false);
    }
  };

  const handleConfirmSaveEdit = async () => {
    if (!editingEmp) return;
    setEditError(null);
    const trimmedName = editName.trim();
    const trimmedSite = editAssignedSite.trim() || 'RNG Main Construction Site';
    const approvalStatus = accountToApprovalStatus(editStatus);
    const { e164, phoneKey } = normalizePhoneForInvite(editPhone);

    setSavingEdit(true);
    try {
      if (phoneKey) {
        const duplicate = await checkLiveDuplicatePhone(
          e164,
          phoneKey,
          editingEmp.employeeId
        );
        if (duplicate) {
          setConfirmingEdit(false);
          setEditError(
            lang === 'hi'
              ? `मोबाइल नंबर ${e164} पहले से ${duplicate.fullName} (${duplicate.employeeId}) के साथ पंजीकृत है।`
              : `Mobile number ${e164} is already registered to ${duplicate.fullName} (${duplicate.employeeId}).`
          );
          return;
        }
      }

      const batch = writeBatch(db);

      const profileUpdate: Record<string, unknown> = {
        fullName: trimmedName,
        trade: editTrade,
        assignedSite: trimmedSite,
        role: editRole,
        approvalStatus,
        accountStatus: editStatus,
        approvedBy: adminProfile.uid,
        updatedAt: serverTimestamp(),
      };
      if (phoneKey) {
        profileUpdate.inviteKey = phoneKey;
      }
      batch.update(doc(db, 'employee_profiles', editingEmp.uid), profileUpdate);

      const privUpdate: Record<string, unknown> = {
        fullName: trimmedName,
        role: editRole,
        approvalStatus,
        accountStatus: editStatus,
        updatedAt: serverTimestamp(),
      };
      if (e164) {
        privUpdate.phoneNumber = e164;
        privUpdate.inviteKey = phoneKey;
      }
      batch.update(doc(db, 'employees', editingEmp.uid), privUpdate);

      const inv = invitesByEmpId[editingEmp.employeeId];
      if (inv) {
        const invRef = doc(db, 'employee_invites', inv.phoneKey);
        const freshInvSnap = await getDoc(invRef);
        const freshInv = freshInvSnap.exists() ? (freshInvSnap.data() as EmployeeInvite) : inv;

        if (phoneKey && phoneKey.length >= 8 && phoneKey !== inv.phoneKey && !freshInv.claimedByUid) {
          batch.delete(invRef);
          batch.set(doc(db, 'employee_invites', phoneKey), {
            phoneKey,
            employeeDocId: editingEmp.uid,
            employeeId: editingEmp.employeeId,
            fullName: trimmedName,
            trade: editTrade,
            assignedSite: trimmedSite,
            phoneNumber: e164,
            role: editRole,
            approvalStatus,
            accountStatus: editStatus,
            createdBy: freshInv.createdBy ?? adminProfile.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const invUpdate: Record<string, unknown> = {
            fullName: trimmedName,
            trade: editTrade,
            assignedSite: trimmedSite,
            role: editRole,
            approvalStatus,
            accountStatus: editStatus,
            updatedAt: serverTimestamp(),
          };
          if (e164) {
            invUpdate.phoneNumber = e164;
          }
          batch.update(invRef, invUpdate);
        }

        if (editingEmp.uid.startsWith('pre_') && freshInv.claimedByUid) {
          batch.update(doc(db, 'employee_profiles', freshInv.claimedByUid), profileUpdate);
          batch.update(doc(db, 'employees', freshInv.claimedByUid), privUpdate);
        }
      } else if (phoneKey && phoneKey.length >= 8 && editingEmp.uid.startsWith('pre_')) {
        batch.set(doc(db, 'employee_invites', phoneKey), {
          phoneKey,
          employeeDocId: editingEmp.uid,
          employeeId: editingEmp.employeeId,
          fullName: trimmedName,
          trade: editTrade,
          assignedSite: trimmedSite,
          phoneNumber: e164,
          role: editRole,
          approvalStatus,
          accountStatus: editStatus,
          createdBy: adminProfile.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (!editingEmp.uid.startsWith('pre_')) {
        const adminRef = doc(db, 'admins', editingEmp.uid);
        if (editRole === 'admin' && editStatus === 'active') {
          batch.set(adminRef, {
            uid: editingEmp.uid,
            addedBy: adminProfile.uid,
            createdAt: serverTimestamp(),
          });
        } else if (editingEmp.uid !== adminProfile.uid) {
          batch.delete(adminRef);
        }
      }

      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `employee_profiles/${editingEmp.uid}`);
      }

      setConfirmingEdit(false);
      setEditingEmp(null);
      await loadAll();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update employee.');
    } finally {
      setSavingEdit(false);
    }
  };

  const openIndividualHistory = async (emp: MergedEmployee) => {
    setHistoryEmp(emp);
    setLoadingHistory(true);
    try {
      const q = query(
        collection(db, 'attendance'),
        where('employeeId', '==', emp.employeeId),
        limit(250)
      );
      const snap = await getDocs(q);
      const list = snap.docs
        .map((d) => d.data() as AttendanceRecord)
        .sort((a, b) => b.date.localeCompare(a.date));
      setHistoryRecords(list);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'attendance');
    } finally {
      setLoadingHistory(false);
    }
  };

  const filteredHistoryRecords = useMemo(() => {
    return historyRecords.filter((r) => r.month === historyMonth);
  }, [historyRecords, historyMonth]);

  const historySummary = useMemo(
    () => computeMonthlyWorkSummary(filteredHistoryRecords),
    [filteredHistoryRecords]
  );

  return (
    <div className="space-y-5">
      {/* Header + KPI Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 rounded-2xl bg-white border border-slate-200 p-5 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Users className="w-5 h-5 text-[#0B1D3A]" />
              <h2 className="font-display text-lg font-bold text-slate-900">
                {t.employeeMgmtTitle}
              </h2>
            </div>

            <button
              type="button"
              onClick={openAddModal}
              className="min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-amber-400 hover:bg-amber-300 px-4 py-2 text-sm font-bold text-slate-950 shadow-sm active:scale-[0.99] transition-all whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{t.addNewEmployee}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-xs font-medium text-slate-600">{t.totalApproved}</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {counts.total}
              </div>
            </div>
            <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3">
              <div className="text-xs font-medium text-emerald-800">
                {translateAccountStatus('active', lang)}
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-900">
                {counts.active}
              </div>
            </div>
            <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3">
              <div className="text-xs font-medium text-amber-800">
                {translateAccountStatus('pending', lang)}
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-900">
                {counts.pending}
              </div>
            </div>
            <div className="rounded-xl bg-rose-50/70 border border-rose-200 p-3">
              <div className="text-xs font-medium text-rose-800">
                {translateAccountStatus('inactive', lang)}
              </div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-rose-900">
                {counts.inactive}
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-4 rounded-2xl bg-[#0B1D3A] text-white p-5 shadow-sm flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-amber-400">
              <MapPin className="w-5 h-5 shrink-0" />
              <h3 className="font-display text-base font-bold">{t.siteSettingsTitle}</h3>
            </div>
            <div className="text-xs text-slate-300 space-y-1">
              <div className="font-semibold text-white">{siteConfig.siteName}</div>
              <div className="font-mono tabular-nums">
                {siteConfig.latitude.toFixed(6)}, {siteConfig.longitude.toFixed(6)} ·{' '}
                {siteConfig.radiusMeters}
                {t.metersUnit}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                setSiteNameDraft(siteConfig.siteName);
                setSiteLatDraft(String(siteConfig.latitude));
                setSiteLngDraft(String(siteConfig.longitude));
                setSiteRadiusDraft(String(siteConfig.radiusMeters));
                setSiteError(null);
                setSiteSavedMsg(null);
                setShowSiteModal(true);
              }}
              className="w-full min-h-[42px] flex items-center justify-center gap-2 rounded-xl bg-amber-400 hover:bg-amber-300 px-4 py-2 text-xs font-bold text-slate-950 transition-colors"
            >
              <Settings2 className="w-4 h-4 shrink-0" />
              <span>{t.siteSettingsTitle}</span>
            </button>
            <button
              type="button"
              onClick={onOpenSetupGuide}
              className="w-full min-h-[40px] flex items-center justify-center gap-2 rounded-xl bg-white/10 hover:bg-white/20 px-4 py-2 text-xs font-semibold text-amber-300 transition-colors"
            >
              <HelpCircle className="w-4 h-4 shrink-0" />
              <span>{t.setupGuideTitle}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Search + Filter Toolbar */}
      <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-6 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchEmployeesPlaceholder}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
            />
          </div>

          <div className="md:col-span-4 flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
            {(['all', 'pending', 'active', 'inactive'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`flex-1 min-h-[36px] px-2.5 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors ${
                  statusFilter === st
                    ? 'bg-white text-[#0B1D3A] shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st === 'all' ? t.allStatuses : translateAccountStatus(st, lang)}
              </button>
            ))}
          </div>

          <div className="md:col-span-2">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value as 'all' | UserRole)}
              aria-label={t.roleLabel}
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 focus:border-[#0B1D3A] focus:outline-none"
            >
              <option value="all">{t.allRoles}</option>
              <option value="worker">{translateRole('worker', lang)}</option>
              <option value="supervisor">{translateRole('supervisor', lang)}</option>
              <option value="admin">{translateRole('admin', lang)}</option>
            </select>
          </div>
        </div>
      </div>

      {/* Employee Directory List */}
      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {lang === 'hi' ? 'कर्मचारी सूची लोड हो रही है...' : 'Loading employees...'}
          </div>
        ) : filteredEmployees.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {t.noRecordsFound}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredEmployees.map((emp) => {
              const isSelf = emp.uid === adminProfile.uid;
              const isBusy = busyUid === emp.uid;
              const isPending = emp.resolvedStatus === 'pending';

              return (
                <div
                  key={emp.uid}
                  className="p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3.5 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-bold text-[#0B1D3A]">{emp.employeeId}</span>
                      <span aria-hidden="true">·</span>
                      <span>{translateTrade(emp.trade, lang)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-slate-700">
                        {translateRole(emp.role, lang)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="text-slate-600">
                        {emp.assignedSite ?? t.defaultSiteName}
                      </span>
                      {emp.phoneNumber && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-slate-600">{emp.phoneNumber}</span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      <h3 className="text-sm font-bold text-slate-900 truncate">{emp.fullName}</h3>
                      <AccountStatusBadge status={emp.resolvedStatus} lang={lang} />
                    </div>

                    {isPending && (emp.deviceInfo || emp.requestLat !== undefined) && (
                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 pt-0.5">
                        {emp.deviceInfo && (
                          <span className="inline-flex items-center gap-1">
                            <Smartphone className="w-3 h-3 shrink-0" />
                            <span>
                              {t.deviceInfoLabel}: {emp.deviceInfo}
                            </span>
                          </span>
                        )}
                        {emp.requestLat !== undefined && emp.requestLng !== undefined && (
                          <span className="font-mono inline-flex items-center gap-1">
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span>
                              {emp.requestLat.toFixed(4)}, {emp.requestLng.toFixed(4)}
                            </span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void openIndividualHistory(emp)}
                      className="min-h-[40px] flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800"
                    >
                      <CalendarDays className="w-3.5 h-3.5 text-[#0B1D3A]" />
                      <span>{t.viewAttendanceHistory}</span>
                    </button>

                    {isPending && (
                      <>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            setDecisionTarget({
                              emp,
                              nextStatus: 'active',
                              nextRole: emp.requestedRole ?? emp.role,
                            })
                          }
                          className="min-h-[40px] flex items-center gap-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-50 px-3 py-1.5 text-xs font-bold text-slate-950"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{t.activateApprove}</span>
                        </button>
                        {!isSelf && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              setDecisionTarget({
                                emp,
                                nextStatus: 'inactive',
                                nextRole: emp.role,
                              })
                            }
                            className="min-h-[40px] flex items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-rose-700"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>{t.rejectRegistration}</span>
                          </button>
                        )}
                      </>
                    )}

                    {emp.resolvedStatus === 'active' && !isSelf && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          setDecisionTarget({
                            emp,
                            nextStatus: 'inactive',
                            nextRole: emp.role,
                          })
                        }
                        className="min-h-[40px] flex items-center gap-1.5 rounded-xl border border-rose-300 bg-white hover:bg-rose-50 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-rose-700"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>{t.deactivate}</span>
                      </button>
                    )}

                    {emp.resolvedStatus === 'inactive' && !isSelf && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          setDecisionTarget({
                            emp,
                            nextStatus: 'active',
                            nextRole: emp.requestedRole ?? emp.role,
                          })
                        }
                        className="min-h-[40px] flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-emerald-800"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>{t.activateWorker}</span>
                      </button>
                    )}

                    {!isSelf && (
                      <button
                        type="button"
                        onClick={() => openEditModal(emp)}
                        className="min-h-[40px] flex items-center gap-1.5 rounded-xl bg-[#0B1D3A] hover:bg-[#132B52] px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-amber-400" />
                        <span>{t.editEmployee}</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add New Employee Modal (Pending Default + Confirmation Step) */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-sm sm:p-4">
          {!confirmingAdd ? (
            <form
              onSubmit={(e) => void handleReviewAdd(e)}
              className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <UserCheck className="w-5 h-5 text-[#0B1D3A]" />
                  <h3 className="font-display text-lg font-bold text-slate-900">
                    {t.addNewEmployee}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                  aria-label={t.close}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.employeeIdLabel}
                  </label>
                  <input
                    type="text"
                    value={newEmpId}
                    onChange={(e) => setNewEmpId(e.target.value.toUpperCase())}
                    required
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm font-bold text-[#0B1D3A] focus:border-[#0B1D3A] focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">{t.employeeIdEditableHint}</p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.phoneLabel}
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      value={newPhone}
                      onChange={(e) => setNewPhone(e.target.value)}
                      placeholder="9876543210"
                      required
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-9 pr-3 font-mono text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.fullNameLabel}
                  </label>
                  <input
                    type="text"
                    value={newFullName}
                    onChange={(e) => setNewFullName(e.target.value)}
                    placeholder={t.fullNamePlaceholder}
                    required
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.assignedSiteLabel}
                  </label>
                  <input
                    type="text"
                    value={newAssignedSite}
                    onChange={(e) => setNewAssignedSite(e.target.value)}
                    placeholder={t.defaultSiteName}
                    required
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.tradeLabel}
                  </label>
                  <select
                    value={newTrade}
                    onChange={(e) => setNewTrade(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                  >
                    {TRADES.map((item) => (
                      <option key={item} value={item}>
                        {translateTrade(item, lang)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.roleLabel}
                  </label>
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as UserRole)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                  >
                    <option value="worker">{translateRole('worker', lang)}</option>
                    <option value="supervisor">{translateRole('supervisor', lang)}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.employeeStatusLabel}
                  </label>
                  <div className="w-full min-h-[44px] rounded-xl border border-amber-300 bg-amber-50 px-3 flex items-center gap-1.5 text-sm font-bold text-amber-800">
                    <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>{translateAccountStatus('pending', lang)}</span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3 text-xs text-amber-900 leading-relaxed">
                {t.pendingDefaultNotice}
              </div>

              <p className="text-xs text-slate-500 leading-relaxed">{t.mobileOptionalNote}</p>

              {addError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{addError}</span>
                </div>
              )}

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={checkingAdd}
                  className="flex-1 min-h-[44px] rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-sm font-bold text-slate-950"
                >
                  {checkingAdd ? t.submitting : t.reviewAndConfirm}
                </button>
              </div>
            </form>
          ) : (
            <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-lg font-bold text-slate-900">
                    {t.confirmSaveTitle}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">{t.confirmSaveDesc}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                  aria-label={t.close}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t.employeeIdLabel}</span>
                  <span className="font-mono font-bold text-[#0B1D3A]">{newEmpId}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t.fullNameLabel}</span>
                  <span className="font-bold text-slate-900">{newFullName.trim()}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t.phoneLabel}</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {normalizePhoneForInvite(newPhone).e164}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t.assignedSiteLabel}</span>
                  <span className="font-medium text-slate-800">
                    {newAssignedSite.trim() || t.defaultSiteName}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t.tradeLabel}</span>
                  <span className="font-medium text-slate-800">{translateTrade(newTrade, lang)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t.roleLabel}</span>
                  <span className="font-semibold text-slate-800">{translateRole(newRole, lang)}</span>
                </div>
                <div className="flex justify-between items-center gap-2 pt-1 border-t border-slate-200">
                  <span className="text-slate-500">{t.employeeStatusLabel}</span>
                  <AccountStatusBadge status="pending" lang={lang} />
                </div>
              </div>

              <p className="text-xs text-amber-800 bg-amber-50/70 border border-amber-200 rounded-xl p-3">
                {t.pendingDefaultNotice}
              </p>

              {addError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{addError}</span>
                </div>
              )}

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={savingAdd}
                  onClick={() => setConfirmingAdd(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {t.backToEdit}
                </button>
                <button
                  type="button"
                  disabled={savingAdd}
                  onClick={() => void handleConfirmCreateEmployee()}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#0B1D3A] hover:bg-[#132B52] disabled:opacity-60 text-sm font-bold text-white"
                >
                  {savingAdd ? t.submitting : t.confirmAndSave}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Edit Employee Modal (With Confirmation Step) */}
      {editingEmp && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-sm sm:p-4">
          {!confirmingEdit ? (
            <form
              onSubmit={(e) => void handleReviewEdit(e)}
              className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-mono text-xs font-bold text-[#0B1D3A]">
                    {editingEmp.employeeId}
                  </p>
                  <h3 className="font-display text-lg font-bold text-slate-900">
                    {t.editEmployee}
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.fullNameLabel}
                  </label>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    required
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.phoneLabel}
                  </label>
                  <input
                    type="tel"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    placeholder="+91 9876543210"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.assignedSiteLabel}
                </label>
                <input
                  type="text"
                  value={editAssignedSite}
                  onChange={(e) => setEditAssignedSite(e.target.value)}
                  required
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.tradeLabel}
                  </label>
                  <select
                    value={editTrade}
                    onChange={(e) => setEditTrade(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                  >
                    {TRADES.map((item) => (
                      <option key={item} value={item}>
                        {translateTrade(item, lang)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.roleLabel}
                  </label>
                  <select
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value as UserRole)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                  >
                    <option value="worker">{translateRole('worker', lang)}</option>
                    <option value="supervisor">{translateRole('supervisor', lang)}</option>
                    {!editingEmp.uid.startsWith('pre_') && (
                      <option value="admin">{translateRole('admin', lang)}</option>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.employeeStatusLabel}
                  </label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as AccountStatus)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                  >
                    <option value="pending">{translateAccountStatus('pending', lang)}</option>
                    <option value="active">{translateAccountStatus('active', lang)}</option>
                    <option value="inactive">{translateAccountStatus('inactive', lang)}</option>
                  </select>
                </div>
              </div>

              {editError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{editError}</span>
                </div>
              )}

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingEmp(null)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={checkingEdit}
                  className="flex-1 min-h-[44px] rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-sm font-bold text-slate-950"
                >
                  {checkingEdit ? t.submitting : t.reviewAndConfirm}
                </button>
              </div>
            </form>
          ) : (
            <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-lg font-bold text-slate-900">
                    {t.confirmSaveTitle}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">{t.confirmSaveDesc}</p>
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

              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t.employeeIdLabel}</span>
                  <span className="font-mono font-bold text-[#0B1D3A]">{editingEmp.employeeId}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t.fullNameLabel}</span>
                  <span className="font-bold text-slate-900">{editName.trim()}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t.phoneLabel}</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {editPhone.trim() ? normalizePhoneForInvite(editPhone).e164 : '—'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t.assignedSiteLabel}</span>
                  <span className="font-medium text-slate-800">
                    {editAssignedSite.trim() || t.defaultSiteName}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t.tradeLabel}</span>
                  <span className="font-medium text-slate-800">{translateTrade(editTrade, lang)}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t.roleLabel}</span>
                  <span className="font-semibold text-slate-800">{translateRole(editRole, lang)}</span>
                </div>
                <div className="flex justify-between items-center gap-2 pt-1 border-t border-slate-200">
                  <span className="text-slate-500">{t.employeeStatusLabel}</span>
                  <AccountStatusBadge status={editStatus} lang={lang} />
                </div>
              </div>

              {editError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{editError}</span>
                </div>
              )}

              <div className="flex gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => setConfirmingEdit(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {t.backToEdit}
                </button>
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => void handleConfirmSaveEdit()}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#0B1D3A] hover:bg-[#132B52] disabled:opacity-60 text-sm font-bold text-white"
                >
                  {savingEdit ? t.submitting : t.confirmAndSave}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Quick Approve / Reject / Activate / Deactivate Confirmation Modal */}
      {decisionTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-sm sm:p-4">
          <div className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                {decisionTarget.nextStatus === 'active' ? (
                  <ShieldCheck className="w-5 h-5 text-emerald-600" />
                ) : (
                  <XCircle className="w-5 h-5 text-rose-600" />
                )}
                <h3 className="font-display text-lg font-bold text-slate-900">
                  {decisionTarget.nextStatus === 'inactive'
                    ? t.confirmRejectTitle
                    : decisionTarget.emp.resolvedStatus === 'inactive'
                      ? t.confirmActivateTitle
                      : t.confirmApproveTitle}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDecisionTarget(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label={t.close}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              {decisionTarget.nextStatus === 'inactive'
                ? t.confirmRejectDesc
                : decisionTarget.emp.resolvedStatus === 'inactive'
                  ? t.confirmActivateDesc
                  : t.confirmApproveDesc}
            </p>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t.employeeIdLabel}</span>
                <span className="font-mono font-bold text-[#0B1D3A]">
                  {decisionTarget.emp.employeeId}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t.fullNameLabel}</span>
                <span className="font-bold text-slate-900">{decisionTarget.emp.fullName}</span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t.assignedSiteLabel}</span>
                <span className="font-medium text-slate-800">
                  {decisionTarget.emp.assignedSite ?? t.defaultSiteName}
                </span>
              </div>
              {decisionTarget.emp.phoneNumber && (
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">{t.phoneLabel}</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {decisionTarget.emp.phoneNumber}
                  </span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t.roleLabel}</span>
                <span className="font-semibold text-slate-800">
                  {translateRole(decisionTarget.nextRole, lang)}
                </span>
              </div>
              <div className="flex justify-between items-center gap-2 pt-1 border-t border-slate-200">
                <span className="text-slate-500">{t.employeeStatusLabel}</span>
                <AccountStatusBadge status={decisionTarget.nextStatus} lang={lang} />
              </div>
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                disabled={busyUid === decisionTarget.emp.uid}
                onClick={() => setDecisionTarget(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                {t.cancel}
              </button>
              <button
                type="button"
                disabled={busyUid === decisionTarget.emp.uid}
                onClick={() =>
                  void handleQuickDecision(
                    decisionTarget.emp,
                    decisionTarget.nextStatus,
                    decisionTarget.nextRole
                  )
                }
                className={`flex-1 min-h-[44px] rounded-xl disabled:opacity-60 text-sm font-bold ${
                  decisionTarget.nextStatus === 'inactive'
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                }`}
              >
                {decisionTarget.nextStatus === 'inactive'
                  ? decisionTarget.emp.resolvedStatus === 'pending'
                    ? t.rejectRegistration
                    : t.deactivate
                  : decisionTarget.emp.resolvedStatus === 'inactive'
                    ? t.activateWorker
                    : t.activateApprove}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Individual Attendance History Modal */}
      {historyEmp && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-sm sm:p-4">
          <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
            <div className="bg-[#0B1D3A] text-white px-5 py-4 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-mono text-xs text-amber-400">
                  {historyEmp.employeeId} · {translateTrade(historyEmp.trade, lang)}
                </p>
                <h3 className="font-display text-lg font-bold truncate">
                  {historyEmp.fullName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setHistoryEmp(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-300 hover:text-white hover:bg-white/10"
                aria-label={t.close}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <input
                  type="month"
                  value={historyMonth}
                  onChange={(e) => setHistoryMonth(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                />

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={filteredHistoryRecords.length === 0}
                    onClick={() =>
                      exportAttendancePDF(
                        filteredHistoryRecords,
                        `${historyEmp.employeeId}_${historyMonth}`,
                        lang
                      )
                    }
                    className="min-h-[40px] flex items-center gap-1.5 rounded-xl bg-[#0B1D3A] hover:bg-[#132B52] disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    <FileText className="w-4 h-4 text-amber-400" />
                    <span>{t.exportPdf}</span>
                  </button>
                  <button
                    type="button"
                    disabled={filteredHistoryRecords.length === 0}
                    onClick={() =>
                      exportAttendanceExcel(
                        filteredHistoryRecords,
                        `${historyEmp.employeeId}_${historyMonth}`
                      )
                    }
                    className="min-h-[40px] flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-slate-800"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
                    <span>{t.exportExcel}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <div className="rounded-xl bg-[#0B1D3A] text-white p-2.5">
                  <div className="text-[11px] font-medium text-amber-300">
                    {t.totalWorkingDays}
                  </div>
                  <div className="font-mono text-lg font-bold tabular-nums">
                    {historySummary.totalWorkingDays}
                  </div>
                </div>
                <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-2.5">
                  <div className="text-[11px] font-medium text-emerald-800">
                    {translateStatus('present', lang)}
                  </div>
                  <div className="font-mono text-lg font-bold tabular-nums text-emerald-900">
                    {historySummary.present}
                  </div>
                </div>
                <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-2.5">
                  <div className="text-[11px] font-medium text-amber-800">
                    {translateStatus('half_day', lang)}
                  </div>
                  <div className="font-mono text-lg font-bold tabular-nums text-amber-900">
                    {historySummary.halfDay}
                  </div>
                </div>
                <div className="rounded-xl bg-rose-50/70 border border-rose-200 p-2.5">
                  <div className="text-[11px] font-medium text-rose-800">
                    {translateStatus('absent', lang)}
                  </div>
                  <div className="font-mono text-lg font-bold tabular-nums text-rose-900">
                    {historySummary.absent}
                  </div>
                </div>
                <div className="rounded-xl bg-sky-50/70 border border-sky-200 p-2.5">
                  <div className="text-[11px] font-medium text-sky-800">
                    {translateStatus('leave', lang)}
                  </div>
                  <div className="font-mono text-lg font-bold tabular-nums text-sky-900">
                    {historySummary.leave}
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 divide-y divide-slate-100">
                {loadingHistory ? (
                  <div className="p-6 text-center text-sm text-slate-500">
                    {lang === 'hi' ? 'इतिहास लोड हो रहा है...' : 'Loading attendance history...'}
                  </div>
                ) : filteredHistoryRecords.length === 0 ? (
                  <div className="p-6 text-center text-sm text-slate-500">
                    {t.noRecordsFound}
                  </div>
                ) : (
                  filteredHistoryRecords.map((rec) => (
                    <div
                      key={rec.recordId}
                      className="p-3.5 flex items-center justify-between gap-3 text-xs flex-wrap"
                    >
                      <div className="space-y-0.5">
                        <div className="font-mono font-bold text-slate-900 tabular-nums">
                          {rec.date}
                        </div>
                        <div className="font-mono text-slate-500 tabular-nums">
                          In: {formatShortTime(rec.checkInTime)}
                          {rec.checkInDistanceM !== undefined ? ` (${rec.checkInDistanceM}m)` : ''}
                          {' · '}
                          Out: {formatShortTime(rec.checkOutTime)}
                          {rec.checkOutDistanceM !== undefined ? ` (${rec.checkOutDistanceM}m)` : ''}
                          {' · '}
                          <span className="font-semibold text-[#0B1D3A]">
                            {calculateWorkingHours(rec.checkInTime, rec.checkOutTime)}
                          </span>
                        </div>
                        {rec.notes && <div className="text-slate-500">{rec.notes}</div>}
                      </div>
                      <div className="flex items-center gap-2">
                        {isSafeImageSrc(rec.checkInSelfie) && (
                          <button
                            type="button"
                            onClick={() =>
                              setLightbox({
                                src: rec.checkInSelfie!,
                                title: `${historyEmp.fullName} — ${t.selfieInLabel}`,
                                meta: `${rec.date} · ${formatShortTime(rec.checkInTime)}`,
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
                                title: `${historyEmp.fullName} — ${t.selfieOutLabel}`,
                                meta: `${rec.date} · ${formatShortTime(rec.checkOutTime)}`,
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
                        <StatusLabel status={rec.status} lang={lang} />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Admin Site Location & Geofence Settings Modal */}
      {showSiteModal && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-sm sm:p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setSiteError(null);
              setSiteSavedMsg(null);
              const lat = Number.parseFloat(siteLatDraft);
              const lng = Number.parseFloat(siteLngDraft);
              const radius = Number.parseFloat(siteRadiusDraft);
              const name = siteNameDraft.trim();
              if (name.length < 2 || name.length > 100) {
                setSiteError(
                  lang === 'hi'
                    ? 'कृपया साइट का मान्य नाम दर्ज करें (2-100 अक्षर)।'
                    : 'Enter a valid site name (2 to 100 characters).'
                );
                return;
              }
              if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
                setSiteError(
                  lang === 'hi' ? 'मान्य अक्षांश दर्ज करें (-90 से 90)।' : 'Enter valid latitude (-90 to 90).'
                );
                return;
              }
              if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
                setSiteError(
                  lang === 'hi' ? 'मान्य देशांतर दर्ज करें (-180 से 180)।' : 'Enter valid longitude (-180 to 180).'
                );
                return;
              }
              if (!Number.isFinite(radius) || radius < 50 || radius > 5000) {
                setSiteError(
                  lang === 'hi'
                    ? 'चेक-इन दायरा 50 से 5000 मीटर के बीच होना चाहिए।'
                    : 'Check-in radius must be between 50 and 5000 meters.'
                );
                return;
              }

              setSavingSite(true);
              void (async () => {
                try {
                  await setDoc(doc(db, 'site_settings', RNG_SITE_CONFIG.siteId), {
                    siteId: RNG_SITE_CONFIG.siteId,
                    companyName: RNG_SITE_CONFIG.companyName,
                    siteName: name,
                    latitude: Math.round(lat * 1000000) / 1000000,
                    longitude: Math.round(lng * 1000000) / 1000000,
                    radiusMeters: Math.round(radius),
                    updatedBy: adminProfile.uid,
                    updatedAt: serverTimestamp(),
                  });
                  setSiteSavedMsg(t.siteSettingsSaved);
                } catch (err) {
                  setSiteError(err instanceof Error ? err.message : 'Unable to save site settings.');
                } finally {
                  setSavingSite(false);
                }
              })();
            }}
            className="w-full max-w-md rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MapPin className="w-5 h-5 text-[#0B1D3A]" />
                <h3 className="font-display text-lg font-bold text-slate-900">
                  {t.siteSettingsTitle}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowSiteModal(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
                aria-label={t.close}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.siteNameLabel}
                </label>
                <input
                  type="text"
                  value={siteNameDraft}
                  onChange={(e) => setSiteNameDraft(e.target.value)}
                  required
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.latitudeLabel}
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={siteLatDraft}
                    onChange={(e) => setSiteLatDraft(e.target.value)}
                    required
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    {t.longitudeLabel}
                  </label>
                  <input
                    type="number"
                    step="any"
                    value={siteLngDraft}
                    onChange={(e) => setSiteLngDraft(e.target.value)}
                    required
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 font-mono text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {t.radiusMetersLabel}
                </label>
                <input
                  type="number"
                  min={50}
                  max={5000}
                  step={10}
                  value={siteRadiusDraft}
                  onChange={(e) => setSiteRadiusDraft(e.target.value)}
                  required
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 focus:border-[#0B1D3A] focus:outline-none"
                />
              </div>

              <button
                type="button"
                disabled={locatingSite}
                onClick={() => {
                  if (!navigator.geolocation) {
                    setSiteError(t.gpsUnavailable);
                    return;
                  }
                  setSiteError(null);
                  setLocatingSite(true);
                  navigator.geolocation.getCurrentPosition(
                    (pos) => {
                      setSiteLatDraft(String(Math.round(pos.coords.latitude * 1000000) / 1000000));
                      setSiteLngDraft(String(Math.round(pos.coords.longitude * 1000000) / 1000000));
                      setLocatingSite(false);
                    },
                    (err) => {
                      setLocatingSite(false);
                      setSiteError(err.code === err.PERMISSION_DENIED ? t.gpsDenied : t.gpsUnavailable);
                    },
                    { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
                  );
                }}
                className="w-full min-h-[42px] flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-[#0B1D3A]"
              >
                <LocateFixed className={`w-4 h-4 ${locatingSite ? 'animate-spin' : ''}`} />
                <span>{locatingSite ? t.locatingGps : t.useCurrentGps}</span>
              </button>
            </div>

            {siteError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{siteError}</span>
              </div>
            )}

            {siteSavedMsg && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{siteSavedMsg}</span>
              </div>
            )}

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setShowSiteModal(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                {t.close}
              </button>
              <button
                type="submit"
                disabled={savingSite}
                className="flex-1 min-h-[44px] rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-sm font-bold text-slate-950"
              >
                {savingSite ? t.submitting : t.saveSiteSettings}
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
