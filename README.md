# MD-CMS

🇬🇧 English · 🇫🇷 [Version française](README.fr.md)

**A Markdown blog CMS, security first.** Readers get a 100% static site served by nginx; writing and management go through a minimal, hardened, self-hosted Node admin.

- **Static for readers**: pre-generated, pre-compressed HTML, published atomically. Nothing to exploit on the public side apart from a few bounded APIs (comments, newsletter, reactions).
- **Only three dependencies**: `nodemailer`, `qrcode-generator`, `sharp`. Everything else (SQLite, encryption, TOTP, WebAuthn, ZIP, CBOR, syntax highlighting, Mermaid) relies on Node itself or on reviewed in-house code.
- **SQLite by default, PostgreSQL or MySQL/MariaDB optional**: a single variable (`DATABASE_URL`) is enough, with a migration script and matching backups. See [docs/BASE-DE-DONNEES.md](docs/BASE-DE-DONNEES.md).
- **Your content stays in files**: articles and pages as Markdown in `posts/` and `pages/`, settings as JSON in `config/`. Versionable, readable, portable.

> The project is written in French (admin interface, documentation, code comments), so the detailed guides linked below are in French. The public side of the blog can be translated (see [docs/LANGUES-SECURITE.md](docs/LANGUES-SECURITE.md)).

