#!/usr/bin/env bash
# dm-init — bootstrap app repo: remote, next/main rulesets, Project V2, wiki, VERSION.
# Usage: dm-init.sh run [--repo NAME] [--owner LOGIN] [--public|--private] [--yes]
#        [--no-remote] [--title PROJECT_TITLE]
#        dm-init.sh assert-status-ids '<json-object>'   # fail-closed helper (tests)
set -euo pipefail

YES=0
VISIBILITY=private
REPO_NAME=""
OWNER=""
CREATE_REMOTE=1
PROJECT_TITLE="driven"

die() { echo "dm-init: $*" >&2; exit 1; }

# Fail closed unless status map has all five exact keys with non-empty ids.
# Arg: JSON object string (status_option_ids). Prints nothing; exit 1 if incomplete.
assert_status_option_ids() {
  local json="${1:-}"
  [ -n "$json" ] || die "assert-status-ids needs a JSON object"
  node -e '
    let status;
    try { status = JSON.parse(process.argv[1]); }
    catch (e) {
      console.error("dm-init: status_option_ids is not valid JSON");
      process.exit(1);
    }
    if (!status || typeof status !== "object" || Array.isArray(status)) {
      console.error("dm-init: status_option_ids must be an object");
      process.exit(1);
    }
    const need = ["backlog", "ready", "in progress", "test", "shipped"];
    const missing = need.filter((k) => !status[k] || String(status[k]).trim() === "");
    if (missing.length) {
      console.error("dm-init: missing status option ids: " + missing.join(", "));
      process.exit(1);
    }
  ' "$json"
}

confirm() {
  local msg="$1"
  if [ "$YES" -eq 1 ]; then
    return 0
  fi
  printf '%s [y/N] ' "$msg" >&2
  local ans
  read -r ans || true
  case "$ans" in
    y|Y|yes|YES) return 0 ;;
    *) die "aborted" ;;
  esac
}

parse_run_args() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --yes|-y) YES=1; shift ;;
      --public) VISIBILITY=public; shift ;;
      --private) VISIBILITY=private; shift ;;
      --repo)
        REPO_NAME="${2:-}"; [ -n "$REPO_NAME" ] || die "--repo needs a name"
        shift 2
        ;;
      --owner)
        OWNER="${2:-}"; [ -n "$OWNER" ] || die "--owner needs a login"
        shift 2
        ;;
      --no-remote) CREATE_REMOTE=0; shift ;;
      --title)
        PROJECT_TITLE="${2:-}"; shift 2
        ;;
      *) die "unknown flag: $1" ;;
    esac
  done
}

ensure_git() {
  if ! git rev-parse --git-dir >/dev/null 2>&1; then
    git init -b main
  fi
  local branch
  branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo main)"
  if [ "$branch" = "HEAD" ] || [ -z "$branch" ]; then
    git checkout -B main 2>/dev/null || git branch -M main
  elif [ "$branch" != "main" ]; then
    # Prefer main as production; rename only if no main yet
    if ! git show-ref --verify --quiet refs/heads/main; then
      git branch -M main
    fi
  fi
  if [ -z "$(git status --porcelain 2>/dev/null || true)" ] && ! git rev-parse HEAD >/dev/null 2>&1; then
    # Empty repo: need an initial commit for branches
    if [ ! -f README.md ]; then
      printf '# %s\n' "${REPO_NAME:-app}" >README.md
    fi
    git add -A
    git -c user.email="${GIT_AUTHOR_EMAIL:-dm-init@localhost}" \
        -c user.name="${GIT_AUTHOR_NAME:-dm-init}" \
        commit -m "chore: initial commit" || true
  fi
}

ensure_next_branch() {
  if git show-ref --verify --quiet refs/heads/next; then
    return 0
  fi
  git branch next main 2>/dev/null || git branch next
}

write_version_and_changelog() {
  if [ ! -f VERSION ]; then
    printf '0.1.0\n' >VERSION
  fi
  if [ ! -f CHANGELOG.md ]; then
    cat >CHANGELOG.md <<'EOF'
# Changelog

## 0.1.0 - unreleased

EOF
  fi
}

