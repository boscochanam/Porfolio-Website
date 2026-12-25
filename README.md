# Bosco Chanam · portfolio

Static Astro site (Astro 7.3.5, pinned) plus a small Cloudflare Worker for API-published pages. Home page plus project pages; no UI framework, about 18 KB of JS on the static pages.

```sh
npm install
npm run dev       # http://localhost:4321
npm run build     # → dist/
npm run preview   # serve dist/
```

## Layout

```
src/
  data/site.ts            all home-page copy: intro, experience, education, papers, recognition, tools, links, sky
  data/pages.ts           hosted pages: sheets, reads, recipes, toys (the cubing sheet)
  content/projects/*.md   one file per project: home list fields + /projects/ card fields
  lib/brands.ts           brand marks (Simple Icons paths, site icons in public/brands/)
  lib/rich.ts             **bold** and [[brand|Label|url]] in copy strings
  components/             Intro, Timeline, ProjectList, Recognition, Tools, Footer (home)
                          ProjectsGrid, ProjectArt, PagesList, PagesGrid, Cubing*; Tile, Brand, Icon (shared)
  pages/                  index, resume, projects/, pages/, pages/cubing/, 404
  scripts/sky/            night-sky engine, scenes and palettes
  scripts/                ruler, slider, nav, cubing, ascii (404)
  styles/                 global.css, resume.css, ruler.css, cubing.css, fonts.css
worker/                   hosted-pages API, password and passkey auth, /p/ routes and /pages/ listing injection
tools/                    publish/list/delete hosted pages; one-time Cloudflare setup
tests/                    node:test coverage for the pages worker
public/brands/            organisation icons (Bharat Forge, Symbiosis, Nous, All India Radio, Flipkart)
design/og-card.html       share card source, rendered to public/og.jpg (1200x630, sky from og-sky.png)
bench/                    performance benchmark
```

## Where to edit

| What | File |
| --- | --- |
| Intro, timeline, education, papers, awards, tools, links | `src/data/site.ts` |
| Inline logos in copy | write `[[brand|Label]]` or `[[brand|Label|url]]`; keys live in `src/lib/brands.ts` |
| Paper and recognition links | add `url` to an item in `src/data/site.ts`; rows without one stay plain |
| Latest résumé PDF | replace `public/resume.pdf` |
| Résumé QR page (PDF + website codes) | `src/pages/resume.astro`, `src/styles/resume.css` |
| Home project rows | `src/content/projects/*.md` (`name`, `short`, `icon`, `home: false` to hide) |
| Project cards on `/projects/` | same files (`title`, `kind`, `summary`, `outcome`, `stack`, `art`) |
| Row icon tiles (brand, calendar, paper, cube) | `src/components/Tile.astro` |
| Cubing sheet copy and cases | `src/data/cubing.ts`, `src/data/cubing-cases.json` |
| Sky scene and look | `sky` in `src/data/site.ts`, looks in `src/scripts/sky/palettes.ts` |
| Share card | `design/og-card.html`, then render to `public/og.jpg` |
| Hosted API pages | `npm run publish`; see below |
| MS applications page | `/ms`: two encrypted files in `public/ms/`, committed to `main` by `ms-share.timer` (`~/Projects/ms-dashboard`), so pull before you push. Do not edit them here. The PIN and Face ID gate is `worker/lib/pins.js`: `/p/ms/__setup` sets the PIN, and the Worker releases the decryption key only after login. |
| Third-party credits | `THIRD_PARTY_NOTICES.md` |

Strings in `site.ts` and project frontmatter may use `**bold**`.

### Adding a static page

1. Add a route under `src/pages/pages/<slug>/`.
2. Add an entry to `src/data/pages.ts`: `type` is `sheet`, `read`, `recipe` or `toy` (shown as Cheat sheet, Read, Recipe, Web toy), `icon` is a `Tile` icon key, `art` an optional preview plate, `updated` is an ISO date.
3. It appears as a card on `/pages/` and as a row in the home Pages section, newest first.

