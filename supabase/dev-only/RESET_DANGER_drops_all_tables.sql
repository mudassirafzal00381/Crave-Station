-- ══════════════════════════════════════════════════════════════════════════════
-- ⚠️  DANGER — DEVELOPMENT ONLY — DELETES ALL DATA  ⚠️
-- ══════════════════════════════════════════════════════════════════════════════
-- Drops every Crave Station table WITH ALL ITS ROWS: orders, sales, expenses,
-- petty cash, closeouts, employees, inventory, menu, users. There is no undo.
--
-- Never run this on a live restaurant database. Only use it on a throw-away
-- development project, then run supabase_schema.sql to recreate empty tables.
-- ══════════════════════════════════════════════════════════════════════════════

DROP TABLE IF EXISTS public.orders CASCADE;
DROP TABLE IF EXISTS public.unpaid_bills CASCADE;
DROP TABLE IF EXISTS public.sales_ledger CASCADE;
DROP TABLE IF EXISTS public.cancelled_orders CASCADE;
DROP TABLE IF EXISTS public.petty_cash CASCADE;
DROP TABLE IF EXISTS public.expense_ledger CASCADE;
DROP TABLE IF EXISTS public.daily_closeouts CASCADE;
DROP TABLE IF EXISTS public.inventory CASCADE;
DROP TABLE IF EXISTS public.employees CASCADE;
DROP TABLE IF EXISTS public.deals CASCADE;
DROP TABLE IF EXISTS public.tables CASCADE;
DROP TABLE IF EXISTS public.menu_items CASCADE;
DROP TABLE IF EXISTS public.menu_categories CASCADE;
DROP TABLE IF EXISTS public.settings CASCADE;
DROP TABLE IF EXISTS public.app_users CASCADE;
