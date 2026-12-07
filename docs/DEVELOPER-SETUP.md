# Developer setup

Run this from a terminal on a new machine:

```sh
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Unite-Medical/unite_2_0/main/scripts/setup/unite-setup.sh)"
```

The command substitution keeps the terminal attached for menus and prompts. Do
not use `curl | bash`.

For a private checkout, sign in first, then run the script from GitHub:

```sh
gh auth login
bash -c "$(gh api repos/Unite-Medical/unite_2_0/contents/scripts/setup/unite-setup.sh -H 'Accept: application/vnd.github.raw')"
```

From a checkout, use `npm run setup`.

## What it does

The rerunnable setup guides you through eight steps:

1. Checks system tools and, on apt-based Linux, offers to install only missing
   packages. macOS uses Xcode Command Line Tools; other Linux distributions
   receive a list of missing tools.
2. Installs a checksum-verified GitHub CLI release when needed.
3. Signs in to GitHub, configures GitHub CLI for Git, and reports organization
   access.
4. Prompts for only missing global Git name/email fields.
5. Ensures Node.js 24 is active and adds an idempotent PATH/nvm block to the
   appropriate shell startup file.
6. Selects or clones Unite-Medical repositories under `~/Unite` by default.
   Existing same-origin checkouts are fetched; only clean checkouts on their
   default branch are fast-forwarded. Local changes, other branches, and
   unrelated folders are left untouched.
7. Installs dependencies and prepares local runtime inputs for `unite_2_0`.
8. Optionally signs in to Vercel for the staging project and/or installs Codex.

The terminal UI uses pinned gum v0.17.0 when available, with a plain ANSI/read
fallback. Logs are written to `~/.unite/logs/setup-<timestamp>.log`; failures
show the last 15 lines.

Fresh public checkouts use **empty local stubs**: there is no real inventory or
historical order data. See
[PRIVATE_RUNTIME_CONFIGURATION.md](PRIVATE_RUNTIME_CONFIGURATION.md) before
configuring private runtime data.

## Options

```text
--help              Show options
--yes               Use defaults without prompts; skips optional tools
--dir <path>        Choose the repository folder (also UNITE_SETUP_DIR)
--repos a,b         Clone only the named repositories
--with vercel,codex  Select optional tools, including in --yes mode
--doctor            Check the machine without installing or changing anything
--no-gui            Use plain prompts instead of gum
```

The welcome screen has a Start setup confirmation. The final summary offers to
run `npm test` and start the dev server; both default to no. `--yes` also
approves installing missing apt packages with sudo.

With `--yes`, GitHub must already be authenticated with `gh auth login` or
available through `GH_TOKEN`; setup stops rather than starting an interactive
sign-in.

## Local development and staging

From the cloned main repository:

```sh
cd ~/Unite/unite_2_0
npm run dev
```

Vite proxies `/api` to `http://127.0.0.1:4399` by default; this repository does
not include a local API server. To check the staging proxy manually, run:

```sh
VITE_DEV_API_TARGET=https://staging.unitemedical.net npm run dev
curl localhost:5173/api/health
```

This health request is read-only. **Staging is connected to real
QuickBooks/Stripe/ShipStation/email services; actions there are real. Do not
sign in or perform business actions as part of a connectivity check.**

The setup script never pulls production environment variables, links a
production Vercel project, or deploys. Production deploys are handled only by
Damon or Alex.

## Troubleshooting

- Git Bash, MSYS, and Cygwin are unsupported; use WSL.
- On macOS, finish the Xcode Command Line Tools installer and press Enter when
  setup asks to continue.
- On apt-based Linux, review the package list before approving the sudo install.
- If GitHub access is read-only or unavailable, run `gh auth login` and ask
  Damon (GitHub: `damon-alt`) or Alex for organization access.
- If a checksum download or install fails, check network access and inspect the
  setup log. Rerun the command at any time; completed steps are reused.
