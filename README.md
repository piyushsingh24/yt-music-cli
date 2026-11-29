# ytplay

A terminal YouTube and YouTube Music player built with TypeScript, [yt-dlp](https://github.com/yt-dlp/yt-dlp) and [mpv](https://mpv.io/). It searches with `yt-dlp --flat-playlist --dump-json`, keeps a single mpv process alive over JSON IPC, and drives playback from an Ink TUI.

## Prerequisites

- **Node.js 20 or newer**
- **yt-dlp** — for search and stream resolution
- **mpv** — for playback
- **A JavaScript runtime for yt-dlp-ejs** — Deno 2+ is recommended; Node 20+ or QuickJS can also be used

On Windows, `ytplay` downloads and SHA-256-verifies yt-dlp, mpv (the `mpv-*.7z` player build, not `mpv-dev-*`) and Deno into `./bin` on first run. On Linux and macOS, yt-dlp and Deno are bootstrapped the same way, but **mpv must already be installed** and available on `PATH` (for example `brew install mpv` or your distribution's package manager). Use `--no-bootstrap` to disable all automatic downloads.

## Install

Global install:

```sh
npm install -g @piyushsingh27/ytplay-cli
ytplay
```

Zero-install:

```sh
npx -y @piyushsingh27/ytplay-cli
```

Run `ytplay --help` for the full option list.

## Commands

```sh
ytplay                         # interactive TUI
ytplay search "song name"      # search YouTube
ytplay search "song" --music   # search YouTube Music
ytplay search "song" --json    # machine-readable results
ytplay play <url|video-id|query>
ytplay doctor                  # report binary paths and versions
ytplay bootstrap               # download and verify missing binaries
```

## Global flags

| Flag | Description |
| --- | --- |
| `--bin-dir <dir>` | Directory for downloaded binaries (default: `./bin`) |
| `--cookies-from-browser <browser>` | Forward browser cookies to yt-dlp |
| `--music-search-mode <url\|prefix\|auto>` | YouTube Music search strategy (default: `url`) |
| `--remote-components <component>` | Allow a remote yt-dlp component, e.g. `ejs:github` |
| `--no-bootstrap` | Never download missing binaries |
| `--video` | Allow video output (audio only is the default) |
| `--search-limit <n>` | Default number of search results |
| `--verbose` | Print yt-dlp and mpv logs |

`search` also accepts `--limit <n>`, `--sort <relevance|views|date|duration|title>`, `--music` and `--json`. `play` accepts `--limit <n>`, `--music` and `--start <seconds>`.

## Interactive keybindings

| Key | Action |
| --- | --- |
| `/` | Start a fresh search |
| Enter | Run search / play selected result |
| Tab | Toggle YouTube vs YouTube Music while typing |
| `m` | Toggle source and re-run the current search |
| `s` | Cycle sort order and re-run the current search |
| Up/Down or `k`/`j` | Move result selection |
| `a` / `A` | Queue selected result / queue all results |
| Space | Pause or resume |
| `n` / `p` | Next / previous track |
| Left/Right | Seek -10s / +10s |
| `+` / `-` | Volume up / down |
| `[` / `]` | Move queue cursor |
| `o` / `d` / `D` | Play / remove / clear queue |
| `x` | Stop playback |
| `v` | Toggle yt-dlp/mpv logs |
| `r` | Retry initialization after an error |
| `?` | Toggle help |
| `q` / Ctrl+C | Quit and clean up mpv |

## Development

```sh
npm install
npm run typecheck
npm test
npm run build
```

`YTM_RUN_INTEGRATION=1 npx vitest run tests/integration/smoke.test.ts` runs the OS-level smoke test when the binaries are present in `bin/`.

## License

MIT
