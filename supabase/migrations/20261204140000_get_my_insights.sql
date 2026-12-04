-- Insights: how the caller's own echoes are doing, as aggregates.
--
-- One RPC, public.get_my_insights(p_days, p_tz). It answers only about the caller: the identity
-- is auth.uid() and there is no user-id argument, so there is nothing to spoof. It returns counts
-- and the caller's own echoes. It never returns who viewed, liked, commented, reposted or
-- followed: the person behind each event is read only to leave the caller out and to count
-- distinct viewers, and never reaches the result.
--
-- Everything is counted from the event tables, from OTHER people. The caller's own opens, likes,
-- comments and re-echoes of their own echoes are left out: the question is how the echoes are
-- doing with others, and the author opening their own echo is not a view.
--
--   views      echo_views rows by other people. The primary key is (echo_id, user_id), so a row is
--              one person's FIRST open of an echo; the same person opening it again adds nothing.
--   viewers    distinct people behind those views, across all of the caller's echoes (the same
--              person opening three echoes is 3 views and 1 viewer).
--   likes      echo_likes rows by other people.
--   comments   echo_comments rows by other people, replies included.
--   re-echoes  echo_reposts rows plus quote posts of the echo (quoted_echo_id), by other people.
--              Quote posts are read through public.visible_echoes, as is the caller's own list:
--              a definer function does not run under RLS and test/feedRpcPrivacyGate.test.ts
--              bars it from the raw public_echoes. For the caller's own echoes the two are
--              identical (can_view_echo_author's first arm is auth.uid() = author); a quote post
--              by a private account the caller does not follow is the one thing the view hides.
--   followers  follows rows pointing at the caller. An unfollow deletes the row, so this is
--              "followers gained in the period who still follow", not gross follows.
--
-- public_echoes.view_count is deliberately NOT used. Checked against the live project on
-- 2026-12-04, it is not a count of anything the table can reproduce:
--   * 77 echoes are older than 90 days. On every one of them view_count is above the number of
--     echo_views rows (46 of them have no rows at all), and on none is it below likes_count, while
--     on 13 of the 68 newer echoes likes outnumber views. That is a floor at the like count (a
--     backfill of the "likes must never outrun views" fix), not a tally. No migration does it.
--   * It counts the author's own opens.
--   * echo_views rows older than 90 days are deleted (purge_operational_logs), so even the table
--     cannot say how many views an old echo had.
-- Hence p_days is capped at 90, there is no all-time view figure, and the comparison with the
-- previous period is only returned when both periods fit inside those 90 days. For echoes newer
-- than 90 days the table and view_count agree (68 of 68, author's opens included).
--
-- Likes, comments and re-echoes have no drift between their tables and the counters on any of the
-- 145 echoes, so all_time is counted from the tables with the same others-only rule; it will
-- therefore be lower than the like count on a card by the author's own hearts.
--
-- Days are the caller's local days (p_tz, an IANA name; anything unrecognised falls back to UTC),
-- so an echo liked at 23:30 in Mumbai lands on the day the person lived it.
--
-- p_days is clamped to 1..90. The result:
--   { days, tz, from, to,
--     totals:   { views, viewers, likes, comments, reposts, followers },
--     previous: { ... } | null,
--     all_time: { echoes, likes, comments, reposts, followers },
--     daily:    [ { day, views, viewers, likes, comments, reposts, followers } ... one per local day;
--                 viewers per day are distinct within that day, so they do not add up to totals.viewers ],
--     top_viewed / top_engaged: [ { id, title, prompt, response, post_type, created_at,
--                                   views, likes, comments, reposts } ... up to 5 ] }

create or replace function public.get_my_insights(p_days integer default 30, p_tz text default 'UTC')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := auth.uid();
  v_days      integer := least(greatest(coalesce(p_days, 30), 1), 90);
  v_tz        text := 'UTC';
  v_with_prev boolean := least(greatest(coalesce(p_days, 30), 1), 90) * 2 <= 90;
  v_today     date;
  v_from      timestamptz;
  v_prev_from timestamptz;
  v_since     timestamptz;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- An unknown zone raises, and falls back to UTC. (Looking the name up in pg_timezone_names does the
  -- same job but costs about 55 ms a call, nearly all of this function's run time.)
  if p_tz is not null and p_tz <> '' then
    begin
      perform (pg_catalog.now() at time zone p_tz)::date;
      v_tz := p_tz;
    exception when others then
      v_tz := 'UTC';
    end;
  end if;

  v_today     := (pg_catalog.now() at time zone v_tz)::date;
  v_from      := (v_today - (v_days - 1))::timestamp at time zone v_tz;
  v_prev_from := (v_today - (2 * v_days - 1))::timestamp at time zone v_tz;
  v_since     := case when v_with_prev then v_prev_from else v_from end;

  return (
    with mine as (
      select e.id, e.created_at, e.post_type,
             left(e.title, 120)    as title,
             left(e.prompt, 160)   as prompt,
             left(e.response, 160) as response
        from public.visible_echoes e
       where e.author_id = v_uid
    ),
    -- Every event by someone else on the caller's echoes inside the window (and the previous
    -- window, when it is wanted), one row each. `actor` is read only to leave the caller out and to
    -- count distinct viewers; it is never selected into the result.
    ev as (
      select u.kind, u.echo_id, u.actor, u.created_at
        from (
          select 'view'::text as kind, v.echo_id, v.user_id as actor, v.created_at
            from public.echo_views v
           where v.echo_id in (select id from mine) and v.created_at >= v_since
          union all
          select 'like', l.echo_id, l.user_id, l.created_at
            from public.echo_likes l
           where l.echo_id in (select id from mine) and l.created_at >= v_since
          union all
          select 'comment', c.echo_id, c.author_id, c.created_at
            from public.echo_comments c
           where c.echo_id in (select id from mine) and c.created_at >= v_since
          union all
          select 'repost', r.echo_id, r.user_id, r.created_at
            from public.echo_reposts r
           where r.echo_id in (select id from mine) and r.created_at >= v_since
          union all
          select 'repost', q.quoted_echo_id, q.author_id, q.created_at
            from public.visible_echoes q
           where q.quoted_echo_id in (select id from mine) and q.created_at >= v_since
          union all
          select 'follower', null::uuid, null::uuid, f.created_at
            from public.follows f
           where f.following_id = v_uid and f.created_at >= v_since
        ) u
       where u.actor is distinct from v_uid
    ),
    cur as (
      select kind, echo_id, actor, created_at, (created_at at time zone v_tz)::date as local_day
        from ev
       where created_at >= v_from
    ),
    totals as (
      select count(*) filter (where kind = 'view')     as views,
             count(distinct actor) filter (where kind = 'view') as viewers,
             count(*) filter (where kind = 'like')     as likes,
             count(*) filter (where kind = 'comment')  as comments,
             count(*) filter (where kind = 'repost')   as reposts,
             count(*) filter (where kind = 'follower') as followers
        from cur
    ),
    prev as (
      select count(*) filter (where kind = 'view')     as views,
             count(distinct actor) filter (where kind = 'view') as viewers,
             count(*) filter (where kind = 'like')     as likes,
             count(*) filter (where kind = 'comment')  as comments,
             count(*) filter (where kind = 'repost')   as reposts,
             count(*) filter (where kind = 'follower') as followers
        from ev
       where created_at >= v_prev_from and created_at < v_from
    ),
    daily as (
      select d.day,
             count(c.kind) filter (where c.kind = 'view')     as views,
             count(distinct c.actor) filter (where c.kind = 'view') as viewers,
             count(c.kind) filter (where c.kind = 'like')     as likes,
             count(c.kind) filter (where c.kind = 'comment')  as comments,
             count(c.kind) filter (where c.kind = 'repost')   as reposts,
             count(c.kind) filter (where c.kind = 'follower') as followers
        from (select g::date as day
                from generate_series((v_today - (v_days - 1))::timestamp, v_today::timestamp, interval '1 day') as g) d
        left join cur c on c.local_day = d.day
       group by d.day
    ),
    per_echo as (
      select m.id, m.title, m.prompt, m.response, m.post_type, m.created_at,
             count(*) filter (where c.kind = 'view')    as views,
             count(*) filter (where c.kind = 'like')    as likes,
             count(*) filter (where c.kind = 'comment') as comments,
             count(*) filter (where c.kind = 'repost')  as reposts
        from cur c
        join mine m on m.id = c.echo_id
       group by m.id, m.title, m.prompt, m.response, m.post_type, m.created_at
    ),
    viewed as (
      select p.*, row_number() over (
               order by p.views desc, (p.likes + p.comments + p.reposts) desc, p.created_at desc, p.id) as rn
        from per_echo p
       where p.views > 0
    ),
    engaged as (
      select p.*, row_number() over (
               order by (p.likes + p.comments + p.reposts) desc, p.views desc, p.created_at desc, p.id) as rn
        from per_echo p
       where p.likes + p.comments + p.reposts > 0
    ),
    life as (
      select (select count(*) from mine) as echoes,
             (select count(*) from public.echo_likes l
               where l.echo_id in (select id from mine) and l.user_id <> v_uid) as likes,
             (select count(*) from public.echo_comments c
               where c.echo_id in (select id from mine) and c.author_id <> v_uid) as comments,
             (select count(*) from public.echo_reposts r
               where r.echo_id in (select id from mine) and r.user_id <> v_uid)
             + (select count(*) from public.visible_echoes q
                 where q.quoted_echo_id in (select id from mine) and q.author_id <> v_uid) as reposts,
             (select count(*) from public.follows f where f.following_id = v_uid) as followers
    )
    select jsonb_build_object(
      'days', v_days,
      'tz', v_tz,
      'from', (v_today - (v_days - 1))::text,
      'to', v_today::text,
      'totals', (select to_jsonb(t) from totals t),
      'previous', case when v_with_prev then (select to_jsonb(p) from prev p) else null end,
      'all_time', (select to_jsonb(l) from life l),
      'daily', (select coalesce(jsonb_agg(to_jsonb(d) order by d.day), '[]'::jsonb) from daily d),
      'top_viewed', (
        select coalesce(jsonb_agg(to_jsonb(v) - 'rn' order by v.rn), '[]'::jsonb)
          from viewed v where v.rn <= 5),
      'top_engaged', (
        select coalesce(jsonb_agg(to_jsonb(g) - 'rn' order by g.rn), '[]'::jsonb)
          from engaged g where g.rn <= 5)
    )
  );
end;
$$;

comment on function public.get_my_insights(integer, text) is
  'Aggregates for the caller''s own echoes over the last p_days local days (1..90), in the p_tz time zone. Identity is auth.uid(); returns counts only, never who viewed, liked, commented, reposted or followed.';

-- Supabase's default privileges hand EXECUTE on every new function to anon, authenticated and
-- service_role, and PUBLIC holds it implicitly. Only a signed-in person has insights.
revoke all on function public.get_my_insights(integer, text) from public, anon;
grant execute on function public.get_my_insights(integer, text) to authenticated;