`/projects/` lists only the `src/content/projects/*.md` entries, linked ones first.

### Résumé

`/resume/` is a minimal QR page in the normal content column, linked from the QR icon in the home intro. A switch above the code picks **Résumé PDF** (the default) or **Website**, so only one code is visible at a time. The PDF code opens `/resume.pdf` — the latest PDF, served directly, not an HTML wrapper — and the website code opens the home page. The PDF links back to `boscochanam.com` from its header. Both codes are generated at build time from `site` in `astro.config.mjs`. To update the résumé, replace `public/resume.pdf`.

### Hosted pages (API-published)

Pages published from another system live at `/p/<slug>/` and appear in the **Hosted** section of `/pages/`. They are stored in Workers KV and served by `worker/index.js`, so publishing does not rebuild the site or touch a source file. A page can be public, unlisted, or password-gated.

**One-time setup** (needs a Cloudflare login):

```sh
npx wrangler login
npm run setup
```

`npm run setup` builds, creates the `PAGES` KV namespace, deploys the Worker, generates `PAGES_API_TOKEN` and `PAGES_SESSION_SECRET`, saves the token to `~/.config/bosco-pages/token`, and checks the live API. Re-running it rotates both secrets (existing publisher tokens and page sessions stop working).

**Publish or update** a single HTML file or a directory (the directory needs `index.html` at its root):

```sh
npm run publish -- ./dashboard --slug mscs --title "MSCS dashboard" --password 'a long password'
npm run publish -- ./notes.html --slug notes --title "Notes" --public
```

The CLI uploads assets first and `index.html` last, then removes files that are no longer in the directory. Useful flags: `--ttl 1h` gives the page a lifetime (`90m`, `7d`, `3600`, or `--persistent` to clear); expired pages disappear from `/pages/` and return 404; `--unlisted` hides a page from `/pages/` but leaves it reachable by URL; `--listed` puts it back; `--no-prune` keeps old files; `--dry-run` prints what would be sent. Manage existing pages with:

```sh
npm run publish -- list
npm run publish -- password mscs --password 'new password'
npm run publish -- password mscs --public
npm run publish -- passkey mscs --name "iPhone"
npm run publish -- passkeys mscs
npm run publish -- passkey-remove mscs <id>
npm run publish -- delete mscs
```

Use relative URLs in a published site (`assets/app.css`, not `/assets/app.css`) or build it with `base: '/p/<slug>/'`; root-absolute paths hit the portfolio instead. A self-contained HTML file avoids the issue entirely.

**API.** Mutations need `Authorization: Bearer $PAGES_API_TOKEN`. Public reads need no token.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/pages` | Listed pages (public metadata) |
| `GET` | `/api/pages/<slug>` | One listed page's metadata |
| `PUT` | `/api/pages/<slug>` | Create/update metadata: `title`, `description`, `listed`, `label`, `password` (`null` clears), `expiresAt` (ISO date or `null`), or `ttlSeconds` |
| `PUT` | `/api/pages/<slug>/file/<path>` | Raw file upload (`Content-Type` is preserved; `.html` is always HTML) |
| `GET` | `/api/admin/pages` | All pages, including unlisted |
| `GET` | `/api/admin/pages/<slug>` | One page, including unlisted |
| `GET` | `/api/admin/pages/<slug>/files` | Uploaded file list |
| `GET` | `/api/admin/pages/<slug>/passkeys` | Registered passkeys |
| `POST` | `/api/pages/<slug>/passkeys/enroll` | Create a one-time passkey enrolment link |
| `DELETE` | `/api/pages/<slug>/passkeys/<id>` | Remove a passkey |
| `DELETE` | `/api/pages/<slug>/file/<path>` | Remove one file |
| `DELETE` | `/api/pages/<slug>` | Remove the page and all its files |

Example without the CLI:

```sh
curl -X PUT https://boscochanam.com/api/pages/mscs \
  -H "Authorization: Bearer $PAGES_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"MSCS dashboard","password":"a long password"}'