> **WordPress import: beta, testers wanted.** The plugin works on WordPress's official demo export and on the repository's test fixtures, but has not been proven on a wide range of real sites yet (Elementor, WooCommerce, ACF…). Try it on your own site, even a small one: the import adds to the blog without touching existing content, and your old site is never modified. Feedback is welcome through [an issue](https://github.com/aurelson101/MD-CMS/issues/new/choose) (template "Test feedback / Retour de test : WordPress import (beta)"). See [Migrating from WordPress](docs/MIGRATION-WORDPRESS.md#tester-la-bêta) (in French).

![WordPress migration: analysis of the export file](docs/img/migration-analyse.webp)

## Features

**Writing**
- Markdown editor with preview, server-side autosave, version history and diff.
- Callouts, highlighted code, Mermaid diagrams rendered as SVG, tables, footnotes, task lists, galleries.
- Scheduled publishing (Paris time), article series, pinned articles, secret review links with remarks.
- Media library: WebP/AVIF conversion, responsive variants, duplicate detection, image import by URL (SSRF-protected).
- **Quality** page: headings, alt texts, broken internal links, with one-click fixes.
- Assisted English translation (Mistral, optional), reviewed before publishing.
- **Themes**: Classic (active) and Aérien (single reading column, serif, light or dark) included; preview before activating, export, import of other themes (styles and page templates, validated, no code executed) ([guide](docs/THEMES.md)).
- **Bundled, activatable plugins**:
  - **SEO & GEO** (on by default, Yoast / Rank Math style): SEO panel in the editor with Google preview, focus keyword plus up to 4 secondary ones, live analysis (SEO, readability with Flesch score, AI engines), internal link suggestions, orphan content report, **404 monitor** with one-click redirect to the closest page, **IndexNow** (Bing, Yandex…) with status and manual send, separate social title/description, search-engine verification tags and `sameAs` profiles, per-content title, meta description, canonical, `noindex`, schema type; bulk editor; **real 301/302/307/308/410 redirects** (nginx snippet validated by a root helper, `.htaccess` on shared hosting), loop detection, CSV import/export; `llms.txt` and AI crawler policy ([guide](docs/SEO.md)).
  - **Backups** (on by default): nightly set (database, content, encrypted secrets, SHA-256 manifest), AES-256-GCM copies to SFTP, S3, WebDAV, Drive…, streamed in 4 MB blocks (no size limit), retention, failure alerts, restore check of every file ([guide](docs/CACHE-BACKUP.md)).
  - **Monetisation** (on by default, each feature still opt-in) and **Cache & CDN** (on by default): the affiliate engine and the cache headers / CDN purge are now plugins too, so they can be turned off from Extensions ([affiliate](docs/AFFILIATE.md), [cache](docs/CACHE-BACKUP.md)).
  - **Third-party plugins** (WordPress-style): drop a folder in `plugins/` or import a `.zip`; it is detected as inactive, then activated after you review its permissions. The code runs **sandboxed** in a separate Node process (read-only access to its own folder, no writes, no subprocess, no secrets), pinned by SHA-256 so any later change suspends it. With explicit `site-*` permissions a plugin can also add head tags, text blocks, new pages or a stylesheet to the published site, as validated declarations (never scripts, raw HTML or external resources). Themes dropped in `themes/` or `data/themes/` are detected the same way ([guide](docs/EXTENSIONS.md)).
  - **WordPress import** (**beta**) (articles, pages, images, comments, menu, SEO descriptions, old URLs redirected), disabled by default, admin only ([guide](docs/MIGRATION-WORDPRESS.md), [extensions](docs/EXTENSIONS.md)).

**Readers**
- Light/dark theme, typo-tolerant local search, offline mode (service worker).
- Moderated threaded comments, reactions, "was this helpful?", double opt-in newsletter with topic choice.
- RSS (global and per tag), JSON Feed, sitemap, `llms.txt` and Markdown versions for AI assistants, JSON-LD (article types, FAQPage), IndexNow.
- **Cookie-free** audience measurement, no IP address stored.

**Security**
- Login: scrypt, mandatory TOTP with **atomic** replay protection (no race possible, even with a remote database), recovery codes, **passkeys** (WebAuthn, user verification required).
- `__Host-` `SameSite=Strict` sessions, CSRF token and `Sec-Fetch-Site` check, nonce-based CSP and Trusted Types in the admin.
- Roles (administrator, editor, moderator), audit log, e-mail alert on sign-in from a new address.
- Customizable admin path and IP allowlist enforced by nginx.
- nginx **WAF** driven from the admin (detect then block, fail2ban banning).
- Secrets encrypted at rest (AES-256-GCM), hardened systemd services (unprivileged, no devices, restricted network), root scripts with a closed grammar.
- Untrusted content under control: Markdown without HTML or dangerous URLs (40 XSS vectors tested), SSRF-protected image import (IPv4 and IPv6), images re-encoded without EXIF/GPS.

**Operations**
- Local, encrypted Git and off-site backups (SQLite, PostgreSQL or MySQL); documented restore, verified automatically.
- Batched site regeneration: ten images uploaded in a row do not trigger ten builds.
- Cache and CDN (Cloudflare, Bunny, Fastly, CloudFront) with automatic purge.
- **System** page: service, disk, certificate, SPF/DKIM/DMARC, backup status.
- Full ZIP export/import of the content.

## Architecture overview

```mermaid
flowchart LR
  L[Reader] -->|HTTPS| N[nginx]
  A[Administrator] -->|HTTPS /admin| N
  N -->|files| D[(static dist/)]
  N -->|/admin, /api| S[Node server 127.0.0.1]
  S --> DB[(SQLite · PostgreSQL · MySQL)]
  S -->|writes| MD[posts/ pages/ config/]
  S -->|runs| B[build.mjs]
  MD --> B -->|atomic switch| D
```

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quick start

Requirement: **Node.js 22.13 or later** (for `node:sqlite`). No database to install: SQLite is the default ([PostgreSQL / MySQL optional](docs/BASE-DE-DONNEES.md)).

```sh
git clone https://github.com/aurelson101/MD-CMS.git && cd MD-CMS
npm ci --omit=dev
node scripts/install.mjs      # wizard: .env, admin account, first site, nginx/systemd files for your domain
```

The wizard prepares a **dedicated server / VPS** (nginx and systemd files for your domain, ready to install) or a local trial. Guide: [docs/INSTALLATION.md](docs/INSTALLATION.md) (in French).

To simply **see the generated site** without the admin:

```sh
npm install
npm run serve                 # builds dist/ and serves it on http://localhost:8080
```

To try the admin on your machine: `node scripts/install.mjs --mode local`, then `node --no-warnings server/server.mjs` (blog and admin on http://localhost:3100).

The wizard prints the administrator's temporary password once; change it at first sign-in, where two-factor authentication is set up.

## Documentation

The guides are written in French.

| Guide | Content |
| --- | --- |
| [Installation](docs/INSTALLATION.md) | Install wizard and Linux server: nginx, systemd, TLS, fail2ban, root scripts |
| [Database](docs/BASE-DE-DONNEES.md) | SQLite, PostgreSQL or MySQL: choice, migration, backups, tests |
| [Configuration](docs/CONFIGURATION.md) | `.env` variables, admin settings, e-mails |
| [Usage](docs/UTILISATION.md) | Writing and publishing, Markdown syntax, article front matter, moderation, newsletter |
| [Extensions](docs/EXTENSIONS.md) | Bundled plugins (enable, disable), third-party plugins (folder `plugins/` or .zip, sandboxed, permissions) and the `site-*` permissions that let a plugin modify the site |
| [Themes](docs/THEMES.md) | Bundled themes, preview, importing and activating a theme: format, templates, security |
| [SEO & GEO](docs/SEO.md) | SEO plugin: editor panel and analysis, redirects (real HTTP codes), sitemap, robots.txt, `llms.txt`, AI crawlers |
| [WordPress migration](docs/MIGRATION-WORDPRESS.md) | WordPress import plugin: articles, images, comments, old URLs |
| [Architecture](docs/ARCHITECTURE.md) | Internals, data, publishing flow |
| [WAF](docs/WAF.md) | nginx web application firewall |
| [Cache and backups](docs/CACHE-BACKUP.md) | CDN, purge, backups and restore |
| [Languages and admin security](docs/LANGUES-SECURITE.md) | Translations, custom admin path, IP allowlist |
| [Monetization](docs/AFFILIATE.md) | Affiliate engine (disabled by default) |

## Tests

```sh
npm test                       # 160+ tests, SQLite only; the browser test is skipped if no Chrome/Chromium/Brave is installed
TEST_PG_URL=postgres://… TEST_MYSQL_URL=mysql://… npm test   # + PostgreSQL and MySQL (test databases, emptied)
```

Continuous integration runs all three engines on real databases on every push. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#10-tests).

## Security

To report a vulnerability, see [SECURITY.md](SECURITY.md). Please do not open a public issue.

## License

[GNU AGPL v3](LICENSE) © Aurélien Husson. If you host a modified version of MD-CMS that other people can access, you must publish your changes under the same license.
