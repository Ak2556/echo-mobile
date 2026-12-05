-- Rank gives your echoes a small, capped boost in the feeds.
--
-- Until now a rank was status only (migration 20260930150000_ranks.sql: "no reach, no unlocks"). The owner has
-- decided the algorithm should reward what people do as participants, so the rank points, which already count
-- posting, commenting and what other people do with your echoes, now nudge where your echoes appear.
--
-- Why rank points are a fair signal: rank_breakdowns() counts at most 3 posts and 10 comments a day, counts
-- likes, comments and re-echoes from OTHER people once per person per post, ignores anything you do to your own
-- echoes, and only counts echoes that passed moderation. So it cannot be pumped by posting in bursts or by
-- liking yourself. It is stored hourly by refresh_ranks() (rank_points, rank_active_at).
--
-- The boost, rank_activity_boost(points, active_at):
--   0.25 * min(1, ln(1 + points) / ln(1 + 2000))     while active (rank_active_at within 7 days), else 0
-- Log-scaled so the first points count most and a big account cannot run away; capped at +25%, reached at the
-- Luminary threshold (2000). About: Voice +8%, Regular +14%, Contributor +18%, Resonant +22%, Luminary +25%.
-- Active means posted or commented in the last 7 days, the same test as "Active this week" on the rank card,
-- so a boost is never held by someone who has gone quiet.
--
-- Where it applies:
--   get_personal_feed (For You): added inside the (1 + ...) multiplier, next to taste (up to 0.6), following
--     (0.5) and the viewer's own affinity with the author (up to 0.4). At most 0.25, it is the smallest of the
--     four and never outweighs what the viewer has shown they like. Because it joins a sum, its effect on the
--     final score is smaller than the term itself (it is divided by the rest of the multiplier): checked on the
--     owner's feed, the largest change to a For You score was +7.5%.
--   get_ranked_feed (ranked / Trending): a factor (1 + boost) beside the follower-count factor, so here it is
--     the full amount: checked on the owner's feed, every score changed by exactly (1 + the author's boost),
--     the largest +21.8%.
-- Not touched: the trending_echoes_mv global score, the chronological Latest feed, and who may see what
-- (blocks, mutes, private accounts, the moderation gate): those clauses are unchanged.
--
-- The mirror in TypeScript is rankActivityBoost() in lib/retention/rankBoost.ts; rankBoost.test.ts and
-- test/feedRankBoost.test.ts fail if the two drift. Both feed functions below are the live definitions with
-- only the marked lines added; their signatures, SECURITY DEFINER, search_path and grants are unchanged.

create or replace function public.rank_activity_boost(p_points integer, p_active_at timestamptz)
returns double precision
language sql
stable
parallel safe
set search_path to 'public'
as $function$
  select case
    when p_active_at is null or p_active_at < now() - interval '7 days' then 0.0
    else 0.25 * least(1.0, ln(1.0::float8 + greatest(coalesce(p_points, 0), 0)::float8) / ln(1.0::float8 + 2000.0::float8))
  end::double precision;
$function$;

