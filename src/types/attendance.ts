export type Language = 'en' | 'hi';

export type UserRole = 'admin' | 'supervisor' | 'worker';
export type RequestedRole = 'supervisor' | 'worker';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';
export type AccountStatus = 'pending' | 'active' | 'inactive';
export type AttendanceStatus = 'present' | 'half_day' | 'absent' | 'leave';

export interface EmployeeProfile {
  uid: string;
  employeeId: string;
  fullName: string;
  trade: string;
  assignedSite?: string;
  role: UserRole;
  requestedRole?: RequestedRole;
  approvalStatus: ApprovalStatus;
  accountStatus?: AccountStatus;
  inviteKey?: string;
  approvedBy?: string;
  deviceInfo?: string;
  requestLat?: number;
  requestLng?: number;
  requestAccuracy?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EmployeePrivate {
  uid: string;
  employeeId: string;
  fullName: string;
  phoneNumber?: string;
  email?: string;
  role: UserRole;
  approvalStatus: ApprovalStatus;
  accountStatus?: AccountStatus;
  inviteKey?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EmployeeInvite {
  phoneKey: string;
  employeeDocId: string;
  employeeId: string;
  fullName: string;
  trade: string;
  assignedSite?: string;
  phoneNumber: string;
  role: UserRole;
  approvalStatus: ApprovalStatus;
  accountStatus: AccountStatus;
  createdBy: string;
  claimedByUid?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AttendanceRecord {
  recordId: string;
  uid: string;
  employeeId: string;
  employeeName: string;
  trade: string;
  date: string;
  month: string;
  status: AttendanceStatus;
  siteId: string;
  appliedRadiusMeters?: number;
  checkInTime?: string;
  checkInLat?: number;
  checkInLng?: number;
  checkInAccuracy?: number;
  checkInDistanceM?: number;
  checkInSelfie?: string;
  checkInAddress?: string;
  checkInSignature?: string;
  checkOutTime?: string;
  checkOutLat?: number;
  checkOutLng?: number;
  checkOutAccuracy?: number;
  checkOutDistanceM?: number;
  checkOutSelfie?: string;
  checkOutAddress?: string;
  checkOutSignature?: string;
  markedByUid: string;
  markedByRole: UserRole;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SiteSettings {
  siteId: string;
  companyName: string;
  siteName: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  updatedBy?: string;
  updatedAt?: unknown;
}

export interface ServerValidationResponse {
  ok: boolean;
  withinGeofence: boolean;
  siteId?: string;
  distanceMeters: number;
  radiusMeters: number;
  accuracy?: number;
  accuracyWarning?: boolean;
  lat?: number;
  lng?: number;
  date: string;
  month?: string;
  serverTimeIso: string;
  hoursWorked?: number;
  recommendedStatus?: AttendanceStatus;
  signature?: string;
  error?: string;
  message?: string;
}

export interface GeoPositionState {
  lat: number;
  lng: number;
  accuracy: number;
  distanceMeters: number;
  withinGeofence: boolean;
  capturedAt: string;
}
