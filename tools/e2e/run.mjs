// End-to-end check of pathlocale on a LOCAL rig. Spec and usage: README.md next to this file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = (process.env.RIG_BASE ?? 'https://localhost:8444').replace(/\/$/, '');
const OUT = process.env.E2E_OUT ?? path.join(os.tmpdir(), 'e2e-report.json');
const die = (msg) => { console.error('CANNOT RUN: ' + msg); process.exit(2); };

let host;
try { host = new URL(BASE).hostname; } catch { die('RIG_BASE is not a URL'); }
if (!['localhost', '127.0.0.1'].includes(host)) die('this script only runs against localhost or 127.0.0.1');

const envFile = process.env.RIG_ENV ?? 'C:/path-review/rig35b/.env';
if (!fs.existsSync(envFile)) die('RIG_ENV file not found');
const env = Object.fromEntries(fs.readFileSync(envFile, 'utf8').split(/\r?\n/).filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
if (!env.RIG_ADMIN_USER || !env.RIG_ADMIN_PASS) die('RIG_ADMIN_USER or RIG_ADMIN_PASS missing in RIG_ENV');

const require = createRequire(path.join(process.env.PUPPETEER_FROM ?? 'C:/path-review/loc-tools/browser', 'package.json'));
const puppeteer = require('puppeteer-core');

// States the rig cannot show. A listed selector that does match is simply a pass.
const VEILED = 'the veiled state of a Talk home section needs real conversations';
const EXPECTED_UNMATCHED = {
	'html:root .dashboard-section--background[style*="/dashboard/meetings"].dashboard-section--veiled': VEILED,
	'html:root .dashboard-section--background[style*="/dashboard/mentions"].dashboard-section--veiled': VEILED,
	'html:root .dashboard-section--background[style*="/dashboard/reminders"].dashboard-section--veiled': VEILED,
	'html:root .app-menu__grid a.app-item[href="https://apps.nextcloud.com/"]': 'shown only to non-admins when the store link is enabled',
	'html:root #vue-personal-federated p.social-button': 'needs federated sharing settings with social buttons',
	'html:root .call-time__text': 'shown only during a call (the order is checked on an injected element)',
};

/** Selector rules of a stylesheet: comments removed, @supports and @media opened, other at-rules skipped. */
export function selectorsOf(css) {
	const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
	const out = [];
	const blockEnd = (s, open) => { // index of the brace closing the one at `open`, outside strings
		let depth = 0;
		for (let i = open; i < s.length; i++) {
			const c = s[i];
			if (c === '"' || c === "'") { i++; while (i < s.length && s[i] !== c) { if (s[i] === '\\') i++; i++; } continue; }
			if (c === '{') depth++;
			if (c === '}' && --depth === 0) return i;
		}
		return -1;
	};
	const walk = (s) => {
		let i = 0;
		while (i < s.length) {
			const open = s.indexOf('{', i);
			if (open < 0) return;
			const prelude = s.slice(i, open).trim();
			const end = blockEnd(s, open);
			if (end < 0) return;
			if (/^@(supports|media)\b/.test(prelude)) walk(s.slice(open + 1, end));
			else if (!prelude.startsWith('@')) out.push(prelude);
			i = end + 1;
		}
	};
	walk(src);
	return out;
}

/** Splits a selector list on commas outside brackets, parentheses and quotes. */
export function splitList(list) {
	const parts = []; let cur = ''; let depth = 0; let q = '';
	for (const c of list) {
		if (q) { if (c === q) q = ''; cur += c; continue; }
		if (c === '"' || c === "'") q = c;
		if (c === '(' || c === '[') depth++;
		if (c === ')' || c === ']') depth--;
		if (c === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; continue; }
		cur += c;
	}
	if (cur.trim()) parts.push(cur.trim());
	return parts;
}

/** Removes pseudo-elements and interaction states, which querySelectorAll cannot match on a page at rest. */
export const normalize = (sel) => sel.replace(/::[a-z-]+/g, '').replace(/:(hover|focus-visible|focus|active)\b/g, '').replace(/\s+/g, ' ').trim();

const results = [];
const record = (status, name, detail = '') => { results.push({ status, name, detail }); console.log(`${status.padEnd(11)} ${name}${detail ? '  (' + detail + ')' : ''}`); };
const check = (ok, name, detail = '') => record(ok ? 'PASS' : 'FAIL', name, ok ? '' : detail);

const selectors = [...new Set(selectorsOf(fs.readFileSync(path.join(HERE, '..', '..', 'css', 'pathlocale.css'), 'utf8')).flatMap(splitList).map(normalize).filter(Boolean))];
const coverage = new Map(selectors.map((s) => [s, { max: 0, page: '' }]));
const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--ignore-certificate-errors', '--no-sandbox'] });

async function persona(lang, creds, { blockRuntime = false } = {}) {
	const ctx = await browser.createBrowserContext();
	const page = await ctx.newPage();
	await page.setViewport({ width: 1400, height: 1000 });
	await page.setExtraHTTPHeaders({ 'Accept-Language': lang });
	const errors = [];
	const consoleErrors = [];
	const blocked = [];
	page.on('pageerror', (e) => { if (/pathlocale/.test(String(e?.stack ?? e))) errors.push(String(e?.message ?? e).slice(0, 200)); });
	page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
	if (blockRuntime) {
		// fail-safe run (0.1.9): the runtime scripts of this app are not loaded, so only the stylesheet acts (in this browser only; nothing on the rig changes)
		await page.setRequestInterception(true);
		page.on('request', (req) => { if (/\/pathlocale-l10n-[a-z]+\.js/.test(req.url())) { blocked.push(req.url()); req.abort(); } else req.continue(); });
	}
	if (creds) {
		await page.goto(`${BASE}/login`, { waitUntil: 'networkidle2', timeout: 60000 });
		await page.type('input[name=user]', creds.user);
		await page.type('input[name=password]', creds.pass);
		await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 60000 }), page.click('button[type=submit]')]);
		if (/\/login/.test(page.url())) throw new Error('login failed for a rig account');
	}
	return { ctx, page, errors, consoleErrors, blocked };
}