curl -X PUT https://boscochanam.com/api/pages/mscs/file/index.html \
  -H "Authorization: Bearer $PAGES_API_TOKEN" \
  -H "Content-Type: text/html" \
  --data-binary @dashboard.html
```

Passwords must be at least 4 characters — a 4-digit PIN such as `1738` is allowed but weak, so use a long unique password for anything sensitive. Passwords are stored as PBKDF2-SHA256 hashes with a per-page salt. A correct password sets a signed, `HttpOnly`, `SameSite=Lax` session cookie scoped to `/p/<slug>/` for 7 days; changing or removing the password invalidates existing sessions. Repeated failures wait 2s, 4s, 8s, 16s, 32s and 60s between tries, with a hard cap of 8 attempts per IP per 15 minutes. Visit `/p/<slug>/__logout` to clear a session. Password protection is access control, not encryption: hosted pages share the portfolio origin, so only publish HTML you trust, and remember that anything in KV is readable by the account.

**Face ID / passkeys.** A page can also use a WebAuthn platform passkey — Face ID on iPhone, Touch ID on a Mac, Windows Hello, or a security key. Register one with:

```sh
npm run publish -- passkey mscs --name "iPhone"
```

That prints a one-time link. Open it in Safari on the device (in-app browsers may not expose passkeys), tap **Add Face ID / passkey**, and approve. The page’s login screen then shows **Use Face ID / passkey** alongside the password; either method sets the same session. Passkeys are verified server-side with `@simplewebauthn/server`, require user verification, and only the public key is stored. Removing a passkey or changing the password logs out existing sessions, and removing the last passkey from a page with no password is refused so the page cannot accidentally become public.

Passkeys are bound to the site’s domain, so a passkey registered on the Tailscale demo URL will not work on `boscochanam.com` — enrol again after deploying. Production derives the relying party and origin from the request; behind a proxy such as Tailscale Serve, set `PAGES_RP_ID` and `PAGES_ORIGIN` (for the demo: `claw.tail57bebd.ts.net` and `https://claw.tail57bebd.ts.net:8461`). The enrolment link expires after 15 minutes and works once.

Storage is Workers KV, so a single file is capped at 25 MB (the CLI caps uploads at 20 MB), and edits can take up to a minute to appear at other edge locations. Pages with a lifetime are hidden as soon as `expiresAt` passes, and an hourly Cron Trigger removes their metadata and files. For local work, copy `.dev.vars.example` to `.dev.vars` and run `npm run dev:worker`; plain `npm run dev` is the Astro-only server and does not include `/api/` or `/p/`. Run `npm test` for the Worker tests. After changing Worker code, `npm run deploy` ships it.

### Night sky

Every page sits on a fixed canvas (`Sky.astro`) that draws one scene in lit tiles and glyphs. The scene and its look come from `sky` in `src/data/site.ts`.

- **Preview looks:** open any page with `?scenes` to get a picker of the current scene's looks. The choice is kept for the browser session. `?scene=earth|saturn|sun|deathstar` and `?palette=<look>` override the config for one page load.
- **Add a look:** add an entry under the scene in `palettes.ts`. Each key is a colour ramp (stops from shadow to highlight) or a single colour. The first entry is the scene's default.
- **Add a scene:** write a `Scene` in `src/scripts/sky/scenes/` using the drawing kit (`kit.ts`), register it in `SCENES` in `src/scripts/sky/index.ts`, and give it palettes.
- **Legibility:** the sky holds still at one strength on every page. On phones and tablets Earth is fixed dead centre behind the copy; on desktop it keeps the right-of-centre spot beside the hero. Text that sits straight on the sky dims it locally via the selectors in `CALM` in `Sky.astro`. The small Sun gives way once you scroll past the hero (`?sun=` previews its other styles in `suns.ts`).
- **Motion:** every scene animates at 25 fps, with Earth's globe turning in place. It keeps one fixed spot in the viewport, so scrolling never moves it. `prefers-reduced-motion` makes every scene still; the sky then repaints only when the page moves or resizes.
- **Earth map:** `land.ts` is a 256×128 land bitmap rasterised from Natural Earth 110m land (public domain).

