-- 自己紹介サイトのテーブルと、鍵つき QR の受け口。ほかのアプリと同じ Supabase プロジェクトに置く。

-- ページの中身。1人1行で、名前・写真・リンク・タブごとのセクションを data にまとめて持つ（形はサイト側の view.js の先頭を参照）。
create table public.profile_pages (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  data jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

-- QR に入れる鍵。名刺を刷るごとに作れて、active を false にすると、その QR だけ見られなくなる。
-- QR をあとから出し直せるように、鍵はそのまま持つ（読めるのは本人だけ）。
create table public.profile_keys (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  key text not null unique check (length(key) >= 22),
  label text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index profile_keys_user on public.profile_keys (user_id);

alter table public.profile_pages enable row level security;
alter table public.profile_keys enable row level security;
create policy "individual access" on public.profile_pages for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "individual access" on public.profile_keys for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.profile_pages, public.profile_keys from anon;
grant select, insert, update, delete on public.profile_pages, public.profile_keys to authenticated;

-- 見る人（ログインなし）の受け口。使える鍵が合ったときだけ中身を返し、合わなければ null。
-- 「サイトに出さない」にしたタブとセクションは、ここで取りのぞく（ブラウザには送らない）。
create function public.profile_view(p_key text)
returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  select p.data || jsonb_build_object('pages', coalesce((
    select jsonb_agg(g.v || jsonb_build_object('sections', coalesce((
        select jsonb_agg(s.v order by s.n)
        from jsonb_array_elements(case when jsonb_typeof(g.v->'sections') = 'array' then g.v->'sections' else '[]'::jsonb end)
          with ordinality as s(v, n)
        where s.v->>'hidden' is distinct from 'true'
      ), '[]'::jsonb)) order by g.n)
    from jsonb_array_elements(case when jsonb_typeof(p.data->'pages') = 'array' then p.data->'pages' else '[]'::jsonb end)
      with ordinality as g(v, n)
    where g.v->>'hidden' is distinct from 'true'
  ), '[]'::jsonb))
  from public.profile_keys k
  join public.profile_pages p on p.user_id = k.user_id
  where k.key = p_key and k.active
$$;
-- 鍵がなければ何も返さないので、anon が呼べるのは意図どおり（Supabase の警告には出る）。
revoke all on function public.profile_view(text) from public, authenticated;
grant execute on function public.profile_view(text) to anon;
