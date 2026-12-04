# Prompt: set up Agentic Crafting Table on this Mac

On Linux, follow [docs/setup.md](setup.md) and its **On Linux** section instead.

Copy everything below the line into your coding agent (Claude Code, Codex or
similar) in a terminal on the Mac you want to set up. It follows
[docs/setup.md](setup.md) and stops for the parts only a person can do.

---

You are setting up **Agentic Crafting Table** (ACT), an Electron desktop app, on
this Mac so I can install it with Homebrew and use it with Claude Code and GitHub.
Building it from source is only for working on the app itself, and only if I say so
when you ask. Optional connectors (Codex, Linear, Slack, Notion) are set up
only if I say so when you ask.

Rules:

1. Work step by step. After each step run the check given and show me its output.
   Do not move on while a check fails; fix it or ask me.
2. Never put a secret on a command line, in a file, or in your output. Where a
   command ends in `-w`, run it exactly like that so the Keychain prompts me for the
   value; do not add the value yourself.
3. Sign-ins are mine. When a command opens a browser or asks for a login, stop and
   tell me what to do; continue when I say it is done.
4. Install only what is listed. No `sudo`. Do not change my shell profile beyond
   what Homebrew's nvm instructions require, and show me that edit before making it.
5. If a tool is already installed and its check passes, skip its install.
6. Finish with a short report: what you installed, what I signed in to, what was
   skipped, and anything that still fails.

Steps:

**1. Platform, Homebrew and Git.** Check `uname -m` prints `arm64`. Check
`brew --version`; if Homebrew is missing, stop and give me the install line from
https://brew.sh to run myself. Then `brew install git` (skip if `git --version` works).

**2. The app.** `brew install --cask pelzerim/act/agentic-crafting-table` (skip if
`brew list --cask agentic-crafting-table` succeeds). Check
`/Applications/Agentic Crafting Table.app` exists. Tell me to open it from Applications,
look for a window that says **Create your first project**, and pin it in the Dock. The
cask clears the download quarantine itself; do not run `xattr`. Then ask me whether I
also want to build the app from source to work on it. If not, skip to step 7.

**3. Build tools and Node (building from source only).** Check `xcode-select -p`
prints a path; if not, run `xcode-select --install` and wait for me to finish the
dialog. `brew install nvm` (skip if present). Follow the nvm post-install note so
`nvm` works in a new shell. In the repository directory run `nvm install` and
`nvm use`; check `node --version` prints `v26.8.2` and `npm --version` starts with `11.`.

**4. The repository.** If this directory is not already the ACT checkout, clone
`https://github.com/pelzerim/agentic-crafting-table.git` and work in it. Check out the
newest release: `git checkout "$(git tag --list 'v*' --sort=-v:refname | head -1)"`
(check `git describe --tags` prints a `vX.Y.Z`). Then `npm ci`. Check it ends without errors
(Electron is downloaded and native modules are rebuilt during install; that takes a minute).

**5. Run from source.** Ask me to quit the installed app first. `npm run dev`. Tell me
to look for a window that says **Create your first project**, then quit the app, then
continue.

**6. Install your build.** With the app quit: `npm run package`, then
`npm run install:local -- --applications`, which puts the build where the cask
installed the app. Check the installer prints `Installed …` or `Already up to date`.
Tell me that `brew upgrade --cask agentic-crafting-table` puts the release back over it.

**7. Claude Code.** Check `claude --version`; if missing,
`npm install -g @anthropic-ai/claude-code`. Check `claude --help` mentions
`--session-id`, `--resume`, `--mcp-config` and `--plugin-dir`; if not, update it.
Then run `claude` once so I can sign in; stop and hand it to me; I will type `/exit`.

**8. GitHub.** Check `gh --version`; if missing, `brew install gh`. Run
`gh auth status`; if not logged in, run `gh auth login` (github.com, HTTPS, browser)
and hand it to me. Check `gh auth status` shows the account.

**9. Optional connectors.** Ask me which of these I want, then do only those:
- *Codex:* `npm install -g @openai/codex`, check `codex --version`, run `codex` once
  for me to sign in.
- *Linear:* ask me to create a personal API key in Linear with read access to my
  issues. Run `security add-generic-password -U -s dev.agentcraftingtable.linear -a default -w`
  and hand me the prompt. Check
  `security find-generic-password -s dev.agentcraftingtable.linear -a default`
  finds the entry (no `-w`).
- *Slack:* ask me for a bot or user token with history/read scopes (and
  `users:read`). Run `security add-generic-password -U -s dev.agentcraftingtable.slack -a default -w`
  and hand me the prompt. Check with `find-generic-password` as above.
- *Notion:* `brew install 4ier/tap/notion-cli`, run `notion auth login` and hand
  it to me, check `notion auth status`. Remind me to enable **Read comments** on the
  integration and share each page with it.

**10. Final check.** Run:

```sh
uname -m && git --version && ls -d "/Applications/Agentic Crafting Table.app"
claude --version && gh auth status
codex --version 2>/dev/null; notion auth status 2>/dev/null
security find-generic-password -s dev.agentcraftingtable.linear -a default >/dev/null 2>&1 && echo linear ok
security find-generic-password -s dev.agentcraftingtable.slack -a default >/dev/null 2>&1 && echo slack ok
```

Then tell me to open the app, create a project with a working directory, start an
**Agent session** with Claude, and go to **Settings → Connections** to connect the
accounts we set up. Tell me that the app shows a notice when a newer release exists and
that updating is `brew upgrade --cask agentic-crafting-table` with the app quit. Give me
the report from rule 6.
