-- 0010 — Let the crave-auth Edge Function manage staff accounts.
--
-- crave-auth works on public.profiles as service_role, but this project's
-- default privileges do not give service_role any table access, and 0003 never
-- granted it. Every signed-in action (create_staff, set_active, reset_pin, ...)
-- failed with "permission denied for table profiles", shown as "Account is not
-- active". Only what the function uses is granted: no DELETE, and pin_hash can
-- be written but not read (PIN checks stay inside staff_pin_check).
grant select (user_id, username, name, role, active, created_at, updated_at) on public.profiles to service_role;
grant insert (user_id, username, name, role, active, pin_hash) on public.profiles to service_role;
grant update (name, role, active, pin_hash, updated_at) on public.profiles to service_role;
