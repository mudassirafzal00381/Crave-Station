-- 0023 — Owner dashboard and reports: every total is worked out here (Phase 9)
--
-- Apply right after 0022.
--
-- The app sends two business days and gets finished figures; it adds nothing up.
-- Meaning of the figures, the same everywhere:
--   sales            total of all bills of the day that are not void (as day_summary)
--   refunds          given back on that day, whatever day the bill is from
--   food cost        what sold food took out of stock, at the average price of
--                    that moment, minus what void and refunded bills put back.
--                    Each stock movement is rounded to the paisa first, so days,
--                    reasons and ingredients always add up to the same total
--   expenses         expense_ledger (till expenses, salaries). Goods from
--                    suppliers are not in it: they are the food cost.
--   estimated profit sales − refunds − tax − food cost − expenses
-- Wasted food is shown next to it, not taken off.

-- ── 1. Building blocks ─────────────────────────────────────────────────────
create or replace function private.valid_bills(p_from date, p_to date)
returns setof public.bills language sql stable security definer set search_path = '' as $$
  select b.* from public.bills b
   where b.business_date between p_from and p_to
     and not exists (select 1 from public.bill_adjustments a where a.bill_id = b.id and a.type = 'void')
$$;

-- One row per business day, days without sales included.
create or replace function private.daily_figures(p_from date, p_to date)
returns table (day date, bills bigint, orders bigint, subtotal numeric, discounts numeric, charges numeric, tax numeric, sales numeric,
               refunds_count bigint, refunds numeric, refunded_tax numeric, food_cost numeric, losses numeric, expenses numeric, profit numeric)
language sql stable security definer set search_path = '' as $$
  with b as (
    select x.business_date as d, count(*) as n, sum(greatest(cardinality(x.order_ids), 1)) as o, sum(x.subtotal) as subtotal, sum(x.discount) as discount,
           sum(x.service_charge + x.per_head + x.delivery_charge) as charges, sum(x.tax) as tax, sum(x.total) as total
      from private.valid_bills(p_from, p_to) x group by 1
  ), r as (
    select a.business_date as d, count(*) as n, sum(a.amount) as amount, sum(round(a.amount * x.tax / nullif(x.total, 0), 2)) as tax
      from public.bill_adjustments a join public.bills x on x.id = a.bill_id
     where a.type = 'refund' and a.business_date between p_from and p_to group by 1
  ), s as (
    select l.business_date as d,
           -sum(round(l.qty_delta * l.unit_cost, 2)) filter (where l.type in ('sale', 'sale_reversal')) as food,
           -sum(round(l.qty_delta * l.unit_cost, 2)) filter (where l.type in ('wastage', 'expired', 'damaged', 'staff_meal', 'complimentary')) as lost
      from public.stock_ledger l
     where l.business_date between p_from and p_to
       and l.type in ('sale', 'sale_reversal', 'wastage', 'expired', 'damaged', 'staff_meal', 'complimentary') group by 1
  ), e as (
    select x.date as d, round(sum(x.amount), 2) as amount from public.expense_ledger x
     where x.deleted_at is null and x.date between p_from::text and p_to::text group by 1
  )
  select g.d::date, coalesce(b.n, 0), coalesce(b.o, 0)::bigint, coalesce(b.subtotal, 0), coalesce(b.discount, 0), coalesce(b.charges, 0), coalesce(b.tax, 0),
         coalesce(b.total, 0), coalesce(r.n, 0), coalesce(r.amount, 0), coalesce(r.tax, 0), coalesce(s.food, 0), coalesce(s.lost, 0), coalesce(e.amount, 0),
         coalesce(b.total, 0) - coalesce(r.amount, 0) - (coalesce(b.tax, 0) - coalesce(r.tax, 0)) - coalesce(s.food, 0) - coalesce(e.amount, 0)
    from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') g(d)
    left join b on b.d = g.d::date left join r on r.d = g.d::date left join s on s.d = g.d::date left join e on e.d = g.d::date::text
$$;

-- Every sold line of the bills that are not void. A bill discount is shared out
-- over its lines. cost NULL = not known (recipe missing, not paid yet, old app).
create or replace function private.sold_lines(p_from date, p_to date)
returns table (bill_id uuid, category text, item text, qty numeric, amount numeric, discount numeric, cost numeric, complete boolean)
language sql stable security definer set search_path = '' as $$
  with lines as (
    select b.id, b.discount, b.subtotal, i.id as line, i.menu_item_id, i.deal_id, i.name, i.qty - coalesce(c.qty, 0) as qty, i.unit_price
      from private.valid_bills(p_from, p_to) b
      join public.order_items i on i.order_id = any (b.order_ids)
      left join lateral (select sum(x.qty) as qty from public.order_cancellations x where x.order_item_id = i.id) c on true
     where i.qty > coalesce(c.qty, 0)
    union all
    -- Sales copied from the old app keep their lines on the bill.
    select b.id, b.discount, b.subtotal, null, case when l ->> 'itemId' ~ '^\d{1,15}$' then (l ->> 'itemId')::bigint end, null, coalesce(l ->> 'name', 'Unnamed'),
           case when l ->> 'qty' ~ '^\d+(\.\d+)?$' then (l ->> 'qty')::numeric else 1 end, case when l ->> 'price' ~ '^\d+(\.\d+)?$' then (l ->> 'price')::numeric else 0 end
      from private.valid_bills(p_from, p_to) b cross join lateral jsonb_array_elements(case when jsonb_typeof(b.items) = 'array' then b.items else '[]' end) l
     where cardinality(b.order_ids) = 0
  )
  select l.id, coalesce(nullif(btrim(case when l.deal_id is not null then 'Deals' else m.cat end), ''), 'Other'), l.name, l.qty, l.qty * l.unit_price,
         coalesce(l.discount * l.qty * l.unit_price / nullif(l.subtotal, 0), 0), round(k.cost, 2), coalesce(k.complete, false)
    from lines l left join public.menu_items m on m.id = l.menu_item_id
    left join public.bill_item_costs k on k.bill_id = l.id and k.order_item_id = l.line
