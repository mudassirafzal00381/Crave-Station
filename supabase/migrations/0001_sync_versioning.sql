-- 0001 sync versioning: updated_at + tombstones + stale-write guard
--
-- Phase 1 fixes #3 (deleted rows reappearing) and #4 (stale overwrite) for the
-- legacy app's Supabase sync (renderer/cloud-sync.js).
--
-- Every synced table gets:
--   updated_at  timestamptz NOT NULL  — row version, set by the server
--   deleted_at  timestamptz NULL      — tombstone; the app hides such rows
--
-- Trigger public.sync_guard(key_column):
--   * UPDATE: the client sends the updated_at it based its change on. If that
--     is not the row's current updated_at the write is stale and is skipped
--     (the row is not returned, so the app knows and reloads). Otherwise the
--     server sets updated_at = now().
--     Writes that do not mention updated_at at all keep OLD.updated_at and are
--     accepted (explicit one-off updates in the legacy code).
--   * INSERT with updated_at NULL: a new row; updated_at = now(). If the key
--     already exists, ON CONFLICT turns it into an UPDATE whose base (now()) is
--     not current, so it is skipped: an unaware device cannot overwrite.
--   * INSERT with a non-NULL updated_at: an update of a row the client saw
--     earlier. If the row no longer exists it was deleted meanwhile and is not
--     recreated.

create or replace function public.sync_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  key_col text := tg_argv[0];
  row_exists boolean;
begin
  if tg_op = 'INSERT' then
    if new.updated_at is null then
      new.updated_at := now();
      return new;
    end if;
    execute format('select exists (select 1 from %I.%I where %I::text = $1)',
                   tg_table_schema, tg_table_name, key_col)
      into row_exists
      using (to_jsonb(new) ->> key_col);
    if not row_exists then
      return null;
    end if;
    return new;
  end if;

  if new.updated_at is distinct from old.updated_at then
    return null;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('menu_categories', 'name'),
      ('menu_items',      'id'),
      ('deals',           'id'),
      ('tables',          'id'),
      ('orders',          'id'),
      ('unpaid_bills',    'bill_key'),
      ('inventory',       'id'),
      ('employees',       'id'),
      ('petty_cash',      'id'),
      ('sales_ledger',    'id'),
      ('expense_ledger',  'id'),
      ('settings',        'key'),
      ('app_users',       'username'),
      ('cancelled_orders','id'),
      ('daily_closeouts', 'id')
    ) as v(tbl, key_col)
  loop
    execute format('alter table public.%I add column if not exists updated_at timestamptz not null default now()', t.tbl);
    execute format('alter table public.%I add column if not exists deleted_at timestamptz', t.tbl);
    execute format('drop trigger if exists sync_guard on public.%I', t.tbl);
    execute format('create trigger sync_guard before insert or update on public.%I for each row execute function public.sync_guard(%L)', t.tbl, t.key_col);
  end loop;
end $$;
