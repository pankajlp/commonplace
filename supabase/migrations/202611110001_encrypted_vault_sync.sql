-- Cloud sync stores opaque, client-encrypted note snapshots only.
-- Never add plaintext titles, bodies, tags, links, or search indexes here.
create table if not exists public.vaults (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  key_envelopes jsonb not null check (pg_column_size(key_envelopes) <= 65536),
  created_at timestamptz not null default now(),
  unique (id, owner_id)
);

-- IDs and timestamps reveal only sync structure; all note identity and contents stay in payload ciphertext.
create table if not exists public.vault_blobs (
  id uuid primary key default gen_random_uuid(),
  vault_id uuid not null references public.vaults (id) on delete cascade,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  constraint vault_blob_payload_size check (pg_column_size(payload) <= 10485760)
);

create index if not exists vault_blobs_vault_created_idx
  on public.vault_blobs (vault_id, created_at, id);

alter table public.vaults enable row level security;
alter table public.vault_blobs enable row level security;

create policy "vault owners can read their vaults"
  on public.vaults for select to authenticated
  using (owner_id = (select auth.uid()));

create policy "users can create their own vaults"
  on public.vaults for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy "vault owners can update encrypted key envelopes"
  on public.vaults for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy "vault owners can delete their vaults"
  on public.vaults for delete to authenticated
  using (owner_id = (select auth.uid()));

create policy "vault owners can read encrypted snapshots"
  on public.vault_blobs for select to authenticated
  using (exists (
    select 1 from public.vaults
    where vaults.id = vault_blobs.vault_id
      and vaults.owner_id = (select auth.uid())
  ));

create policy "vault owners can append encrypted snapshots"
  on public.vault_blobs for insert to authenticated
  with check (exists (
    select 1 from public.vaults
    where vaults.id = vault_blobs.vault_id
      and vaults.owner_id = (select auth.uid())
  ));

-- No update/delete policies are granted for snapshots. Edits append a new encrypted version.
