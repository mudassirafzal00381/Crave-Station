-- 0022 — Owner dashboard: alerts, food cost per sold line, push, live updates (Phase 9)
--
-- Apply after 0021, together with 0023, before the Phase 9 app goes live.
--
-- * owner_alerts also covers voids, refunds and large discounts (above the
--   owner's discount limit), written by a trigger on bill_adjustments.
-- * bill_item_costs keeps what each sold line cost at the moment it was sold, so
--   item reports never change when a recipe or a price is changed later.
-- * push_subscriptions: phones that want a message for every new alert.

-- ── 1. Alerts ──────────────────────────────────────────────────────────────
alter table public.owner_alerts drop constraint owner_alerts_kind_check;
alter table public.owner_alerts add constraint owner_alerts_kind_check check (kind in ('cash_shortage', 'void', 'refund', 'large_discount'));
alter table public.owner_alerts add column adjustment_id uuid unique references public.bill_adjustments (id);
alter table public.owner_alerts add constraint owner_alerts_source check ((kind = 'cash_shortage') = (cash_session_id is not null) and (kind <> 'cash_shortage') = (adjustment_id is not null));
create index owner_alerts_time_idx on public.owner_alerts (created_at desc);

create or replace function private.alert_on_adjustment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_limit numeric; v_bill public.bills; v_kind text := new.type; v_what text;
begin
  if new.type = 'discount' then
    select b.discount_approval_percent into v_limit from public.business_settings b where b.id = 1;
    if new.percent <= v_limit then return null; end if;
    v_kind := 'large_discount';
  end if;
  select * into v_bill from public.bills b where b.id = new.bill_id;
  v_what := case v_kind when 'void' then 'voided bill %s (%s)' when 'refund' then 'refunded on bill %s: %s' else 'gave a discount on bill %s: %s' end;
  insert into public.owner_alerts (kind, adjustment_id, amount, message)
  values (v_kind, new.id, new.amount,
          new.requested_by_name || ' ' || format(v_what, v_bill.invoice_no, trim_scale(new.amount))
          || case when v_kind = 'large_discount' then ' (' || trim_scale(new.percent) || '%)' else '' end
          || '. Reason: ' || concat_ws(', ', replace(new.reason_code, '_', ' '), nullif(btrim(new.reason_text), ''))
          || case when new.approved_by_name <> '' then '. Approved by ' || new.approved_by_name else '' end);
  return null;
end;
$$;
create trigger owner_alert after insert on public.bill_adjustments for each row execute function private.alert_on_adjustment();

-- ── 2. What each sold line cost ────────────────────────────────────────────
create table public.bill_item_costs (
  bill_id       uuid not null references public.bills (id),
  order_item_id bigint not null references public.order_items (id),
  cost          numeric(14,4) not null check (cost >= 0),
  complete      boolean not null,            -- false = a recipe or a purchase price was missing
  created_at    timestamptz not null default now(),
  primary key (bill_id, order_item_id)
);
create index bill_item_costs_item_idx on public.bill_item_costs (order_item_id);
alter table public.bill_item_costs enable row level security;
revoke all on public.bill_item_costs from public, anon, authenticated, service_role;
grant select on public.bill_item_costs to authenticated;
create policy managers_read on public.bill_item_costs for select to authenticated using ((select private.can('costs')));
create trigger permanent_rows before update or delete on public.bill_item_costs for each row execute function private.refuse_change();
create trigger permanent_table before truncate on public.bill_item_costs for each statement execute function private.refuse_change();

-- From 0015; new: the cost of every line, with the same recipe and the same
-- average price as the stock that is taken out.
create or replace function private.deduct_stock_for_bill(p_bill_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_bill public.bill_list; v_me public.profiles;
begin
  select * into v_bill from public.bill_list b where b.id = p_bill_id;
  if v_bill.id is null then raise exception 'Bill not found'; end if;
  if exists (select 1 from public.stock_ledger l where l.ref_type = 'bill' and l.ref_id = p_bill_id::text)
     or exists (select 1 from public.stock_gaps g where g.bill_id = p_bill_id) then return; end if;
  if v_bill.status <> 'paid' then raise exception 'Stock is deducted when the bill is paid'; end if;
  select * into v_me from public.profiles p where p.user_id = auth.uid();

  insert into public.stock_ledger (ingredient_id, qty_delta, type, ref_type, ref_id, reason, unit_cost, user_id, user_name, business_date)
  select i.id, -u.qty, 'sale', 'bill', p_bill_id::text, 'Bill ' || v_bill.invoice_no, i.avg_cost,
         v_me.user_id, coalesce(private.display_name(v_me), ''), private.current_business_date()
    from (select x.ingredient_id, sum(x.qty) as qty
            from private.remaining_items(v_bill.order_ids) r cross join lateral private.recipe_use(r.order_item_id, r.qty) x
           where x.gap is null group by x.ingredient_id) u
    join public.ingredients i on i.id = u.ingredient_id
  on conflict (ref_type, ref_id, ingredient_id, type) do nothing;

  insert into public.stock_gaps (bill_id, order_item_id, item_name, size_code, qty, reason)
  select p_bill_id, r.order_item_id, x.gap_name, x.gap_size, x.gap_qty, x.gap
    from private.remaining_items(v_bill.order_ids) r cross join lateral private.recipe_use(r.order_item_id, r.qty) x
   where x.gap is not null;

  insert into public.bill_item_costs (bill_id, order_item_id, cost, complete)
  select p_bill_id, r.order_item_id, round(coalesce(sum(x.qty * i.avg_cost), 0), 4),
         count(*) filter (where x.gap is not null or coalesce(i.avg_cost, 0) = 0) = 0
    from private.remaining_items(v_bill.order_ids) r
    cross join lateral private.recipe_use(r.order_item_id, r.qty) x
    left join public.ingredients i on i.id = x.ingredient_id
   group by r.order_item_id
  on conflict do nothing;
end;
$$;

-- ── 3. Phones that want a message ──────────────────────────────────────────
-- Not a financial record: a subscription is removed when it is switched off or
-- the phone no longer exists. Nobody reads the table directly; the functions of
-- 0023 do.
create table public.push_subscriptions (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles (user_id),
  endpoint   text not null unique check (length(endpoint) <= 1000
             and endpoint ~ '^https://(fcm\.googleapis\.com|web\.push\.apple\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com)/'),
  p256dh     text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth       text not null check (auth ~ '^[A-Za-z0-9_-]{22}$'),
  device     text not null default '',
  created_at timestamptz not null default now()
);
comment on column public.push_subscriptions.endpoint is 'Only the push services of Chrome, Safari, Firefox and Edge: the server sends to this address';
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated, service_role;
create policy nobody on public.push_subscriptions for select to authenticated using (false);

-- ── 4. Reading by day ──────────────────────────────────────────────────────
create index stock_ledger_day_idx on public.stock_ledger (business_date, type);
create index expense_ledger_date_idx on public.expense_ledger (date);

-- ── 5. Live updates ────────────────────────────────────────────────────────
-- The dashboard only listens for "something changed" and then asks for new
-- totals. Who hears of a row is decided by the same row level security.
do $$
declare t text;
begin
  foreach t in array array['bills', 'payments', 'bill_adjustments', 'cash_sessions', 'cash_movements', 'expense_ledger', 'owner_alerts',
                           'goods_receipts', 'supplier_payments', 'stock_losses'] loop
    if not exists (select 1 from pg_publication_tables p where p.pubname = 'supabase_realtime' and p.schemaname = 'public' and p.tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

revoke all on function private.alert_on_adjustment(), private.deduct_stock_for_bill(uuid) from public, anon, authenticated, service_role;
