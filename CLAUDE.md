# Innovation in BI

Dossier de travail « Innovation in BI » de Yann. Dépôt git privé :
https://github.com/YMorice/innovation-in-bi (branche `main`, identité locale YMorice).
Le `.gitignore` est une liste blanche : seuls les dossiers qu'il nomme entrent dans le dépôt,
le dossier interdit n'est jamais parcouru. Pour ajouter des fichiers, nommer les chemins
(`git add app supabase …`), jamais `git add -A` ni `git add --force` sur un chemin ignoré.

## Contenu

Mode d'emploi pour Yann : `README.md`.

- `site/` : **le site déployé sur Netlify** (site `desoutter`), projet Astro. La landing
  (`src/pages/index.astro`, vide pour l'instant : un bouton « Sign in ») est à la racine ;
  l'app est servie sous `/app/`, recopiée telle quelle depuis `app/` à la fin du build
  (`astro.config.mjs` : `index.html`, `modele.js`, `arion/` et `config.js`). La landing renvoie vers `/app/` les liens des e-mails
  Supabase (fragment `access_token` / `error_description`), qui mènent à la Site URL (racine).
  Build Netlify (`site/netlify.toml`) : `node ../app/build-config.js && npm run build`, publie
  `site/dist/`. En local : `cd site && npm install && npm run build && npm run preview`.
  Son `ignore` lance le build seulement si `site/`, `app/` ou le `netlify.toml` racine ont
  changé : sans lui, Netlify annule tout commit qui ne touche pas `site/` (dossier de base).
  Il construit aussi quand Netlify n'a plus de cache (il compare alors le commit à lui-même :
  build annulé le 2026-12-08). Un nouveau dossier dont dépend le site doit y être ajouté.
