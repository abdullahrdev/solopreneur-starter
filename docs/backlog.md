# Product backlog (Jira-shaped)

Scaffolded thin slices land in the codebase. Items below are **remaining** work to track in Jira.

Legend: **P** priority (P0–P3), **Size** S/M/L/XL.

---

## Epic AUTH — Authentication & sessions

### AUTH-1 — Refresh tokens & session revocation

- **Type:** Story | **P:** P1 | **Size:** L
- **Depends on:** AUTH scaffold (JWT cookie)
- **AC:**
  - Access token short-lived; refresh token rotated and stored hashed
  - Logout revokes refresh token server-side
  - Compromised-session kill switch for a user

### AUTH-2 — Device / session list — shipped (SS-7)

- **Type:** Story | **P:** P2 | **Size:** M | **Status:** Done
- **Depends on:** AUTH-1
- **Shipped:** `GET /auth/sessions` and `DELETE /auth/sessions/:id` for the signed-in user; Settings → Sessions marks the current device and revokes one family.
- **AC:** User can list active sessions and revoke one

### AUTH-3 — Full password policy

- **Type:** Story | **P:** P1 | **Size:** M
- **Depends on:** password reset stub
- **AC:** Complexity rules, breach check optional, change-password when logged in

### AUTH-4 — Email / phone change with re-verify

- **Type:** Story | **P:** P2 | **Size:** M
- **AC:** OTP required before updating unique email/phone

### AUTH-5 — Google production hardening

- **Type:** Story | **P:** P1 | **Size:** M
- **Depends on:** OAuth scaffold
- **AC:** Verified OAuth consent screen, domain verify, error UX, account linking rules

### AUTH-6 — Apple Sign In compliance

- **Type:** Story | **P:** P1 | **Size:** L
- **Depends on:** OAuth scaffold
- **AC:** Private relay email handling, native/web config, App Store checklist

### AUTH-7 — E2E auth flows

- **Type:** Task | **P:** P1 | **Size:** M
- **AC:** Playwright covers signup, signin, forgot password, logout, admin 403

---

## Epic RBAC — Authorization

### RBAC-1 — Fine-grained permissions

- **Type:** Story | **P:** P2 | **Size:** L
- **Depends on:** USER/ADMIN roles
- **AC:** Permission strings (e.g. `users:read`) assignable to roles; guard checks permissions

### RBAC-2 — Admin roles UI

- **Type:** Story | **P:** P2 | **Size:** M
- **Depends on:** RBAC-1
- **AC:** Admin can change a user’s role from dashboard with audit entry

### RBAC-3 — Audit log

- **Type:** Story | **P:** P2 | **Size:** L
- **AC:** Sensitive actions logged (who/when/what); filterable in admin

### RBAC-4 — Impersonation (support)

- **Type:** Story | **P:** P3 | **Size:** L
- **Depends on:** RBAC-3
- **AC:** Admin starts/stops impersonation; clearly marked in UI; audited

---

## Epic CART — Commerce

### CART-1 — Product catalog & inventory

- **Type:** Story | **P:** P1 | **Size:** L
- **Depends on:** demo cart scaffold
- **AC:** Products in DB; stock checks on add/checkout

### CART-2 — Tax & coupons

- **Type:** Story | **P:** P2 | **Size:** L
- **AC:** Tax calculation hook; coupon codes with validation

### CART-3 — Multi-currency UX

- **Type:** Story | **P:** P2 | **Size:** M
- **AC:** Market-aware currency for Stripe vs PKR wallets

### CART-4 — Checkout E2E

- **Type:** Task | **P:** P1 | **Size:** M
- **AC:** Playwright cart → Stripe test mode (mocked webhook)

---

## Epic FLAGS — Feature flags

### FLAGS-1 — Remote feature config

- **Type:** Story | **P:** P2 | **Size:** L
- **Depends on:** env flags scaffold
- **AC:** Integrate LaunchDarkly or Unleash; fallback to env

### FLAGS-2 — Flag admin UI

- **Type:** Story | **P:** P3 | **Size:** M
- **Depends on:** FLAGS-1
- **AC:** Toggle flags without redeploy (non-secret flags only)

---

## Epic OPS — Platform

### OPS-1 — Redis rate limiting

- **Type:** Story | **P:** P1 | **Size:** M
- **AC:** OTP and auth endpoints rate-limited via Redis in production

### OPS-2 — Observability

- **Type:** Story | **P:** P1 | **Size:** L
- **AC:** Structured logs, request IDs, basic metrics/tracing

### OPS-3 — CSRF hardening for cookie session

- **Type:** Story | **P:** P1 | **Size:** M
- **AC:** SameSite + CSRF token or double-submit for mutating web routes

---

## Suggested Jira epic hierarchy

| Epic key (suggested) | Name                      |
| -------------------- | ------------------------- |
| AUTH                 | Authentication & sessions |
| RBAC                 | Authorization             |
| CART                 | Commerce                  |
| FLAGS                | Feature flags             |
| OPS                  | Platform                  |