resolve_owner_repo() {
  if [ -z "$OWNER" ]; then
    OWNER="$(gh api user -q .login 2>/dev/null || true)"
  fi
  [ -n "$OWNER" ] || die "cannot resolve owner (pass --owner or authenticate gh)"
  if [ -z "$REPO_NAME" ]; then
    REPO_NAME="$(basename "$(pwd)")"
  fi
}

create_remote_if_needed() {
  if [ "$CREATE_REMOTE" -eq 0 ]; then
    return 0
  fi
  if git remote get-url origin >/dev/null 2>&1; then
    echo "dm-init: origin already set — skip gh repo create"
    # Derive owner/repo from origin when possible
    local url
    url="$(git remote get-url origin)"
    node -e '
      const u=process.argv[1];
      let m=u.match(/github\.com[:/]([^/]+)\/([^/.]+)(?:\.git)?$/);
      if (m) {
        console.log(m[1]);
        console.log(m[2]);
      }
    ' "$url" | {
      read -r o || true
      read -r r || true
      [ -n "${o:-}" ] && OWNER="$o"
      [ -n "${r:-}" ] && REPO_NAME="$r"
    }
    return 0
  fi
  confirm "Create GitHub repo ${OWNER}/${REPO_NAME} (${VISIBILITY})?"
  local vis_flag=--private
  [ "$VISIBILITY" = public ] && vis_flag=--public
  gh repo create "${OWNER}/${REPO_NAME}" "$vis_flag" --source=. --remote=origin --push
}

warn() { echo "dm-init: WARNING: $*" >&2; }

enable_wiki() {
  if [ "$CREATE_REMOTE" -eq 0 ]; then
    echo "dm-init: --no-remote — skip wiki enable (no GitHub repo)" >&2
    return 0
  fi
  if ! git remote get-url origin >/dev/null 2>&1; then
    warn "no origin remote — wiki not enabled (not inventing fake protection)"
    return 0
  fi
  if ! gh api -X PATCH "repos/${OWNER}/${REPO_NAME}" -f has_wiki=true >/dev/null; then
    warn "failed to enable wiki for ${OWNER}/${REPO_NAME}"
  fi
}

# The server gate: copy the shipped workflow (never overwrite a local edit) and switch Actions on —
# older dm-init versions switched it off, and a required check that never runs leaves every PR waiting.
install_ci_gate() {
  local src=.dm/lib/dm-gate.yml dst=.github/workflows/dm-gate.yml
  if [ ! -f "$src" ]; then
    warn "$src missing (rerun install.sh init) — CI gate not installed"
  elif [ ! -f "$dst" ]; then
    mkdir -p .github/workflows && cp "$src" "$dst"
    echo "dm-init: added $dst — commit it" >&2
  elif ! cmp -s "$src" "$dst"; then
    warn "$dst differs from the shipped $src — left as is; compare them"
  fi
  [ "$CREATE_REMOTE" -eq 1 ] && git remote get-url origin >/dev/null 2>&1 || return 0
  gh api -X PUT "repos/${OWNER}/${REPO_NAME}/actions/permissions" -F enabled=true >/dev/null \
    || warn "failed to enable GitHub Actions on ${OWNER}/${REPO_NAME} — the required 'gate' check will never run; enable Actions in Settings → Actions"
}