- `app/index.html` : **l'app unique, en trois pages plein écran sans défilement** (servie
  sous `/app/`, voir `site/`, et par l'app de bureau). Réécrite le 2026-12-07 pour la
  présentation du projet de groupe : elle ne montre que le problème, sans rien qui disperse
  l'audience. C'est une app qui sert, pas une présentation : plus de page « Le problème »
  (trois chiffres, retirée le 2026-12-08 à la demande de Yann), l'app s'ouvre sur « En direct ».
  Chaque page tient dans la fenêtre jusqu'à 1024 × 700 (taille minimale de la fenêtre Electron, vérifiée par l'e2e) : graphiques qui remplissent leur cadre, seules
  les listes défilent dans leur tuile. Onglets de la barre ou flèches ← →. L'ancienne app (7 onglets,
  Exploration, tableaux de bord, dépôt, export CSV, thème sombre, onglet Modèle, dossier de la
  perceuse) est dans l'historique git (commit `e2f3c6f`) et, en local, dans
  `sauvegarde-avant-one-pager/` (ignoré) : ne pas la réintroduire sans demande de Yann.
  **L'app est en anglais** (traduite le 2026-12-08 à la demande de Yann : page, messages de
  `modele.js`, landing, titre de la fenêtre ; commentaires du code et valeurs en base restent
  en français). Vocabulaire : hole, recipe, layer, drill bit, drill (la perceuse), Quality /
  Maintenance (les équipes), routing (la gamme), torque / thrust, drilled thickness ; nombres
  `en-US`, dates `en-GB` (« 08 Mar, 15:32 »), Plotly sans locale. Les matériaux (`titane`,
  `composite` en base) s'affichent via `MATIERE` de la page. Les regex de la page (`cause`,
  `raisonPrincipale`) et de `decider` lisent les raisons anglaises de `modele.js` : les garder
  en phase. Les noms français ci-dessous sont ceux du code et des ids.
  Trois pages (Live, History, Analysis) : **En direct** (un trou rejoué × 10 depuis la base,
  couple et poussée face à la médiane de jusqu'à 8 trous antérieurs de même recette et même
  outil, puis la décision du modèle avec « Ce que le modèle a vu » (`diagnostic` de
  `modele.js` : une ligne par couche avec son plus grand écart, l'épaisseur percée, le foret
  du trou et sa vitesse d'usure ; en rouge ce qui alerte, et la couche en cause surlignée
  sur sa courbe) et, s'il alerte, les 3 boutons de verdict → RPC
  `enregistrer_verdict`, puis « Voir l'historique ») ; **L'historique** (demandé par Yann le
  2026-12-07 : tous les trous, filtres À vérifier / Vérifiés / Tous, verdict en un clic sur
  n'importe quel trou ; panneau « L'amélioration continue » : fiabilité des alertes avec
  intervalle de Wilson, boucle en 3 temps (Arion alerte, la Qualité tranche, « The model
  learns ») ; le 3e = `cycleDeVie` sur les verdicts, montré en clair (réécrit le 2026-12-08,
  Yann le trouvait illisible) : tant qu'il manque des problèmes confirmés, combien il en
  manque ; ensuite un tableau des modèles rejoués sur les trous récents (problèmes vus,
  fausses alertes). Affiché seulement : le poste garde le score statistique, changer de
  modèle reste une décision des Méthodes. Verdicts lus dans
  `v_verdict_dernier` ; si la base n'a pas la table ou refuse le verdict (motif hors de la
  contrainte), il est gardé sur le poste (`localStorage`, clé `arion.verdicts.<url>`) ;
  **L'analyse** (nuage des trous laissés passer selon leur
  écart à la référence avec le seuil, « ce qui les trahit », liste des suspects ; un clic
  rejoue le trou dans « En direct »). Plus de page « Les forets » (retirée le 2026-12-08 à la
  demande de Yann : le message de l'app est « ce qui coûte, c'est le mauvais trou non repéré,
  pas le foret », une page sur le foret le diluait) : l'usure du foret n'est plus qu'un des
  contrôles de l'analyse d'un trou. Connexion Supabase Auth (connexion seule, pas d'inscription ; compte dans
  `utilisateur_autorise` ; liens d'invitation/réinitialisation → écran « Choose your
  password »). Données : `v_cycle_resume` (`resume()` donne les champs du modèle,
  `e{n}_couple_moy_a`…), mesures (`cycle_sample`) à la demande. Regroupement central : la
  **recette** (`lireRecettes` : `cycle.program_id` + `program_step`, codes R1… par première
  utilisation), car les vraies données ont une douzaine de réglages sous le même « Pset 0
  v9 ». Modèle : `preparer`, `modeleEcart` (score statistique, 3 % d'alertes) et `decider`
  sans tirage d'audit ; « suspect » = motif `modele`, `hors_domaine`, `epaisseur` ou `serie`,
  « Percer un trou suspect » ne tire que des alertes (premier trou d'une série). Projet
  visé : `config.js`, généré au build Netlify (`site/netlify.toml` → `build-config.js`) depuis
  les variables `SUPABASE_URL` / `SUPABASE_KEY` du site ; le build refuse une clé secrète.
  Apparence : design system **Arion** (artifact « Design System »,
  https://claude.ai/artifact/2ZjW1vDtV25WkCECW6GnE5), posé dans `app/arion/` :
  `tokens.css` (généré depuis son `tokens.json`), `bundle.css` et `bundle.js` (`window.Arion` :
  icônes, marque, `Arion.plotly.layout()`), polices dans `fonts/`. Ces fichiers se remplacent
  par ceux de l'artifact, sans retouche à la main ; l'app n'utilise que des `var(--…)` et ses
  propres classes par-dessus. Thème clair seulement. Par-dessus, le langage de la landing
  Arion (artifact « Arion », https://claude.ai/artifact/Ko5cq8BXxne8oJicdqcgCh, mêmes jetons ;
  repris le 2026-12-08, dans le `<style>` de `index.html`) : onglets en puces mono numérotées
  (01…04), feuille de plan technique (deux filets verticaux, ligne de cotes à croix « + » en
  tête de page), titres condensés à seconde moitié grise, tuiles à angles droits et filet noir
  en tête, numérotées 01.1, 01.2… (`--num` de la page), en-têtes de tableau en mono.
  Libellés : « within parameters » / « out of parameters » à l'écran pour `cycle_ok` OK / NOK
  (la base garde OK / NOK ; « Paramètres respectés » / « Hors paramètres », mots de Desoutter
  à la démo du 13/11) ; jamais « Conforming » ni « Anomaly » pour un cycle : le boîtier juge
  l'exécution de son programme, pas le trou. « Conforming » est réservé au verdict humain sur
  le trou (poste).
  Plus de dépôt par la page : les exports entrent en base par `scripts/charger_cycles.py`.
  Déploiement : **par Git uniquement**, chaque push sur `main` republie le site. Le
  `netlify.toml` racine fixe `base = "site"` (sans lui, Netlify publierait la racine du
  dépôt). Ne plus lancer `netlify deploy` ni glisser-déposer : le push suivant l'écraserait.
- `desktop/` : **l'app de bureau Electron** (`npm start` : projet du `.env` ; `npm run
  start:prod` : `../.env.prod`, non versionné). `main.js` sert `app/` sous `app://poste`
  (contexte sécurisé, CSP stricte : scripts `self` + empreintes des scripts en ligne),
  remplace les 2 adresses CDN de `index.html` par les copies de `node_modules` (Plotly en
  version « strict », sans `eval`), sert `modele.js` et `arion/`, et sert `config.js` en
  mémoire via `resoudreConfig()` de `app/build-config.js` (même refus des clés secrètes que
  Netlify). Plus de preload ni de dossier de perceuse surveillé (retirés avec la refonte de décembre 2026).
  Tests : `npm test` (modèle ; `test/lire-export.js`, l'ancien lecteur d'export de la page,
  lit les exports synthétiques et l'export réel), `npm run e2e` (Playwright : parcours de la
  page sur le projet du `.env`, compte de test).
  Si `index.html` change d'adresse CDN, mettre à jour `CDN` dans `main.js` (le démarrage échoue sinon).
  **Arion.app** (ce que Yann ouvre, toujours sur les vraies données) : `npm run empaqueter --
  --installer` (`empaqueter.js`, `@electron/packager`) → `desktop/dist/` (ignoré) et
  `/Applications/Arion.app`. L'app embarque la page (`Resources/page`) et l'URL + clé publique
  de `../.env.prod` (`Resources/config.json`) : la refaire après tout changement de `app/` ou
  de `desktop/`. Nom « Arion » : données locales à part de `npm start`. Le User-Agent est
  forcé en ASCII (`main.js`) : le « · » du nom faisait échouer `protocol.handle`.
  Écran de connexion : « Working with SETI-TEC » (« En lien avec SETI-TEC »), jamais Audencia
  ni « Desoutter Tools ».
- `app/modele.js` (UMD, fonctions pures, testé sous Node) : chargé par la page (web et
  bureau), recopié par le build du site. Humain dans la boucle,
  exigé par Desoutter : le modèle dit s'il faut vérifier un trou, la qualité ou la maintenance
  (pas l'opérateur, qu'on ne dérange pas) répond par 3 boutons, et le verdict part en base par la RPC `enregistrer_verdict`. Référence causale :
  trous antérieurs, même recette, même outil (essai, sinon tête), à défaut la recette tous
  outils confondus. Le poste ne vise que les trous que la perceuse laisse passer : « Cycle
  OK » = programme exécuté, pas trou bon. Un cycle signalé par la perceuse (arrêt, Cycle OK
  faux) ou un trou sans référence est noté sans alerte. Épaisseur jugée sur le total du trou
  (la limite entre couches bouge sur les vraies données) ; une série de trous qui s'écartent
  à la suite n'alerte qu'au premier (motif `serie`). Usure des forets (`usureForets`, motif
  `usure`, alerte à la maintenance une fois par foret) : sur les 10 vrais essais, la poussée
  dans le titane monte dès le premier trou puis plafonne, sans phase où l'usure s'emballe ni
  seuil de fin de vie lisible ; on compare donc la vitesse d'usure (droite de Theil-Sen sur 15
  trous) à la médiane des forets mesurés avant (alerte au-delà de × 2, 3 forets au moins) :
  3 forets signalés sur 10. La page ne décide qu'avec le score
  statistique ; le ML (`cycleDeVie`, Isolation Forest, régression, `derive`) reste dans
  `modele.js` et ses tests, sauf `cycleDeVie` dont l'historique affiche le duel sur les
  verdicts (sans changer de modèle). Codes d'arrêt : note SETI-TEC Rev 4
  (`BITS` de `modele.js`). Ne jamais afficher « validé automatiquement » (« automatically validated »).
  Les rapports et notes du groupe (`reports/`, `research_notes/`, hors dépôt) donnent les
  coûts (`COUTS` de `modele.js`).
- `supabase/migrations/` : schéma (tables en `public`), `import_cycle`, accès sur invitation,
  vue de résumé, `deposer_cycle`, essais, verdicts du poste (`verdict_trou`,
  `v_verdict_dernier`, `enregistrer_verdict`), matériau des couches (`matiere_couche` :
  `program_step.matiere` calculée depuis la vitesse, titane sous 1 000 tr/min, composite
  au-dessus, car la colonne `material` de la perceuse vaut 0 ; `v_cycle_resume.empilage`),
  motifs de verdict ajoutés après `verdict_trou` (`verdict_motifs` : `epaisseur`, `serie`,
  `usure` ; sans elle, `enregistrer_verdict` refuse ces verdicts).
  L'essai (code DT, fournisseur, désignation,
  diamètre) est lu par `essai_lire_chemin` dans le nom du dossier déposé
  (« DT00012 - acme foret Ø8.5 ») : la page et le script envoient `source_path` dans
  le document ; le contenu des exports n'en dit rien. Exemple fictif : les vrais noms
  d'essais viennent du dossier interdit, ne pas les écrire dans le dépôt. Migrations
  appliquées à la main dans l'éditeur SQL : le réseau de Yann bloque le port 5432, tout
  passe par HTTPS.
- `supabase/schema_complet.sql` : toutes les migrations fusionnées, pour une base neuve
  (celle des vraies données, que Claude lit seulement, voir `supabase-prod`). Toute nouvelle
  migration doit aussi y être reportée.
- MCP Supabase : serveur `supabase` (outils `mcp__supabase__*`) en config locale de ce dossier
  (`~/.claude.json`, pas dans le dépôt ; `claude mcp get supabase`), limité par le
  `project_ref` de son URL au projet **synthétique** (celui du `.env`), via HTTPS. La base des
  vraies données est sur le même compte Supabase : ne jamais retirer ni changer ce `project_ref`.
  Serveur `supabase-prod` (ajouté le 2026-12-05, accord de Yann) : même config locale, limité au
  projet des **vraies données** (celui de `../.env.prod`) et en **lecture seule**
  (`read_only=true` dans son URL). Lecture et analyse seulement : jamais de migration ni
  d'écriture par ce serveur, ne jamais retirer `read_only=true`. Les migrations de la prod
  s'appliquent par Yann dans l'éditeur SQL, ou par Claude **seulement quand Yann le demande
  explicitement**, par l'API Supabase (`/database/query`) avec le token de `supabase-prod`,
  puis vérifiées en lecture (`matiere_couche`, le 2026-12-07).
  **Dans ce dossier, n'utiliser que ces deux-là** : le connecteur claude.ai « Supabase »
  (`mcp__claude_ai_Supabase__*`, parfois listé sous un identifiant `mcp__<uuid>__…`) est
  branché sur un autre compte (projet « Backend ») sans rapport avec ce dossier.
- **Aucun projet Supabase en clair dans le dépôt** : ni URL, ni identifiant (`project_ref`), ni
  clé, dans aucun fichier versionné (code, doc, CLAUDE.md). Claude développe et teste sur le
  projet synthétique (`.env`, MCP `supabase`) ; il lit la prod par `supabase-prod` ; le site Netlify lit les vraies données via ses propres
  variables d'environnement. Ne jamais écrire `SUPABASE_URL` ni une clé dans `netlify.toml`
  (`[build.environment]` écraserait les variables du site).
- `scripts/charger_cycles.py` : import en masse en ligne de commande (HTTPS, clé secrète).
  Seul chemin d'import depuis la refonte en pages plein écran (l'ancien dépôt web, `IMPORT`, est dans
  l'historique git).
- `scripts/generer_synthetiques.py` : générateur d'exports synthétiques (→ `donnees/synthetiques/`,
  avec `verite_terrain.csv` pour le ML).
