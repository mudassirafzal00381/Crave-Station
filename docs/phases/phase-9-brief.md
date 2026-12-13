# Phase 9 brief (owner, 2026-12-13)

PHASE 9: OWNER MOBILE DASHBOARD AND REPORTS.

Build an installable PWA at /owner (owner and manager only), mobile-first for a 380px screen, updating live through Supabase Realtime.

LIVE DASHBOARD: today total sales, number of orders, average bill, expenses, estimated profit (sales - food cost - expenses), expected cash in drawer, online payments, hourly sales chart, top items, daily and monthly revenue, low-stock alerts, supplier dues, open shifts, and alerts for voids, refunds, large discounts and cash shortages. A staff activity feed from audit_log. Date filter: today, week, month, custom.

REPORTS: daily, weekly and monthly sales; item-wise and category-wise sales; profit margin; food cost %; inventory and stock valuation; wastage; purchases; expenses; cash closing; staff performance (sales, voids, refunds, discounts per user); audit log. Every report exports to PDF and Excel. Do heavy aggregation in SQL views or RPC functions, never in the browser.

Also: read-only remote viewing, and optional web-push notifications for critical alerts.

Done when: you seed realistic test data and show that dashboard totals match a manual SQL check (paste the query and result), every report exports a valid PDF and Excel file (open and inspect them), and the page layout is verified at phone width.
