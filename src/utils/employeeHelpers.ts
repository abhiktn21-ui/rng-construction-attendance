import type {
  AccountStatus,
  ApprovalStatus,
  EmployeeProfile,
} from '../types/attendance';

export function resolveAccountStatus(profile: {
  accountStatus?: AccountStatus;
  approvalStatus: ApprovalStatus;
}): AccountStatus {
  if (profile.accountStatus) return profile.accountStatus;
  if (profile.approvalStatus === 'approved') return 'active';
  if (profile.approvalStatus === 'rejected') return 'inactive';
  return 'pending';
}

export function accountToApprovalStatus(status: AccountStatus): ApprovalStatus {
  if (status === 'active') return 'approved';
  if (status === 'inactive') return 'rejected';
  return 'pending';
}

export function normalizePhoneForInvite(rawPhone: string): {
  e164: string;
  phoneKey: string;
} {
  const trimmed = rawPhone.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) {
    return { e164: '', phoneKey: '' };
  }
  if (trimmed.startsWith('+')) {
    return { e164: `+${digits}`, phoneKey: digits };
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    const local = digits.slice(1);
    return { e164: `+91${local}`, phoneKey: `91${local}` };
  }
  if (digits.length === 10) {
    return { e164: `+91${digits}`, phoneKey: `91${digits}` };
  }
  return { e164: `+${digits}`, phoneKey: digits };
}

export function isValidNormalizedPhone(phoneKey: string): boolean {
  if (!phoneKey || !/^[0-9]+$/.test(phoneKey)) return false;
  if (phoneKey.startsWith('91')) {
    return phoneKey.length === 12;
  }
  return phoneKey.length >= 10 && phoneKey.length <= 15;
}

export function findDuplicatePhoneOwner(
  phoneKey: string,
  privateRecords: Array<{ employeeId: string; fullName: string; phoneNumber?: string }>,
  invites: Array<{ employeeId: string; fullName: string; phoneKey: string; phoneNumber: string }>,
  excludeEmployeeId?: string
): { employeeId: string; fullName: string } | null {
  if (!phoneKey) return null;
  const excludeUpper = excludeEmployeeId?.trim().toUpperCase();

  for (const inv of invites) {
    if (excludeUpper && inv.employeeId.toUpperCase() === excludeUpper) continue;
    const invKey = inv.phoneKey || normalizePhoneForInvite(inv.phoneNumber).phoneKey;
    if (invKey === phoneKey) {
      return { employeeId: inv.employeeId, fullName: inv.fullName };
    }
  }

  for (const rec of privateRecords) {
    if (excludeUpper && rec.employeeId.toUpperCase() === excludeUpper) continue;
    if (!rec.phoneNumber) continue;
    const recKey = normalizePhoneForInvite(rec.phoneNumber).phoneKey;
    if (recKey === phoneKey) {
      return { employeeId: rec.employeeId, fullName: rec.fullName };
    }
  }

  return null;
}

export function generateNextEmployeeId(existingIds: string[]): string {
  let maxNumber = 0;
  for (const id of existingIds) {
    const match = /^RNG(\d+)$/i.exec(id.trim());
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxNumber) {
        maxNumber = parsed;
      }
    }
  }
  const next = maxNumber + 1;
  return `RNG${String(next).padStart(3, '0')}`;
}

export function dedupeProfilesByEmployeeId(
  profiles: EmployeeProfile[]
): EmployeeProfile[] {
  const byEmpId = new Map<string, EmployeeProfile>();

  for (const p of profiles) {
    const existing = byEmpId.get(p.employeeId);
    if (!existing) {
      byEmpId.set(p.employeeId, p);
      continue;
    }
    const existingIsPre = existing.uid.startsWith('pre_');
    const currentIsPre = p.uid.startsWith('pre_');
    if (existingIsPre && !currentIsPre) {
      byEmpId.set(p.employeeId, p);
    }
  }

  return Array.from(byEmpId.values()).sort((a, b) =>
    a.employeeId.localeCompare(b.employeeId, undefined, { numeric: true })
  );
}

export function calculateWorkingHours(
  checkInIso?: string,
  checkOutIso?: string
): string {
  if (!checkInIso || !checkOutIso) return '—';
  const startMs = Date.parse(checkInIso);
  const endMs = Date.parse(checkOutIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return '—';
  }
  const totalMinutes = Math.round((endMs - startMs) / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

export function computeMonthlyWorkSummary(
  records: Array<{ status: 'present' | 'half_day' | 'absent' | 'leave' }>
): {
  present: number;
  halfDay: number;
  absent: number;
  leave: number;
  totalWorkingDays: number;
} {
  const present = records.filter((r) => r.status === 'present').length;
  const halfDay = records.filter((r) => r.status === 'half_day').length;
  const absent = records.filter((r) => r.status === 'absent').length;
  const leave = records.filter((r) => r.status === 'leave').length;
  return {
    present,
    halfDay,
    absent,
    leave,
    totalWorkingDays: present + halfDay * 0.5,
  };
}