$$;

-- The moment a business day starts.
create or replace function private.day_start(p_day date)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select (p_day::timestamp + make_interval(hours => b.business_day_cutoff_hour)) at time zone b.timezone from public.business_settings b where b.id = 1
$$;

create or replace function private.percent_of(p_part numeric, p_whole numeric)
returns numeric language sql immutable set search_path = '' as $$ select case when p_whole > 0 then round(p_part * 100 / p_whole, 1) end $$;

-- Who may look, and which days.
create or replace function private.check_report(p_from date, p_to date)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.caller('owner', 'manager');
  perform private.caller_can('reports');
  if p_from is null or p_to is null then raise exception 'Choose the days'; end if;
  if p_to < p_from then raise exception 'The first day is after the last day'; end if;
  if p_to - p_from > 800 then raise exception 'Choose at most two years'; end if;
end;
$$;

-- One line of the activity list or the audit log, in words the app can show.
create or replace function private.audit_lines(p_from date, p_to date, p_limit int)
returns table (id bigint, at timestamptz, who text, role text, action text, record text, amount numeric, details text, device text)
language sql stable security definer set search_path = '' as $$
  select a.id, a.created_at, coalesce(nullif(p.name, ''), p.username, case when a.user_id is null then 'System' else 'Unknown' end), coalesce(a.role, ''), a.action,
         left(coalesce(a.new_data ->> 'invoice_no', b.invoice_no, a.new_data ->> 'item_name', a.new_data ->> 'name', a.details ->> 'username', a.details ->> 'name',
                       nullif(a.table_name, '') || ' ' || a.record_id, ''), 120),
         case when a.old_data is null and coalesce(a.new_data ->> 'amount', a.new_data ->> 'total') ~ '^-?\d+(\.\d+)?$'
              then round(coalesce(a.new_data ->> 'amount', a.new_data ->> 'total')::numeric, 2) end,
         left(concat_ws('. ', nullif(replace(a.reason, '_', ' '), ''),
           (select string_agg(replace(k, '_', ' ') || ': ' || coalesce(left(a.old_data ->> k, 60), '–') || ' → ' || coalesce(left(a.new_data ->> k, 60), '–'), ', ' order by k)
              from jsonb_object_keys(case when jsonb_typeof(a.old_data) = 'object' and jsonb_typeof(a.new_data) = 'object' then a.new_data else '{}' end) k
             where k not in ('idempotency_key', 'updated_at', 'deleted_at', 'version') and k not like '%\_id')), 400),
         a.device
    from (select * from public.audit_log x
           where x.created_at >= private.day_start(p_from) and x.created_at < private.day_start(p_to + 1) and x.action <> 'owner_alert'
           order by x.created_at desc, x.id desc limit p_limit) a
    left join public.profiles p on p.user_id = a.user_id
    left join public.bills b on a.new_data ->> 'bill_id' ~ '^[0-9a-f-]{36}$' and b.id = (a.new_data ->> 'bill_id')::uuid
   order by a.created_at desc, a.id desc
$$;

