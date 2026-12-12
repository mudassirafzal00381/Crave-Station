-- 0014 — Recipes and inventory: tables, views and access rules (Phase 6A)
--
-- * Only the owner and managers can read anything here (RLS), and nobody can
--   write directly: rows come from the functions of 0015.
-- * stock_ledger is permanent like the billing tables. Stock is never stored:
--   it is the sum of the ledger (view stock_levels).
-- * Quantities are always in the base unit (g, ml or pcs). avg_cost is rupees
--   per ONE base unit, so it needs more than two decimals (Rs 1,250.50 per kg
--   = 1.2505 per g); amounts of money worked out from it are rounded to 2.
-- * The legacy table public.inventory (editable stock numbers) is not used.

-- ── 1. Tables ──────────────────────────────────────────────────────────────
create table public.units (
  code       text primary key,
  name       text not null,
  big_unit   text not null,               -- the unit people buy in
  big_factor numeric(8,0) not null check (big_factor >= 1)
);
insert into public.units (code, name, big_unit, big_factor) values
  ('g', 'gram', 'kg', 1000), ('ml', 'millilitre', 'litre', 1000), ('pcs', 'piece', 'pcs', 1);

create table public.ingredients (
  id         bigint generated always as identity primary key,
  name       text not null check (name = btrim(name) and length(name) between 1 and 80),
  unit       text not null references public.units (code),
  category   text not null default '' check (length(category) <= 60),
  min_level  numeric(14,3) not null default 0 check (min_level >= 0),
  avg_cost   numeric(14,6) not null default 0 check (avg_cost >= 0),
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index ingredients_name_key on public.ingredients (lower(name));
create index ingredients_unit_idx on public.ingredients (unit);

-- size_code '' = an item without sizes (same rule as modifier_option_prices).
create table public.recipes (
  menu_item_id  bigint not null references public.menu_items (id),
  size_code     text not null default '' check (size_code = '' or size_code ~ '^[A-Z0-9]{1,4}$'),
  ingredient_id bigint not null references public.ingredients (id),
  qty           numeric(12,3) not null check (qty > 0),
  primary key (menu_item_id, size_code, ingredient_id)
);
create index recipes_ingredient_idx on public.recipes (ingredient_id);

-- What an extra adds. '' is used for every size that has no recipe of its own.
create table public.modifier_recipes (
  option_id     bigint not null references public.modifier_options (id),
  size_code     text not null default '' check (size_code = '' or size_code ~ '^[A-Z0-9]{1,4}$'),
  ingredient_id bigint not null references public.ingredients (id),
  qty           numeric(12,3) not null check (qty > 0),
  primary key (option_id, size_code, ingredient_id)
);
create index modifier_recipes_ingredient_idx on public.modifier_recipes (ingredient_id);

create table public.stock_ledger (
  id            bigint generated always as identity primary key,
  ingredient_id bigint not null references public.ingredients (id),
  qty_delta     numeric(14,3) not null,
  type          text not null check (type in ('purchase', 'sale', 'sale_reversal', 'wastage', 'expired', 'damaged', 'staff_meal',
                                              'complimentary', 'adjustment', 'count_correction')),
  ref_type      text not null check (ref_type in ('bill', 'order_cancellation', 'stock_entry', 'opening')),
  ref_id        text not null check (ref_id <> ''),
  reason        text not null default '',
  unit_cost     numeric(14,6) not null default 0 check (unit_cost >= 0),   -- cost per base unit at that moment
  user_id       uuid references public.profiles (user_id),
  user_name     text not null default '',
  business_date date not null,
  created_at    timestamptz not null default now(),
  unique (ref_type, ref_id, ingredient_id, type),
  constraint stock_ledger_sign check (case
    when type in ('purchase', 'sale_reversal') then qty_delta > 0
    when type = 'adjustment' then qty_delta <> 0
    when type = 'count_correction' then true          -- 0 = counted and right
    else qty_delta < 0 end)
);
create index stock_ledger_ingredient_idx on public.stock_ledger (ingredient_id, created_at desc) include (qty_delta);
create index stock_ledger_user_idx on public.stock_ledger (user_id);

-- Sold, but nothing could be deducted: the recipe was missing that day.
create table public.stock_gaps (
  id            bigint generated always as identity primary key,
  bill_id       uuid not null references public.bills (id),
  order_item_id bigint not null references public.order_items (id),
  item_name     text not null,
  size_code     text not null default '',
  qty           numeric(10,2) not null,
  reason        text not null check (reason in ('no_recipe', 'not_chosen')),
  created_at    timestamptz not null default now()
);
create index stock_gaps_bill_idx on public.stock_gaps (bill_id);
create index stock_gaps_item_idx on public.stock_gaps (order_item_id);

-- What was chosen, kept with the order so a later menu change cannot alter it.
-- NULL on orders taken before this migration.
alter table public.order_items add column size_code text;
alter table public.order_items add column components jsonb;
comment on column public.order_items.components is
  'Deal lines: [{item_id, size, qty, label}]; item_id null = the cashier did not say which item';
-- Refunds: was the food already made (then it is waste, not back in stock)?
alter table public.bill_adjustments add column food_prepared boolean;

-- ── 2. Permanent rows and audit ────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array['stock_ledger', 'stock_gaps'] loop
    execute format('create trigger permanent_rows before update or delete on public.%I
                    for each row execute function private.refuse_change()', t);
    execute format('create trigger permanent_table before truncate on public.%I
                    for each statement execute function private.refuse_change()', t);
  end loop;
end $$;
create trigger no_delete before delete on public.ingredients for each row execute function private.refuse_change();
create trigger no_truncate before truncate on public.ingredients for each statement execute function private.refuse_change();
create trigger touch_updated_at before update on public.ingredients for each row execute function private.touch_updated_at();
create trigger audit_row after insert or update on public.ingredients
  for each row execute function private.audit_change('ingredient_created', 'ingredient_changed');
-- Sales are already in the audit log as bills and payments.
create trigger audit_row after insert on public.stock_ledger
  for each row when (new.ref_type in ('stock_entry', 'opening')) execute function private.audit_change('stock_entry');

-- ── 3. Row level security: owner and manager only ──────────────────────────
do $$
declare t text;
begin
  foreach t in array array['units', 'ingredients', 'recipes', 'modifier_recipes', 'stock_ledger', 'stock_gaps'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format($p$create policy managers_read on public.%I for select to authenticated
      using ((select private.role_in('owner','manager')))$p$, t);
  end loop;
end $$;

-- ── 4. Views ───────────────────────────────────────────────────────────────
create view public.stock_levels with (security_invoker = true) as
select i.id, i.name, i.unit, i.category, i.min_level, i.avg_cost, i.active, s.stock,
  case when s.stock < 0 then 'negative'
       when i.min_level > 0 and s.stock <= i.min_level then 'low'
       else 'ok' end as status
from public.ingredients i
cross join lateral (select coalesce(sum(l.qty_delta), 0)::numeric(14,3) as stock
                      from public.stock_ledger l where l.ingredient_id = i.id) s;

-- Recipe cost, food cost % and margin. kind: item | extra | deal.
-- * percent and margin are NULL while the price is 0 or a recipe is missing;
-- * no_cost = ingredients whose cost is still 0 (the cost shown is too low);
-- * a deal part "any pizza" counts as the most expensive choice (estimate).
-- The menu tables are readable by cashiers, so the role is checked here too.
create view public.menu_costs with (security_invoker = true) as
with item_sizes as (
  select m.id, m.cat, '' as size_code, case when coalesce(m.discount, 0) > 0 then m.discount else coalesce(m.price, 0) end as price
    from public.menu_items m
   where m.deleted_at is null and jsonb_array_length(coalesce(m.variants, '[]'::jsonb)) = 0
  union all
  select m.id, m.cat, coalesce(v ->> 'code', ''), coalesce((v ->> 'price')::numeric, 0)
    from public.menu_items m cross join lateral jsonb_array_elements(coalesce(m.variants, '[]'::jsonb)) v
   where m.deleted_at is null
), item_costs as (
  select s.id, s.cat, s.size_code, s.price, coalesce(sum(r.qty * i.avg_cost), 0) as cost, count(r.ingredient_id) > 0 as complete,
         count(*) filter (where i.avg_cost = 0) as no_cost
    from item_sizes s
    left join public.recipes r on r.menu_item_id = s.id and r.size_code = s.size_code
    left join public.ingredients i on i.id = r.ingredient_id
   group by s.id, s.cat, s.size_code, s.price
), extra_sizes as (
  select o.id, x.size_code,
         coalesce((select p.price from public.modifier_option_prices p where p.option_id = o.id and p.size_code = x.size_code),
                  (select p.price from public.modifier_option_prices p where p.option_id = o.id and p.size_code = ''), 0) as price,
         case when exists (select 1 from public.modifier_recipes r where r.option_id = o.id and r.size_code = x.size_code)
              then x.size_code else '' end as recipe_size
    from public.modifier_options o
    cross join lateral (select p.size_code from public.modifier_option_prices p where p.option_id = o.id
                        union select r.size_code from public.modifier_recipes r where r.option_id = o.id) x
), extra_costs as (
  select s.id, s.size_code, s.price, coalesce(sum(r.qty * i.avg_cost), 0) as cost, count(r.ingredient_id) > 0 as complete,
         count(*) filter (where i.avg_cost = 0) as no_cost
    from extra_sizes s
    left join public.modifier_recipes r on r.option_id = s.id and r.size_code = s.recipe_size
    left join public.ingredients i on i.id = r.ingredient_id
   group by s.id, s.size_code, s.price
), deal_parts as (
  select c.deal_id, c.id, c.qty, c.menu_item_id is null as is_choice, max(k.cost) as cost,
         coalesce(bool_and(k.complete), false) as complete, coalesce(max(k.no_cost), 0) as no_cost
    from public.deal_components c
    left join item_costs k on k.size_code = coalesce(c.size_code, '')
                          and case when c.menu_item_id is null then k.cat = c.category else k.id = c.menu_item_id end
   where c.active
   group by c.deal_id, c.id, c.qty, c.menu_item_id
), deal_costs as (
  select d.id, coalesce(d.price, 0) as price, coalesce(sum(p.qty * p.cost), 0) as cost,
         coalesce(bool_and(p.complete), false) as complete, coalesce(sum(p.no_cost), 0) as no_cost,
         coalesce(bool_or(p.is_choice), false) as estimate
    from public.deals d left join deal_parts p on p.deal_id = d.id
   where d.deleted_at is null
   group by d.id, d.price
), lines as (
  select 'item' as kind, id, size_code, price, cost, complete, no_cost, false as estimate from item_costs
  union all select 'extra', id, size_code, price, cost, complete, no_cost, false from extra_costs
  union all select 'deal', id, '', price, cost, complete, no_cost, estimate from deal_costs
)
select kind, id as ref_id, size_code, price::numeric(12,2) as price, round(cost, 2)::numeric(12,2) as cost,
  case when complete and price > 0 then round(cost * 100 / price, 1) end as food_cost_percent,
  case when complete and price > 0 then (price - round(cost, 2))::numeric(12,2) end as margin,
  complete, no_cost::int as no_cost, estimate
from lines
where (select private.role_in('owner', 'manager'));

-- Everything sold without a deduction, per item.
create view public.stock_gap_summary with (security_invoker = true) as
select item_name, size_code, reason, sum(qty)::numeric(14,2) as qty, max(created_at) as last_sold
from public.stock_gaps group by item_name, size_code, reason;

revoke all on public.stock_levels, public.menu_costs, public.stock_gap_summary from public, anon, authenticated, service_role;
grant select on public.stock_levels, public.menu_costs, public.stock_gap_summary to authenticated;