-- Only the two SECURITY DEFINER feed functions below call it, as their owner. Nobody else needs to.
revoke all on function public.rank_activity_boost(integer, timestamptz) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_ranked_feed(p_user_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20, p_gravity double precision DEFAULT 1.8, p_cursor_score double precision DEFAULT NULL::double precision, p_cursor_id uuid DEFAULT NULL::uuid, p_following_only boolean DEFAULT false)
 RETURNS TABLE(id uuid, author_id uuid, title text, prompt text, response text, likes_count integer, comment_count integer, repost_count integer, view_count integer, created_at timestamp with time zone, media_urls text[], quoted_echo_id uuid, username text, display_name text, bio text, avatar_color text, avatar_url text, is_verified boolean, follower_count integer, rank_score double precision)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH candidates AS (
    -- Bound the work: rank within a candidate set rather than the whole table.
    -- Before this, every feed request scanned all of public_echoes and ran two
    -- window functions over it — 5,233 sequential scans reading 398,546 rows
    -- on a corpus of 84. Correct at that size, and quadratic-feeling at a
    -- hundred thousand. Both legs below are index-driven and bounded, which is
    -- the pattern get_personal_feed already uses.
    SELECT id FROM (
      SELECT e.id
        FROM public.visible_echoes e
       WHERE e.check_content = true
       ORDER BY e.created_at DESC
       LIMIT 500
    ) recent
    UNION
    SELECT id FROM (
      SELECT mv.id
        FROM public.trending_echoes_mv mv
       ORDER BY mv.global_score DESC
       LIMIT 300
    ) trending
  ),
  caller AS (
    SELECT CASE
             WHEN coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '') = 'service_role'
               THEN p_user_id
             WHEN p_user_id IS NULL THEN NULL
             ELSE auth.uid()
           END AS uid
  ),
  eligible AS (
    SELECT
      e.id, e.author_id, e.title, e.prompt, e.response,
      e.likes_count, e.comment_count, e.repost_count, e.view_count,
      e.created_at, e.media_urls, e.quoted_echo_id,
      p.username, p.display_name, p.bio, p.avatar_color, p.avatar_url,
      p.is_verified, p.follower_count,
      p.rank_points, p.rank_active_at,
      COALESCE(mv.global_score, public.feed_base_score(
        e.likes_count, e.comment_count, e.repost_count, e.view_count,
        e.created_at, e.media_urls IS NOT NULL AND array_length(e.media_urls, 1) > 0
      )) AS base_score,
      c.uid AS viewer,
      EXISTS (
        SELECT 1 FROM public.follows f
        WHERE f.follower_id = c.uid AND f.following_id = e.author_id
      ) AS follows_author
    FROM candidates cd
    JOIN public.visible_echoes e ON e.id = cd.id
    CROSS JOIN caller c
    JOIN public.profiles p ON p.id = e.author_id
    LEFT JOIN public.trending_echoes_mv mv ON mv.id = e.id
    WHERE
      e.check_content = true
      AND (c.uid IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.user_blocks b
        WHERE b.blocker_id = c.uid AND b.blocked_id = e.author_id
      ))
      AND (c.uid IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.user_mutes m
        WHERE m.muter_id = c.uid AND m.muted_id = e.author_id
      ))
      AND (
        NOT p_following_only
        OR c.uid IS NULL
        OR EXISTS (
          SELECT 1 FROM public.follows f2
          WHERE f2.follower_id = c.uid AND (
            f2.following_id = e.author_id
            OR EXISTS (
              SELECT 1 FROM public.echo_reposts r
              WHERE r.echo_id = e.id AND r.user_id = f2.following_id
            )
          )
        )
      )
  ),
  ranked_within_author AS (
    -- Both ranks are computed over the author's own posts, never over the
    -- page, so they are identical on page 1 and page 5 and the keyset cursor
    -- stays correct. author_rank spreads the page; day_rank is the hard cap.
    SELECT eg.*,
           row_number() OVER (
             PARTITION BY eg.author_id
             ORDER BY eg.base_score DESC, eg.id DESC
           ) AS author_rank,
           row_number() OVER (
             PARTITION BY eg.author_id, date_trunc('day', eg.created_at)
             ORDER BY eg.base_score DESC, eg.id DESC
           ) AS day_rank
    FROM eligible eg
  ),
  scored AS (
    SELECT
      r.id, r.author_id, r.title, r.prompt, r.response,
      r.likes_count, r.comment_count, r.repost_count, r.view_count,
      r.created_at, r.media_urls, r.quoted_echo_id,
      r.username, r.display_name, r.bio, r.avatar_color, r.avatar_url,
      r.is_verified, r.follower_count, r.day_rank,
      (
        r.base_score
        * (1.0 + log(greatest(r.follower_count::float8 + 1.0, 1.0)) / 10.0)
        * CASE WHEN r.viewer IS NOT NULL AND r.follows_author THEN 1.5 ELSE 1.0 END
        -- What the author does as a participant: a small, capped nudge from rank points, only while they
        -- are active. See rank_activity_boost.
        * (1.0 + public.rank_activity_boost(r.rank_points, r.rank_active_at))
        -- Each further post by the same author counts 0.45 of the one before,
        -- to eight steps. Their best work still leads; their archive does not
        -- fill the page.
        * power(0.45::float8, least(r.author_rank - 1, 8)::float8)
      ) AS rank_score
    FROM ranked_within_author r
  )
  SELECT
    s.id, s.author_id, s.title, s.prompt, s.response,
    s.likes_count, s.comment_count, s.repost_count, s.view_count,
    s.created_at, s.media_urls, s.quoted_echo_id,
    s.username, s.display_name, s.bio, s.avatar_color, s.avatar_url,
    s.is_verified, s.follower_count, s.rank_score
  FROM scored s
  WHERE
    -- Three posts per author per day, lifted for the following-only feed where
    -- seeing one person's whole day is the point.
    (p_following_only OR s.day_rank <= 3)
    AND (
      p_cursor_score IS NULL
      OR s.rank_score < p_cursor_score
      OR (s.rank_score = p_cursor_score AND s.id < p_cursor_id)
    )
  ORDER BY s.rank_score DESC, s.id DESC
  LIMIT least(greatest(coalesce(p_limit, 20), 1), 100);