-- ── 2. The dashboard ───────────────────────────────────────────────────────
-- Both days NULL = the current business day. Drawer cash, open shifts, low stock
-- and dues are as of now; the rest belongs to the chosen days. The day and month
-- charts end with the last chosen day.
create or replace function private.owner_dashboard(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_to date := coalesce(p_to, private.current_business_date()); v_from date := coalesce(p_from, v_to);
  v_costs boolean; v_cash boolean; v_out jsonb; v_cutoff int; v_zone text; v_year date := (date_trunc('month', v_to) - interval '11 months')::date;
begin
  perform private.check_report(v_from, v_to);
  v_costs := private.can('costs'); v_cash := private.can('cash_review');
  select s.business_day_cutoff_hour, s.timezone into v_cutoff, v_zone from public.business_settings s where s.id = 1;

  with d as materialized (select * from private.daily_figures(least(v_from, v_year, v_to - 13), v_to)),
       t as (select sum(bills) as bills, sum(orders) as orders, sum(sales) as sales, sum(discounts) as discounts, sum(tax - refunded_tax) as tax, sum(refunds) as refunds,
                    sum(refunds_count) as refunds_count, sum(food_cost) as food, sum(losses) as losses, sum(expenses) as expenses, sum(profit) as profit
               from d where day between v_from and v_to)
  select jsonb_build_object(
      'bills', t.bills, 'orders', t.orders, 'sales', t.sales, 'average', case when t.bills > 0 then round(t.sales / t.bills, 2) else 0 end,
      'discounts', t.discounts, 'tax', t.tax, 'refunds', t.refunds, 'refunds_count', t.refunds_count, 'expenses', t.expenses,
      'food_cost', case when v_costs then t.food end, 'losses', case when v_costs then t.losses end, 'profit', case when v_costs then t.profit end,
      'days', (select jsonb_agg(jsonb_build_object('day', d.day, 'sales', d.sales, 'bills', d.bills) order by d.day) from d where d.day > v_to - 14),
      'months', (select jsonb_agg(to_jsonb(x) order by x.month) from (
         select date_trunc('month', d.day)::date as month, sum(d.sales) as sales, sum(d.bills) as bills from d where d.day >= v_year group by 1) x))
    into v_out from t;

  return v_out || jsonb_build_object(
    'from', v_from, 'to', v_to, 'today', private.current_business_date(), 'generated_at', now(),
    'payments', (select jsonb_build_object('cash', coalesce(sum(p.amount) filter (where p.method = 'cash'), 0), 'card', coalesce(sum(p.amount) filter (where p.method = 'card'), 0),
                        'online', coalesce(sum(p.amount) filter (where p.method not in ('cash', 'card')), 0),
                        'easypaisa', coalesce(sum(p.amount) filter (where p.method = 'easypaisa'), 0), 'jazzcash', coalesce(sum(p.amount) filter (where p.method = 'jazzcash'), 0))
                   from public.payments p where p.business_date between v_from and v_to),
    'open_bills', (select count(*) from private.valid_bills(v_from, v_to) b where b.total > coalesce((select sum(p.amount) from public.payments p where p.bill_id = b.id and p.amount > 0), 0)),
    -- All 24 hours, starting with the first hour of the business day.
    'hours', (select jsonb_agg(jsonb_build_object('hour', h.hour, 'sales', coalesce(x.sales, 0), 'bills', coalesce(x.bills, 0)) order by h.n)
                from (select n, (n + v_cutoff) % 24 as hour from generate_series(0, 23) n) h
                left join (select extract(hour from b.created_at at time zone v_zone)::int as hour, sum(b.total) as sales, count(*) as bills
                             from private.valid_bills(v_from, v_to) b group by 1) x on x.hour = h.hour),
    'top_items', (select coalesce(jsonb_agg(to_jsonb(x) order by x.sales desc, x.name), '[]') from (
         select l.item as name, trim_scale(sum(l.qty)) as qty, round(sum(l.amount), 2) as sales from private.sold_lines(v_from, v_to) l
          group by 1 order by 3 desc, 1 limit 8) x),
    'no_recipe', case when v_costs then (select count(distinct g.order_item_id) from public.stock_gaps g join private.valid_bills(v_from, v_to) b on b.id = g.bill_id) end,
    'shifts', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'till', tl.name, 'by', s.opened_by_name, 'opened_at', s.opened_at, 'opening_cash', s.opening_cash,
                        'expected_cash', case when v_cash then f.expected_cash end) order by s.id), '[]')
                 from public.cash_sessions s join public.tills tl on tl.id = s.till_id cross join lateral private.shift_figures(s.id) f where s.status = 'open'),
    'drawer_cash', case when v_cash then (select coalesce(sum(f.expected_cash), 0) from public.cash_sessions s cross join lateral private.shift_figures(s.id) f where s.status = 'open') end,
    'low_stock', case when v_costs then (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'unit', x.unit, 'stock', x.stock, 'min_level', x.min_level, 'status', x.status)
                        order by x.status <> 'negative', x.name), '[]') from public.stock_levels x where x.active and x.status <> 'ok') end,
    'dues', case when v_costs then (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'balance', x.balance) order by x.balance desc), '[]')
                                      from public.supplier_accounts x where x.balance > 0) end,
    'dues_total', case when v_costs then (select coalesce(sum(x.balance), 0) from public.supplier_accounts x where x.balance > 0) end,
    'alerts', (select coalesce(jsonb_agg(to_jsonb(x) order by x.id desc), '[]') from (
         select a.id, a.kind, a.amount, a.message, a.created_at as at, a.seen_at is not null as seen, j.bill_id, s.business_date as shift_day
           from public.owner_alerts a left join public.bill_adjustments j on j.id = a.adjustment_id left join public.cash_sessions s on s.id = a.cash_session_id
          where a.created_at >= private.day_start(v_from) and a.created_at < private.day_start(v_to + 1) order by a.id desc limit 50) x),
    'activity', (select coalesce(jsonb_agg(to_jsonb(x) order by x.at desc, x.id desc), '[]') from private.audit_lines(v_from, v_to, 40) x));
end;
$$;

-- ── 3. Reports ─────────────────────────────────────────────────────────────
-- Every report has the same shape, so the screen, the PDF and the Excel file
-- come from one answer:
--   { report, title, from, to, notes: [text], sections: [{ title, columns: [{key, label, type}], rows: [{…}], total: {…} | null }] }
-- type: text | date | month | time | int | qty | money | percent
create or replace function private.report_columns(p text)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_agg(jsonb_build_object('key', split_part(c, ':', 1), 'label', split_part(c, ':', 2), 'type', split_part(c, ':', 3)) order by n)
    from unnest(string_to_array(p, '|')) with ordinality u(c, n)
