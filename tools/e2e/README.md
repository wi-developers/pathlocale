# End-to-end check of `pathlocale` on a local rig (spec, v2, 2026-11-10)

**Purpose.** One command that opens the real pages in a real headless browser on a local rig and reports what the unit tests cannot see: a `pathlocale` rule that no longer matches anything, a hidden entry that came back, a page where this app throws. Run it before each release and before each Nextcloud major upgrade.

**Assurance level.** Best-effort regression triage on a rig. It does not prove the live site is right. Anything it cannot exercise on the rig is printed as `NOT-COVERED`, never as a pass.

**Out of scope.** The live site: the script refuses any host other than `localhost` or `127.0.0.1`. Also pixel comparison, phones, browsers other than Chrome, the Collabora frame (the rig has no Collabora server), security testing, and anything that saves, creates or uploads.

## Usage

```
node tools/e2e/run.mjs
```

Environment: `RIG_BASE` (default `https://localhost:8444`); `RIG_ENV` (default `C:/path-review/rig35b/.env`, read for `RIG_ADMIN_USER`, `RIG_ADMIN_PASS`, `RIG_USER`, `RIG_USER_PASS`, `RIG_USER_EN`, `RIG_USER_EN_PASS`); `E2E_OUT` (default `e2e-report.json` in the system temp folder); `PUPPETEER_FROM` (default `C:/path-review/loc-tools/browser`, where Puppeteer is installed). Passwords, `process.env` and login form values are never printed or written to the report.

`RIG_USER` and `RIG_USER_EN` are ordinary accounts whose language is set to Arabic and English on the rig (`occ user:setting <user> core lang <ar|en>`). There are two because Nextcloud stores the browser's language on an account's first login, so one account cannot serve both. Without them the ordinary-account checks are `NOT-COVERED`.

Exit code `0` when nothing failed, `1` when a check failed or a rule is unmatched, `2` when the script could not run. `NOT-COVERED` does not change the exit code.

## What it checks

Each check prints `PASS`, `FAIL` or `NOT-COVERED`, then a summary. Each persona has a fresh browser context; the language is requested only with the `Accept-Language` header, never with the switch link.

1. **Guest, login page, Arabic and English:** `html lang`, text direction, the language link and its `href` (read, not clicked), the font in use.
2. **Administrator, Arabic:** the app menu opens; the Files tile exists and is `display: none`; the "More apps" entry, when present, is `display: none`; other tiles are visible. Files still opens by address (a GET). The dashboard, Talk home, Teams, admin Talk, Office, Calendar, Appearance and personal settings load below HTTP 400, with no uncaught error whose stack names this app. Talk's and Teams' icons are drawn. Since 0.1.9: the Calendar "Event" action icon has `filter: invert(1)` on a light background and `none` on a dark one (OS light, OS dark, and an in-page swap of the explicit theme each way; nothing saved), and the other action icons keep `filter: none`; the Talk call timer is left to right, isolated, hours first (on an element injected into the page, because the rig cannot run a call).
3. **Ordinary account, Arabic and English:** the Files tile is hidden; personal settings load.
4. **Rule coverage:** every selector in `css/pathlocale.css` (comments removed, `@supports` blocks opened with a brace-depth parser that respects strings, lists split outside brackets, parentheses and quotes; pseudo-elements and `:hover`, `:focus`, `:focus-visible`, `:active` stripped, duplicates merged) is tried on every visited page, and the highest match count and its page are reported. A selector that matched nothing is `FAIL`, unless it is listed in `EXPECTED_UNMATCHED` with its reason, where it is `NOT-COVERED`. The `@supports` conditions are checked once in the same browser.

**Writes.** The script clicks only the app-menu button, follows no link except by address, and saves nothing. Accepted side effects on the rig, from logging in and opening pages as any user would: sessions and last-login times, and first-visit defaults that Talk or Calendar may create for an account.