- `donnees/fichier_ano.xls` : export réel anonymisé (texte tabulé, virgule décimale).
- `archives/plateforme/` : ancienne app Next.js (Vercel), remplacée par `app/`. Ne plus modifier.
- `04 Qualification Outils Coupants/` : **INTERDIT, voir ci-dessous.**

## Dossier interdit : `04 Qualification Outils Coupants/`

**Claude n'a aucun droit sur ce dossier.** Décision explicite de Yann.

Il contient des données confidentielles de qualification d'outils coupants
(essais fournisseurs). Sont interdits, sans exception :

- lire, ouvrir, lister ou rechercher dans ce dossier ou ses sous-dossiers ;
- créer, modifier, renommer, déplacer, copier, archiver ou supprimer quoi que ce soit dedans ;
- en extraire ou en résumer le contenu, ou l'envoyer vers un service externe (MCP, web, artifact…) ;
- le parcourir indirectement : `find`, `grep -r`, `rg`, `ls -R`, `tree`, `du`, `tar`, `zip`,
  Glob/Grep lancés depuis la racine du projet, globs du type `04*`, liens symboliques, sous-agents.

Si une tâche semble exiger ce dossier : **s'arrêter et demander à Yann** de
fournir lui-même l'information. Ne jamais chercher à contourner le blocage.

### Application technique

Le blocage est appliqué par le harness, pas seulement par cette consigne :

- `.claude/hooks/bloquer-dossier-interdit.py` : hook `PreToolUse` sur tous les outils.
  Il refuse (code 2, message explicatif) tout appel qui mentionne le dossier,
  vise un chemin dedans, ou lance une recherche récursive depuis la racine.
- `.claude/settings.json` : règles `permissions.deny` en complément, et
  interdiction pour Claude de modifier `.claude/` (hook et réglages).

Conséquence pratique : pour chercher des fichiers, toujours donner un chemin
précis (un fichier ou un sous-dossier autre que le dossier interdit), jamais la racine.
