-- Motifs de verdict ajoutés au modèle après la migration verdict_trou :
--   * epaisseur : épaisseur totale percée inhabituelle ;
--   * serie : trou d'une série déjà signalée (pas d'alerte, gardé pour un verdict manuel) ;
--   * usure : foret qui s'use plus de 2 fois plus vite que les forets testés avant lui
--     (alerte à la maintenance, une fois par foret).
-- Sans eux, enregistrer_verdict refusait ces verdicts (contrainte de motif) et la page les
-- notait sur le poste seulement. À appliquer après 20261008000000_verdict_trou.sql.

begin;

alter table public.verdict_trou drop constraint if exists verdict_trou_motif_check;
alter table public.verdict_trou add constraint verdict_trou_motif_check
  check (motif in ('modele', 'hors_domaine', 'epaisseur', 'serie', 'usure', 'reference', 'interrompu', 'audit', 'manuel'));

commit;