/** Opens a page by address and adds what the rules matched there to the coverage table. Returns the HTTP status. */
async function visit(p, url, label, afterLoad) {
	let status = 0;
	try {
		const res = await p.page.goto(BASE + url, { waitUntil: 'networkidle2', timeout: 45000 });
		status = res?.status() ?? 0;
	} catch (e) { if (e.name !== 'TimeoutError') throw e; status = 200; } // a long-polling page never goes idle: read it as it is
	await new Promise((r) => setTimeout(r, 2500));
	if (afterLoad) await afterLoad();
	await tally(p, label);
	return status;
}

async function tally(p, label) {
	const counts = await p.page.evaluate((list) => list.map((s) => { try { return document.querySelectorAll(s).length; } catch { return -1; } }), selectors);
	counts.forEach((n, i) => { const c = coverage.get(selectors[i]); if (n > c.max) { c.max = n; c.page = label; } if (n === -1) c.invalid = true; });
}

async function openMenu(p) {
	await p.page.click('.app-menu__waffle');
	await p.page.waitForSelector('.app-menu__grid a.app-item', { timeout: 10000 });
	await new Promise((r) => setTimeout(r, 400));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const menuState = (p) => p.page.evaluate(() => {
	const shown = (a) => getComputedStyle(a).display !== 'none';
	const all = [...document.querySelectorAll('.app-menu__grid a.app-item')];
	const files = all.find((a) => (a.getAttribute('href') ?? '').includes('/apps/files/'));
	const more = all.find((a) => (a.getAttribute('href') ?? '').endsWith('/settings/apps'));
	const ae = document.activeElement;
	return {
		total: all.length, visible: all.filter(shown).length, files: files ? shown(files) : null, more: more ? shown(more) : null,
		focusInGrid: !!(ae && ae.classList?.contains('app-item') && ae.closest('.app-menu__grid')),
	};
});

/** Where the keyboard focus is among the visible tiles of the open grid (-1: not on a visible tile). */
const focusAt = (p) => p.page.evaluate(() => {
	const visible = [...document.querySelectorAll('.app-menu__grid > .app-item')].filter((a) => getComputedStyle(a).display !== 'none');
	const ae = document.activeElement;
	return { index: visible.indexOf(ae), hiddenTile: !!(ae?.classList?.contains('app-item') && getComputedStyle(ae).display === 'none'), href: ae?.getAttribute?.('href') ?? ae?.tagName ?? null };
});

// 0.1.9 (C1 of D-NC-059): the runtime hands the menu its list without the Files entry, so the tile is not in the grid at all (the stylesheet rule is
// only the fail-safe). Checked on the open grid: no Files tile, the first row level, the arrow keys move over visible tiles, the titles are those of the
// page's own state list minus Files, and a later full list sent in the page (as core's App Store page does) is filtered again. In-page only, nothing saved.
const checkMenu = async (p, who) => {
	const errorsBefore = p.consoleErrors.length;
	await openMenu(p);
	const m = await menuState(p);
	check(m.files === null, `${who}: Files tile absent from the open grid`, m.files === false ? 'the tile is in the grid, hidden by the stylesheet only (the runtime did not hand over the list)' : 'the tile is in the grid and visible');
	check(m.visible >= 3, `${who}: other tiles visible`, `${m.visible} of ${m.total}`);
	if (m.more !== null) check(m.more === false, `${who}: "More apps" entry hidden`, 'the entry is visible');
	const tops = await p.page.evaluate(() => [...document.querySelectorAll('.app-menu__grid > .app-item')].filter((a) => getComputedStyle(a).display !== 'none').slice(0, 4).map((a) => (a.querySelector('.app-icon') ?? a).getBoundingClientRect().top));
	if (tops.length < 4) record('NOT-COVERED', `${who}: first row of the grid is level`, `only ${tops.length} visible tiles`);
	else check(tops.every((t) => Math.abs(t - tops[0]) <= 0.5), `${who}: the 4 icons of the first row are level (within 0.5 px)`, JSON.stringify(tops));
	const titles = await p.page.evaluate(() => {
		const el = document.getElementById('initial-state-core-apps');
		const state = el ? JSON.parse(atob(el.value)) : null;
		const extra = (h) => h.endsWith('/settings/apps') || h === 'https://apps.nextcloud.com/';
		return {
			state: Array.isArray(state) ? state.filter((a) => !(typeof a?.href === 'string' && a.href.includes('/apps/files/'))).map((a) => a.name) : null,
			grid: [...document.querySelectorAll('.app-menu__grid > .app-item')].filter((a) => !extra(a.getAttribute('href') ?? '')).map((a) => a.getAttribute('title')),
		};
	});
	check(titles.state !== null && JSON.stringify(titles.grid) === JSON.stringify(titles.state), `${who}: grid titles are the state list titles without Files`, JSON.stringify(titles).slice(0, 300));
	// keyboard: Home puts the focus on the first tile, ArrowRight must land on the second visible tile (core moves by index over its list)
	await p.page.evaluate(() => { if (!document.activeElement?.closest?.('.app-menu__grid')) document.querySelector('.app-menu__grid > .app-item[tabindex="0"]')?.focus(); });
	await p.page.keyboard.press('Home');
	await sleep(200);
	const k1 = await focusAt(p);
	await p.page.keyboard.press('ArrowRight');
	await sleep(200);
	const k2 = await focusAt(p);
	check(k1.index === 0 && k2.index === 1 && !k2.hiddenTile, `${who}: ArrowRight from the first tile focuses the second visible tile`, JSON.stringify({ first: k1, after: k2 }));
	const again = await p.page.evaluate(async () => {
		const el = document.getElementById('initial-state-core-apps');
		if (!el || typeof window._nc_event_bus?.emit !== 'function') return null;
		const full = JSON.parse(atob(el.value));
		window._nc_event_bus.emit('nextcloud:app-menu.refresh', { apps: full });
		await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
		const tiles = [...document.querySelectorAll('.app-menu__grid > .app-item')];
		return { fullHasFiles: full.some((a) => typeof a?.href === 'string' && a.href.includes('/apps/files/')), files: tiles.some((a) => (a.getAttribute('href') ?? '').includes('/apps/files/')), tiles: tiles.length };
	});
	check(again !== null && again.fullHasFiles && !again.files, `${who}: a later full list sent in the page is filtered again (no Files tile after two frames)`, JSON.stringify(again));
	const added = p.consoleErrors.slice(errorsBefore);
	check(added.length === 0, `${who}: no console error during the menu checks`, added.join(' | ').slice(0, 300));
};

/** 0.1.9: on Files pages the menu opens with the focus on a tile of the grid (in 0.1.8 the active tile was the hidden Files tile). */
const checkFilesPageFocus = async (p, who) => {
	await openMenu(p);
	await sleep(300);
	const m = await menuState(p);
	check(m.focusInGrid, `${who}: on a Files page the menu opens with the focus on a grid tile`, JSON.stringify(await focusAt(p)));
	check(m.files === null, `${who}: on a Files page the Files tile is absent from the grid`, m.files === false ? 'hidden by the stylesheet only' : 'visible');
};

async function guest(lang, other, dir) {
	const p = await persona(lang);
	const status = await visit(p, '/login', `guest ${lang} /login`);
	const s = await p.page.evaluate(() => ({
		lang: document.documentElement.lang,
		dir: getComputedStyle(document.body).direction,
		font: getComputedStyle(document.body).fontFamily,
		link: document.querySelector('.pathlocale-switch')?.getAttribute('href') ?? '',
	}));
	check(status < 400, `guest ${lang}: login page loads`, `HTTP ${status}`);
	check(s.lang === lang, `guest ${lang}: html lang`, s.lang);
	check(s.dir === dir, `guest ${lang}: text direction`, s.dir);
	check(s.font.includes('IBM Plex Sans Arabic'), `guest ${lang}: font`, s.font.slice(0, 80));
	check(s.link.includes(`/apps/pathlocale/lang/${other}`), `guest ${lang}: language link points to ${other}`, s.link);
	check(p.errors.length === 0, `guest ${lang}: no error from this app`, p.errors.join(' | '));
	await p.ctx.close();
}

async function admin() {
	const p = await persona('ar', { user: env.RIG_ADMIN_USER, pass: env.RIG_ADMIN_PASS });
	let status = await visit(p, '/index.php/apps/dashboard/', 'admin dashboard + menu', () => checkMenu(p, 'admin'));
	check(status < 400, 'admin: dashboard loads', `HTTP ${status}`);
	status = await visit(p, '/index.php/apps/files/', 'admin /apps/files', () => checkFilesPageFocus(p, 'admin'));
	check(status < 400 && p.page.url().includes('/apps/files'), 'admin: Files opens by address', `HTTP ${status}`);
	const support = await p.page.evaluate(() => ({ has: CSS.supports('selector(:has(*))'), mask: CSS.supports('mask-image: none') || CSS.supports('-webkit-mask-image: none') }));
	check(support.has && support.mask, 'browser supports the @supports conditions of the stylesheet', JSON.stringify(support));
	for (const [url, label] of [['/index.php/apps/office/', 'Office'], ['/index.php/apps/calendar/', 'Calendar'], ['/index.php/settings/admin/talk', 'admin Talk'], ['/index.php/settings/user', 'personal settings'], ['/index.php/settings/user/theming', 'Appearance'], ['/index.php/settings/user/privacy', 'Privacy (personal)'], ['/index.php/settings/user/sharing', 'Sharing']]) {
		status = await visit(p, url, `admin ${url}`);
		check(status < 400, `admin: ${label} loads`, `HTTP ${status}`);
		if (label === 'Calendar') {
			const current = await p.page.evaluate(() => !!document.querySelector('.app-menu__current-app'));
			check(current, 'admin: on Calendar the header shows the current-app label', 'no .app-menu__current-app');
		}
	}
	status = await visit(p, '/index.php/apps/spreed/', 'admin Talk home');
	const talk = await p.page.evaluate(() => [...document.querySelectorAll('.dashboard-section--background[style*="/dashboard/"]')].map((e) => { const b = getComputedStyle(e, '::before'); return (b.maskImage || b.webkitMaskImage || '').includes('data:image/svg'); }));
	check(status < 400, 'admin: Talk home loads', `HTTP ${status}`);
	if (talk.length === 0) record('NOT-COVERED', 'admin: Talk home icons', 'no picture section on this account');
	else check(talk.every(Boolean), 'admin: Talk home icons are drawn', `${talk.filter(Boolean).length} of ${talk.length}`);
	status = await visit(p, '/index.php/apps/circles/teams/', 'admin Teams');
	const teams = await p.page.evaluate(() => { const i = document.querySelector('img[src*="/img/teams-illustration.svg"]'); return i ? getComputedStyle(i).visibility : null; });
	check(status < 400, 'admin: Teams loads', `HTTP ${status}`);
	if (teams === null) record('NOT-COVERED', 'admin: Teams banner icon', 'no banner picture on this page state');
	else check(teams === 'hidden', 'admin: Teams picture replaced by the icon', teams);
	await timerOrder(p);
	await eventIcon(p);
	check(p.errors.length === 0, 'admin: no error from this app', p.errors.join(' | '));
	await p.ctx.close();
}

/** 0.1.9: the Talk call timer reads left to right in an Arabic page. A call cannot run on the rig, so a timer element is injected (in the page only) into Talk home. */
async function timerOrder(p) {
	const r = await p.page.evaluate(() => {
		const s = document.createElement('span');
		s.className = 'call-time__text';
		s.textContent = '1 : 00 : 14';
		const host = document.createElement('div');
		host.dir = 'rtl';
		host.append('مدة ', s, ' دقيقة');
		document.body.append(host);
		const at = (i) => { const g = document.createRange(); g.setStart(s.firstChild, i); g.setEnd(s.firstChild, i + 1); return g.getBoundingClientRect().left; };
		const out = { pageDir: getComputedStyle(document.body).direction, dir: getComputedStyle(s).direction, bidi: getComputedStyle(s).unicodeBidi, first: at(0), last: at(s.textContent.length - 1) };
		host.remove();
		return out;
	});
	check(r.dir === 'ltr' && r.bidi === 'isolate', 'admin: call timer is left to right and isolated (injected element)', JSON.stringify(r));
	check(r.first < r.last, 'admin: call timer shows hours first, from the left (injected element)', JSON.stringify(r));
}

/** 0.1.10: the Calendar "Event" action icon (white file) is drawn like a grid icon: masked by its file, in the same colour and gradient as the grid icons of the same page, no filter;
 * other action icons are untouched (no filter, no mask). Theme swaps are in the page only, nothing is saved. */
async function eventIcon(p) {
	const read = async (scheme, swap) => {
		await p.page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
		await visit(p, '/index.php/apps/dashboard/', `admin dashboard + menu (${scheme}${swap ? ', explicit ' + swap : ''})`, async () => {
			if (swap) {
				await p.page.evaluate((t) => {
					const b = document.body;
					for (const a of [...b.attributes]) if (a.name.startsWith('data-theme-')) b.removeAttribute(a.name);
					b.setAttribute(`data-theme-${t}`, '');
					b.dataset.themes = t;
				}, swap);
			}
			await openMenu(p);
		});
		return p.page.evaluate(() => {
			const imgs = [...document.querySelectorAll('.app-menu-actions .app-action-icon__img')];
			const ev = imgs.find((i) => (i.getAttribute('style') ?? '').includes('/calendar/img/calendar.svg'));
			const grid = document.querySelector('.app-menu__grid .app-icon__img');
			const look = (el) => { const s = getComputedStyle(el); return { filter: s.filter, mask: s.maskImage || s.webkitMaskImage || 'none', color: s.backgroundColor, image: s.backgroundImage }; };
			return { event: ev ? look(ev) : null, grid: grid ? look(grid) : null, others: imgs.filter((i) => i !== ev).map(look) };
		});
	};
	const colours = new Set();
	for (const [scheme, swap] of [['light', null], ['dark', null], ['light', 'dark'], ['dark', 'light']]) {
		const r = await read(scheme, swap);
		const name = `admin: Event action icon, OS ${scheme}${swap ? ', theme ' + swap : ''}`;
		if (r.event === null) { record('NOT-COVERED', name, 'no Calendar action in the menu (Calendar older than 6.7?)'); continue; }
		const e = r.event;
		check(e.filter === 'none' && e.mask.includes('/calendar/img/calendar.svg'), `${name}: masked by its file, no filter`, JSON.stringify(e));
		check(r.grid !== null && e.color === r.grid.color && e.image === r.grid.image, `${name}: same colour and gradient as the grid icons`, JSON.stringify({ event: e, grid: r.grid }));
		check(r.others.every((o) => o.filter === 'none' && o.mask === 'none'), `${name}: other action icons unchanged`, JSON.stringify(r.others));
		colours.add(e.color);
	}
	if (colours.size) check(colours.size === 2, 'admin: Event action icon colour differs between light and dark (the theme decides it)', JSON.stringify([...colours]));
	await p.page.emulateMediaFeatures([]);
}

/** 0.1.9 fail-safe run: the runtime scripts of this app are aborted in the browser, so only the stylesheet acts; the Files tile must then be in the grid and display: none (this visit also keeps the stylesheet rule in the coverage table). */
async function failSafe() {
	const p = await persona('ar', { user: env.RIG_ADMIN_USER, pass: env.RIG_ADMIN_PASS }, { blockRuntime: true });
	let m = null;
	const status = await visit(p, '/index.php/apps/dashboard/', 'fail-safe admin dashboard + menu (runtime blocked)', async () => { await openMenu(p); m = await menuState(p); });
	const runtime = await p.page.evaluate(() => !!window._oc_l10n_registry_translations?.__pathlocale);
	check(status < 400, 'fail-safe: dashboard loads with the runtime blocked', `HTTP ${status}`);
	check(p.blocked.length > 0 && !runtime, 'fail-safe: the runtime scripts were not loaded', JSON.stringify({ blocked: p.blocked.length, runtime }));
	check(m?.files === false, 'fail-safe: Files tile present and display: none (stylesheet rule alone)', m?.files === null ? 'the tile was not found: the markup may have changed' : 'the tile is visible');
	check(p.errors.length === 0, 'fail-safe: no error from this app', p.errors.join(' | '));
	await p.ctx.close();
}

// One account per language: Nextcloud stores the browser's language on an account's first login, so one account cannot serve both.
async function ordinary(lang, user, pass) {
	if (!user || !pass) { record('NOT-COVERED', `ordinary ${lang}: all checks`, 'the account for this language is not set in RIG_ENV'); return; }
	const p = await persona(lang, { user, pass });
	await visit(p, '/index.php/apps/dashboard/', `ordinary ${lang} dashboard + menu`, () => checkMenu(p, `ordinary ${lang}`));
	const htmlLang = await p.page.evaluate(() => document.documentElement.lang);
	check(htmlLang === lang, `ordinary ${lang}: page language`, htmlLang);
	const status = await visit(p, '/index.php/settings/user', `ordinary ${lang} personal settings`);
	check(status < 400, `ordinary ${lang}: personal settings load`, `HTTP ${status}`);
	check(p.errors.length === 0, `ordinary ${lang}: no error from this app`, p.errors.join(' | '));
	await p.ctx.close();
}

try {
	await guest('ar', 'en', 'rtl');
	await guest('en', 'ar', 'ltr');
	await admin();
	await failSafe();
	await ordinary('ar', env.RIG_USER, env.RIG_USER_PASS);
	await ordinary('en', env.RIG_USER_EN, env.RIG_USER_EN_PASS);
	for (const [sel, c] of coverage) {
		if (c.invalid) record('FAIL', `rule is not a valid selector: ${sel}`);
		else if (c.max > 0) record('PASS', `rule matches: ${sel}`, '');
		else if (EXPECTED_UNMATCHED[sel]) record('NOT-COVERED', `rule: ${sel}`, EXPECTED_UNMATCHED[sel]);
		else record('FAIL', `rule matched nothing: ${sel}`, 'on any visited page');
	}
} catch (e) {
	await browser.close();
	die(String(e?.message ?? e).slice(0, 300));
}
await browser.close();

const tally_ = (s) => results.filter((r) => r.status === s).length;
fs.writeFileSync(OUT, JSON.stringify({ base: BASE, results, coverage: [...coverage].map(([selector, c]) => ({ selector, ...c })) }, null, 1));
console.log(`\nSUMMARY  PASS ${tally_('PASS')}  FAIL ${tally_('FAIL')}  NOT-COVERED ${tally_('NOT-COVERED')}  report: ${OUT}`);
process.exit(tally_('FAIL') ? 1 : 0);
