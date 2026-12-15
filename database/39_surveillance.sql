begin;
create table public.psore_reviews (
  id uuid primary key default gen_random_uuid(),
  module text not null check (module in ('pluviometrie','piezometrie','limnimetrie','points_eau')),
  source_id text not null check (length(source_id) between 1 and 150),
  author_id uuid not null,
  reviewed_at timestamptz not null default clock_timestamp(),
  status text not null check (status in ('Provisoire','Validé','À vérifier','Rejeté')),
  reason text not null check (length(trim(reason)) between 1 and 1000),
  original jsonb not null,
  proposal text check (length(proposal) between 1 and 500),
  previous_id uuid references public.psore_reviews(id)
);
create unique index psore_first_review on public.psore_reviews(module,source_id) where previous_id is null;
create unique index psore_next_review on public.psore_reviews(previous_id) where previous_id is not null;
create index psore_review_dates on public.psore_reviews(module,source_id,reviewed_at desc);
alter table public.psore_reviews enable row level security;
revoke all on public.psore_reviews from public, anon, authenticated, service_role;
grant select,insert on public.psore_reviews to service_role;
commit;
