# Innovation in BI : cycles de perçage

Stockage des exports de cycles de perçage dans Supabase, et **Arion** : trois pages plein écran
(web et app de bureau Electron) qui montrent les trous que la perceuse laisse passer mais qui s'écartent
de leur recette, disent où ils s'écartent, et les font vérifier par un humain.

```
site/           → le site publié par Netlify à chaque push (Astro) : landing à la racine, app sous /app/
app/            → l'app (un seul fichier : index.html) et son modèle (modele.js), recopiés dans le site au build
desktop/        → l'app de bureau Electron (les mêmes pages, servies en local) : Arion.app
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

## Les pages (`app/index.html`, en ligne sous `/app/` et dans Arion.app)

L'app est en anglais (depuis le 8 décembre 2026) ; les libellés cités ici sont ceux de l'écran.
Trois pages, chacune tient dans l'écran sans défilement. L'app s'ouvre sur « Live » ;
on passe de l'une à l'autre par les onglets de la barre du haut ou les flèches ← → du clavier.

- **Live** (en direct) : « Drill a suspect hole » ou « Drill a random hole » rejoue les
  mesures d'un trou de la base (× 10). Couple et poussée se tracent face à la **référence** :
  la médiane de jusqu'à 8 trous antérieurs de la même recette avec le même outil. À la sortie
  de l'outil, le modèle dit s'il faut vérifier le trou, et **ce qu'il a vu** : une ligne par
  couche avec son plus grand écart à la référence (« Layer 3 · titanium : max torque +4.1 σ »),
  l'épaisseur percée, et le foret (rang du trou, vitesse d'usure face aux forets d'avant). Ce
  qui l'a fait alerter est en rouge, et la couche en cause est surlignée sur sa courbe. S'il alerte, la qualité répond par un des trois boutons :
  **Conforming hole**, **Non-conforming hole, to rework**, **Send to Maintenance (drill bit or
  drill)**. Le verdict part en base (table `verdict_trou`, fonction `enregistrer_verdict`)
  et sert d'étiquette pour réentraîner le modèle ; si la base n'a pas la table ou refuse le
  verdict, il est gardé sur ce poste (stockage local du navigateur ou de l'app).
- **History** (l'historique) : tous les trous, du plus récent au plus ancien, filtrés en « To check »
  (alertes sans verdict), « Checked » et « All », avec la décision du modèle et le verdict
  de la qualité. Trois boutons par ligne (✓ conforme, ✗ non conforme, ↗ maintenance) donnent
  un verdict sans quitter la liste, sur n'importe quel trou ; un clic ailleurs sur la ligne
  rejoue le trou. À droite, **Continuous improvement** : la fiabilité des alertes (« Alert reliability ») (part des
  alertes vérifiées qui étaient de vrais problèmes, avec son intervalle à 95 %), puis la
  boucle en quatre temps (le modèle alerte, la qualité vérifie, le verdict devient une
  étiquette, le modèle apprend). « The model learns » fait tourner le cycle de vie de
  `modele.js` sur les verdicts : dès 5 défauts confirmés parmi les 300 derniers trous, un
  modèle appris est mis en concurrence avec le score statistique. Le poste garde le score
  statistique : adopter un autre modèle reste une décision des méthodes.
- **Analysis** (l'analyse) : chaque trou laissé passer, placé selon son plus grand écart à la
  référence, avec le seuil d'alerte ; ce qui trahit les trous suspects (couple, poussée,
  épaisseur, durée) ; la liste des trous à faire vérifier. Un clic sur un point ou une ligne
  rejoue le trou dans « Live ».

L'usure des forets n'a pas de page : ce qui coûte, c'est le mauvais trou non repéré, pas le
foret. Elle est un des contrôles de l'analyse de chaque trou (« Drill bit · 21st hole : wears × 2.4
faster »).

### Déroulé de la démo (5 minutes)

1. **Live** (la page d'ouverture) : « Drill a suspect hole ». Les courbes se tracent face à la référence ; à la
   sortie de l'outil, le modèle montre ce qu'il a vu et où le trou s'écarte (la couche en
   rouge, surlignée sur la courbe). Répondre en qualité : « Non-conforming hole, to rework ».
2. **History** : « View history ». Le trou arrive en tête des vérifiés ; à droite, la
   fiabilité des alertes et la boucle se mettent à jour. Vérifier une deuxième alerte depuis la
   liste « To check » (un clic) : les compteurs bougent encore. Message : chaque verdict
   mesure le modèle et l'entraîne, l'humain garde la décision.
3. **Analysis** : tous les trous laissés passer, le seuil, ce qui trahit les suspects.

Sur les vraies données (Arion.app), tant que la table des verdicts n'est pas en base, les
verdicts sont gardés sur le poste : la démo marche de la même façon.

Une **recette** est le contenu exact du programme (vitesse et avance de chaque étape) :
plusieurs recettes peuvent porter le même Pset et la même version. Codes R1, R2… dans l'ordre
de première utilisation.

L'ancienne app (onglets Exploration, Tableau de bord, Cycle, Données, Dépôt et Modèle, dossier
de la perceuse, export CSV, thème sombre) a été retirée le 7 décembre 2026 pour tenir en quelques
pages : elle reste dans l'historique git (commit `e2f3c6f`).

## Le modèle (`app/modele.js`)

Il cherche les trous mal faits que la perceuse laisse passer : « Cycle OK » dit seulement que
le programme a été exécuté (note SETI-TEC « Stop Codes » Rev 4), pas que le trou est bon. Le
modèle ne déclare jamais un trou conforme : seul un humain le fait.

Chaque trou est comparé aux trous **antérieurs** de sa recette avec le même outil (dès 10
trous ; avant, la recette tous outils confondus). Score : le plus grand dépassement de la
référence, en écarts types ; seuil fixé pour alerter sur 3 % des trous jugés.

| Le trou est suspect quand | |
|---|---|
| Le modèle le juge à risque | score au-dessus du seuil (référence du même outil seulement) |
| Écart extrême | plus de 6 écarts types de dépassement, ou couche trop mince |
| Épaisseur percée inhabituelle | épaisseur totale du trou à plus de 1 mm et de 3 écarts types de l'habitude |
| Série | le trou précédent de la même recette s'écartait déjà : l'alerte part au premier trou de la série |

Ne sont pas jugés : les cycles signalés par la perceuse (arrêt ou « Cycle OK » faux,
l'opérateur le sait déjà) et les trous sans référence (moins de 10 trous antérieurs). Sur les
730 vrais cycles (2026-12-07) : 501 trous jugés, 27 alertes (5 %), 17 trous notés en série.
Les 600 trous synthétiques ne servent qu'à vérifier que le code tourne.

**L'usure des forets.** Un foret s'use : sa poussée dans le titane monte trou après trou
(couches de titane : `program_step.matiere`, sinon vitesse sous 1 000 tr/min). Sur les 10 vrais
essais, elle monte dès le premier trou puis plafonne : aucun foret ne montre de phase où
l'usure s'emballe, et la poussée seule ne dit pas quand un foret est fini (elle double entre le
5e et le 31e trou, et les forets percent encore 20 à 100 trous ensuite). Ce qui se mesure vite,
sans attendre la fin de l'essai, c'est la **vitesse d'usure** : la droite de Theil-Sen (robuste
aux trous aberrants) sur les 15 premiers trous du foret, en poussée gagnée tous les 10 trous.
Elle va de +25 % à +250 % selon le foret. Les changements de recette ne cassent pas la courbe
tant que le réglage du titane ne change pas : une courbe = un foret × ce réglage.

| Alerte foret | |
|---|---|
| Foret qui s'use vite | vitesse d'usure plus de 2 fois la médiane des forets mesurés avant lui (3 au moins) : une seule alerte, à la maintenance, sur le premier trou mené à son terme une fois la vitesse connue |

Sur les vrais essais : 3 forets signalés sur 10 (× 6,7, × 2,2 et × 5,2 la vitesse des
précédents) ; les 3 premiers forets mesurés n'ont pas assez de forets avant eux pour être
comparés. Limites : la poussée est un courant (A) du moteur d'avance, pas une force ; un essai
qui commence par des trous de réglage fausse sa vitesse (un des 10 essais : −6 %).

`modele.js` contient aussi le ML pour la suite (Isolation Forest, régression logistique
apprise sur les verdicts, réentraînement champion / challenger tous les 50 trous, dérive),
testé mais sans écran : la page n'utilise que le score statistique.

## L'app de bureau (`desktop/`) : Arion.app

La même page, servie en local par Electron (`app://poste`) avec ses bibliothèques (Plotly,
supabase-js) : seule la base passe par le réseau.

