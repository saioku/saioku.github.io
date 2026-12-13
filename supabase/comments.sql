-- Run once in the Supabase SQL editor (free tier is enough).
create table if not exists public.comments (
	id uuid primary key default gen_random_uuid(),
	post text not null check (char_length(post) between 1 and 100),
	name text not null default '' check (char_length(name) <= 40),
	body text not null check (char_length(body) between 1 and 1000),
	created_at timestamptz not null default now()
);

alter table public.comments enable row level security;

grant select, insert on public.comments to anon;

create policy "Anyone can read comments"
	on public.comments for select
	to anon
	using (true);

create policy "Anyone can add comments"
	on public.comments for insert
	to anon
	with check (true);

create index if not exists comments_post_created_idx
	on public.comments (post, created_at desc);
