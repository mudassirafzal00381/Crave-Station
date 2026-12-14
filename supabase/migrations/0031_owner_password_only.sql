-- 0031 — The owner signs in with username and password; the code of an
-- authenticator app is now optional for the owner too (owner's decision of
-- 2026-12-14).
--
-- Only two functions of 0027 change. Who has switched the second step on still
-- gets no rights without the code, and sessions still end at once.

--   ok           everything in order
--   code_needed  the account has an authenticator, this session has no code yet
--   ended        not signed in, switched off, or signed out from another device
create or replace function private.session_state()
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  v_session uuid := nullif(v_claims ->> 'session_id', '')::uuid;
  v_role text; v_aal text;
begin
  select p.role into v_role from public.profiles p where p.user_id = v_uid and p.active;
  if v_role is null then return 'ended'; end if;
  -- sync_push (0025) writes an offline entry in the name of the person who made
  -- it, after its sender passed all of this. Every token of Supabase Auth has a
  -- session_id, and app.* settings cannot be set through the API.
  if v_session is null and coalesce(current_setting('app.synced_by', true), '') <> '' then return 'ok'; end if;
  -- Signed out from another device: works at once, not when the token runs out.
  select s.aal::text into v_aal from auth.sessions s
   where s.id = v_session and s.user_id = v_uid and (s.not_after is null or s.not_after > now());
  if not found then return 'ended'; end if;
  if not exists (select 1 from auth.mfa_factors f where f.user_id = v_uid and f.status::text = 'verified') then return 'ok'; end if;
  return case when v_aal = 'aal2' and v_claims ->> 'aal' = 'aal2' then 'ok' else 'code_needed' end;
end;
$$;

-- Everybody who has it switches it off for themselves; the owner also for a
-- manager who has lost both the phone and the codes. Nobody else for an owner.
create or replace function private.turn_off_two_factor(p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_me public.profiles := private.caller('owner', 'manager'); v_user uuid := coalesce(p_user, v_me.user_id); u public.profiles;
begin
  select * into u from public.profiles p where p.user_id = v_user;
  if u.user_id is null then raise exception 'User not found'; end if;
  if v_user <> v_me.user_id and (v_me.role <> 'owner' or u.role = 'owner') then raise exception 'Not allowed for your role' using errcode = '42501'; end if;
  delete from auth.mfa_factors f where f.user_id = v_user;
  delete from private.recovery_codes c where c.user_id = v_user;
  perform public.write_audit(v_me.user_id, 'two_factor_off', 'profiles', v_user::text, jsonb_build_object('username', u.username), private.request_ip());
end;
$$;
