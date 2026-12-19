# Security Specification — RNG CONSTRUCTION ATTENDANCE

## 1. Data Invariants
1. **Identity & Role Integrity**: Non-bootstrap users cannot self-assign `role: "admin"`, `role: "supervisor"`, or `approvalStatus: "approved"` on creation. Only `abhiktn21@gmail.com` (`email_verified == true`) or an existing verified Admin in `/admins/{uid}` can approve accounts or assign roles.
2. **PII Isolation**: Phone numbers and emails live exclusively in `/employees/{uid}`, readable only by the owning user or an Admin. Supervisors read `/employee_profiles/{uid}` (name, employee ID, trade, role, status) without exposing worker PII.
3. **Geofence & Validation Integrity**: Worker self check-in and check-out require `checkInDistanceM <= 200` / `checkOutDistanceM <= 200` and a non-empty server-issued validation signature (`checkInSignature` / `checkOutSignature`).
4. **Immutable Ownership & Timestamps**: `uid`, `date`, `month`, `recordId`, and `createdAt` cannot be modified after creation; `createdAt` and `updatedAt` must equal `request.time`.
5. **Scoped List Queries**: Workers can only list `/attendance` filtered to their own `uid` (`resource.data.uid == request.auth.uid`). Unapproved users cannot list `/attendance` or `/employee_profiles`.

## 2. Dirty Dozen Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Self-Admin Escalation on Registration**: Worker creates `/employees/{uid}` with `role: "admin"`, `approvalStatus: "approved"`.
2. **Self-Approval Update**: Pending worker updates `/employee_profiles/{uid}` with `approvalStatus: "approved"`.
3. **Ghost Field Injection (Shadow Update)**: Approved worker updates `/attendance/{recordId}` adding unexpected key `isVerified: true`.
4. **Spoofed Check-In Outside Radius**: Approved worker creates `/attendance/{date}_{uid}` with `checkInDistanceM: 350`.
5. **Missing Server Signature**: Approved worker creates `/attendance/{date}_{uid}` with `status: "present"` and empty `checkInSignature: ""`.
6. **Cross-User Attendance Forgery**: Worker A creates `/attendance/{date}_{workerB}` with `uid: workerB`.
7. **Cross-User Attendance List Scraping**: Approved worker lists `/attendance` without `where("uid", "==", request.auth.uid)`.
8. **Supervisor PII Read**: Supervisor attempts `get(/employees/{workerUid})` to read private phone numbers.
9. **Supervisor Admin Promotion**: Supervisor updates `/employee_profiles/{workerUid}` setting `role: "admin"`.
10. **Client Timestamp Forgery**: Worker creates `/attendance/{date}_{uid}` with `createdAt` set to a past date instead of `request.time`.
11. **ID Poisoning**: Attacker writes `/attendance/` with a 500-character invalid document ID containing `/` or spaces.
12. **Email Spoof Bypass**: Unverified email token (`email_verified: false`) attempts to bootstrap `/admins/{uid}` as `abhiktn21@gmail.com`.
