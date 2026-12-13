# Phase 12 brief (owner, 2026-12-13)

PHASE 12: TESTING, TRAINING AND HANDOVER.

1. Automated tests: Vitest unit tests (money math, recipes), SQL tests (stock
   ledger, idempotency, RLS, immutability), Playwright end-to-end flows (login,
   order, kitchen, bill, refund, cash close, offline sync). Show a coverage
   summary and fix failures.
2. A seed script with realistic demo data, and a UAT checklist covering all 13
   feature areas of the client brief.
3. Docs: README, ARCHITECTURE.md, NEW_CLIENT_SETUP.md, RESTORE.md,
   USER_MANUAL.md in simple English and Urdu for Owner, Cashier and Kitchen.
4. Training plan: 2 hour cashier session, 1 hour kitchen session, 2 hour owner
   session (dashboard, reports, approvals, cash closing, backup).
5. Ownership handover checklist: repo transfer, Supabase organization ownership,
   Vercel project, domain, all credentials listed, 2FA enrolled, backup restore
   tested, final sign-off page.

Done when: all tests pass, the UAT checklist is fully ticked (items needing real
hardware are listed as manual with my result), and the handover checklist has no
open item.
