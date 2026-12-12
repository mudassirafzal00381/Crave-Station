# Phase 6A brief (owner, 2026-12-12, verbatim)

PHASE 6A: RECIPES AND AUTOMATIC INVENTORY.

1. Tables: units (g, ml, pcs); ingredients (name, base unit, category, min level, average cost). Packaging items are ingredients too (pizza boxes 9/12/15 inch, burger boxes, pouches, sauce cups).
2. recipes per menu item AND per size variant (Small, Medium, Large, Party have different quantities) with exact quantity in g, ml or pcs. modifier_recipes for Extra Cheese, Extra Sauce, Stuffed Crust and similar. Combos expand into the recipes of their component items.
3. stock_ledger, append-only: ingredient_id, qty_delta, type (purchase, sale, sale_reversal, wastage, expired, damaged, staff_meal, complimentary, adjustment, count_correction), ref_type, ref_id, reason, user_id, created_at. UNIQUE (ref_type, ref_id, ingredient_id, type) so a deduction can never be applied twice. Current stock = SUM of the ledger through a view. Stock is never edited directly.
4. A Postgres function deduct_stock_for_bill(bill_id) runs in the SAME transaction as bill payment. Calling it twice must not deduct twice. Refund or void inserts reversal rows; if food was already prepared, also insert a wastage row.
5. Show recipe cost, food cost % and margin for every menu item and size in the admin menu screen.
6. Low-stock and negative-stock alerts. Cashiers cannot see costs, recipes or stock (enforced by RLS, not only hidden in the UI).
7. Provide a CSV import for ingredients and recipes so I can load the chef data quickly, and an empty template file.

Done when: tests show a Large Pepperoni with Extra Cheese deducts exactly the recipe quantities, the same bill submitted twice deducts once, a refund restores stock, and a cashier account cannot read recipes or stock through the API.