**Lancer** (Node 22) :

```bash
cd desktop && npm install
npm start              # projet Supabase du .env racine (synthétique)
npm run start:prod     # projet de desktop/../.env.prod : les vraies données
```

`.env.prod` (à la racine, jamais versionné) contient `SUPABASE_URL` et `SUPABASE_KEY` (clé
publishable ou anon) de la prod. L'app refuse une clé secrète, comme le build Netlify, et
ne transmet à la page que l'URL et la clé publique.

**L'app à double-cliquer** (`Arion.app`, vraies données) : après avoir créé `.env.prod`,

```bash
cd desktop && npm run empaqueter -- --installer
```

fabrique `desktop/dist/Arion-darwin-arm64/Arion.app` et la copie dans `/Applications`
(Launchpad, Spotlight, Dock). Ouvrir celle d'Applications. L'URL et la clé publique sont
figées dans l'app : la refaire après un changement de projet ou de code. `--env ../.env` en
fait une sur la base de test. Signature ad hoc : sur un autre Mac, ouvrir la première fois
par clic droit > Ouvrir.

**En prod, une fois** : appliquer `supabase/migrations/20261008000000_verdict_trou.sql` dans
l'éditeur SQL. Sans elle, la page fonctionne, mais les verdicts ne sont pas gardés.

**Tests** :
- `npm test` : le modèle, sur des trous fabriqués, les exports synthétiques et l'export réel
  (lus par `test/lire-export.js`) ;
- `npm run e2e` : la page dans l'app sur le projet du `.env` (compte de test : connexion,
  chiffres, analyse, trou suspect percé, verdict en base, rejeu depuis la liste, aucune
  violation de CSP). Le test laisse 1 verdict du compte de test dans `verdict_trou`.

## Scripts

```bash
python scripts/charger_cycles.py donnees/synthetiques/ --parallele 4   # import en masse (clé secrète du .env), sous-dossiers compris
pip install numpy
python scripts/generer_synthetiques.py --cycles 600                     # -> donnees/synthetiques/
```

`charger_cycles.py` lit `SUPABASE_URL` et `SUPABASE_SECRET_KEY` dans `.env` et passe par
HTTPS. C'est le seul chemin d'import : la page n'a plus de dépôt.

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
