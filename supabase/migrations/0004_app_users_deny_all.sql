-- 0004 app_users: explicit deny-all policy
--
-- The legacy app_users table is empty since 0003 and no role has table
-- privileges on it. An explicit policy that matches no row documents that and
-- clears the advisor notice "RLS enabled, no policy".
create policy no_access on public.app_users for all to authenticated
  using (false) with check (false);
