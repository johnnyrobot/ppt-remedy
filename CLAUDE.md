# Agent rules

These rules apply to every agent working in this repo. They override defaults.

## Public repo: neutral naming

This repo is public. Every word you write (code, docs, tests, fixtures, filenames, branch names, commit messages, PR text, review replies) uses neutral or synthetic names. Use placeholders such as `example.com`, `127.0.0.1`, `localhost`, "a presenter" or "Picture 3". Institution, client and person names, private hostnames, email addresses (GitHub and Anthropic noreply addresses excepted) and personal paths (`/Users/<name>/…`) never appear.

### Client-term guard

`tools/check_client_terms.py` scans tracked files and paths in CI. Its salt, term hashes and allow-list of grandfathered lines live only in three GitHub Actions secrets: `CLIENT_TERMS_SALT`, `CLIENT_TERMS_HASHES` and `CLIENT_TERMS_ALLOWLIST`. The repo holds no term, hash or salt, so keep it that way: no digests in code, tests, docs, commits or PR text.

- A CI hit is a blocker: reword the line. The report gives only `path:line`, and term-bearing paths are redacted to a digest.
- Without the env vars, a local run prints a notice and skips. CI on `main` and same-repo PRs fails when any secret is missing; fork PRs skip.
- Tests use a synthetic salt and made-up terms only.
- Only the maintainer regenerates the secrets, from a clean checkout of `main`: put the terms, one per line, in a file outside the repo, then run `python3 tools/check_client_terms.py make-secrets <terms-file>`. It prints `NAME=value` lines for a fresh random salt, the term hashes and the allow-list of current hits. Redirect that output to a file in `$TMPDIR`, load it with `gh secret set -f <that-file>`, then delete the file. Regenerating replaces all three secrets together. Agents never run it with real terms.
- The allow-list matches a line by path and exact text, so one grandfathered line also covers identical copies in the same file. Shrink it by rewording those lines and regenerating.

The guard never sees commit messages, branch names or PR text; keeping those neutral is your job.

## Engineering workflow

Run as the `claude` provider. Use the mattpocock-skills for engineering work:

- `mattpocock-skills:tdd` for features and bug fixes (red, then green).
- `mattpocock-skills:diagnosing-bugs` before changing code to fix a bug.
- `mattpocock-skills:code-review` for every PR (see Pull requests).
- `mattpocock-skills:pr` to write every PR body.

Read `CONTRIBUTING.md` and the spec it names before changing behaviour; its rules on feature flags, shared limits and "indeterminate, never passed" are binding.

## Commands

| Task | Command |
| --- | --- |
| Install (Node from `.nvmrc`) | `npm ci` |
| Unit and package tests | `npm test` |
| Full gate: typecheck, tests, build | `npm run check` |
| Production build of the web UI | `npm run build` |
| Vite UI on `localhost:5173` | `npm run dev` |
| Worker with built UI and API on `localhost:8787` | `npm run build && npm run dev:api` |
| Regenerate synthetic fixture decks | `python3 -m venv .venv && .venv/bin/python -m pip install python-pptx`, then `.venv/bin/python fixtures/generate.py` (what `npm run fixtures` runs) |
| Client-term guard tests (the guard itself needs the secrets; see above) | `python3 -m unittest discover -s tools -p 'test_*.py'` |

Fixture regeneration must leave the expected inventories unchanged; `npm test` proves it.

## Models

- Reach models only through the loopback tunnels `127.0.0.1:12346` and `127.0.0.1:12345`.
- Send `"stream": true` on every request.
- Use the model tags the tunnels serve; never a `:cloud` tag.
- If a tunnel is down, report it and stop.
- Hard limits: run no model process on this machine (Ollama, MLX, llama.cpp and the like) and send nothing to port 11434.

## Sandbox and account isolation

Work inside this repo and its worktrees; that is the whole boundary.

- Home and account-level files stay untouched: `~/.ssh`, `~/.aws`, `~/.config`, `~/Library`, the keychain, `~/.gitconfig`, `~/.npmrc`, `~/.coderabbit`, shell rc files, other projects.
- Plain standalone `git`, `gh`, `coderabbit` and `cr` commands run outside the sandbox, so its file rules don't bind them. Pass them only files inside this worktree or `$TMPDIR`. This rule is binding; the deny list in `.claude/settings.json` is a best-effort backstop.
- Use only the git/gh access you are given. No `security` command, browser profiles or other tokens.
- Keep installs project-local. No global installs, deploys (`wrangler deploy`) or secret changes.
- Test a block with a non-existent canary path; never read a real account file, even to prove a deny.
- Put scratch files in `$TMPDIR` and delete them when done.

## git and gh

- Run every git command as a plain command starting with `git`: one command per call, no chains, pipes, subshells, heredocs or env-variable prefixes.
- Commit as the noreply identity `174211481+johnnyrobot@users.noreply.github.com`. It is already configured for you; leave `git config` unchanged. If a commit shows any other address, stop and report it.
- Before every push, run `git log --format='%ae %ce' origin/main..HEAD`. Every line must be the noreply address.
- Pass PR, issue and commit text with `--body-file` (or `-F`), written with the editor tool inside the worktree or `$TMPDIR`.
- Push `main` only fast-forward; never force-push it. Never push `refs/codeden/*`.
- Delete remote branches only when asked, and never with a colon refspec (`git push origin :branch`).

## Pull requests

Open a PR as a draft, then make it ready only when it is reviewed and green:

1. Run `coderabbit review --agent --base main --gate major` as a plain command. Exit 2 means a major or critical finding. If local `main` lags, pass `--base origin/main`. If the CLI is refused for quota, write "CLI refused (quota)" in the PR body and rely on the CodeRabbit GitHub check.
2. Run `mattpocock-skills:code-review` alongside it.
3. Fix or answer every finding from both in the PR body.
4. The CodeRabbit app skips drafts: comment `@coderabbitai review` on the draft PR to get its review and check.
5. Grep the diff and the PR body for names, hostnames, emails and personal paths (see Public repo).
6. Run `gh pr ready` once every check is green, including CI and the CodeRabbit check.
