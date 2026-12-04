-- delete_account(): erase everything, not only the database rows.
--
-- The app deletes an account through the delete-account edge function, which
-- records the request, purges the user's files from Cloudflare R2 and Supabase
-- Storage, then erases the rows (request_erasure + erase_account_rows, resumable
-- from the erasure queue). But delete_account() is still an RPC any signed-in
-- user can call, and it only deleted profiles and auth.users. Every uploaded
-- file lives in R2, which Postgres cannot reach, so calling it directly (an older
-- build, a modified client, a script) deleted the account and left the person's
-- photos, videos and message attachments in place. The worker serves avatars,
-- post media and marketplace photos to anyone with the URL, so "deleted" files
-- stayed public. The privacy policy promises the opposite: deleting the account
-- removes "every file you have uploaded".
--
-- It now does what the edge function does first: it records the erasure and
-- queues the job. The 'erasure' worker (kicked at once by jobs_enqueue, and by
-- the per-minute sweeper if that fails) purges R2 and Storage, then erases the
-- rows, retrying from the step it reached. The signature and permissions do not
-- change, so every build keeps working: an older one that calls this and then
-- signs out simply sees the account finish deleting a moment later.
--
-- Identity still comes from auth.uid(); request_erasure stays service_role-only
-- and is reached here as the function owner.

create or replace function public.delete_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;
  perform public.request_erasure(v_uid);
end;
$$;
