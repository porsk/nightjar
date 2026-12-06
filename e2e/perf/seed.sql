\set ON_ERROR_STOP on
create or replace function pg_temp.words(n int) returns text language sql volatile as $$
  select coalesce(string_agg(
    case when random() < 0.08 then w || '.' when random() < 0.05 then w || ',' else w end, ' '), '')
  from (
    select (array['ma','reggel','este','munka','kávé','séta','gyerekek','dolgozni','beszélgettünk','fáradt',
      'boldog','elmentem','vásárolni','főztem','vacsorát','olvastam','könyvet','esett','eső','napsütés',
      'barátokkal','találkoztam','telefon','megbeszélés','projekt','határidő','kertben','kutya','macska','futás',
      'edzés','úszás','hegy','tó','Budapest','villamos','busz','vonat','utazás','szabadság','hétvége','hétfő',
      'kedd','szerda','csütörtök','péntek','szombat','vasárnap','anya','apa','testvér','nagymama','születésnap',
      'ajándék','zene','koncert','film','mozi','sorozat','álom','gondolat','terv','jövő','múlt','emlék','öröm',
      'szomorúság','harag','nyugalom','csend','zaj','város','falu','erdő','tenger','strand','nyár','tél','tavasz',
      'ősz','hó','hideg','meleg','nagyon','kicsit','mindig','soha','néha','talán','biztosan','holnap','tegnap',
      'és','de','vagy','hogy','mert','amikor','ahol','aztán','végül','először','the','and','meeting','today',
      'really','tired','happy','about','something','wonderful','szép','jó','rossz','érdekes','unalmas','fontos'])[1 + floor(random() * 118)::int] as w
    from generate_series(1, n)
  ) t
$$;

create or replace function pg_temp.times(n int, duration_ms int) returns int[] language sql immutable as $$
  select coalesce(array_agg(v order by i, k), '{}') from (
    select i, 0 as k, (i::bigint * duration_ms / greatest(n, 1))::int as v from generate_series(0, n - 1) i
    union all
    select i, 1, ((i::bigint * duration_ms / greatest(n, 1)) + (duration_ms / greatest(n, 1)) * 3 / 4)::int from generate_series(0, n - 1) i
  ) t
$$;

begin;
-- journals
insert into journals (user_id, name, emoji) select id, 'Munka', '💼' from users where username = 'owner';
insert into journals (user_id, name, emoji) select id, 'Álmok', '🌙' from users where username = 'owner';
insert into journals (user_id, name, emoji) select id, 'Utazás', '✈️' from users where username = 'owner';

create temp table plan as
with u as (select id as user_id from users where username = 'owner'),
j as (select array_agg(id order by is_default desc, name) as ids from journals),
days as (select d::date as day from generate_series(date '2024-12-06', date '2026-12-05', interval '1 day') d),
slots as (
  select day, s from days, generate_series(1, 3) s
  where s = 1 or (s = 2 and random() < 0.6) or (s = 3 and random() < 0.45)
)
select gen_random_uuid() as id, u.user_id, day,
  (day + time '06:00' + (random() * interval '17 hours')) at time zone 'Europe/Budapest' as created_at,
  random() as kind, random() as r2, random() as r3,
  j.ids[case when random() < 0.70 then 1 when random() < 0.5 then 2 when random() < 0.66 then 3 else 4 end] as journal_id
from slots, u, j;

-- kind: <0.40 text, <0.85 voice, else photos
insert into entries (id, user_id, journal_id, entry_date, body_md, mood, is_favourite, created_at, updated_at)
select id, user_id, journal_id, day,
  case
    when kind < 0.40 then pg_temp.words(40 + floor(r2 * 360)::int)
    when kind < 0.85 then case when r3 < 0.3 then pg_temp.words(10 + floor(r2 * 40)::int) else '' end
    else pg_temp.words(20 + floor(r2 * 130)::int)
  end,
  case when random() < 0.65 then 1 + floor(random() * 5)::int else null end,
  random() < 0.08,
  created_at, created_at
