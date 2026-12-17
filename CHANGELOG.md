# Changelog

Toutes les versions notables de driven. Format [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/),
versionnage [SemVer](https://semver.org/lang/fr/). Pré-1.0 : le mineur peut casser
l'interface d'installation, le patch jamais.

## Non publié

### Ajouté
- `dm-run-story.sh <story>` : tous les tickets d'une US par `dm-run`, les tickets indépendants en parallèle
  (`DM_RUN_PARALLEL`, 2 par défaut), par vagues selon les `depends on:` du plan ; un ticket en échec saute ses
  dépendants, pas les autres ; `next` local avancé sur `origin/next` entre les vagues.
- `dm-run` plus rapide et plus lisible après le pilote s13c : chaque étape affiche son début et sa fin ;
  `/dm-ship` tourne sur `sonnet` (`DM_RUN_SHIP_MODEL`) ; reviewer et evaluator lancés en parallèle ; la suite
  `full` tourne au premier plan, sans `sleep` fixe. Plafond par défaut 15 $ (estimation, rien n'est facturé sur
  un abonnement), aucune session lancée sous `DM_RUN_MIN_STEP_USD` (1 $) ; fiche produit absente → arrêt avant
  toute session.
- Mutants d'autorisation : le skill `authz-matrix` décrit quatre familles de fautes à planter dans la règle
  (tout autoriser, tout refuser, condition inversée, contrôle de propriété retiré). Le reviewer les joue une à
  une, compte les cas rouges et restaure l'arbre ; une famille non détectée est `critical`. En CI, les
  mutateurs Stryker ou mutmut correspondants restent actifs sur les fichiers de la règle (check `mutation`).
- Matrice des droits : gabarit `authz-cases.json` (base, profils, cas : `profil`, `table`, `droits` CRUD,
  `attendu`, `ligne`, `colonne`, `apres.valeurs`, repris des `cas_droits.json` des projets Grist) et skill
  `authz-matrix` (un test paramétré joue chaque cas contre la vraie règle ; un refus vérifie que rien n'a été
  écrit ni lu). `/dm-plan` l'exige en oracle pour toute story d'autorisation ; `quality-bar` classe son
  absence en `critical`.
- Agent évaluateur : `src/agents/evaluator.md` (outils Read, Grep, Glob, Bash ; ni Write ni Edit) lance
  l'application sur `dm-port.sh`, joue tout l'oracle et, pour une story avec de l'UI, un scénario Playwright
  par critère, puis arrête ce qu'il a lancé. Il ne reçoit ni le diff ni les comptes rendus. `/dm-review`
  l'appelle après le reviewer ; `Evaluator verdict: fail` force `Ship allowed: no` et compte comme un round
  de la boucle bornée.
- Identité du runner (s13b) : `dm-run.sh` tourne sur le poste du mainteneur avec sa CLI `claude` connectée,
  ne manipule aucun identifiant et refuse de tourner en CI (`CI`, `GITHUB_ACTIONS`).
- Exécution sans surveillance, première tranche (s13a) : `dm-run.sh <story>/<ticket>` enchaîne `/dm-execute`,
  `/dm-review` (correction bornée par `rounds-ok`) et `/dm-ship` en sessions `claude -p` non interactives,
  `--permission-mode dontAsk`, plafond en dollars par ticket (`DM_RUN_BUDGET_USD`), journaux hors du dépôt
  reliés au commit par une note git locale, rapport final. Aucune fusion. s13 découpée en s13a, s13b
  (identité du runner) et s13c (mesure sur un lot réel).
- Vérification de l'oracle : `dm-oracle.sh verify [--index] [<story>…]` recalcule l'empreinte et nomme
  les fichiers changés depuis le scellement. Le hook pre-commit refuse un oracle indexé qui ne
  correspond plus, la CI vérifie tous les plans scellés (script de la branche de base). Hors branche de
  cadrage (ticket, Quick Fix), l'en-tête d'un plan scellé ne peut ni changer, ni bouger, ni disparaître.
  La branche de cadrage peut porter les fichiers d'oracle de son plan (ce sont des tests). Seul chemin
  pour changer un oracle : repasser le plan en `validated: no` sur la branche de cadrage, puis le revalider.
- Analyse de sécurité en CI : le job `tests` lance Semgrep 1.189.0 (image épinglée par empreinte)
  avec les règles driven `.dm/lib/dm-semgrep.yml` (HTML injecté, `eval`, SQL ou shell construits
  depuis une valeur, JS/TS et Python), sur ce que la PR ajoute seulement, puis l'audit des
  dépendances d'exécution (`AUDIT_LEVEL`, `high` par défaut). `quality-bar` fait lire ces rapports au
  reviewer et classe un constat bloquant en `critical`. `/dm-architect` note les commandes locales.
- Garde des dépendances : `.dm/lib/dm-deps.sh` compare les manifestes (`package.json`,
  `pyproject.toml`, `requirements*.txt`) à la base et interroge npm ou PyPI pour chaque dépendance
  ajoutée. Paquet inexistant ou publié il y a moins de `DEPS_MIN_AGE_DAYS` jours (7) : refus ;
  sans dépôt source : avertissement. Lancé par la CI (job `gate`) et par l'implementer avant le
  commit (`--staged`). Le plan nomme et justifie chaque nouvelle dépendance (`quality-bar` : dérive `major`).
- Mutation sur le diff : sur les PR de ticket, le job `tests` lance la ligne `mutation` du tableau
  `## Checks` d'`AGENTS.md` (lue sur la branche de base) sur les seuls fichiers source modifiés
  (`$DM_MUTATE_FILES`) et échoue sous `MUTATION_MIN_SCORE` (60), en listant les survivants
  (`.dm/lib/dm-mutation.sh`). `none` si la pile n'a pas d'outil. `tdd-skill` et `quality-bar` gardent la
  neutralisation manuelle ; un mutant survivant sur une règle métier est `major`.
- Boucle de correction bornée : au plus 5 tours de revue refusés par ticket (`MAX_FIX_ROUNDS`
  dans `dm-gate.sh`, porte `dm-gate.sh rounds-ok <story>/<ticket>`). Au 5e, le reviewer écrit un
  « Stop diagnosis » et `/dm-execute` s'arrête sans relancer l'implementer ni toucher au board ;
  le mainteneur relance en ajoutant la ligne `Arbitration: retry` au fichier de revue.
  `/dm-orchestrator` garde sa limite de 2 par conduite, sous ce plafond.
- Règles de refus posées par `install.sh --permissions` (`src/permissions-deny.txt` →
  `permissions.deny`, retirées par `uninstall`) : lecture de `.env` et `.env.*`, Trousseau
  (`security find-*-password`, `dump-keychain`), `git commit/push --no-verify`, `core.hooksPath`,
  `git push --force` (`--force-with-lease` reste permis), écriture dans `.dm/lib/` et `.dm-hooks/`.
  Elles visent la forme usuelle d'une commande, pas un contournement délibéré (voir `DOC.md`).
- Oracle scellé : section `## Oracle` du gabarit de plan (tests d'acceptation, ligne `Written by:`) et
  `.dm/lib/dm-oracle.sh seal <story>`, appelé par `/dm-plan` à la validation, qui écrit
  `oracle: sha256:<clé>` dans l'en-tête du plan. `dm-gate.sh plan-validated` refuse un plan validé qui
  déclare un oracle sans le sceller ; un plan sans section `## Oracle` reste accepté. La vérification
  au commit viendra avec s06.
- Porte serveur : `/dm-init` pose `.github/workflows/dm-gate.yml`, rallume Actions et rend le job
  `gate` obligatoire sur `main` et `next` (`enforce_admins` sur les deux). `gate` rejoue
  `dm-gate.sh pre-push` sur les refs de la PR avec les scripts de la branche de base, et gitleaks sur
  les seuls commits de la PR ; `tests` lance la commande `full` d'AGENTS.md, sauté pour une PR de docs.
  Budget de minutes : `pull_request` seulement, une exécution par PR à la fois, deux jobs, délais courts.
- Fermeture des Issues : `/dm-ship` ferme l'Issue du ticket après la fusion prouvée (son
  statut reste `test`), `/dm-release` ferme l'US livrée (`dm-board.sh issue-close`). La
  colonne « Sub-issues progress » du board, qui compte les sous-issues fermées, suit enfin la
  livraison : elle restait à 0 % puisque driven ne fermait rien.
- `/dm-init` supprime le workflow GitHub « Item closed » du board : il passe en `shipped`
  toute issue fermée (vérifié sur un board réel), ce qui aurait fait passer en production un
  ticket seulement fusionné dans `next`. Projets existants : le supprimer à la main dans les
  Workflows du Project quand le board utilise le champ `Status` natif.
- `.dm/lib/dm-witness.sh <nom> -- <commande>` : saute un contrôle déjà passé par ce contenu
  exact (fichiers suivis et non ignorés ; `docs/reviews` et `docs/plans` exclus). La revue
  et `/dm-ship` ne relancent plus la suite complète quand le code n'a pas bougé.
- Section `## Checks` dans `AGENTS.md` (remplie par `/dm-architect`) : `focused` pendant une
  tâche, `fast` et `full` avant le commit du ticket, `ci` jamais lancé par un agent.
- `.dm/lib/dm-quota.sh` : quota GitHub restant (GraphQL et REST), sans en consommer. Le quota
  est par compte : toutes les sessions et apps qui utilisent `gh` y puisent.
- `dm-board.sh status-all` : le statut de toutes les issues driven en une lecture.
- `tests/references.test.mjs` : échoue si la prose cite un template, un script `.dm/lib`,
  une commande `/dm-*`, un agent ou un skill qui n'existe pas.
- Ligne `isolation` dans `## Checks` (remplie par `/dm-architect`) : base, schéma, index
  Redis ou préfixe de file propres à chaque worktree de ticket, nommés d'après `dm-port.sh`.
  `worktree-manager` l'applique à la création, `/dm-ship` lance le teardown au nettoyage.
  Deux tickets en parallèle ne verrouillent ni ne vident plus la même base de test.

### Modifié
- Correction après revue : seuls les défauts critiques et majeurs sont corrigés ; le tour suivant juge la correction et ce qu’elle change, pas tout le ticket à nouveau.
- Plans : des tickets de 1 à 2 jours, regroupés par surface, plutôt qu’un ticket par écran (chaque ticket paie sessions, worktree, suite complète et revue).
- TDD : la neutralisation des règles se fait une fois en fin de ticket, plus après chaque tâche (la revue et la CI mutent déjà).
- `dm-run` dit « shipped and merged » quand la livraison a fusionné la PR.
- Le verdict de revue est lié au contenu livré : `/dm-review` écrit `Tree reviewed: <clé>`
  (`dm-witness.sh --tree HEAD`, même filtre que le témoin) et `dm-gate.sh ship-allowed`,
  le hook `pre-push` et l'étape 0 de `/dm-ship` refusent un `Ship allowed: yes` posé sur un
  autre contenu. Un commit ajouté après une revue verte exige une nouvelle revue ; committer
  la revue ou cocher le plan ne l'invalide pas ; un rebase sur `next` par `/dm-ship` renvoie
  vers `/dm-review`.
- L'US suit ses tickets : chaque `status-set` sur un ticket recalcule son US, dans la même
  lecture du board. Avant, seul `/dm-ship` le faisait, et l'US restait en `backlog` pendant
  que ses tickets avançaient. Un ticket `ready` compte désormais : l'US passe `in progress`.
  `/dm-status` signale une US décalée (ticket déplacé à la main sur GitHub) et donne la
  commande `parent-sync`. `/dm-release` ne pose plus l'US à la main : elle passe `shipped`
  avec son dernier ticket.
- `/dm-init` utilise le champ `Status` natif du Project : ses options (Todo, In Progress,
  Done) sont remplacées par `backlog | ready | in progress | test | shipped`. Il ne crée plus
  de champ « DM Status ». Les projets existants qui en ont un continuent de fonctionner :
  `dm-board.sh` lit le champ indiqué par `status_field_id`.
- `AGENTS.md` réduit à ce qui sert à chaque session (139 → 68 lignes, ~1 700 → ~600 mots) :
  règle absolue, Quick Fix, branches et dossiers, ids, stratégie de ship, conventions,
  Checks. Le reste vit dans la commande ou l'agent qui l'applique (ports et design system
  dans `implementer`, isolation dans `worktree-manager`, jours restants dans `/dm-status`,
  ADR immuables dans `/dm-architect`, commit des docs de story dans `/dm-docs`). Un test
  plafonne sa taille. Les projets déjà installés gardent leur `AGENTS.md` (jamais réécrit).
- `dm-witness.sh` nomme les fichiers que la commande a modifiés quand il n'enregistre pas
  le passage (`coverage/`, `test-results/`…). Sans ce tampon, la revue et `/dm-ship`
  relançaient la suite complète. L'implementer les ajoute au `.gitignore`, le reviewer en
  fait un constat mineur.
- Revue en rounds : chaque `/dm-review` ajoute un `## Round <n>` à
  `docs/reviews/<story>/<ticket>.md` sans réécrire les précédents ; le round suivant vérifie
  que chaque constat critique ou majeur est corrigé. `dm-gate.sh`, `/dm-ship`, `/dm-execute`
  et `/dm-status` lisent le **dernier** verdict.
- Descriptions des commandes, skills et agents : « Use when… / Not for… », pour que Codex
  déclenche le bon skill et renvoie vers la commande voisine.
- `dm-board.sh` lit la liste des issues une seule fois par appel (`parent-sync` en faisait
  2 à 3). `/dm-status`, `/dm-release` et `/dm-orchestrator` lisent le board une fois avec
  `status-all` au lieu d'un `status-get` par story ou ticket.
- `tdd-skill` : tests ciblés à chaque tâche et pour les mutations ; suite complète une seule
  fois, avant le commit du ticket. `quality-bar` : mutations du reviewer sur les fichiers ciblés.
- Chargement à la demande : les chemins canvas et brief de `/dm-design` passent dans
  `templates/design-path-*.md`, lus seulement quand ce chemin est choisi.

### Corrigé
- `dm-deps` lit `pyproject.toml` et `Pipfile` avec `tomllib` (Python ≥ 3.11) au lieu d'un sous-ensemble maison :
  clés pointées, en-têtes cités ou espacés ne cachent plus une source ; sans python3 lisible, échec explicite.
- Sécurité (#49) : `tests` devient un check obligatoire avec `gate` (`dm-init`) ; la CI lit la commande `full`
  dans l'`AGENTS.md` de la branche de base, pas dans celui de la PR ; `dm-deps` ne tient pour dépendance de
  registre qu'une plage semver, une étiquette ou un alias `npm:` (chemins, archives et protocoles inconnus sont
  distants) et signale les index Python ajoutés ou changés (`[[source]]`, `[[tool.uv.index]]`,
  `[tool.uv.sources]`, `source =` de Poetry).
- `/dm-ship` en mode `auto` attend les checks de la PR avant de fusionner. Il fusionnait
  aussitôt : refusé par un `next` protégé avec check obligatoire (à chaque ticket), ou
  fusion sans contrôle ailleurs. Même délai d'enregistrement des checks que `/dm-release`.
- `/dm-ship` détecte un conflit avec `next` (`git merge-tree`, sans toucher l'arbre) quand
  un autre ticket a modifié les mêmes fichiers entre-temps (deux migrations, un module
  partagé). Il rebase sur `origin/next`, relance `full` et repousse en `--force-with-lease` ;
  un rebase en conflit est annulé et renvoie vers `/dm-execute` en mode correction.
- `/dm-release` passe la montée de version par une PR `release/v<version>` vers `next`,
  préparée dans un worktree jetable de `origin/next`. `/dm-init` protège `next` : le push
  direct de l'ancienne version échouait. Les checks de la PR sont attendus (« no checks
  reported » n'est pas un échec), puis squash-merge et `next` local avancé en `--ff-only`.
  Une PR de bump déjà ouverte, ou un bump déjà sur `next`, ne relance pas la montée.
- Quick Fix : même cause, `next` protégée. Le commit local part sur une branche
  `quickfix/<slug>` et une PR ; `next` local est réaligné par `reset --keep` après le squash.
  Repris du projet avocat.
- `dm-board.sh` lit le statut dans le Project configuré (`project_id`) et sur le champ
  configuré (`status_field_id`). Il prenait le premier Project de l'issue et son champ
  « Status » par défaut : faux dès qu'une issue est dans deux Projects, ou quand `/dm-init`
  a créé un champ « DM Status » (`status-set` échouait avec « no project item id »).
  Une seule requête GraphQL paginée, 100 éléments par point.
- Liste du board tronquée : GitHub renvoie parfois moins d'éléments que `totalCount` sans
  erreur. Relecture bornée (3 essais), puis échec explicite au lieu d'un faux « not found ».
- Sécurité : `dm-config.sh` entoure les valeurs de `.dm/config.json` d'apostrophes. Avec des
  guillemets doubles, une valeur contenant `$(…)` ou des backticks était exécutée.
  Ces trois correctifs viennent du projet lagarde.
- `dm-board.sh` ne lisait que 200 issues : au-delà, un ticket devenait « issue not found ».
  Il lit désormais tout le board, page par page, sans limite.

### À savoir
- Une revue écrite avant cette version n'a pas de ligne `Tree reviewed:` : la porte la
  refuse. Relancer `/dm-review` sur les tickets en cours avant `/dm-ship`.
- Projets existants : relancer `install.sh init` puis `/dm-init` pour poser le workflow et rallumer
  Actions (coupé par les versions précédentes). Le job `tests` gère npm et pnpm ; une autre pile se
  câble à la main dans le workflow.
- Revues existantes : un fichier sans `## Round` reste lu (dernier `Ship allowed:`) ; le
  prochain `/dm-review` y ajoute le round 2. Relance `./install.sh --hooks` : les anciens
  hooks de `.dm-hooks/` acceptent n'importe quel `Ship allowed: yes` du fichier, même suivi d'un `no`.
- `AGENTS.md` n'est jamais écrasé : ajoute la section « Checks » à la main dans les projets existants.
- `dm-witness.sh` n'est pas dans `--permissions` : il exécute la commande qu'on lui passe,
  l'autoriser reviendrait à autoriser n'importe quelle commande.
  Une règle `Bash(npm test:*)` ne couvre plus l'appel : autorise la commande exacte, par
  exemple `Bash(bash .dm/lib/dm-witness.sh full -- npm test)`.
- Le gain n'arrive dans un projet existant qu'une fois `.dm/lib` à jour commité sur `next` ;
  sans le script, les agents lancent la commande directement.

## 0.6.0 — 2026-10-08

### Ajouté
- `install.sh --permissions` (opt-in) — fusionne `src/permissions.txt` dans `.claude/settings.json` :
  les commandes `/dm-*` n'attendent plus d'approbation pour `bash .dm/lib/dm-*.sh` ni pour
  écrire dans `docs/`. Scripts listés un à un, aucun accès en écriture à `.dm/`. `uninstall`
  retire ces règles et seulement elles.
- `.dm/lib/dm-port.sh` — port stable par worktree (20000-29999). Règle « Ports » dans
  `AGENTS.md` : serveurs, e2e et vérifs navigateur lancés par un agent n'utilisent plus le
  port du serveur de dev.

### À savoir
- `AGENTS.md` n'est jamais écrasé : fusionne la règle « Ports » à la main dans les projets existants.

## 0.5.0 — 2026-08-31

### Ajouté
- `/dm-continue` — porte d'entrée brownfield : baseline produit dans `docs/onboarding.md`
  et mapping des Issues déjà écrites, sans rien muter. La conversion est appliquée plus
  tard par `/dm-stories`, une confirmation par Issue.
- `/dm-feature <slug>` — feature sur un produit déjà livré : cadrage, amendement du PRD
  (section `## Amendements`), stories ajoutées au backlog. L'impact architectural est
  décidé par une énumération, pas au jugé.
- `issue-adopt` dans `dm-board.sh` — adopte une Issue écrite à la main. `status-set` ne
  pouvait pas le faire : il résout un *project item*, et une Issue manuelle n'en est pas un.
- Voie canvas dans `/dm-design` — sur Claude Code, `/design` dessine les artboards en
  session dans `docs/designs/<id>.dc.html`. Codex et Grok gardent l'aller-retour par brief.
- `install.sh uninstall [--dry-run]` — retire exactement ce que `.dm-manifest` liste.
- `install.sh --profile full|framing|delivery` — sous-ensembles cohérents de commandes.
  Table dans `src/profiles.txt`. Skills et agents jamais filtrés.
- Prompts interactifs dans `install.sh`, sur `/dev/tty` et uniquement si stdout est un
  terminal — `curl | bash` et CI se comportent comme avant.
- `tests/install.test.mjs` — l'installeur n'avait aucun harnais.
- `VERSION` et ce changelog : driven versionne enfin ses propres livraisons.

### Corrigé
- **Injection de script dans `src/workflows/dm-gate.yml`** : `${{ github.head_ref }}` était
  interpolé dans des blocs `run:`. GitHub substitue avant que bash parse, donc une PR
  depuis un fork avec une branche nommée `feature/x$(...)` exécutait du code sur le runner.
  Les refs passent maintenant par `env:`. Le workflow est copié dans chaque repo applicatif
  par `/dm-init`, le défaut s'y propageait.
- **Fuite de token dans `src/lib/dm-wiki.sh`** : le token était dans l'URL de clone, donc
  visible dans `ps` et persisté dans `.git/config` par `git remote add`. Il passe par un
  credential helper lisant l'environnement. La liste des helpers est réinitialisée d'abord,
  car `-c credential.helper=X` empile au lieu de remplacer.
- `/dm-orchestrator` envoyait tout projet sans PRD vers `/dm-prd`, y compris un repo plein
  de code existant. Il applique désormais le prédicat de `/dm-status`.

### Modifié
- `install.sh` estampille la version sémantique dans `.dm-version`, plus un SHA git.
- `/dm-prd` accepte un troisième mode : brownfield.
- Le skill `stories-review` juge aussi une feature contre le produit déjà livré :
  duplication de travail livré, dépendance non livrée, contradiction avec la production.
