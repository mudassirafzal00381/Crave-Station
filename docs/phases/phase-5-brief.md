# Phase 5 brief (owner, 2026-12-12, verbatim)

PHASE 5: TAMPER-PROOF BILLING CORE (anti-fraud).

Data model: orders, order_items (with modifiers), bills (sequential invoice_no per business day, unique), payments (cash, card, online, Easypaisa, JazzCash; split payments allowed), bill_adjustments (type void, refund, discount; reason_code, reason_text, approved_by), audit_log (id, user_id, role, action, table_name, record_id, old_data jsonb, new_data jsonb, reason, device, created_at).

1. Bills and payments are never deleted or edited. Status flow: open, paid, partially_refunded, refunded, void. Corrections are new reversal rows.
2. A void before payment needs a manager PIN and a reason. After payment only a refund (full or partial) with manager or owner approval and a reason.
3. Discounts above a configurable percent need manager approval. Every discount stores amount, percent, reason and approver.
4. Cancelled orders and cancelled items are kept forever: who, when, why, and whether the kitchen had already started (this later creates a wastage entry).
5. audit_log is filled by database triggers, not client code. It is append-only: UPDATE and DELETE are revoked for every role.
6. Every bill-creating request carries a client-generated idempotency_key (unique). A retry never creates a second bill.
7. Replace the old closeout feature with immutable day-close records.
8. UI: manager-approval modal (manager types their own PIN), reason dropdown plus free text, and a bill history screen that shows adjustments but has no Delete anywhere.
9. Reports: voids, refunds and discounts per cashier per day.

Done when: tests show no role can delete or edit a bill (including direct SQL as the app user), a duplicate request creates one bill, a refund without approval is rejected, and audit_log captures user, date, time and before/after values. Advisors show no RLS errors.
