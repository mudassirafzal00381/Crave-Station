# Phase 7 brief (owner, 2026-12-12, verbatim)

PHASE 7: STAFF AND CASH MANAGEMENT.

STAFF
1. Staff admin screen (owner and manager): add staff, assign role, set or reset PIN, deactivate. Never delete.
2. role_permissions table enforced in both UI and RLS. Cashier cannot change prices, recipes, purchases, stock records and cannot see cost data. Manager cannot change owner settings. Owner sees everything.
3. Keep the existing employee attendance, salary and advance features, link salary payments to the expense ledger, and audit each action.

CASH
1. cash_sessions (shift): opening cash entered at shift start; a till cannot take orders without an open session.
2. During the shift record cash sales, card and online sales, cash expenses paid from the till (category and reason), and cash withdrawals or drops (reason and approver).
3. Closing: expected cash = opening + cash sales - cash refunds - expenses - withdrawals. The cashier enters the counted cash (optional denomination count). Show the difference (short or over). A session cannot close without a count.
4. Closed sessions are immutable. Manager review and sign-off. If a shortage is above a threshold, flag it for the owner.
5. Daily summary across sessions: opening, cash sales, online payments, expenses, withdrawals, closing, expected vs actual.

Done when: tests cover the expected-cash formula with refunds and withdrawals, role restrictions at API level (not only hidden buttons), and a shortage creates an owner alert.
