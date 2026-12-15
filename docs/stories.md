# Stories — ai-driven-method : des portes qui font foi

> Une story = une tranche livrable de bout en bout, écrite pour être exécutée par un agent.
> Identifiant : `s<numéro>-<slug>`, repris dans les branches (`feat/<slug>` ou `fix/<slug>`, PR vers `main`,
> comme les PR #12 à #16).
>
> Source : analyse « ai-driven-method : analyse et améliorations inspirées de Nomos » du 10 décembre 2026,
> elle-même fondée sur l'étude « Dark factory » du 9 décembre et la présentation Nomos v2.5. Ce dépôt n'est pas
> une application driven (pas de board, pas de `docs/prd.md`, voir `RELEASING.md`) : l'analyse tient lieu de PRD,
> et ce fichier regroupe les stories par évolution, dans l'ordre de priorité.
>
> Profil unique : le **mainteneur d'un projet driven**, qui conduit une application avec les commandes `/dm-*`
> et valide plans, revues et releases. Les agents `implementer`, `reviewer` et le futur `evaluator` sont des
> exécutants, pas des profils.
>
> Objectif mesurable : aucune PR ne peut atteindre `next` sans revue passée sur le contenu exact livré, aucun
> agent ne peut retirer ses propres garde-fous, aucun test d'acceptation ne change sans revalidation humaine,
> aucun secret ni paquet inexistant n'entre dans le dépôt.

## Règles communes à toutes les stories

- Source de vérité : `src/` uniquement. Le `AGENTS.md` et le `CLAUDE.md` à la racine sont des artefacts
  d'installation locale ignorés (DOC.md, « Editing the workflow rules »).
- Les trois cibles (Claude Code, Codex, Grok) restent servies : après un changement de commande, skill ou
  agent, `node bin/dm-build.mjs` et le test de la cible concernée.
- Vérification : `node --test tests/*.mjs` vert. Chaque story ajoute ou étend un test dans `tests/`
  (`gate.test.mjs` pour une porte, `commands.test.mjs` pour un texte de commande, `install.test.mjs` pour
  l'installateur). `tests/references.test.mjs` doit rester vert : toute commande, script ou skill cité existe.
- Chaque story ajoute sa ligne au `CHANGELOG.md` (section « Non publié », en français), avec un paragraphe
  « À savoir » quand un projet déjà installé doit faire un geste à la main (`AGENTS.md` n'est jamais réécrit
  par `update`).
- Nouvelle dépendance (Semgrep, Stryker, mutmut, gitleaks) : justifiée dans le plan (besoin, maintenance,
  licence), version épinglée, jamais ajoutée au chemin Claude pur bash de `install.sh`.
- Aucune story ne fusionne automatiquement vers `main`.

## Suivi sur le board (obligatoire pour chaque agent)

Board : [projet n° 26](https://github.com/users/BarthGve/projects/26), une issue par story (#17 à #29). L'agent qui
porte une story met lui-même le statut à jour, à chaque étape, avec une seule commande :

```bash
bin/board-status.sh <numéro d'issue> "<statut>"
```

| Moment | Statut | Qui |
| --- | --- | --- |
| Story prête à être prise | `ready` | Le mainteneur, seul. Un agent ne prend jamais une story qui n'est pas `ready` |
| Branche créée, premier travail commencé | `in progress` | L'agent, avant son premier commit |
| PR ouverte vers `main`, tests verts | `review` | L'agent, juste après `gh pr create` ; corps de PR avec `Closes #<numéro>` |
| Corrections demandées en revue | `in progress` | L'agent, puis `review` de nouveau quand la PR est à jour |
| PR fusionnée | `done` | L'agent, seulement après avoir vérifié `gh pr view <url> --json state --jq .state` = `MERGED` |
| Bloqué (dépendance non livrée, décision attendue) | reste `in progress` | L'agent écrit un commentaire sur l'issue qui dit ce qui bloque et ce qu'il attend |

Règles : une story à la fois par agent ; jamais de `done` sur la promesse d'une fusion ; jamais de changement de
statut sur une issue qu'on ne porte pas. Les workflows automatiques du board sont désactivés : sans la commande,
le board ne bouge pas.

## Priorisation

| Rang | Évolution | Stories | Effort | Pourquoi à ce rang |
|---|---|---|---|---|
| 1 | E1 Portes côté serveur | s01, s02, s03 | 2,5 j | Aujourd'hui aucune porte ne tourne sur GitHub (Actions coupé pour son coût : s01 la remet avec un budget de minutes) : `dm-init` coupe Actions, les hooks sont optionnels et contournables, la revue n'est pas liée au contenu livré. Tout le reste en dépend |
| 2 | E2 Boucle de correction bornée | s04 | 1,5 j | Coût faible, plafonne la dépense, prérequis de toute exécution sans surveillance |
| 3 | E3 Oracle scellé | s05, s06 | 3 j | Empêche l'implementer d'affaiblir un test d'acceptation pour passer. s06 a besoin de s01 |
| 4 | E4 Portes de sécurité statiques | s07, s08 | 2 j | XSS et paquets inventés sont les failles typiques du code généré. Besoin de s01 |
| 5 | E5 Mutation outillée | s09 | 2 j | Rend mesurable la preuve de morsure aujourd'hui déclarée à la main. Besoin de s01 |
| 6 | E6 Matrice des droits | s10, s11 | 3 j | Les applis à données sensibles : droits joués exhaustivement, harnais vérifié par mutants |
| 7 | E7 Évaluateur séparé | s12 | 2,5 j | Un agent juge mal son propre travail. Besoin de s05 et s04 |
| 8 | E8 Exécution sans surveillance | s13 | 5 j et plus | N'a de sens qu'une fois E1 à E3 et E7 livrés |

Lots parallélisables : s02, s03 et s04 n'ont aucune dépendance entre eux ni avec s01 ; s05 aussi. s07, s08 et
s09 ne se touchent pas entre eux mais modifient tous le workflow de s01 : les faire après s01, chacun dans sa
propre étape d'un des deux jobs, bornée aux fichiers du diff, pour éviter les conflits et tenir le budget.

Hors périmètre : preuve formelle Kani, petits modèles locaux comme générateurs, fusion automatique vers `main`,
passage par défaut en `Merge mode: auto`. Le mode `auto` vers `next` reste à décider après E7, catégorie par
catégorie.

Lien avec grist-factory : s04, s05 et s06 transposent les stories s07, s05 et s06 de
`ateliers-grist/grist-factory` (plans validés, pas encore codés au 10 décembre 2026). Les deux dépôts partagent
le format des revues en rounds. Les portes ont divergé (`grist-gate.sh` en français, `dm-gate.sh` en anglais) :
reprendre la conception et les cas de test, pas le code tel quel.

---

# E1 — Portes côté serveur

## Story s01-ci-gate-workflow — Faire tourner les portes sur GitHub, sans brûler de minutes
**En tant que** mainteneur **je veux** qu'une PR vers `next` ou `main` soit refusée par GitHub tant que les portes
driven et les tests ne sont pas verts **afin qu'**aucun `--no-verify`, hook non installé ou agent pressé ne fasse
entrer dans `next` un ticket sans revue passée, pour un coût d'Actions de quelques minutes par ticket.

### Complexité
3. Risque : le coût. Actions avait été coupé le 8 octobre 2026 (commit `6d0799b`) parce que la CI coûtait trop
cher en minutes. Cette story remet une porte serveur avec un budget explicite, pas une CI complète.

### Budget de minutes (contrainte de conception)
- Déclenchement **uniquement** sur `pull_request` vers `next` et `main` (types `opened`, `synchronize`,
  `reopened`), jamais sur `push` ni sur les branches `feature/**`. Un ticket = une PR = 1 à 3 exécutions.
- `concurrency` par PR avec `cancel-in-progress: true` : un nouveau push annule l'exécution en cours.
- Un seul fichier, deux jobs au plus, aucune matrice, `ubuntu-latest`, `timeout-minutes` court sur chaque job
  (valeurs fixées dans le plan, de l'ordre de 2 et 10 minutes).
- Job **gate** : bash et git seuls, aucune installation de dépendance (de l'ordre de 30 secondes). Il fait foi
  pour la revue, le plan, la doc produit, la release et les secrets.
- Job **tests** : seulement si la PR touche autre chose que `docs/**` (filtre de chemins dans le job, pas un
  workflow de plus), cache du gestionnaire de paquets, commande `full` d'`AGENTS.md` et rien d'autre. Pas de
  couverture, pas de build, pas d'e2e.
- Les stories qui ajoutent une étape (s06 à s09) l'ajoutent dans un de ces deux jobs, bornée aux fichiers du
  diff, jamais en workflow séparé.
- Coût estimé et mesuré dans le plan (minutes par ticket et par mois au rythme actuel), comparé au quota du
  compte ; `DOC.md` l'affiche.

### Critères d'acceptation
- [ ] `/dm-init` pose `.github/workflows/dm-gate.yml` (source `src/workflows/dm-gate.yml`) et ne désactive plus
      Actions. `disable_actions` est supprimé, ou réduit à couper les autres workflows si le plan le justifie.
- [ ] Job **gate**, sur toute PR : refus d'une PR vers `main` qui ne vient pas de `next` ; `dm-gate.sh ship-allowed`
      et `product_doc_ok` quand la branche source est `feature/<story>/<ticket>` ; docs seules sur une branche de
      cadrage `feature/<story>` ; `release_ok` de `next` vers `main` ; gitleaks sur les commits de la PR
      (pas tout l'historique à chaque fois).
- [ ] Job **tests** : sauté quand la PR ne touche que `docs/**` ; sinon la commande `full` du tableau `## Checks`.
- [ ] Le workflow respecte chaque point du budget ci-dessus ; un test de contenu (`tests/`) vérifie l'absence de
      déclencheur `push`, la présence de `concurrency` et de `timeout-minutes` sur chaque job.
- [ ] `/dm-init` déclare le job **gate** en contrôle de statut obligatoire sur `next` et `main`
      (`required_status_checks` non nul) et passe `enforce_admins` à vrai sur les deux branches. Le job **tests**
      est obligatoire sur `next` seulement s'il ne peut pas rester « en attente » quand il est sauté (à vérifier :
      un job sauté par condition compte comme réussi, un workflow filtré par `paths` reste en attente).
- [ ] Permissions au strict nécessaire (`contents: read`, `pull-requests: read` pour gitleaks), actions épinglées
      par empreinte de commit, aucun secret autre que `GITHUB_TOKEN`.
- [ ] Refus testé : une PR de ticket dont le dernier round dit `Ship allowed: no` fait échouer le job **gate**.

### Dépendances
Aucune pour le code ; s02 pour que la porte de ship vérifie le bon contenu.

### Notes pour l'agent
- Repartir de l'ancien workflow, qui ne lançait déjà que les portes en bash :
  `git show 6d0799b^:src/workflows/dm-gate.yml`. Le job **tests** est le seul ajout coûteux : c'est lui qu'il faut
  surveiller.
- Ne pas réécrire les portes en YAML : le job appelle `dm-gate.sh` (une règle, un endroit). Le pre-push local
  reste un signal précoce gratuit, la CI fait foi.
- Modèle gitleaks : `ateliers-grist/grist-factory`, `src/ci/ci.yml`.
- Fichiers : `src/lib/dm-init.sh` (`disable_actions`, `protect_branch`, `apply_rulesets`), `src/workflows/`,
  `install.sh` (copie du workflow), `src/commands/dm-init.md`, `DOC.md`, `README.md` (section hooks).
- `/dm-ship` et `/dm-release` attendent déjà les checks (PR #14 et #15) : vérifier seulement qu'ils attendent le
  bon nom de job.
- Pas de sur-ingénierie : pas d'action composite, pas de script de CI à part, pas de cache personnalisé au-delà de
  celui de `setup-node` ou `setup-python`, pas de configuration par projet du budget.

## Story s02-review-bound-to-tree — Lier le verdict de revue au contenu exact livré
**En tant que** mainteneur **je veux** que la porte de ship refuse une revue verte faite sur un autre contenu que
celui de la branche **afin qu'**un commit ajouté après la revue ne passe pas sous un ancien `Ship allowed: yes`.

### Complexité
2.

### Critères d'acceptation
- [ ] Chaque round de revue porte une ligne `Tree reviewed: <empreinte>`, calculée comme le fait `dm-witness.sh`
      (arbre de travail, `docs/reviews` et `docs/plans` exclus), au moment où le reviewer lance `full`.
- [ ] `dm-gate.sh ship-allowed` recalcule l'empreinte du contenu de la branche et refuse si elle diffère de celle
      du dernier round, avec un message qui dit de relancer `/dm-review`.
- [ ] Le commit du fichier de revue par `/dm-ship` (étape 1) ne change pas l'empreinte : testé.
- [ ] Un rebase propre fait par `/dm-ship` (étape 2) change l'empreinte : la commande le dit et renvoie vers une
      nouvelle revue, ou le plan justifie de l'accepter quand `full` repasse.
- [ ] Une revue ancienne sans ligne `Tree reviewed:` est refusée avec un message explicite ; documenté dans
      « À savoir ».

### Dépendances
Aucune.

### Notes pour l'agent
- Ne pas comparer un sha de commit : le commit de la revue elle-même déplace `HEAD`. L'arbre filtré de
  `dm-witness.sh` (fonction `tree`) est justement indépendant de `docs/reviews` et `docs/plans`.
- Extraire le calcul dans une fonction partagée plutôt que de le dupliquer entre `dm-witness.sh` et `dm-gate.sh`
  (règle « one rule, one place » de `quality-bar`).
- Fichiers : `src/hooks/dm-gate.sh`, `src/lib/dm-witness.sh`, `src/agents/reviewer.md`,
  `src/templates/review-checklist.md`, `src/commands/dm-ship.md`, `tests/gate.test.mjs`, `tests/witness.test.mjs`.

## Story s03-deny-rules — Empêcher un agent de retirer ses propres garde-fous
**En tant que** mainteneur **je veux** que `install.sh --permissions` pose aussi des règles de refus **afin
qu'**un agent ne puisse ni lire un secret local, ni contourner les hooks, ni réécrire les scripts de porte.

### Complexité
2.

### Critères d'acceptation
- [ ] `src/permissions.txt` (ou un fichier voisin `src/permissions-deny.txt`) liste des règles `deny` fusionnées
      dans `permissions.deny` de `.claude/settings.json` : lecture de `.env` et `.env.*`, commandes du Trousseau
      (`security find-generic-password`, `security dump-keychain`), `git commit --no-verify`, `git push --no-verify`,
      `git config core.hooksPath`, `git push --force` (hors `--force-with-lease`), écriture dans `.dm/lib/**`,
      `.dm-hooks/**` et `docs/reviews/**` hors de `/dm-review`.
- [ ] `uninstall` retire ces règles et seulement elles (comme pour `allow`).
- [ ] Le test d'installation vérifie la fusion, l'idempotence et le retrait.
- [ ] Cibles Codex et Grok : le plan dit ce qui est transposable (sandbox) et le documente dans la matrice de
      fidélité de `DOC.md` ; à défaut, la porte serveur de s01 fait foi.

### Dépendances
Aucune.

### Notes pour l'agent
- Vérifier la syntaxe exacte des règles `deny` et leur priorité sur `allow` dans la documentation Claude Code
  actuelle avant d'écrire (Context7 ou docs officielles) : ne pas deviner le format des motifs.
- Une règle sur `docs/reviews/**` gênerait `/dm-review`, qui doit y écrire : si la granularité par commande
  n'existe pas, s'en tenir à `.dm/lib` et `.dm-hooks`, et laisser s02 protéger le contenu de la revue.
- Modèle : gabarit `settings.json` de grist-factory (`src/scaffold/common/`).

---

# E2 — Boucle de correction bornée

## Story s04-bounded-fix-loop — Arrêter proprement après cinq tours refusés
**En tant que** mainteneur **je veux** qu'un ticket refusé cinq fois en revue s'arrête avec un diagnostic **afin de**
ne pas payer une boucle sans fin et d'arbitrer moi-même un cas que l'agent ne sait pas résoudre.

### Complexité
2.

### Critères d'acceptation
- [ ] Constante unique `MAX_FIX_ROUNDS=5` et porte `dm-gate.sh rounds-ok <story>/<ticket>` : compte les rounds
      conclus par `Ship allowed: no` depuis la dernière ligne `Arbitration: retry`, échoue à 5.
- [ ] Tests de la porte : 4 rounds refusés → accepté ; 5 → refus ; un round `yes` intercalé ne compte pas ; une
      ligne `Arbitration: retry` remet le compte à zéro ; fichier de revue absent → accepté.
- [ ] `/dm-execute` appelle `rounds-ok` avant `status-set … "in progress"` et s'arrête sans relancer
      l'implementer ; le ticket reste dans son statut (aucun nouveau statut de board).
- [ ] Au cinquième round refusé, le `reviewer` ajoute une section « Stop diagnosis » : constats qui reviennent,
      hypothèse de blocage, décision attendue du mainteneur.
- [ ] `/dm-orchestrator` mode B s'aligne sur la même limite (il borne aujourd'hui à 2 sa propre boucle : le plan
      dit s'il garde 2 comme limite d'une seule conduite, sous le plafond global de 5).
- [ ] Un test de contenu vérifie que `dm-execute.md`, `reviewer.md`, `implementer.md` et `tdd-skill/SKILL.md` citent
      la même valeur que `MAX_FIX_ROUNDS`.

### Dépendances
Aucune.

### Notes pour l'agent
- Transposition de grist-factory s07 (`TOURS_MAX`, `tours-ok`, `Arbitrage: relance`) : lire son plan
  `docs/plans/s07-boucle-bornee.md` sur la branche `feature/s07-boucle-bornee` de grist-factory.
- Pas de configuration par projet de la limite. Aucun statut ni transition ajoutés à `dm-board.sh`.

---

# E3 — Oracle scellé

## Story s05-seal-oracle — Sceller les tests d'acceptation à la validation du plan
**En tant que** mainteneur **je veux** qu'au moment où je valide un plan, l'empreinte des tests d'acceptation de
la story soit calculée et écrite dans le plan **afin que** ce que j'ai validé ne puisse plus changer sans que je
le voie.

### Complexité
3.

### Critères d'acceptation
- [ ] Le gabarit `src/templates/plan.md` gagne une section `## Oracle` : une ligne `- <chemin>` par fichier de test
      d'acceptation, et une ligne `Written by: <maintainer | agent, reviewed by maintainer>`.
- [ ] `bash .dm/lib/dm-oracle.sh seal <story>` calcule une empreinte SHA-256 stable (chemin relatif + contenu de
      chaque fichier, indépendante de l'ordre des lignes) et écrit `oracle: sha256:<empreinte>` dans le plan,
      en remplaçant la ligne existante, jamais en la dupliquant.
- [ ] Un fichier déclaré absent fait échouer le scellement en le nommant.
- [ ] `/dm-plan` appelle le scellement au passage à `validated: yes`, pas avant.
- [ ] `dm-gate.sh plan-validated` refuse un plan validé qui a une section `## Oracle` non vide sans ligne
      `oracle:` ; un plan validé sans section `## Oracle` (plans existants) reste accepté.
- [ ] `dm-oracle.sh` est ajouté à la liste exacte de `src/permissions.txt`.

### Dépendances
Aucune.

### Notes pour l'agent
- Transposition de grist-factory s05 (`grist_kit oracle sceller`, Python) en bash : réutiliser `git hash-object`
  comme `dm-witness.sh`, pas de Node ni de Python sur le chemin Claude.
- Question ouverte de l'étude, à trancher dans le plan : si l'agent rédige les tests d'acceptation et que le
  mainteneur les coche, la circularité demeure. La ligne `Written by:` rend ce choix visible ; le plan peut
  imposer que les tests d'acceptation soient écrits à `/dm-plan` (avant tout code) et relus par le mainteneur.
- Les tests d'acceptation scellés ne sont pas les tests unitaires de l'implementer : seulement ceux qui
  traduisent les critères d'acceptation de la story.

## Story s06-verify-oracle — Refuser tout changement d'oracle non revalidé
**En tant que** mainteneur **je veux** que le hook pre-commit et la CI refusent un changement des fichiers d'oracle
dont l'empreinte ne correspond plus au plan **afin qu'**un agent ne puisse pas affaiblir un test pour passer.

### Complexité
3.

### Critères d'acceptation
- [ ] `bash .dm/lib/dm-oracle.sh verify <story>` recalcule l'empreinte et échoue en nommant les fichiers modifiés.
- [ ] `dm-gate.sh pre-commit` appelle la vérification pour chaque story dont un fichier d'oracle est indexé ; refus
      testé sur un test affaibli (assertion remplacée par `assert(true)`).
- [ ] Le workflow de s01 vérifie toutes les stories dont le plan porte une ligne `oracle:`.
- [ ] Le seul moyen légitime de changer un oracle est de repasser le plan en `validated: no` puis de le revalider
      (nouveau scellement) : documenté dans `/dm-plan` et `implementer.md` (l'implementer qui bute sur un oracle
      s'arrête et le signale, il ne le modifie pas).

### Dépendances
s05-seal-oracle, s01-ci-gate-workflow (pour la vérification en CI).

### Notes pour l'agent
- Le hook se contourne : c'est la CI qui fait foi, le hook n'est qu'un signal précoce.
- Transposition de grist-factory s06.

---

# E4 — Portes de sécurité statiques

## Story s07-static-security-scan — Bloquer les failles web typiques du code généré
**En tant que** mainteneur **je veux** une analyse statique et un audit des dépendances en CI **afin qu'**un ticket
qui injecte une donnée utilisateur dans le HTML, une requête ou un shell sans échappement soit refusé sans
dépendre du seul jugement du reviewer.

### Complexité
3.

### Critères d'acceptation
- [ ] Le workflow de s01 lance Semgrep (version épinglée, jeu de règles versionné dans le projet ou registre
      officiel épinglé) sur le diff de la PR, et l'audit du gestionnaire présent (`npm audit` / `pnpm audit`,
      `pip-audit`) au niveau de gravité fixé dans le plan.
- [ ] Refus testés sur un projet témoin : `innerHTML` alimenté par une entrée, `eval`, requête SQL concaténée,
      commande shell concaténée.
- [ ] Un constat Semgrep bloquant est repris dans la revue comme `critical` ; `quality-bar` (axe Security) dit que
      le reviewer lit le rapport de l'outil au lieu de refaire l'analyse à la main.
- [ ] `/dm-architect` note dans `## Checks` la commande locale équivalente quand elle existe.

### Dépendances
s01-ci-gate-workflow.

### Notes pour l'agent
- Justifier Semgrep dans le plan (licence des règles, maintenance, alternative CodeQL gratuite sur dépôt public).
- Épingler par empreinte, comme les actions du workflow.

## Story s08-dependency-guard — Refuser un paquet inventé ou trop récent
**En tant que** mainteneur **je veux** que toute dépendance ajoutée par un ticket soit vérifiée (elle existe, elle
n'est pas apparue hier, elle a un dépôt source) **afin de** fermer la porte au « slopsquatting », environ 5 % des
paquets suggérés par les modèles n'existant pas.

### Complexité
2.

### Critères d'acceptation
- [ ] Un script `.dm/lib/dm-deps.sh` compare le manifeste (`package.json`, `pyproject.toml`, `requirements*.txt`)
      entre `next` et la branche, et pour chaque dépendance ajoutée interroge le registre : existence, date de
      première publication, lien vers un dépôt source.
- [ ] Échec si le paquet n'existe pas ; échec si sa première version a moins de N jours (N fixé dans le plan) ;
      avertissement sans dépôt source. Testé avec un faux registre (pas de réseau en test).
- [ ] Appelé par le workflow de s01 et par l'implementer avant le commit du ticket ; `quality-bar` en fait un
      constat `critical` quand il échoue.
- [ ] Le plan d'un ticket qui ajoute une dépendance doit la nommer et la justifier ; une dépendance absente du plan
      est une dérive (`major`).

### Dépendances
s01-ci-gate-workflow.

### Notes pour l'agent
- Lecture seule sur les registres, sans jeton. Gérer l'absence de réseau en local : avertir, la CI fait foi.

---

# E5 — Mutation outillée

## Story s09-diff-mutation — Mesurer la morsure des tests sur le diff
**En tant que** mainteneur **je veux** un score de mutation calculé sur les seuls fichiers du ticket **afin que**
la preuve de morsure, aujourd'hui une neutralisation manuelle d'un ou deux invariants, devienne mesurée et
bloquante.

### Complexité
3. Risque : coût en temps de CI ; borner aux fichiers du diff.

### Critères d'acceptation
- [ ] `/dm-architect` remplit la ligne `ci` du tableau `## Checks` avec l'outil de mutation de la pile (Stryker
      pour JS/TS, mutmut pour Python), limité aux fichiers modifiés par rapport à `next`.
- [ ] Le workflow de s01 lance cette commande sur les PR de ticket et échoue sous un score minimal fixé dans le
      plan ; le rapport liste les mutants survivants.
- [ ] `tdd-skill` et `quality-bar` gardent la neutralisation manuelle de l'invariant clé, et ajoutent : un mutant
      survivant sur une règle métier est un constat `major`.
- [ ] Un projet sans outil de mutation disponible le dit dans `## Checks` (`none`) ; la porte ne l'invente pas.

### Dépendances
s01-ci-gate-workflow.

### Notes pour l'agent
- Ne jamais lancer la mutation complète depuis un agent : palier `ci` uniquement (règle existante d'`AGENTS.md`).

---

# E6 — Matrice des droits

## Story s10-authz-matrix — Jouer tous les droits attendus, cas par cas
**En tant que** mainteneur **je veux** décrire les droits attendus dans un fichier de cas (rôle, ressource, action,
portée, résultat attendu) et les faire jouer exhaustivement sur la vraie couche d'autorisation **afin de** ne plus
compter sur un échantillon de tests pour juger qu'une règle protège les données.

### Complexité
4. Risque : la forme dépend de la pile (middleware, politiques, RLS en base). Le plan fixe un format commun et
un exécuteur par pile.

### Critères d'acceptation
- [ ] Un gabarit `src/templates/authz-cases.md` (ou `.json`) documente le format, avec un exemple ; `/dm-plan`
      l'exige pour toute story qui touche à l'autorisation et en fait un fichier d'oracle (s05).
- [ ] Un skill `authz-matrix` dit comment générer un test paramétré qui joue chaque cas contre la vraie règle
      (pas un double), y compris l'assertion « refusé ET rien d'écrit ni lu plus loin » de `tdd-skill`.
- [ ] Chaque rôle de l'exemple a au moins un cas de refus ; un refus attendu devenu accès fait échouer la suite.
- [ ] `quality-bar` : une story d'autorisation sans matrice jouée est un constat `critical`.

### Dépendances
s05-seal-oracle (pour sceller la matrice).

### Notes pour l'agent
- Forme d'origine : `cas_droits.json` (projets Grist, voir grist-factory s02). En reprendre les champs plutôt que
  d'en inventer d'autres.
- `tdd-skill` dit déjà « les acteurs sont énumérés une fois, à la règle » : la matrice est cette énumération,
  rendue exhaustive et déclarative.

## Story s11-authz-mutants — Vérifier que la matrice détecte des failles plantées
**En tant que** mainteneur **je veux** injecter des règles d'autorisation fautives et vérifier que la matrice les
détecte toutes **afin de** savoir que le harnais n'est pas une « preuve vide ».

### Complexité
3.

### Critères d'acceptation
- [ ] Le skill `authz-matrix` décrit quatre familles de mutants : tout autoriser, tout refuser, condition inversée,
      contrôle de propriété retiré (IDOR).
- [ ] Le reviewer joue au moins les quatre familles sur la règle de la story, compte les cas rouges et restaure
      l'arbre (`git diff --exit-code`) ; un mutant non détecté est un constat `critical`.
- [ ] Quand s09 est livré, ces mutants sont ajoutés à la configuration de l'outil de mutation pour tourner en CI.

### Dépendances
s10-authz-matrix ; s09-diff-mutation pour la partie CI.

### Notes pour l'agent
- Transposition de grist-factory s04 (`acl muter`) et du « double verrou anti preuve vide » de Nomos.

---

# E7 — Évaluateur séparé

## Story s12-evaluator-agent — Faire juger le ticket par un agent qui ne l'a pas écrit ni lu
**En tant que** mainteneur **je veux** un sous-agent évaluateur, sans droit d'écriture, qui lance l'application et
joue l'oracle et les scénarios de bout en bout **afin de** ne plus dépendre du jugement d'un agent sur un code
qu'il a lu.

### Complexité
3.

### Critères d'acceptation
- [ ] Nouvel agent `src/agents/evaluator.md` : outils Read, Grep, Glob, Bash (lancement et vérification), ni Write
      ni Edit ; il ne reçoit ni le diff ni le compte rendu de l'implementer, seulement la story, l'oracle et les
      commandes de `## Checks`.
- [ ] Il lance l'application sur `bash .dm/lib/dm-port.sh`, joue les tests d'oracle et, quand la story a de l'UI,
      des scénarios Playwright, puis arrête ce qu'il a lancé.
- [ ] `/dm-review` l'appelle après le `reviewer` ; son verdict s'ajoute au round, et un refus force
      `Ship allowed: no`.
- [ ] Un refus compte comme un round de la boucle bornée (s04).
- [ ] Un test de contenu vérifie l'absence de Write et Edit dans ses outils.

### Dépendances
s05-seal-oracle, s04-bounded-fix-loop.

### Notes pour l'agent
- Le `reviewer` relit le code ; l'évaluateur vérifie le comportement. Ne pas fusionner les deux rôles.
- Référence : Anthropic, « Harness design for long-running apps » (planner / generator / evaluator).

---

# E8 — Exécution sans surveillance

## Story s13-unattended-run — Un ticket `ready` devient une PR verte sans intervention
**En tant que** mainteneur **je veux** qu'un ticket passé en `ready` déclenche un agent non interactif qui exécute,
fait relire, fait évaluer et ouvre la PR vers `next` **afin de** n'intervenir qu'aux portes à risque.

### Complexité
5, à découper avant de planifier : déclencheur, identité et secrets, budget, journal, rapport.

### Critères d'acceptation
- [ ] Critère de sortie : sur un lot entier d'un projet réel, plus de 80 % des tickets arrivent en PR verte sans
      intervention, et zéro régression sur la matrice des droits.
- [ ] Budget de tokens plafonné par ticket ; dépassement traité comme la boucle bornée.
- [ ] Journal de chaque session relié au commit.
- [ ] Aucune fusion automatique ; `Merge mode: manual` reste le défaut.

### Dépendances
s01 à s06, s12.

### Notes pour l'agent
- Pistes : `claude -p` en mode non interactif ou Claude Agent SDK dans GitHub Actions, authentifié par clé API
  (secret d'Actions), jamais par un compte claude.ai. Vérifier la documentation à jour avant de planifier.
- Coût d'Actions : un agent qui code dans un runner consomme des dizaines de minutes par ticket. Défaut à évaluer
  dans le découpage : exécution sur le poste du mainteneur (ou un runner auto-hébergé), GitHub Actions ne gardant
  que la porte de s01.

### Découpage (15/12/2026)
Complexité 5 : découpée avant planification en trois stories. s13 reste ouverte (#29) tant que s13c n'a pas
mesuré le critère de sortie. Issues : s13a #43, s13b #44, s13c #45.

#### s13a-local-runner — Exécuter un ticket `ready` sans surveillance, sur le poste du mainteneur
`bash .dm/lib/dm-run.sh <story>/<ticket>` enchaîne `/dm-execute` → `/dm-review` (→ correction, bornée par
`dm-gate rounds-ok`) → `/dm-ship`, chaque étape en session `claude -p` non interactive.
- [ ] Refus si le ticket n'est pas `ready` ; `--permission-mode dontAsk` (jamais de contournement des permissions).
- [ ] Plafond en dollars par ticket (`DM_RUN_BUDGET_USD`, toutes sessions confondues, via `--max-budget-usd`) ;
      dépassement = arrêt, comme la boucle bornée. Le plafond est en dollars, pas en tokens.
- [ ] Journal de chaque session hors du dépôt (`~/.dm-runs/`), relié au commit de tête du ticket par une note git
      locale (`git notes --ref=dm-runs`), jamais commité.
- [ ] Rapport final : résultat, dépense, PR, sessions. Aucune fusion : `/dm-ship` garde la stratégie du projet.
Complexité 3. Dépendances : s04, s12.

#### s13b-runner-identity — Choisir l'identité du runner
Décision du mainteneur : CLI connectée au compte du mainteneur sur son poste, ou clé API dédiée (variable
d'environnement, jamais dans un fichier ni un log) ; runner auto-hébergé ou GitHub Actions (coût en minutes, voir s01).
Complexité 2. Dépendances : s13a.
**Décision (15/12/2026, mainteneur) : le runner tourne sur le poste du mainteneur, avec sa CLI `claude` déjà
connectée.** Pas de clé API à gérer, pas de secret d'Actions, pas de minutes Actions : GitHub Actions ne garde que la
porte de s01. Conséquences : `dm-run.sh` ne lit, n'écrit ni ne transmet aucun identifiant ; il refuse de tourner dans
une CI (`CI` ou `GITHUB_ACTIONS` définis), où il n'y aurait que le compte d'un autre ou une clé exposée. Revenir sur ce
choix (runner auto-hébergé, clé API dédiée) = nouvelle story.

#### s13c-unattended-pilot — Mesurer le critère de sortie sur un lot réel
Lancer s13a sur un lot entier d'un projet réel ; compter les tickets arrivés en PR verte sans intervention
(objectif > 80 %) et les régressions sur la matrice des droits (objectif 0) ; consigner le résultat dans l'issue #29.
Complexité 2. Dépendances : s13a, s13b, s10.
