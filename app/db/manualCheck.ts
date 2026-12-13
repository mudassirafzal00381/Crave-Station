// The manual check of the owner dashboard: plain tables only, none of the
// functions behind the dashboard. $1 and $2 = first and last business day. The
// same query is in tests/sql/phase9-manual-totals.sql for the SQL editor.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const MANUAL_CHECK = readFileSync(fileURLToPath(new URL('../../tests/sql/phase9-manual-totals.sql', import.meta.url)), 'utf8')
  .replaceAll("date '2026-01-01' /* first day */", '$1::date').replaceAll("date '2026-01-31' /* last day */", '$2::date').replace(/;\s*$/, '');
