-- Counts the totals of the owner dashboard by hand, from the plain tables. It
-- uses none of the functions behind the dashboard, so it can be compared with
-- what the phone shows (cost of a stock movement = quantity x price, rounded to
-- the paisa; there is no tax in this check). Reads only. Change the two days in the second line.
with days as (select date '2026-01-01' /* first day */ as a, date '2026-01-31' /* last day */ as b),
good_bills as (
  select * from public.bills, days
   where business_date between a and b
     and id not in (select bill_id from public.bill_adjustments where type = 'void')
),
sums as (
  select
    (select coalesce(sum(total), 0) from good_bills) as sales,
    (select coalesce(sum(greatest(cardinality(order_ids), 1)), 0) from good_bills) as orders,
    (select count(*) from good_bills) as bills,
    (select coalesce(sum(amount), 0) from public.bill_adjustments, days where type = 'refund' and business_date between a and b) as refunds,
    (select coalesce(sum(amount), 0) from public.expense_ledger, days where date::date between a and b) as expenses,
    (select coalesce(-sum(round(qty_delta * unit_cost, 2)), 0) from public.stock_ledger, days where type in ('sale', 'sale_reversal') and business_date between a and b) as food,
    (select coalesce(sum(amount), 0) from public.payments, days where method in ('online', 'easypaisa', 'jazzcash') and business_date between a and b) as online,
    (select coalesce(sum(opening_cash), 0) from public.cash_sessions where status = 'open')
      + (select coalesce(sum(p.amount), 0) from public.payments p join public.cash_sessions s on s.id = p.cash_session_id where s.status = 'open' and p.method = 'cash')
      - (select coalesce(sum(m.amount), 0) from public.cash_movements m join public.cash_sessions s on s.id = m.cash_session_id where s.status = 'open') as drawer_cash
)
select sales, orders, bills, round(sales / nullif(bills, 0), 2) as average, refunds, expenses, food as food_cost,
       sales - refunds - food - expenses as profit, drawer_cash, online
  from sums;