$function$;

CREATE OR REPLACE FUNCTION public.get_personal_feed(p_user_id uuid, p_limit integer DEFAULT 20, p_cursor_score double precision DEFAULT NULL::double precision, p_cursor_id uuid DEFAULT NULL::uuid, p_session_seed integer DEFAULT 0)
 RETURNS TABLE(id uuid, author_id uuid, title text, prompt text, response text, likes_count integer, comment_count integer, repost_count integer, view_count integer, created_at timestamp with time zone, media_urls text[], quoted_echo_id uuid, username text, display_name text, bio text, avatar_color text, avatar_url text, is_verified boolean, follower_count integer, rank_score double precision, source text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare
  v_uid                uuid;
  v_taste              extensions.vector(768);
  v_updated            timestamptz;
  v_cand_trend_limit   int;
  v_cand_explore_limit int;
begin
  -- Identity comes from the JWT, never from the parameter. The parameter is
  -- kept for signature compatibility and is advisory only; service_role may
  -- still pass an explicit id because it has no auth.uid() of its own.
  v_uid := case
    when coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '') = 'service_role'
      then coalesce(p_user_id, auth.uid())
    else auth.uid()
  end;

  -- Stage 0: eligibility. A user who cannot be profiled never reaches the
  -- personalized path at all, so DSA compliance is structural.
  if v_uid is null or not public.can_be_profiled(v_uid) then
    return query
      select r.id, r.author_id, r.title, r.prompt, r.response,
             r.likes_count, r.comment_count, r.repost_count, r.view_count,
             r.created_at, r.media_urls, r.quoted_echo_id,
             r.username, r.display_name, r.bio, r.avatar_color, r.avatar_url,
             r.is_verified, r.follower_count, r.rank_score, 'ranked'::text
        from public.get_ranked_feed(v_uid, p_limit, 1.8, p_cursor_score, p_cursor_id, false) r;
    return;
  end if;

  -- Lazy taste refresh: cost scales with DAU, not registered users. The
  -- refresh is gated on p_cursor_score being null (I3) so the vector stays
  -- frozen for the lifetime of a cursor -- a refresh mid-scroll would re-score
  -- every semantic candidate and break keyset pagination.
  select ut.taste_vector, ut.updated_at into v_taste, v_updated
    from public.user_taste ut where ut.user_id = v_uid;

  if p_cursor_score is null
     and (v_updated is null or v_updated < now() - interval '6 hours') then
    perform public.refresh_user_taste(v_uid);
    select ut.taste_vector into v_taste
      from public.user_taste ut where ut.user_id = v_uid;
  end if;

  -- M1(a): cold-start candidate mix shift. A null taste vector means
  -- cand_semantic already yields nothing, so widen trending and exploration
  -- to fill the gap; follow stays at its standard limit either way.
  v_cand_trend_limit   := case when v_taste is null then 150 else 100 end;
  v_cand_explore_limit := case when v_taste is null then 100 else 50 end;

  return query
  with seen as (
    select v.echo_id from public.echo_views v
     where v.user_id = v_uid
       and v.created_at > now() - interval '90 days'
  ),
  -- Candidate generation (C1): each source is index-driven and bounded, and
  -- carries only the predicates it needs to stay on its index. Nothing here
  -- reads more than `id` (plus its own sort key) from public_echoes.
  cand_follow as (
    select e.id, 'follow'::text as source
      from public.follows f
      join public.visible_echoes e on e.author_id = f.following_id
     where f.follower_id = v_uid
       and e.check_content = true
       and e.author_id <> v_uid
     order by e.created_at desc
     limit 100
  ),
  cand_semantic as (
    select e.id, 'semantic'::text as source
      from public.visible_echoes e
     where v_taste is not null
       and e.check_content = true
       and e.embedding is not null
     order by e.embedding <=> v_taste
     limit 100
  ),
  cand_trending as (
    select mv.id, 'trending'::text as source
      from public.trending_echoes_mv mv
     order by mv.global_score desc
     limit v_cand_trend_limit
  ),
  cand_explore as (
    select el.id, 'exploration'::text as source
      from (
        select e.id, e.created_at
          from public.visible_echoes e
         where e.check_content = true
         order by e.created_at desc
         limit 500
      ) el
     order by md5(el.id::text || p_session_seed::text)
     limit v_cand_explore_limit
  ),
  candidates as (
    select c.id,
           (array_agg(c.source order by
              case c.source
                when 'follow'      then 1
                when 'semantic'    then 2
                when 'trending'    then 3
                else 4
              end))[1] as source
      from (
        select * from cand_follow    union all
        select * from cand_semantic  union all
        select * from cand_trending  union all
        select * from cand_explore
      ) c
     group by c.id
  ),
  scored as (
    -- The expensive exclusions run exactly once here, against the <=350+
    -- candidate ids rather than the whole table (C1).
    select
      e.id, e.author_id, e.title, e.prompt, e.response,
      e.likes_count, e.comment_count, e.repost_count, e.view_count,
      e.created_at, e.media_urls, e.quoted_echo_id,
      p.username, p.display_name, p.bio, p.avatar_color, p.avatar_url,
      p.is_verified, p.follower_count,
      (
        coalesce(mv.global_score, public.feed_base_score(
            e.likes_count, e.comment_count, e.repost_count, e.view_count,
            e.created_at, e.media_urls is not null and array_length(e.media_urls, 1) > 0
          ))
        * (
            1
            + 0.6 * greatest(0, 1 - coalesce(e.embedding <=> v_taste, 1))
            + 0.5 * (case when exists (
                select 1 from public.follows f
                 where f.follower_id = v_uid and f.following_id = e.author_id
              ) then 1 else 0 end)
            + 0.4 * least(coalesce(aff.interactions, 0) / 5.0, 1)
            -- What the author does as a participant: a small, capped nudge, smaller than any signal above.
            -- See rank_activity_boost.
            + public.rank_activity_boost(p.rank_points, p.rank_active_at)
          )
      )::double precision as rank_score,
      c.source
    from candidates c
    join public.visible_echoes e on e.id = c.id
    join public.profiles p on p.id = e.author_id
    left join public.trending_echoes_mv mv on mv.id = e.id
    -- M2: author_affinity now counts past likes AND comments the viewer made
    -- on this author's content, unioned before the count. Both legs still
    -- join back through public_echoes (le) to assert check_content = true on
    -- the echo being liked/commented on.
    left join lateral (
      select count(*)::float8 as interactions
        from (
          select l.echo_id from public.echo_likes l where l.user_id = v_uid
          union all
          select c2.echo_id from public.echo_comments c2 where c2.author_id = v_uid
        ) act
        join public.visible_echoes le on le.id = act.echo_id
       where le.author_id = e.author_id
         and le.check_content = true
    ) aff on true
    where e.check_content = true
      and e.author_id <> v_uid
      and not exists (select 1 from public.user_blocks b
                       where b.blocker_id = v_uid and b.blocked_id = e.author_id)
      and not exists (select 1 from public.user_mutes m
                       where m.muter_id = v_uid and m.muted_id = e.author_id)
      and not exists (select 1 from public.user_not_interested ni
                       where ni.user_id = v_uid
                         and (ni.echo_id = e.id or ni.author_id = e.author_id))
      and not exists (select 1 from seen s where s.echo_id = e.id)
  )
  , primary_pick as (
    -- Over-fetch: return more than the page so the client-side selector in
    -- lib/feedSelection.ts has room to apply the author cap and the
    -- exploration reserve. Those rules live in TypeScript because they are
    -- unit-tested there; SQL only ranks.
    select s.*, 0 as tier from scored s
  ),
  -- Backfill: with a small corpus, seen-exclusion empties the feed within days.
  -- Re-surface seen echoes ranked below every unseen one, decayed by how
  -- recently they were seen. An empty feed is a worse failure than a repeat.
  -- Bounded to the same 90-day window as `seen` (I1) so the two tiers cannot
  -- both contain the same echo, and unbounded in row count (I2) so the outer
  -- cursor can page through it.
  backfill as (
    select
      e.id, e.author_id, e.title, e.prompt, e.response,
      e.likes_count, e.comment_count, e.repost_count, e.view_count,
      e.created_at, e.media_urls, e.quoted_echo_id,
      p.username, p.display_name, p.bio, p.avatar_color, p.avatar_url,
      p.is_verified, p.follower_count,
      (-1.0 / (1 + extract(epoch from (now() - v.created_at)) / 86400.0))::double precision as rank_score,
      'reseen'::text as source,
      1 as tier
    from public.echo_views v
    join public.visible_echoes e on e.id = v.echo_id
    join public.profiles p on p.id = e.author_id
    where v.user_id = v_uid
      and v.created_at > now() - interval '90 days'
      and e.check_content = true
      and e.author_id <> v_uid
      and not exists (select 1 from public.user_blocks b
                       where b.blocker_id = v_uid and b.blocked_id = e.author_id)
      and not exists (select 1 from public.user_mutes m
                       where m.muter_id = v_uid and m.muted_id = e.author_id)
      and not exists (select 1 from public.user_not_interested ni
                       where ni.user_id = v_uid
                         and (ni.echo_id = e.id or ni.author_id = e.author_id))
  ),
  merged as (
    select * from primary_pick
    union all
    select * from backfill
  )
  select m.id, m.author_id, m.title, m.prompt, m.response,
         m.likes_count, m.comment_count, m.repost_count, m.view_count,
         m.created_at, m.media_urls, m.quoted_echo_id,
         m.username, m.display_name, m.bio, m.avatar_color, m.avatar_url,
         m.is_verified, m.follower_count, m.rank_score, m.source
    from merged m
   where p_cursor_score is null
      or m.rank_score < p_cursor_score
      or (m.rank_score = p_cursor_score and m.id < p_cursor_id)
   order by m.rank_score desc, m.id desc
   limit p_limit * 3;
end;
$function$;


-- CREATE OR REPLACE keeps the existing privileges. Stated again so nobody has to take that on trust.
revoke all on function public.get_ranked_feed(uuid, integer, double precision, double precision, uuid, boolean) from public, anon;
grant execute on function public.get_ranked_feed(uuid, integer, double precision, double precision, uuid, boolean) to authenticated, service_role;
revoke all on function public.get_personal_feed(uuid, integer, double precision, uuid, integer) from public, anon;
grant execute on function public.get_personal_feed(uuid, integer, double precision, uuid, integer) to authenticated, service_role;