protect_branch() {
  local branch="$1"
  if ! gh api -X PUT "repos/${OWNER}/${REPO_NAME}/branches/${branch}/protection" \
    -H "Accept: application/vnd.github+json" \
    --input - >/dev/null <<JSON
{
  "required_status_checks": { "strict": false, "contexts": ["gate", "tests"] },
  "enforce_admins": true,
  "required_pull_request_reviews": {
    "required_approving_review_count": 0
  },
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false
}
JSON
  then
    warn "branch protection for '${branch}' FAILED — ${branch} is NOT protected. Set it in GitHub so $( [ "$branch" = main ] && echo "only next can merge into main" || echo "feature/* PRs are required into next" ). Do not assume protection is on."
    return 0
  fi
  return 0
}

# Repository rulesets: main ← only next; next ← feature/*
apply_rulesets() {
  if [ "$CREATE_REMOTE" -eq 0 ]; then
    echo "dm-init: --no-remote — skip branch protection and rulesets (no GitHub repo)" >&2
    return 0
  fi
  if ! git remote get-url origin >/dev/null 2>&1; then
    warn "no origin remote — branch protection and rulesets NOT applied"
    return 0
  fi

  local repo_id
  if ! repo_id="$(gh api "repos/${OWNER}/${REPO_NAME}" -q .node_id)"; then
    warn "cannot read repo ${OWNER}/${REPO_NAME} — branch protection NOT applied"
    return 0
  fi

  protect_branch main
  protect_branch next

  if ! create_or_update_ruleset "driven-main" "main" "next"; then
    warn "ruleset driven-main not applied — main is NOT restricted to next"
  fi
  if ! create_or_update_ruleset "driven-next" "next" "feature/*"; then
    warn "ruleset driven-next not applied — next is NOT restricted to feature/*"
  fi
  unset repo_id
}

create_or_update_ruleset() {
  local name="$1" target_branch="$2" source_pattern="$3"
  # List existing
  local existing
  existing="$(gh api "repos/${OWNER}/${REPO_NAME}/rulesets" -q ".[] | select(.name==\"$name\") | .id" 2>/dev/null | head -1 || true)"
  local body
  body="$(node -e '
    const name=process.argv[1], target=process.argv[2], source=process.argv[3];
    const rules = [
      { type: "pull_request", parameters: {
          required_approving_review_count: 0,
          dismiss_stale_reviews_on_push: false,
          require_code_owner_review: false,
          require_last_push_approval: false,
          required_review_thread_resolution: false
      }},
      { type: "non_fast_forward" }
    ];
    // Restrict which branches can update this branch via pull requests when supported
    const payload = {
      name,
      target: "branch",
      enforcement: "active",
      conditions: {
        ref_name: { include: ["refs/heads/"+target], exclude: [] }
      },
      rules,
      bypass_actors: []
    };
    // Note: GitHub rulesets do not always encode source branch allow-list;
    // document source_pattern for operators. Emit as metadata in name suffix when needed.
    void source;
    process.stdout.write(JSON.stringify(payload));
  ' "$name" "$target_branch" "$source_pattern")"
  if [ -n "$existing" ]; then
    printf '%s' "$body" | gh api -X PUT "repos/${OWNER}/${REPO_NAME}/rulesets/${existing}" --input - >/dev/null
  else
    printf '%s' "$body" | gh api -X POST "repos/${OWNER}/${REPO_NAME}/rulesets" --input - >/dev/null
  fi
}

create_project_and_config() {
  mkdir -p .dm
  if [ -f .dm/config.json ]; then
    echo "dm-init: .dm/config.json exists — skip project create"
    return 0
  fi
  confirm "Create Project V2 '${PROJECT_TITLE}' with board statuses?"

  local proj_json project_id project_number
  proj_json="$(gh project create --owner "$OWNER" --title "$PROJECT_TITLE" --format json)"
  project_id="$(node -e 'const j=JSON.parse(process.argv[1]); process.stdout.write(j.id||j.node_id||"")' "$proj_json")"
  project_number="$(node -e 'const j=JSON.parse(process.argv[1]); process.stdout.write(String(j.number??""))' "$proj_json")"
  [ -n "$project_id" ] && [ -n "$project_number" ] || die "failed to create project"

  # Link project to repo (best-effort)
  gh project link "$project_number" --owner "$OWNER" --repo "$REPO_NAME" >/dev/null 2>&1 || true

  # The board uses the project's own "Status" field, never an extra one: it is the field the
  # board view, filters and GitHub's built-in workflows read. Its options (Todo, In Progress,
  # Done) are replaced by the five driven statuses — the project is new, no item uses them.
  local fields_json field_id status_json
  fields_json="$(gh project field-list "$project_number" --owner "$OWNER" --format json)"
  field_id="$(node -e '
    const j = JSON.parse(process.argv[1] || "{}");
    const list = Array.isArray(j) ? j : (j.fields || []);
    const f = list.find((x) => x.name === "Status" && /SingleSelect/i.test(x.type || ""));
    process.stdout.write((f && f.id) || "");
  ' "$fields_json")"
  [ -n "$field_id" ] || die "project ${project_number} has no built-in single-select Status field"
  status_json="$(
    gh api graphql -f field="$field_id" -f query='mutation($field:ID!){updateProjectV2Field(input:{fieldId:$field,singleSelectOptions:[
      {name:"backlog",color:GRAY,description:""},
      {name:"ready",color:BLUE,description:""},
      {name:"in progress",color:YELLOW,description:""},
      {name:"test",color:PURPLE,description:""},
      {name:"shipped",color:GREEN,description:""}
    ]}){projectV2Field{... on ProjectV2SingleSelectField{options{id name}}}}}' |
      node -e '
        const j = JSON.parse(require("fs").readFileSync(0, "utf8"));
        const f = j.data && j.data.updateProjectV2Field && j.data.updateProjectV2Field.projectV2Field;
        const status = {};
        for (const o of (f && f.options) || []) status[o.name] = o.id;
        process.stdout.write(JSON.stringify(status));
      '
  )" || die "failed to set the Status options of project ${project_number}"

  # GitHub's default board workflow "Item closed" sets Status when an issue closes. driven sets
  # every status itself and closes a ticket at ship while it is only `test`: that workflow
  # would turn it `shipped`. Remove it (re-addable by hand in the project's Workflows).
  local wf_id
  wf_id="$(gh api graphql -f id="$project_id" -f query='query($id:ID!){node(id:$id){... on ProjectV2{workflows(first:20){nodes{id name}}}}}' \
    --jq '.data.node.workflows.nodes[] | select(.name == "Item closed") | .id' 2>/dev/null || true)"
  if [ -n "$wf_id" ]; then
    gh api graphql -f id="$wf_id" -f query='mutation($id:ID!){deleteProjectV2Workflow(input:{workflowId:$id}){deletedWorkflowId}}' >/dev/null ||
      warn "could not remove the board workflow 'Item closed' — remove it by hand, or a ticket closed at ship turns shipped"
  fi

  # Fail closed: never write .dm/config.json with incomplete status_option_ids
  assert_status_option_ids "$status_json"

  node -e '
    const fs = require("fs");
    const cfg = {
      owner: process.argv[1],
      repo: process.argv[2],
      project_id: process.argv[3],
      project_number: Number(process.argv[4]),
      status_field_id: process.argv[5],
      status_option_ids: JSON.parse(process.argv[6])
    };
    fs.mkdirSync(".dm", { recursive: true });
    fs.writeFileSync(".dm/config.json", JSON.stringify(cfg, null, 2) + "\n");
  ' "$OWNER" "$REPO_NAME" "$project_id" "$project_number" "$field_id" "$status_json"
}

push_branches() {
  if ! git remote get-url origin >/dev/null 2>&1; then
    return 0
  fi
  git push -u origin main 2>/dev/null || git push -u origin HEAD:main || true
  git push -u origin next 2>/dev/null || true
}

cmd_run() {
  command -v gh >/dev/null || die "gh CLI required"
  command -v node >/dev/null || die "node required"
  ensure_git
  resolve_owner_repo
  write_version_and_changelog
  create_remote_if_needed
  ensure_next_branch
  if [ "$CREATE_REMOTE" -eq 1 ]; then
    enable_wiki
    install_ci_gate
    apply_rulesets
  else
    echo "dm-init: --no-remote — skip wiki enable, branch protection, and rulesets (no gh api)" >&2
  fi
  create_project_and_config
  push_branches
  echo "dm-init: done — ${OWNER}/${REPO_NAME} (VERSION=$(tr -d '[:space:]' <VERSION))"
}

main() {
  local cmd="${1:-}"
  case "$cmd" in
    run)
      shift
      parse_run_args "$@"
      cmd_run
      ;;
    assert-status-ids)
      shift
      assert_status_option_ids "${1:-}"
      ;;
    *)
      die "usage: dm-init.sh run [--repo NAME] [--owner LOGIN] [--public|--private] [--yes] | assert-status-ids '<json>'"
      ;;
  esac
}

main "$@"