### Ruler labels

The gutter ruler reads section heads marked with `data-ruler="Label"` and `data-nav="hash"` (comma-separated for a shared label). Add a new home section with those attributes and it appears in the ruler without touching the script.

## Performance

The home page is built to feel like a plain HTML page: inline CSS, self-hosted subset fonts, a sky
bundle that does not block text, and per-cell geometry/value caching so the sky only does work that
changes. `bench/bench.py` measures it against a copy of the same page with scripts, canvas and web
fonts removed (5 cold loads, Lighthouse mobile/desktop network and CPU presets; see
`bench/README.md`).

| Median cold load | Phone | Desktop |
| --- | --- | --- |
| First text / largest paint | 252 ms (plain: 256 ms) | 92 ms (plain: 96 ms) |
| Sky on screen | 557 ms | 158 ms |
| Last web font | 936 ms | 289 ms |
| Transferred | 125 KB (81 KB fonts, 15 KB JS) | 129 KB |
| Blocking time after first paint | 117 ms | 0 ms |
| Layout shift (CLS) | 0.002 | 0.051 |

Serif text falls back to width-matched local faces (`size-adjust` in `fonts.css`, measured against
Source Serif 4 at opsz 19) so the font swap does not re-wrap the intro.

Before this work (`baseline-304f1a4.json`) the same phone profile reported first text at 1092 ms,
fonts at 2031 ms, 229 KB transferred and 492 ms of blocking time; desktop was 672 ms / 1024 ms /
279 KB. Runtime frames at 1920×1080 now draw the sky in under 5 ms with no long tasks; the phone's
headless "busy" figure is dominated by software canvas compositing, not script (13–20%).

## Still to fill in

- Real domain in `astro.config.mjs` (`site`): canonical, OG and Twitter URLs are built from it
- `codeUrl` / `demoUrl` / `demoVideo` per project (links stay hidden until set)

## Deploy

The static site works on any static host. The hosted-pages feature needs Cloudflare Workers plus a KV namespace; the one-time `npm run setup` creates both and sets the Worker secrets.

- **Vercel:** import the repo, framework preset *Astro*, build command `npm run build`, output dir `dist`. Hosted pages are not available there.
- **Cloudflare (Workers, Git-connected):** build command `npm run build`, deploy command `npx wrangler deploy`. `wrangler.jsonc` serves `dist/` as static assets, so no adapter is needed. The Worker only runs first on `/api/`, `/p/` and `/pages/`; every other asset stays on the fast static path. Run `npm run setup` once from a logged-in machine to create the `PAGES` KV namespace, deploy, and set `PAGES_API_TOKEN` / `PAGES_SESSION_SECRET`. Commit the KV id it writes into `wrangler.jsonc` so later Git deploys keep the same namespace. Without that file, Cloudflare's auto-setup runs `astro add cloudflare`, which fails because the latest `@astrojs/cloudflare` needs `astro ^7.4`.
- `public/_headers` sets long cache lifetimes for `/_astro`, `/fonts` and `/assets` on Cloudflare (Workers and Pages both read it); other hosts need their own equivalent.
- **Cloudflare Pages (classic):** build command `npm run build`, build output directory `dist`. Pages ignores `wrangler.jsonc` and does not run `worker/index.js`, so hosted pages require the Workers setup above (or a separate Worker route).
- Node 22.12+ is required (Astro 7). `.node-version` pins it for Cloudflare's build image.

After the first deploy, set `site` in `astro.config.mjs` to the real URL and redeploy so canonical and share-card URLs resolve.
