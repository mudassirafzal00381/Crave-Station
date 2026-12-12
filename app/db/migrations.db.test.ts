// @vitest-environment node
import { createDb } from './harness';

it('all migrations apply to an empty database', async () => {
  const db = await createDb();
  const { rows } = await db.query<{ n: number }>(`select count(*)::int n from public.menu_items`);
  expect(rows[0]!.n).toBeGreaterThan(0);
}, 120_000);