$$;
create or replace function private.report_section(p_title text, p_columns text, p_rows jsonb, p_total jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('title', p_title, 'columns', private.report_columns(p_columns), 'rows', coalesce(p_rows, '[]'),
                            'total', case when jsonb_array_length(coalesce(p_rows, '[]')) > 0 then p_total end)
$$;

create or replace function private.sales_report(p_step text, p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
  with g as (
    select date_trunc(p_step, d.day)::date as period, greatest(date_trunc(p_step, d.day)::date, p_from) as first_day,
           least((date_trunc(p_step, d.day) + ('1 ' || p_step)::interval - interval '1 day')::date, p_to) as last_day,
           sum(d.bills) as bills, sum(d.orders) as orders, sum(d.subtotal) as subtotal, sum(d.discounts) as discounts, sum(d.charges) as charges, sum(d.tax) as tax,
           sum(d.sales) as sales, sum(d.refunds) as refunds
      from private.daily_figures(p_from, p_to) d group by 1, 2, 3
  ), x as (select g.*, g.sales - g.refunds as net, case when g.bills > 0 then round(g.sales / g.bills, 2) end as average from g)
  select jsonb_build_array(private.report_section('Sales',
    case p_step when 'day' then 'period:Day:date' when 'week' then 'first_day:From:date|last_day:To:date' else 'period:Month:month' end
      || '|bills:Bills:int|orders:Orders:int|subtotal:Items:money|discounts:Discounts:money|charges:Charges:money|tax:Tax:money|sales:Sales:money|refunds:Refunds:money|net:After refunds:money|average:Average bill:money',
    (select jsonb_agg(to_jsonb(x) order by x.period) from x),
    (select jsonb_build_object('bills', sum(bills), 'orders', sum(orders), 'subtotal', sum(subtotal), 'discounts', sum(discounts), 'charges', sum(charges), 'tax', sum(tax), 'sales', sum(sales),
                               'refunds', sum(refunds), 'net', sum(net), 'average', round(sum(sales) / nullif(sum(bills), 0), 2)) from x)))
$$;

-- p_by: item | category. With costs: also food cost, margin and food cost %.
create or replace function private.items_report(p_by text, p_costs boolean, p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = '' as $$
  with l as materialized (select * from private.sold_lines(p_from, p_to)),
  g as (
    select l.category, case p_by when 'item' then l.item else '' end as item, sum(l.qty) as qty, sum(l.amount) as amount, sum(l.discount) as discount,
           sum(l.amount - l.discount) as net, sum(l.cost) as cost, sum(l.amount - l.discount) filter (where l.cost is not null) as costed, bool_and(l.complete) as complete
      from l group by 1, 2
  ), s as (select sum(net) as net, sum(amount) as amount, sum(discount) as discount, sum(qty) as qty, sum(cost) as cost, sum(costed) as costed from g),
  r as (
    select jsonb_build_object('category', g.category, 'item', g.item, 'qty', trim_scale(g.qty), 'amount', round(g.amount, 2), 'discount', round(g.discount, 2), 'net', round(g.net, 2),
             'share', private.percent_of(g.net, s.net), 'cost', round(g.cost, 2), 'margin', round(g.costed - g.cost, 2), 'food', private.percent_of(g.cost, g.costed),
             'known', case when g.cost is null then 'Not known' when g.complete then '' else 'Too low: recipe or price missing' end) as j,
           case when p_costs then -private.percent_of(g.cost, g.costed) end as o1, g.net, g.category, g.item
      from g cross join s
  )
  select jsonb_build_array(private.report_section(case p_by when 'item' then 'Items' else 'Categories' end,
    case p_by when 'item' then 'item:Item:text|category:Category:text' else 'category:Category:text' end || '|qty:Sold:qty|'
      || case when p_costs then 'net:Sales:money|cost:Food cost:money|margin:Margin:money|food:Food cost %:percent|known:Note:text'
              else 'amount:Sales:money|discount:Discount share:money|net:After discount:money|share:Share:percent' end,
    (select jsonb_agg(r.j order by r.o1 nulls last, r.net desc, r.category, r.item) from r),
    (select jsonb_build_object('qty', trim_scale(qty), 'amount', round(amount, 2), 'discount', round(discount, 2), 'net', round(net, 2), 'share', 100,
                               'cost', round(cost, 2), 'margin', round(costed - cost, 2), 'food', private.percent_of(cost, costed)) from s)))
$$;

create or replace function private.owner_report(p_report text, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_title text; v_notes text[] := '{}'; s jsonb; v_need text;
begin
  perform private.check_report(p_from, p_to);
  v_need := case when p_report in ('profit', 'food_cost', 'stock', 'wastage', 'purchases') then 'costs' when p_report = 'cash' then 'cash_review' end;
  if v_need is not null then perform private.caller_can(v_need); end if;

  if p_report in ('sales_daily', 'sales_weekly', 'sales_monthly') then
    v_title := case p_report when 'sales_daily' then 'Daily sales' when 'sales_weekly' then 'Weekly sales' else 'Monthly sales' end;
    s := private.sales_report(case p_report when 'sales_daily' then 'day' when 'sales_weekly' then 'week' else 'month' end, p_from, p_to);
    v_notes := array['Void bills are not counted. Refunds are on the day the money was given back.'];
    if p_report = 'sales_weekly' then v_notes := v_notes || 'A week runs from Monday to Sunday.'::text; end if;

  elsif p_report in ('items', 'categories') then
    v_title := case p_report when 'items' then 'Sales by item' else 'Sales by category' end;
    s := private.items_report(case p_report when 'items' then 'item' else 'category' end, false, p_from, p_to);
    v_notes := array['A discount on the bill is shared out over its items. Tax, service and delivery charges and refunds are not split by item.'];

  elsif p_report = 'food_cost' then
    v_title := 'Food cost';
    s := private.items_report('category', true, p_from, p_to) || private.items_report('item', true, p_from, p_to)
      || jsonb_build_array(private.report_section('Ingredients used by sold food', 'name:Ingredient:text|qty:Used:qty|unit:Unit:text|cost:Cost:money|share:Share:percent',
        (select jsonb_agg(jsonb_build_object('name', x.name, 'qty', x.qty, 'unit', x.unit, 'cost', round(x.cost, 2), 'share', private.percent_of(x.cost, x.whole)) order by x.cost desc, x.name)
           from (select i.name, u.big_unit as unit, trim_scale(round(-sum(l.qty_delta) / u.big_factor, 3)) as qty, -sum(round(l.qty_delta * l.unit_cost, 2)) as cost, sum(-sum(round(l.qty_delta * l.unit_cost, 2))) over () as whole
                   from public.stock_ledger l join public.ingredients i on i.id = l.ingredient_id join public.units u on u.code = i.unit
                  where l.type in ('sale', 'sale_reversal') and l.business_date between p_from and p_to group by i.id, i.name, u.big_unit, u.big_factor) x where x.cost <> 0),
        (select jsonb_build_object('cost', sum(d.food_cost)) from private.daily_figures(p_from, p_to) d)));
    v_notes := array['Cost is what the recipe used, at the average purchase price on the day of the sale. A bill counts once it is paid.',
                     'Refunded bills stay in the item lists; the ingredient list has their food taken off again.'];

  elsif p_report = 'profit' then
    v_title := 'Profit';
    s := (with d as materialized (select * from private.daily_figures(p_from, p_to)),
      t as (select sum(sales) as sales, sum(refunds) as refunds, sum(tax - refunded_tax) as tax, sum(food_cost) as food, sum(expenses) as expenses, sum(losses) as losses, sum(profit) as profit from d),
      n as (select t.*, t.sales - t.refunds - t.tax as net from t),
      m as (select date_trunc('month', d.day)::date as month, sum(sales - refunds - (tax - refunded_tax)) as net, sum(food_cost) as food, sum(expenses) as expenses, sum(losses) as losses, sum(profit) as profit from d group by 1)
      select jsonb_build_array(
        private.report_section('Summary', 'line:Line:text|amount:Amount:money|percent:% of net sales:percent',
          (select jsonb_agg(jsonb_build_object('line', v.line, 'amount', v.amount, 'percent', private.percent_of(v.amount, n.net)) order by v.i)
             from n cross join lateral (values (1, 'Sales', n.sales), (2, 'Refunds', -n.refunds), (3, 'Tax (not ours)', -n.tax), (4, 'Net sales', n.net), (5, 'Food cost', -n.food),
               (6, 'Gross profit', n.net - n.food), (7, 'Expenses', -n.expenses), (8, 'Estimated profit', n.profit), (9, 'Wasted food (not taken off above)', -n.losses)) v(i, line, amount)
            where v.i <> 3 or v.amount <> 0), null),
        private.report_section('By month', 'month:Month:month|net:Net sales:money|food:Food cost:money|gross:Gross profit:money|expenses:Expenses:money|profit:Estimated profit:money|margin:Profit %:percent|losses:Wasted food:money',
          (select jsonb_agg(to_jsonb(m) || jsonb_build_object('gross', m.net - m.food, 'margin', private.percent_of(m.profit, m.net)) order by m.month) from m),
          (select jsonb_build_object('net', net, 'food', food, 'gross', net - food, 'expenses', expenses, 'profit', profit, 'margin', private.percent_of(profit, net), 'losses', losses) from n)),
        private.report_section('By day', 'day:Day:date|net:Net sales:money|food:Food cost:money|gross:Gross profit:money|expenses:Expenses:money|profit:Estimated profit:money|margin:Profit %:percent|losses:Wasted food:money',
          (select jsonb_agg(jsonb_build_object('day', x.day, 'net', x.net, 'food', x.food_cost, 'gross', x.net - x.food_cost, 'expenses', x.expenses, 'profit', x.profit,
                    'margin', private.percent_of(x.profit, x.net), 'losses', x.losses) order by x.day)
             from (select d.*, d.sales - d.refunds - (d.tax - d.refunded_tax) as net from d) x where x.net <> 0 or x.food_cost <> 0 or x.expenses <> 0 or x.losses <> 0),
          (select jsonb_build_object('net', net, 'food', food, 'gross', net - food, 'expenses', expenses, 'profit', profit, 'margin', private.percent_of(profit, net), 'losses', losses) from n))));
    v_notes := array['Estimated profit = net sales − food cost − expenses. Goods bought from suppliers count when they are sold (food cost), not when they are bought.'];
    if exists (select 1 from public.stock_gaps g join private.valid_bills(p_from, p_to) b on b.id = g.bill_id) then
      v_notes := v_notes || 'Some items were sold without a recipe: the real food cost is higher and the profit lower. See the Food cost report.'::text;
    end if;

  elsif p_report = 'stock' then
    v_title := 'Stock and its value';
    s := (with m as materialized (
        select i.id, i.name, i.category, i.active, i.avg_cost, u.big_unit as unit, u.big_factor as f, i.min_level,
               coalesce(sum(l.qty_delta) filter (where l.business_date < p_from), 0) as opening,
               coalesce(sum(l.qty_delta) filter (where l.business_date >= p_from and l.type in ('purchase', 'purchase_reversal')), 0) as bought,
               coalesce(-sum(l.qty_delta) filter (where l.business_date >= p_from and l.type in ('sale', 'sale_reversal')), 0) as used,
               coalesce(-sum(l.qty_delta) filter (where l.business_date >= p_from and l.type in ('wastage', 'expired', 'damaged', 'staff_meal', 'complimentary')), 0) as lost,
               coalesce(sum(l.qty_delta) filter (where l.business_date >= p_from and l.type in ('adjustment', 'count_correction')), 0) as corrected,
               coalesce(sum(l.qty_delta), 0) as closing
          from public.ingredients i join public.units u on u.code = i.unit left join public.stock_ledger l on l.ingredient_id = i.id and l.business_date <= p_to
         group by i.id, u.big_unit, u.big_factor),
      v as (select m.*, round(m.closing * m.avg_cost, 2) as value from m where m.active or m.closing <> 0 or m.opening <> 0)
      select jsonb_build_array(
        private.report_section('Value by category', 'category:Category:text|items:Ingredients:int|value:Value:money|share:Share:percent',
          (select jsonb_agg(jsonb_build_object('category', x.category, 'items', x.n, 'value', round(x.value, 2), 'share', private.percent_of(x.value, x.whole)) order by x.value desc, x.category)
             from (select coalesce(nullif(v.category, ''), 'Other') as category, count(*) as n, sum(v.value) as value, sum(sum(v.value)) over () as whole from v group by 1) x),
          (select jsonb_build_object('items', count(*), 'value', round(sum(v.value), 2), 'share', 100) from v)),
        private.report_section('Ingredients', 'name:Ingredient:text|unit:Unit:text|opening:At the start:qty|bought:Bought:qty|used:Sold:qty|lost:Wasted:qty|corrected:Corrected:qty|closing:At the end:qty|price:Average price:money|value:Value:money|status:Status:text',
          (select jsonb_agg(jsonb_build_object('name', v.name, 'unit', v.unit, 'opening', trim_scale(v.opening / v.f), 'bought', trim_scale(v.bought / v.f), 'used', trim_scale(v.used / v.f),
                    'lost', trim_scale(v.lost / v.f), 'corrected', trim_scale(v.corrected / v.f), 'closing', trim_scale(v.closing / v.f), 'price', round(v.avg_cost * v.f, 2), 'value', round(v.value, 2),
                    'status', case when v.closing < 0 then 'Below zero' when v.min_level > 0 and v.closing <= v.min_level then 'Low' else '' end) order by v.name) from v),
          (select jsonb_build_object('value', round(sum(v.value), 2)) from v))));
    v_notes := array['Quantities are those of the chosen days. The value uses the average purchase price of today.'];

  elsif p_report = 'wastage' then
    v_title := 'Wastage';
    s := (with x as materialized (
        select case l.type when 'staff_meal' then 'Staff meal' when 'complimentary' then 'Free for a guest' else initcap(l.type) end as kind, l.business_date as day, i.name, u.big_unit as unit, l.reason, l.user_name,
               case l.ref_type when 'stock_loss' then replace(q.reason_code, '_', ' ') when 'bill' then 'refunded food' when 'order_cancellation' then 'order cancelled' else 'other' end as why,
               -l.qty_delta / u.big_factor as qty, -round(l.qty_delta * l.unit_cost, 2) as value, l.ref_type || l.ref_id as rec, l.id
          from public.stock_ledger l join public.ingredients i on i.id = l.ingredient_id join public.units u on u.code = i.unit
          left join public.stock_losses q on l.ref_type = 'stock_loss' and q.id::text = l.ref_id
         where l.type in ('wastage', 'expired', 'damaged', 'staff_meal', 'complimentary') and l.business_date between p_from and p_to),
      t as (select round(coalesce(sum(value), 0), 2) as value, count(distinct rec) as n from x)
      select jsonb_build_array(
        private.report_section('By reason', 'kind:Type:text|why:Reason:text|records:Entries:int|value:Value:money|share:Share:percent',
          (select jsonb_agg(jsonb_build_object('kind', g.kind, 'why', g.why, 'records', g.n, 'value', round(g.value, 2), 'share', private.percent_of(g.value, t.value)) order by g.value desc, g.kind, g.why)
             from (select kind, why, count(distinct rec) as n, sum(value) as value from x group by 1, 2) g cross join t),
          (select jsonb_build_object('records', t.n, 'value', t.value, 'share', 100) from t)),
        private.report_section('By ingredient', 'name:Ingredient:text|qty:Quantity:qty|unit:Unit:text|value:Value:money',
          (select jsonb_agg(jsonb_build_object('name', g.name, 'qty', trim_scale(round(g.qty, 3)), 'unit', g.unit, 'value', round(g.value, 2)) order by g.value desc, g.name)
             from (select name, unit, sum(qty) as qty, sum(value) as value from x group by 1, 2) g), (select jsonb_build_object('value', t.value) from t)),
        private.report_section('Entries', 'day:Day:date|kind:Type:text|name:Ingredient:text|qty:Quantity:qty|unit:Unit:text|value:Value:money|who:Entered by:text|reason:Details:text',
          (select jsonb_agg(jsonb_build_object('day', x.day, 'kind', x.kind, 'name', x.name, 'qty', trim_scale(round(x.qty, 3)), 'unit', x.unit, 'value', round(x.value, 2), 'who', x.user_name,
                    'reason', replace(x.reason, '_', ' ')) order by x.id) from x), (select jsonb_build_object('value', t.value) from t))));
    v_notes := array['Value is the purchase price of the food. Cancelled orders and refunds of prepared food are included.'];

  elsif p_report = 'purchases' then
    v_title := 'Purchases';
    s := (with r as materialized (select * from public.goods_receipt_list g where g.business_date between p_from and p_to),
      pay as materialized (select * from public.supplier_payments q where q.business_date between p_from and p_to)
      select jsonb_build_array(
        private.report_section('By supplier', 'name:Supplier:text|receipts:Deliveries:int|total:Bought:money|paid:Paid:money|balance:Owed today:money',
          (select jsonb_agg(jsonb_build_object('name', a.name, 'receipts', coalesce(g.n, 0), 'total', coalesce(g.total, 0), 'paid', coalesce(q.paid, 0), 'balance', a.balance) order by coalesce(g.total, 0) desc, a.name)
             from public.supplier_accounts a left join (select supplier_id, count(*) as n, sum(total) as total from r where not cancelled group by 1) g on g.supplier_id = a.id
             left join (select supplier_id, sum(amount) as paid from pay group by 1) q on q.supplier_id = a.id where g.n is not null or q.paid is not null or a.balance <> 0),
          (select jsonb_build_object('receipts', (select count(*) from r where not cancelled), 'total', (select coalesce(sum(total), 0) from r where not cancelled),
                    'paid', (select coalesce(sum(amount), 0) from pay), 'balance', (select coalesce(sum(balance), 0) from public.supplier_accounts)))),
        private.report_section('By ingredient', 'name:Ingredient:text|qty:Quantity:qty|unit:Unit:text|amount:Amount:money|price:Average price:money',
          (select jsonb_agg(jsonb_build_object('name', x.name, 'qty', trim_scale(x.qty), 'unit', x.unit, 'amount', x.amount, 'price', round(x.amount / nullif(x.qty, 0), 2)) order by x.amount desc, x.name)
             from (select i.name, u.big_unit as unit, sum(l.qty) / u.big_factor as qty, sum(l.amount) as amount from public.goods_receipt_items l join r on r.id = l.goods_receipt_id and not r.cancelled
                     join public.ingredients i on i.id = l.ingredient_id join public.units u on u.code = i.unit group by i.id, i.name, u.big_unit, u.big_factor) x),
          (select jsonb_build_object('amount', coalesce(sum(l.amount), 0)) from public.goods_receipt_items l join r on r.id = l.goods_receipt_id and not r.cancelled)),
        private.report_section('Deliveries', 'day:Day:date|supplier:Supplier:text|invoice:Invoice:text|total:Amount:money|due:Not paid yet:money|status:Status:text',
          (select jsonb_agg(jsonb_build_object('day', r.business_date, 'supplier', r.supplier_name, 'invoice', r.invoice_no, 'total', case when r.cancelled then 0 else r.total end, 'due', r.due,
                    'status', case when r.cancelled then 'Cancelled (' || trim_scale(r.total) || ')' else initcap(replace(r.payment_status, '_', ' ')) end) order by r.id) from r),
          (select jsonb_build_object('total', coalesce(sum(r.total) filter (where not r.cancelled), 0), 'due', coalesce(sum(r.due), 0)) from r))));

  elsif p_report = 'expenses' then
    v_title := 'Expenses';
    s := (with x as materialized (select e.id, e.date::date as day, coalesce(nullif(btrim(e.category), ''), 'Other') as category, e.amount, coalesce(e.description, '') as description,
                 case when e.meta ->> 'source' = 'till' then 'Till' else 'Other' end as source
            from public.expense_ledger e where e.deleted_at is null and e.date ~ '^\d{4}-\d{2}-\d{2}$' and e.date between p_from::text and p_to::text),
      t as (select coalesce(sum(amount), 0) as amount from x)
      select jsonb_build_array(
        private.report_section('By category', 'category:Category:text|n:Entries:int|amount:Amount:money|share:Share:percent',
          (select jsonb_agg(jsonb_build_object('category', g.category, 'n', g.n, 'amount', round(g.amount, 2), 'share', private.percent_of(g.amount, t.amount)) order by g.amount desc, g.category)
             from (select category, count(*) as n, sum(amount) as amount from x group by 1) g cross join t), (select jsonb_build_object('n', (select count(*) from x), 'amount', round(t.amount, 2), 'share', 100) from t)),
        private.report_section('Entries', 'day:Day:date|category:Category:text|description:Details:text|source:Paid from:text|amount:Amount:money',
          (select jsonb_agg(jsonb_build_object('day', x.day, 'category', x.category, 'description', x.description, 'source', x.source, 'amount', round(x.amount, 2)) order by x.day, x.id) from x),
          (select jsonb_build_object('amount', round(t.amount, 2)) from t))));
    v_notes := array['Salaries are included. Payments to suppliers are in the Purchases report. A minus amount takes back an entry made by mistake.'];

  elsif p_report = 'cash' then
    v_title := 'Cash closing';
    s := (with x as materialized (
        select c.id, c.business_date as day, tl.name as till, c.opened_by_name as cashier, c.opened_at, c.closed_at, c.opening_cash, f.cash_sales, f.cash_refunds, f.expenses, f.supplier_paid, f.withdrawals, f.expected_cash,
               f.card_sales, f.online_sales, c.counted_cash, c.difference, c.status, c.flagged, r.reviewed_by_name, r.reason_text
          from public.cash_sessions c join public.tills tl on tl.id = c.till_id cross join lateral private.shift_figures(c.id) f
          left join public.cash_session_reviews r on r.cash_session_id = c.id where c.business_date between p_from and p_to)
      select jsonb_build_array(
        private.report_section('Shifts', 'day:Day:date|till:Till:text|cashier:Cashier:text|opened_at:Opened:time|closed_at:Closed:time|expected:Expected cash:money|counted:Counted:money|difference:Difference:money|state:Status:text',
          (select jsonb_agg(jsonb_build_object('day', x.day, 'till', x.till, 'cashier', x.cashier, 'opened_at', x.opened_at, 'closed_at', x.closed_at, 'expected', x.expected_cash, 'counted', x.counted_cash, 'difference', x.difference,
                    'state', case when x.status = 'open' then 'Open now' when x.reviewed_by_name is not null then concat_ws(': ', 'Signed off by ' || x.reviewed_by_name, nullif(x.reason_text, '')) when x.flagged then 'Short, not signed off' else 'Not signed off' end)
                    order by x.id) from x),
          (select jsonb_build_object('expected', sum(expected_cash) filter (where status = 'closed'), 'counted', sum(counted_cash), 'difference', sum(difference)) from x)),
        private.report_section('How the cash adds up', 'day:Day:date|cashier:Cashier:text|opening:Opening:money|sales:+ Cash sales:money|refunds:− Refunds:money|expenses:− Expenses:money|suppliers:− Suppliers:money|withdrawals:− Taken out:money|expected:= Expected:money|card:Card:money|online:Online:money',
          (select jsonb_agg(jsonb_build_object('day', x.day, 'cashier', x.cashier, 'opening', x.opening_cash, 'sales', x.cash_sales, 'refunds', x.cash_refunds, 'expenses', x.expenses, 'suppliers', x.supplier_paid,
                    'withdrawals', x.withdrawals, 'expected', x.expected_cash, 'card', x.card_sales, 'online', x.online_sales) order by x.id) from x),
          (select jsonb_build_object('sales', sum(cash_sales), 'refunds', sum(cash_refunds), 'expenses', sum(expenses), 'suppliers', sum(supplier_paid), 'withdrawals', sum(withdrawals), 'card', sum(card_sales), 'online', sum(online_sales)) from x)),
        private.report_section('Closed days', 'day:Day:date|bills:Bills:int|sales:Sales:money|refunds:Refunds:money|voids:Voids:money|cash:Cash from sales:money|who:Closed by:text|note:Note:text',
          (select jsonb_agg(jsonb_build_object('day', d.business_date, 'bills', d.bills_count, 'sales', d.net_sales, 'refunds', d.refunds_total, 'voids', d.voids_total, 'cash', d.expected_cash, 'who', d.closed_by_name, 'note', d.note)
                    order by d.business_date) from public.day_closes d where d.business_date between p_from and p_to), null)));
    v_notes := array['The totals of expected and counted cash and the difference cover closed shifts only.'];

  elsif p_report = 'staff' then
    v_title := 'Staff performance';
    s := (with b as (select x.cashier_id as id, max(x.cashier_name) as name, count(*) as bills, sum(x.total) as sales from private.valid_bills(p_from, p_to) x
                      group by x.cashier_id, case when x.cashier_id is null then x.cashier_name end),
      a as (select v.user_id as id, max(v.user_name) as name, sum(v.voids_count) as vn, sum(v.voids_total) as vt, sum(v.refunds_count) as rn, sum(v.refunds_total) as rt, sum(v.discounts_count) as dn,
                   sum(v.discounts_total) as dt, sum(v.cancelled_count) as cn, sum(v.cancelled_total) as ct
              from public.report_cashier_adjustments v where v.business_date between p_from and p_to group by v.user_id),
      x as (select coalesce(nullif(p.name, ''), p.username, nullif(b.name, ''), nullif(a.name, ''), 'Old app') as name, coalesce(p.role, '') as role, coalesce(b.bills, 0) as bills, coalesce(b.sales, 0) as sales,
                   coalesce(vn, 0) as vn, coalesce(vt, 0) as vt, coalesce(rn, 0) as rn, coalesce(rt, 0) as rt, coalesce(dn, 0) as dn, coalesce(dt, 0) as dt, coalesce(cn, 0) as cn, coalesce(ct, 0) as ct
              from b full join a on a.id = b.id left join public.profiles p on p.user_id = coalesce(b.id, a.id))
      select jsonb_build_array(private.report_section('By person',
        'name:Name:text|role:Role:text|bills:Bills:int|sales:Sales:money|average:Average bill:money|vn:Voids:int|vt:Void amount:money|rn:Refunds:int|rt:Refund amount:money|dn:Discounts:int|dt:Discount amount:money|cn:Cancelled items:int|ct:Cancelled amount:money',
        (select jsonb_agg(to_jsonb(x) || jsonb_build_object('role', initcap(x.role), 'average', round(x.sales / nullif(x.bills, 0), 2)) order by x.sales desc, x.name) from x),
        (select jsonb_build_object('bills', sum(bills), 'sales', sum(sales), 'average', round(sum(sales) / nullif(sum(bills), 0), 2), 'vn', sum(vn), 'vt', sum(vt), 'rn', sum(rn), 'rt', sum(rt), 'dn', sum(dn), 'dt', sum(dt), 'cn', sum(cn), 'ct', sum(ct)) from x))));
    v_notes := array['Sales belong to the person who made the bill. Voids, refunds, discounts and cancelled items belong to the person who asked for them, not to the manager who approved.'];

  elsif p_report = 'audit' then
    v_title := 'Audit log';
    s := jsonb_build_array(private.report_section('Entries', 'at:Time:time|who:Who:text|role:Role:text|action:What:text|record:Record:text|amount:Amount:money|details:Details:text|device:Device:text',
      (select jsonb_agg(to_jsonb(a) - 'id' || jsonb_build_object('action', replace(a.action, '_', ' '), 'role', initcap(a.role)) order by a.at desc, a.id desc) from private.audit_lines(p_from, p_to, 5000) a), null));
    v_notes := array['Nobody can change or delete an entry, not even the owner.'];
    if jsonb_array_length(s -> 0 -> 'rows') = 5000 then v_notes := v_notes || 'Only the newest 5000 entries are shown. Choose fewer days to see the others.'::text; end if;

  else
    raise exception 'Unknown report';
  end if;
  return jsonb_build_object('report', p_report, 'title', v_title, 'from', p_from, 'to', p_to, 'generated_at', now(), 'notes', to_jsonb(v_notes), 'sections', s);
end;
$$;

-- ── 4. Messages to the phone ───────────────────────────────────────────────
create or replace function private.save_push_subscription(p jsonb, p_device text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner', 'manager');
begin
  perform private.caller_can('reports');
  if (select count(*) from public.push_subscriptions s where s.user_id = v_me.user_id and s.endpoint <> p ->> 'endpoint') >= 10 then
    raise exception 'Too many devices. Switch messages off on one of them first.';
  end if;
  -- A phone used by somebody else before now belongs to whoever is signed in.
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device)
  values (v_me.user_id, p ->> 'endpoint', p -> 'keys' ->> 'p256dh', p -> 'keys' ->> 'auth', left(coalesce(p_device, ''), 200))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, device = excluded.device;
end;
$$;
create or replace function private.remove_push_subscription(p_endpoint text)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions s where s.endpoint = p_endpoint and s.user_id = auth.uid()
$$;

-- For the Edge Function push-alerts only. p_user: a test message to one person.
create or replace function public.push_job(p_alert_id bigint, p_user uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'kind', coalesce(a.kind, 'test'), 'message', coalesce(a.message, 'Messages work on this device.'), 'business', b.name,
    'targets', (select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]')
                  from public.push_subscriptions s join public.profiles p on p.user_id = s.user_id
                 where p.active and (p.role = 'owner' or (p.role = 'manager' and exists (select 1 from public.role_permissions r
                                       where r.role = p.role and r.permission = 'reports' and r.allowed)))
                   and (p_user is null or p.user_id = p_user)))
    from public.business_settings b left join public.owner_alerts a on a.id = p_alert_id
   where b.id = 1 and ((p_alert_id is null) = (p_user is not null)) and (p_alert_id is null or a.id is not null)
$$;
-- The push service said these phones are gone.
create or replace function public.push_gone(p_endpoints text[])
returns void language sql security definer set search_path = '' as $$ delete from public.push_subscriptions s where s.endpoint = any (p_endpoints) $$;

-- ── 5. What the app may call ───────────────────────────────────────────────
create or replace function public.owner_dashboard(p_from date default null, p_to date default null)
returns jsonb language sql stable set search_path = '' as $$ select private.owner_dashboard(p_from, p_to) $$;
create or replace function public.owner_report(p_report text, p_from date, p_to date)
returns jsonb language sql stable set search_path = '' as $$ select private.owner_report(p_report, p_from, p_to) $$;
create or replace function public.save_push_subscription(p_subscription jsonb, p_device text default '')
returns void language sql set search_path = '' as $$ select private.save_push_subscription(p_subscription, p_device) $$;
create or replace function public.remove_push_subscription(p_endpoint text)
returns void language sql set search_path = '' as $$ select private.remove_push_subscription(p_endpoint) $$;

do $$
declare
  f record;
  v_app text[] := array['owner_dashboard', 'owner_report', 'save_push_subscription', 'remove_push_subscription'];
  v_server text[] := array['push_job', 'push_gone'];
begin
  for f in select p.oid::regprocedure as sig, p.proname
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('private', 'public')
              and p.proname = any (v_app || v_server || array['valid_bills', 'daily_figures', 'sold_lines', 'day_start', 'percent_of', 'check_report', 'audit_lines', 'report_columns',
                                                              'report_section', 'sales_report', 'items_report']) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.proname = any (v_app) then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.proname = any (v_server) then execute format('grant execute on function %s to service_role', f.sig); end if;
  end loop;
end $$;
