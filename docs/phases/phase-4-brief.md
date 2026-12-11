# Phase 4 brief (owner, 2026-12-12, verbatim)

PHASE 4: NEW APP FOUNDATION. From here on, every new feature is built only in the new app.
1. Create the new app (Vite + React + TypeScript + PWA) in /app. Set up routing, a typed Supabase client (generate TypeScript types with the connector), a state/data layer, Dexie for local storage, error boundaries and a design system with large touch-friendly buttons for tablets and phones.
2. Implement login, role guards (owner, manager, cashier, kitchen) and idle logout using the Phase 2 backend.
3. Port the core screens with full parity: menu and categories admin (with sizes, modifiers, deals), table view, order taking (dine-in, takeaway, delivery), kitchen tickets list, billing (discount, delivery charge, payments), receipt printing. Use Brand config everywhere.
4. Keep the old renderer folder untouched until parity is proven, then remove it in a separate commit.
5. Set up Vitest and Playwright, and a CI workflow that runs lint, type-check and tests on every push.
6. Update vercel.json and the build so Vercel deploys the new app. Tell me the exact build command and output directory to set.
Done when: a cashier can log in, take a dine-in and a takeaway order, send it to the kitchen list, bill it with a discount and see the receipt, entirely in the new app; type-check and tests pass in CI; the preview deployment works.

## Notes

- This brief takes the Phase 4 slot. The planned "Database foundation" phase
  moves later (owner to confirm the new order; see docs/PROGRESS.md A5).
