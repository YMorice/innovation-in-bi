-- Verdicts des opérateurs sur les trous (poste de perçage de l'app Electron, desktop/).
--
-- Quand le modèle demande une confirmation humaine, l'opérateur vérifie le trou et répond
-- par un des trois boutons : conforme, non conforme (à reprendre), escalade au contrôle
-- qualité. Chaque réponse est une ligne de verdict_trou ; elle sert d'étiquette pour
-- réentraîner le modèle (humain dans la boucle).
--
--   * Un trou est désigné par son cycle en base, ou, s'il a été lu dans le dossier de la
--     perceuse sans être importé, par l'empreinte de son fichier ou par boîtier + Drilling
--     Cycle ID. enregistrer_verdict retrouve le cycle quand il existe.
--   * On n'efface ni ne modifie : un nouveau verdict sur le même trou s'ajoute, et c'est
--     le dernier qui compte (vue v_verdict_dernier).
--   * L'écriture passe uniquement par la fonction enregistrer_verdict (security definer) :
--     elle vérifie le compte et fixe l'opérateur depuis la session, pour qu'un poste ne
--     puisse pas signer au nom d'un autre.
--   * motif : pourquoi la confirmation a été demandée. modele (probabilité au-dessus du
--     seuil), hors_domaine (écart extrême à la référence), reference (trop peu de trous
--     antérieurs pour juger : premier article), interrompu (cycle arrêté), audit (tirage
--     au hasard parmi les trous sans alerte, pour mesurer ce que le modèle laisse passer),
--     manuel (l'opérateur a demandé lui-même à juger le trou).

create table public.verdict_trou (
  id                 bigint generated always as identity primary key,
  cycle_id           bigint references public.cycle (id) on delete set null,
  box_sn             text,
  drilling_cycle_id  bigint,
  source_file        text,
  source_sha256      text,
  verdict            text not null check (verdict in ('conforme', 'non_conforme', 'escalade')),
  motif              text not null check (motif in ('modele', 'hors_domaine', 'reference', 'interrompu', 'audit', 'manuel')),
  alerte             boolean not null default true,   -- false pour un trou d'audit ou manuel
  score              real,                            -- probabilité ou score d'écart du modèle
  seuil              real,
  modele             text,                            -- version du modèle au moment du verdict
  modele_sha         text,
  raisons            jsonb not null default '[]',     -- explications montrées à l'opérateur
  commentaire        text,
  operateur          uuid not null,
  operateur_email    text,
  cree_le            timestamptz not null default now(),
  check (cycle_id is not null or source_sha256 is not null
         or (box_sn is not null and drilling_cycle_id is not null))
);

create index verdict_trou_cycle_idx on public.verdict_trou (cycle_id, cree_le desc);
create index verdict_trou_sha_idx   on public.verdict_trou (source_sha256);

alter table public.verdict_trou enable row level security;
revoke all on public.verdict_trou from anon, authenticated;
grant select on public.verdict_trou to authenticated;
create policy lecture_verdict_trou on public.verdict_trou for select to authenticated
  using ((select public.est_autorise()));

-- Le dernier verdict de chaque trou.
create view public.v_verdict_dernier with (security_invoker = true) as
select distinct on (coalesce(v.cycle_id::text, v.source_sha256, v.box_sn || '|' || v.drilling_cycle_id))
       v.*
  from public.verdict_trou v
 order by coalesce(v.cycle_id::text, v.source_sha256, v.box_sn || '|' || v.drilling_cycle_id),
          v.cree_le desc, v.id desc;

revoke all on public.v_verdict_dernier from anon, authenticated;
grant select on public.v_verdict_dernier to authenticated;

create or replace function public.enregistrer_verdict(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cycle bigint;
  v_id    bigint;
begin
  if not public.est_autorise() then
    raise exception 'Compte non autorisé' using errcode = 'insufficient_privilege';
  end if;

  -- le cycle en base, s'il existe : par son id, puis par l'empreinte du fichier,
  -- puis par boîtier + Drilling Cycle ID
  select c.id into v_cycle from public.cycle c where c.id = nullif(p->>'cycle_id', '')::bigint;
  if v_cycle is null and nullif(p->>'source_sha256', '') is not null then
    select c.id into v_cycle from public.cycle c where c.source_sha256 = p->>'source_sha256' limit 1;
  end if;
  if v_cycle is null and nullif(p->>'box_sn', '') is not null and nullif(p->>'drilling_cycle_id', '') is not null then
    select c.id into v_cycle
      from public.cycle c join public.control_box b on b.id = c.box_id
     where b.box_sn = p->>'box_sn' and c.drilling_cycle_id = (p->>'drilling_cycle_id')::bigint
     limit 1;
  end if;

  insert into public.verdict_trou
         (cycle_id, box_sn, drilling_cycle_id, source_file, source_sha256, verdict, motif,
          alerte, score, seuil, modele, modele_sha, raisons, commentaire,
          operateur, operateur_email)
  values (v_cycle, nullif(p->>'box_sn', ''), nullif(p->>'drilling_cycle_id', '')::bigint,
          left(nullif(p->>'source_file', ''), 255), nullif(p->>'source_sha256', ''),
          p->>'verdict', coalesce(nullif(p->>'motif', ''), 'manuel'),
          coalesce((p->>'alerte')::boolean, true),
          (p->>'score')::real, (p->>'seuil')::real,
          left(nullif(p->>'modele', ''), 80), left(nullif(p->>'modele_sha', ''), 80),
          coalesce(p->'raisons', '[]'::jsonb), left(nullif(p->>'commentaire', ''), 2000),
          auth.uid(), auth.jwt() ->> 'email')
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'cycle_id', v_cycle);
end $$;

revoke execute on function public.enregistrer_verdict(jsonb) from public, anon;
grant execute on function public.enregistrer_verdict(jsonb) to authenticated, service_role;
