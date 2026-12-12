# Phase 6B brief (owner, 2026-12-12, verbatim)

PHASE 6B: PURCHASE MANAGEMENT AND STOCK CONTROL.

1. suppliers; purchase_orders with items (ordered qty, price); goods_receipts (received qty, actual price, supplier invoice number, payment status). Show ordered vs received difference clearly. supplier_payments with a running balance per supplier. Every receipt writes purchase rows into the stock ledger and updates average cost.
2. Separate screens and records for wastage, expired, damaged, staff meals and complimentary orders. Each needs a reason, and manager approval above a configurable value.
3. Stocktake: physical count sessions that compare physical vs system stock, show the difference with its money value, and adjust only through the ledger with a reason and approval. Closed stocktakes are immutable.
4. Optional expiry date on purchased batches with an expiring-soon list.
5. Reports: purchases by supplier, supplier dues, wastage by reason, stocktake differences.
6. Permissions: only manager and owner see purchases and costs; every action is audited.

Done when: tests show a short delivery displays the difference, a supplier payment updates the balance, wastage and staff meals reduce stock with the right type, and a stocktake difference creates exactly one ledger adjustment.
