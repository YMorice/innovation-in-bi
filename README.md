# Innovation in BI : cycles de perçage

Stockage des exports de cycles de perçage dans Supabase, dépôt et tableaux de bord
dans une seule page web, et une app de bureau (Electron) : le poste de perçage, où un
modèle demande à l'opérateur de vérifier les trous à risque.

```
site/           → le site publié par Netlify à chaque push (Astro) : landing à la racine, app sous /app/
app/            → l'app (une seule page : index.html), recopiée dans le site au build ;
                  modele.js et poste.js : poste de perçage, chargés par l'app de bureau seulement
desktop/        → l'app de bureau Electron (poste de perçage + toute l'analyse de app/)
supabase/       → base : schema_complet.sql (base neuve) et migrations/ (historique)
scripts/        → outils en ligne de commande (import en masse, données synthétiques)
donnees/        → fichier_ano.xls (export réel anonymisé) et synthetiques/ (600 cycles)
archives/       → ancienne plateforme Next.js (remplacée par app/), plus utilisée
```

## Mettre en ligne

1. **Base** (une fois) : dans l'éditeur SQL d'un projet Supabase vide, lancer
   `supabase/schema_complet.sql`. Sur une base existante, lancer seulement les
   migrations de `supabase/migrations/` pas encore appliquées, dans l'ordre.
2. **Supabase > Authentication** :
   - Sign In / Providers : décocher « Allow new users to sign up » et « Allow anonymous sign-ins » ;
   - URL Configuration : Site URL = l'adresse Netlify du site (ex. `https://percage.netlify.app/`).
     Les liens des e-mails arrivent sur la landing, qui les passe à l'app (`/app/`).
3. **Netlify > Site configuration > Environment variables** : `SUPABASE_URL` et
   `SUPABASE_KEY` (clé publishable ou anon, faite pour être publique : Supabase > Project
   Settings > API Keys). Jamais la clé secrète : le build la refuse.
4. **Lier le site au dépôt GitHub** (une fois) : Netlify > Project configuration > Build &
   deploy > Continuous deployment > Manage repository > Link to a different repository >
   GitHub > `YMorice/innovation-in-bi`, branche `main`. Laisser vides Base directory, Build
   command et Publish directory : le `netlify.toml` racine envoie le build dans `site/`.
