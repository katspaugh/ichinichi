-- Server side of the local-first, end-to-end encrypted app. Adds new objects
-- only: nothing the current app uses is changed.
--
-- The server stores sealed bytes. It learns who owns a journal, how many records
-- it has, their padded sizes, and when they change. Never a date or a word.

-- 1) Journals ---------------------------------------------------------------

-- The owner is part of every key. A user who tries an id that somebody else has
-- gets a journal of their own, so ids cannot be probed.
create table public.journals (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  id uuid not null,
  -- Number of the latest change to any record. Taken only under this row's lock.
  last_change bigint not null default 0,
  -- The journal key, wrapped on the device. The server cannot unwrap it.
  password_slot jsonb not null,
  recovery_slot jsonb not null,
  -- Sealed proof that the user confirmed the recovery key, so that a second device
  -- need not ask again. Opaque, like the slots.
  receipt jsonb,
  created_at timestamptz not null default now(),
  primary key (owner_id, id)
);

alter table public.journals enable row level security;

create policy "journals_select_own" on public.journals
  for select to authenticated
  using (owner_id = (select auth.uid()));

create policy "journals_insert_own" on public.journals
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy "journals_update_own" on public.journals
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- Supabase grants everything on new tables by default. Take that back first.
-- Nobody may delete: losing a journal must need more than one wrong request.
revoke all on public.journals from public, anon, authenticated;
grant select on public.journals to authenticated;
grant insert (id, password_slot, recovery_slot, receipt) on public.journals to authenticated;
grant update (last_change, password_slot, recovery_slot, receipt) on public.journals to authenticated;

-- 2) Records ----------------------------------------------------------------

create table public.journal_records (
  owner_id uuid not null,
  journal_id uuid not null,
  record_id text not null check (length(record_id) between 1 and 200),
  -- Version of this record. Starts at 1 and rises by 1.
  seq bigint not null check (seq >= 1),
  -- Position in the journal's order of changes. A pull cursor is one of these.
  change bigint not null check (change >= 1),
  -- The envelope. Bytes are base64. A newer app may write a `v` unknown today, up to
  -- the largest whole number JavaScript can hold.
  v bigint not null check (v between 1 and 9007199254740991),
  key_id text not null check (key_id <> ''),
  nonce text not null check (length(nonce) % 4 = 0 and nonce ~ '^[A-Za-z0-9+/]*={0,2}$'),
  ciphertext text not null
    check (length(ciphertext) % 4 = 0 and ciphertext ~ '^[A-Za-z0-9+/]*={0,2}$'),
  primary key (owner_id, journal_id, record_id),
  -- Also the index that pulls read.
  unique (owner_id, journal_id, change),
  foreign key (owner_id, journal_id) references public.journals (owner_id, id) on delete cascade
);

alter table public.journal_records enable row level security;

create policy "journal_records_select_own" on public.journal_records
  for select to authenticated
  using (owner_id = (select auth.uid()));

create policy "journal_records_insert_own" on public.journal_records
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy "journal_records_update_own" on public.journal_records
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

-- Insert and update are needed by push_journal_record, which runs as the caller.
revoke all on public.journal_records from public, anon, authenticated;
grant select, insert on public.journal_records to authenticated;
grant update (seq, change, v, key_id, nonce, ciphertext)
  on public.journal_records to authenticated;

-- 3) Push -------------------------------------------------------------------

-- Stores a version only if the server still holds version `p_base_seq` (0: no
-- record yet). Returns {"accepted": true}, or {"accepted": false, "current": ...}
-- with the record the server holds instead, null if it has none.
--
-- Change numbers are taken under the journal's row lock, which is held until
-- commit. So once a reader can see change N it can see every change below N, and
-- its cursor never jumps over a push that is still running.
create function public.push_journal_record(
  p_journal_id uuid,
  p_record_id text,
  p_base_seq bigint,
  p_v bigint,
  p_key_id text,
  p_nonce text,
  p_ciphertext text
) returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  caller constant uuid := auth.uid();
  stored public.journal_records;
  next_change bigint;
begin
  perform 1 from public.journals
    where owner_id = caller and id = p_journal_id
    for no key update;
  if not found then
    -- PostgREST answers this with 404. An ordinary error code would become 500,
    -- which clients take for an outage and retry.
    raise exception 'no such journal' using errcode = 'PT404';
  end if;

  -- A new statement, so it sees whatever the previous lock holder committed.
  select * into stored from public.journal_records
    where owner_id = caller and journal_id = p_journal_id and record_id = p_record_id;

  if coalesce(stored.seq, 0) <> p_base_seq then
    return jsonb_build_object(
      'accepted', false,
      'current', case when stored.seq is not null then jsonb_build_object(
        'record_id', stored.record_id,
        'seq', stored.seq,
        'v', stored.v,
        'key_id', stored.key_id,
        'nonce', stored.nonce,
        'ciphertext', stored.ciphertext
      ) end
    );
  end if;

  update public.journals set last_change = last_change + 1
    where owner_id = caller and id = p_journal_id
    returning last_change into next_change;

  insert into public.journal_records
    (owner_id, journal_id, record_id, seq, change, v, key_id, nonce, ciphertext)
  values
    (caller, p_journal_id, p_record_id, p_base_seq + 1, next_change,
     p_v, p_key_id, p_nonce, p_ciphertext)
  on conflict (owner_id, journal_id, record_id) do update set
    seq = excluded.seq,
    change = excluded.change,
    v = excluded.v,
    key_id = excluded.key_id,
    nonce = excluded.nonce,
    ciphertext = excluded.ciphertext;

  return jsonb_build_object('accepted', true);
end;
$$;

revoke all on function
  public.push_journal_record(uuid, text, bigint, bigint, text, text, text)
  from public, anon, authenticated;
grant execute on function
  public.push_journal_record(uuid, text, bigint, bigint, text, text, text)
  to authenticated;

-- 4) Sealed images ----------------------------------------------------------

-- Paths are <owner id>/<journal id>/<blob id>. A blob never changes, so there is
-- no update policy, and none for delete.
insert into storage.buckets (id, name, public)
values ('journal-blobs', 'journal-blobs', false);

create policy "journal_blobs_select_own" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'journal-blobs'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "journal_blobs_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'journal-blobs'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- 5) Change hints -----------------------------------------------------------

-- Realtime tells a user's other devices that `last_change` moved. Row security
-- applies to it, and nothing about single records is sent.
alter publication supabase_realtime add table public.journals;
