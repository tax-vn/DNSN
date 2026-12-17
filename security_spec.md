# Dual-Mode Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Primary Admin Hard Protection:** `thongbao.khaithue@gmail.com` (verified email only) is permanently protected in `firestore.rules`: cannot be deleted, cannot have `active` set to `false`, and cannot be demoted from `role: 'admin'`.
2. **Allowlist & Verified Email Mandate:** Every Stream 2 (`CLOUD_HYBRID`) read or write requires `request.auth != null && request.auth.token.email_verified == true`. Non-admin users can only `get` their own `allowedUsers/{emailLower}` document (NEVER `list`) and can only update the exact 4 login-sync fields (`uid`, `displayName`, `photoURL`, `lastLoginAt`, plus `updatedAt`) when `existing().active == true`.
3. **Strict Multi-Tenant UID Isolation:** A `member` can strictly read/write only `users/{request.auth.uid}` and its subcollections (`entities`, `summaryMetrics`, `invoiceIndexes`) while their `allowedUsers/{emailLower}` document is active. Members can NEVER `list` `/users` or `/allowedUsers`.
4. **Master Gate Relational Sync:** Subcollections (`entities`, `summaryMetrics`, `invoiceIndexes`) require the parent `users/{userId}` document to exist with `uid == userId`.
5. **Numbers-Only Cloud Enforcement:** `invoiceIndexes`, `summaryMetrics`, `entities`, and `users` strictly allowlist keys and reject any raw XML/PDF/binary fields (`rawBlob`, `rawXml`, `parsedItems`, etc.) and bound every string/array size.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return `PERMISSION_DENIED`)
1. **Unverified Email Admin Spoof:** Attacker with `email: "thongbao.khaithue@gmail.com"` and `email_verified: false` tries to read `allowedUsers` -> DENIED.
2. **Primary Admin Deletion Attack:** Delegated admin tries `delete(/allowedUsers/thongbao.khaithue@gmail.com)` -> DENIED.
3. **Primary Admin Demotion / Lockout Attack:** Delegated admin tries `update(/allowedUsers/thongbao.khaithue@gmail.com)` with `role: "member"` or `active: false` -> DENIED.
4. **Member Self-Escalation on `allowedUsers`:** Member updates `allowedUsers/{ownEmail}` with `role: "admin"` or `quotaLimitMB: 9999` -> DENIED (`affectedKeys().hasOnly(['uid','displayName','photoURL','lastLoginAt','updatedAt'])`).
5. **Member Allowlist Enumeration:** Member calls `list(/allowedUsers)` or `list(/users)` -> DENIED.
6. **Unauthorized / Revoked Email Access:** User not in `allowedUsers` (or `active: false`) writes to `users/{ownUid}/entities/e1` -> DENIED (`isAllowedActiveUser()`).
7. **Cross-Tenant Read/Write:** Active member `userB` reads `users/userA/invoiceIndexes/inv_1` -> DENIED.
8. **File Blob Leakage to Cloud:** Active member writes `rawXml` or `rawBlob` inside `users/{uid}/invoiceIndexes/{id}` -> DENIED (`keys().hasOnly(...)`).
9. **ID Poisoning Attack:** User creates `users/{uid}/entities/bad$id!with/junk` or 200-char ID -> DENIED (`isValidId`).
10. **Orphaned Subcollection Write:** User creates `users/{uid}/entities/e1` when parent `users/{uid}` does not exist -> DENIED (Master Gate).
11. **Immutable Field / Timestamp Spoofing:** User updates `ownerUid` or `createdAt` or sets client timestamp instead of `request.time` -> DENIED.
12. **PII / Shadow Field Injection:** User injects ghost key `isSuperAdmin: true` into `users/{uid}` -> DENIED (`keys().hasOnly(...)`).