5. **Mettre à jour** : `git push` sur `main`, et c'est tout. Netlify lance le build
   (`site/netlify.toml` : `build-config.js` écrit `config.js` avec l'URL et la clé, puis
   Astro construit la landing et y recopie l'app sous `/app/`) et publie `site/dist/`.
   Plus de `netlify deploy` ni de glisser-déposer : le push suivant écraserait ce
   déploiement manuel.

Voir le site en local : `cd site && npm install && npm run build && npm run preview`.

## Donner accès à quelqu'un

Aucune inscription n'est possible : un compte n'existe que si son e-mail est autorisé.

```sql
insert into public.utilisateur_autorise (email) values ('prenom.nom@exemple.fr');
```

Puis Authentication > Users > Add user > **Send invitation**. La personne clique le lien
de l'e-mail, arrive sur la page, choisit son mot de passe. Mot de passe oublié :
**Send password recovery** sur l'utilisateur, même écran.

Retirer quelqu'un : `delete from public.utilisateur_autorise where email = '…';`
(accès coupé immédiatement), puis supprimer l'utilisateur dans Authentication > Users.

## La page (`app/index.html`, en ligne sous `/app/`)

- **Dépôt** (fermé depuis le 7 octobre 2026 : toutes les données sont en base ; pour le
  rouvrir, passer `DEPOT_OUVERT` à `true` dans `app/index.html` puis pousser) : fichiers
  `.xls` ou dossiers entiers. Chaque fichier est découpé dans le
  navigateur, sa copie compressée va dans le bucket privé `exports`, puis la fonction
  `deposer_cycle` l'intègre en base et le note au journal. Un fichier déjà importé est
  reconnu. Déposer le **dossier de l'essai** (« DT00012 - acme foret Ø8.5 ») plutôt que
  ses fichiers : la base lit dans son nom l'essai, le fournisseur, la désignation et le
  diamètre (table `essai`). Un fichier déjà en base, redéposé avec son dossier, est rattaché
  à son essai sans être réimporté. Une valeur mal lue se corrige dans la table `essai`.
  Un `.csv` avec une colonne `source_file` (ex. `verite_terrain.csv`) est joint aux cycles
  des tableaux de bord, sur le poste seulement.
- **Exploration** (onglet d'ouverture) : comprendre les données avant de les analyser.
  Chiffres clés, constats calculés automatiquement (« À retenir »), organisation de la base
  et des fichiers, activité dans le temps, recettes testées, matière traversée, résultats et
  codes d'arrêt, mesures et corrélations, usure du foret, dérives, essais, signature de
  perçage (mesures lues à la demande) et questions à poser à Desoutter. Tout suit les filtres.
  Une **recette** est le contenu exact du programme (vitesse et avance de chaque étape) :
  plusieurs recettes peuvent porter le même Pset et la même version. Codes R1, R2… dans
  l'ordre de première utilisation ; le champ « Recette » sert aussi de filtre partout.
- **Tableau de bord / Cycle / Données** : lus en base (`v_cycle_resume`, mesures à la
  demande), filtres, graphiques configurables, export CSV.

## L'app de bureau (`desktop/`) : poste de perçage

Une app Electron, présentée comme branchée aux perceuses. Elle reprend toute la page
(`app/index.html`) et ajoute deux onglets, **Poste de perçage** (ouvert au démarrage) et
**Modèle**. Les rapports du groupe (`reports/`) montrent qu'un trou raté coûte surtout
quand on le découvre tard : le poste demande une vérification humaine au moment du perçage,
et Desoutter veut un humain dans la boucle.

**Lancer** (Node 22) :

```bash
cd desktop && npm install
npm start              # projet Supabase du .env racine (synthétique)
npm run start:prod     # projet de desktop/../.env.prod : les vraies données
```

`.env.prod` (à la racine, jamais versionné) contient `SUPABASE_URL` et `SUPABASE_KEY` (clé
publishable ou anon) de la prod. L'app refuse une clé secrète, comme le build Netlify, et
ne transmet à la page que l'URL et la clé publique. Elle sert la page en local
(`app://poste`), avec ses bibliothèques (Plotly, supabase-js) : seule la base passe par le
réseau.

**En prod, une fois** : appliquer `supabase/migrations/20261008000000_verdict_trou.sql` dans
l'éditeur SQL. Sans elle, le poste fonctionne, mais les verdicts restent sur l'ordinateur
et repartent quand la table existe.

**Poste de perçage.** Un trou arrive de deux façons :
- **Brancher un dossier…** : le dossier où la perceuse écrit un fichier par cycle (partage
  réseau, ou dossier local pour la démo). Chaque nouveau fichier est lu, tracé et jugé.
  Le nom du dossier d'essai (« DT00012 - acme foret Ø8.5 ») donne l'outil, comme au dépôt.
- **Rejouer un perçage** : un cycle de la base, tracé en accéléré (au hasard, un trou que
  le modèle signale, un trou sans alerte, ou le suivant dans l'ordre).

Les courbes se tracent face à la **référence** : la médiane des trous antérieurs de la même
recette avec le même outil. À la sortie de l'outil, le modèle dit s'il faut vérifier le trou,
et pourquoi (« Couche 3 · couple max +4,1 écarts types »). Si oui, l'opérateur répond par un
des trois boutons, ou par les touches 1, 2 et 3 :
- **Trou conforme** ;
- **Trou non conforme, à reprendre** ;
- **Escalader au contrôle qualité**.

Le verdict part en base (table `verdict_trou`, fonction `enregistrer_verdict`) et sert
d'étiquette pour réentraîner le modèle. Le modèle ne déclare jamais un trou conforme : sans
alerte, la carte dit « contrôle habituel par échantillonnage ».

Une vérification est demandée pour l'une de ces raisons :

| Motif | Quand |
|---|---|
| Premier article | moins de 10 trous antérieurs pour cette recette avec cet outil |
| Cycle interrompu ou refusé | bouton d'arrêt, sécurité, casse, ou « Cycle OK » faux : c'est une règle, pas le modèle |
| Écart extrême | plus de 6 écarts types de dépassement, ou couche trop mince |
| Le modèle juge le trou à risque | score au-dessus du seuil |
| Contrôle par échantillonnage | 2 % des trous sans alerte, tirés au hasard, pour mesurer ce que le modèle laisse passer |

**Modèle** (`app/modele.js`, fonctions pures testées sous Node) :
- **v0, score d'écart** : il fonctionne sans étiquettes. Il retient le plus grand dépassement
  de la référence, en écarts types, et alerte au-delà d'un budget d'alertes (3 % par défaut).
- **v1, régression logistique** : elle apprend des verdicts, ou de la vérité terrain jointe
  pour les données synthétiques (`verite_terrain.csv`, à glisser dans l'app).
- **Évaluation** : chaque essai est laissé de côté à son tour, puis on mesure le rappel, la
  précision et les fausses alertes pour 1 000 trous, avec leurs intervalles de confiance.
- **Seuil** : c'est celui qui coûte le moins, avec les coûts des rapports (contrôle 4 €,
  reprise au poste 167 €, trou découvert en aval 835 €), sous un plafond de fausses alertes.
- **Cibles affichées** : F1 ≥ 0,90 et au plus 5 fausses alertes pour 1 000 trous.
- **Résultat sur le synthétique** : F1 ≈ 0,65 pour les deux modèles, AUC hors pli ≈ 0,90.

« Utiliser au poste » fixe le modèle du poste. Il est gardé sur l'ordinateur, avec son
empreinte, qui est notée sur chaque verdict.

**Simuler une perceuse** pour la démo, dans un second terminal, après avoir branché le
même dossier au poste :

```bash
npm run perceuse -- ~/Desktop/perceuse --essai "DT00012 - acme foret Ø8.5" --intervalle 8 --nombre 10
```

Par défaut, elle rejoue les exports de `donnees/synthetiques/`. Avec
`--source donnees/fichier_ano.xls`, elle rejoue l'export réel anonymisé.

**Tests** :
- `npm test` : le modèle et la lecture d'un export par le worker de la page ;
- `npm run e2e` : l'app complète sur le projet du `.env` (compte de test : connexion, rejeu,
  verdict en base, perceuse branchée, onglet Modèle, aucune violation de CSP). Le test laisse
  1 ou 2 verdicts du compte de test dans `verdict_trou`.

## Scripts

```bash
python scripts/charger_cycles.py donnees/synthetiques/ --parallele 4   # import en masse (clé secrète du .env), sous-dossiers compris
pip install numpy
python scripts/generer_synthetiques.py --cycles 600                     # -> donnees/synthetiques/
```

`charger_cycles.py` lit `SUPABASE_URL` et `SUPABASE_SECRET_KEY` dans `.env` et passe par
HTTPS. Son découpage doit rester identique à celui de la page (`IMPORT` dans le worker).

## Données synthétiques

`generer_synthetiques.py` simule un parc de perçage et écrit des exports au format exact
des vrais : on construit dashboards et modèles dessus, puis on bascule sur les vraies
données sans rien changer.

- 3 boîtiers (un moteur chacun), 6 têtes, `--jours` jours ouvrés en deux équipes.
- 3 programmes : Ti/Al/Ti en 3 étapes (calqué sur l'export réel), CFRP/Al, Al seul.
  Le Pset 0 passe de la version 9 à 10 en cours de période ; un boîtier change de firmware.
- Usure d'outil : couple et poussée croissent avec `Head Local Counter 1` ; l'outil est
  changé en fin de vie ou après une casse.
- Anomalies : `casse_outil` (stop code 4), `bourrage_copeaux`, `epaisseur_hors_tolerance`.
- Signaux calibrés sur `donnees/fichier_ano.xls`. Volume : ~0,5 Mo de base par cycle.

`donnees/synthetiques/verite_terrain.csv` donne pour chaque fichier ce qu'aucun export réel
ne contient (usure `tool_wear`, outil, anomalie injectée, épaisseurs) : c'est la cible des
modèles, jamais une variable d'entrée.

Les cycles synthétiques ont `cycle.is_synthetic = true`. Pour tous les supprimer :
`select public.purge_synthetic();`
