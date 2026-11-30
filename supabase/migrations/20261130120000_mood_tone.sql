-- Mood-aware nudges: a coarse tone, not a mood.
--
-- The device keeps the person's actual mood check-in. When they have said yes to
-- sharing (Settings → Privacy → Mood-based notification tone), it uploads only
-- one of three tones derived from it — gentle, playful or hype — so the hourly
-- fan-out can pick matching copy for people whose app is closed. A tone older
-- than 36 hours is treated as absent by the claim itself, so a stale tone can
-- never steer a notification, and the client clears both columns the moment
-- sharing or personalization is switched off.
--
-- Apply BEFORE shipping the client: its upsert names these columns, and an
-- upsert that names an unknown column fails entirely, which would also stop the
-- existing hours/surface sync.

alter table public.notification_profiles
  add column if not exists mood_tone text check (mood_tone in ('gentle', 'playful', 'hype')),
  add column if not exists mood_tone_at timestamptz;

comment on column public.notification_profiles.mood_tone is
  'Coarse tone derived on-device from a mood check-in the user chose to share. Never the mood itself. Ignored by claim_due_nudges once mood_tone_at is older than 36 hours.';

-- The return type gains a column, which CREATE OR REPLACE cannot express.
-- Body is otherwise identical to 20260928140000_scheduled_pushes_exactly_once.sql.
drop function if exists public.claim_due_nudges(integer, integer, integer);

create function public.claim_due_nudges(p_hour integer, p_limit integer, p_min_gap_hours integer)
returns table (user_id uuid, top_surface text, date_of_birth date, mood_tone text)
language sql
security definer
set search_path = ''
as $$
  with due as (
    select np.user_id
      from public.notification_profiles np
      join public.profiles p on p.id = np.user_id
     where p.personalized_notifications
       and np.best_hours @> array[p_hour]
       and (np.last_nudged_at is null
            or np.last_nudged_at < now() - make_interval(hours => p_min_gap_hours))
       and (p.push_token is not null
            or exists (select 1 from public.push_tokens t where t.user_id = np.user_id))
     order by np.last_nudged_at nulls first
     limit greatest(p_limit, 0)
     for update of np skip locked
  )
  update public.notification_profiles np
     set last_nudged_at = now()
    from due, public.profiles p
   where np.user_id = due.user_id
     and p.id = due.user_id
  returning np.user_id, np.top_surface, p.date_of_birth,
            case when np.mood_tone_at > now() - interval '36 hours' then np.mood_tone end;
$$;

revoke all on function public.claim_due_nudges(integer, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_due_nudges(integer, integer, integer) to service_role;