from plan;

-- recordings: voice entries, plus 30% of photo entries
create temp table rec_plan as
select gen_random_uuid() as id, p.user_id, p.id as entry_id, p.created_at + (n * interval '1 minute') as created_at,
  case when random() < 0.03 then (12 + floor(random() * 9)::int) * 60000
       else (20 + floor(random() * 340)::int) * 1000 end as duration_ms
from plan p, generate_series(0, 1) n
where (p.kind >= 0.40 and p.kind < 0.85 and (n = 0 or p.r3 > 0.9))
   or (p.kind >= 0.85 and p.r3 < 0.3 and n = 0);

insert into recordings (id, user_id, entry_id, file_path, mime_type, size_bytes, duration_ms, language, status, created_at, updated_at)
select id, user_id, entry_id, 'media/' || user_id || '/recordings/' || id || '.webm', 'audio/webm;codecs=opus',
  duration_ms * 16, duration_ms, 'hu', case when random() < 0.01 then 'failed' else 'done' end, created_at, created_at
from rec_plan;

insert into transcripts (user_id, recording_id, model, language, text, word_times, transcribed_at, created_at, updated_at)
select user_id, id, 'whisper-large-v3-turbo-int8', 'hu', t.text,
  pg_temp.times(array_length(regexp_split_to_array(t.text, '\s+'), 1), duration_ms),
  created_at, created_at, created_at
from (select r.*, pg_temp.words(greatest(5, duration_ms / 400)) as text from rec_plan r) t
where exists (select 1 from recordings x where x.id = t.id and x.status = 'done');

-- photos: 1 to 4 per photo entry
insert into photos (user_id, entry_id, width, height, size_bytes, created_at)
select p.user_id, p.id, 2560, 1920, 420000, p.created_at + (n * interval '1 second')
from plan p, generate_series(1, 4) n
where p.kind >= 0.85 and n <= 1 + floor(p.r2 * 4)::int;
commit;

-- the known 15 minute entry: today's first, in the default journal
begin;
insert into entries (id, user_id, journal_id, entry_date, body_md, mood, is_favourite, created_at, updated_at)
select '11111111-1111-4111-8111-111111111111', u.id, j.id, date '2026-12-04', 'Hosszú hangjegyzet a hétről.', 4, true,
  timestamptz '2026-12-04 21:30+01', timestamptz '2026-12-04 21:30+01'
from users u join journals j on j.user_id = u.id and j.is_default where u.username = 'owner';
insert into recordings (id, user_id, entry_id, file_path, mime_type, size_bytes, duration_ms, language, status, created_at, updated_at)
select '22222222-2222-4222-8222-222222222222', id, '11111111-1111-4111-8111-111111111111',
  'media/' || id || '/recordings/22222222-2222-4222-8222-222222222222.webm', 'audio/webm;codecs=opus', 14400000, 900000, 'hu', 'done',
  timestamptz '2026-12-04 21:30+01', timestamptz '2026-12-04 21:30+01'
from users where username = 'owner';
insert into transcripts (user_id, recording_id, model, language, text, word_times)
select u.id, '22222222-2222-4222-8222-222222222222', 'whisper-large-v3-turbo-int8', 'hu', t.text,
  pg_temp.times(array_length(regexp_split_to_array(t.text, '\s+'), 1), 900000)
from users u, (select pg_temp.words(2400) as text) t where u.username = 'owner';
commit;

analyze;
select (select count(*) from entries) entries, (select count(*) from recordings) recordings,
  (select count(*) from transcripts) transcripts, (select count(*) from photos) photos,
  (select count(*) from recordings where duration_ms >= 600000) long_recs,
  (select pg_size_pretty(pg_total_relation_size('transcripts'))) transcripts_size,
  (select pg_size_pretty(pg_total_relation_size('entries'))) entries_size;
