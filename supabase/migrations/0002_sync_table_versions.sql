-- 0002 sync_table_versions(): one cheap call that tells the app which tables
-- changed, so the background poll (Phase 1 fix #10) fetches only those.
-- A table changed when its max(updated_at) or its row count differs from what
-- the device saw last time (the count also catches any hard delete).

create or replace function public.sync_table_versions()
returns table (table_name text, max_updated_at timestamptz, row_count bigint)
language sql
stable
set search_path = ''
as $$
  select 'menu_categories', max(updated_at), count(*) from public.menu_categories
  union all select 'menu_items',       max(updated_at), count(*) from public.menu_items
  union all select 'deals',            max(updated_at), count(*) from public.deals
  union all select 'tables',           max(updated_at), count(*) from public.tables
  union all select 'orders',           max(updated_at), count(*) from public.orders
  union all select 'unpaid_bills',     max(updated_at), count(*) from public.unpaid_bills
  union all select 'inventory',        max(updated_at), count(*) from public.inventory
  union all select 'employees',        max(updated_at), count(*) from public.employees
  union all select 'petty_cash',       max(updated_at), count(*) from public.petty_cash
  union all select 'sales_ledger',     max(updated_at), count(*) from public.sales_ledger
  union all select 'expense_ledger',   max(updated_at), count(*) from public.expense_ledger
  union all select 'settings',         max(updated_at), count(*) from public.settings
  union all select 'app_users',        max(updated_at), count(*) from public.app_users
  union all select 'cancelled_orders', max(updated_at), count(*) from public.cancelled_orders
  union all select 'daily_closeouts',  max(updated_at), count(*) from public.daily_closeouts
$$;

grant execute on function public.sync_table_versions() to anon, authenticated;
