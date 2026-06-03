#!/usr/bin/env node
// End-to-end DOM + interaction test for the politics.of.today candidate matcher.
//
// Loads the live page in headless Chrome (DevTools Protocol, no test deps),
// runs the real match.js, drives the global sliders, and asserts the per-race
// best-match logic, null handling, and withdrawn handling behave correctly.
//
// Usage: BASE_URL=http://127.0.0.1:8080 node test/match_app.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:8080';
const chromeBin = process.env.CHROME_BIN || 'google-chrome';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
	return new Promise((resolve, reject) => {
		const server = net.createServer();
		server.on('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const { port } = server.address();
			server.close(() => resolve(port));
		});
	});
}

async function waitForDevTools(port, proc) {
	const started = Date.now();
	while (Date.now() - started < 8000) {
		if (proc.exitCode !== null) throw new Error(`Chrome exited early (${proc.exitCode})`);
		try { if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) return; } catch (_) {}
		await wait(100);
	}
	throw new Error('timed out waiting for Chrome DevTools');
}

async function connectPage(port) {
	const target = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }).then((r) => r.json());
	const socket = new WebSocket(target.webSocketDebuggerUrl);
	let nextId = 1;
	const pending = new Map();
	const consoleErrors = [];
	socket.addEventListener('message', (event) => {
		const msg = JSON.parse(event.data);
		if (msg.method === 'Runtime.exceptionThrown') consoleErrors.push(msg.params?.exceptionDetails?.exception?.description || 'exception');
		if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') consoleErrors.push((msg.params.args || []).map((a) => a.value).join(' '));
		if (!msg.id || !pending.has(msg.id)) return;
		const w = pending.get(msg.id); pending.delete(msg.id);
		if (msg.error) w.reject(new Error(msg.error.message)); else w.resolve(msg.result);
	});
	await new Promise((resolve, reject) => {
		socket.addEventListener('open', resolve, { once: true });
		socket.addEventListener('error', reject, { once: true });
	});
	const send = (method, params = {}) => {
		const id = nextId++;
		socket.send(JSON.stringify({ id, method, params }));
		return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
	};
	const evaluate = async (expression) => {
		const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
		if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'evaluate failed');
		return r.result.value;
	};
	const waitFor = async (expression, timeoutMs = 4000) => {
		const started = Date.now();
		let last;
		while (Date.now() - started < timeoutMs) {
			last = await evaluate(expression);
			if (last) return last;
			await wait(40);
		}
		throw new Error(`timed out waiting for ${expression}; last=${JSON.stringify(last)}`);
	};
	return { socket, send, evaluate, waitFor, consoleErrors };
}

// Set the global sliders, optionally skip axes, run, and return a probe of one race.
function runForRaceExpr(office, axisValues, skips = []) {
	return `(() => {
		const set = ${JSON.stringify(axisValues)};
		for (const k of Object.keys(set)) {
			const r = document.getElementById('r_' + k);
			r.value = String(set[k]); r.dispatchEvent(new Event('input'));
		}
		for (const k of ${JSON.stringify(skips)}) {
			const cb = document.getElementById('s_' + k);
			cb.checked = true; cb.dispatchEvent(new Event('change'));
		}
		document.getElementById('pot-run').click();
		const sections = Array.from(document.querySelectorAll('.pot-race'));
		const sec = sections.find(s => { const h = s.querySelector('.pot-race-name'); return h && h.textContent === ${JSON.stringify(office)}; });
		const resultsText = document.getElementById('pot-results').textContent;
		if (!sec) return { found: false, races: sections.length, resultsText, best: null, text: '' };
		const bestCard = sec.querySelector(':scope > .pot-card');
		return {
			found: true,
			races: sections.length,
			best: bestCard ? bestCard.querySelector('.pot-card-name').textContent : null,
			bestHasBadge: !!sec.querySelector('.pot-badge.best'),
			bestPct: (sec.querySelector('.pot-match-pct') || {}).textContent || null,
			noScore: !!sec.querySelector('.pot-norace'),
			text: sec.textContent,
			resultsText
		};
	})()`;
}

async function run() {
	const port = await freePort();
	const profile = join(tmpdir(), `pot-test-${process.pid}`);
	const chrome = spawn(chromeBin, [
		'--headless=new', '--disable-gpu', '--disable-dev-shm-usage', '--no-sandbox',
		'--disable-background-networking', '--remote-debugging-address=127.0.0.1',
		`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'
	], { stdio: ['ignore', 'ignore', 'pipe'] });
	let stderr = '';
	chrome.stderr.on('data', (c) => { stderr += c.toString(); });

	try {
		await waitForDevTools(port, chrome);
		const page = await connectPage(port);
		await page.send('Page.enable');
		await page.send('Runtime.enable');
		await page.send('Page.navigate', { url: BASE_URL + '/' });
		await page.waitFor('document.readyState === "complete"');

		// 1. Sliders are always visible (global) and there is no office picker.
		const sliders = await page.waitFor('document.querySelectorAll("#pot-axis-list input[type=range]").length');
		assert.equal(sliders, 7, `expected 7 axis sliders, got ${sliders}`);
		assert.equal(await page.evaluate('!!document.getElementById("pot-office")'), false, 'there should be no office picker (matching is global)');

		// 2. Candidate data fully loaded.
		const counts = await page.evaluate(`(() => ({
			candidates: window.__BALLOT__.candidates.length,
			axes: window.__BALLOT__.axes.length,
			offices: window.__BALLOT__.offices.length,
			scored: window.__BALLOT__.candidates.filter(c => c.scores.public_investment !== null).length
		}))()`);
		assert.equal(counts.candidates, 45, `expected 45 candidates, got ${counts.candidates}`);
		assert.equal(counts.axes, 7, `expected 7 axes, got ${counts.axes}`);
		assert.equal(counts.scored, 17, `expected 17 scored, got ${counts.scored}`);

		// 3. Every race renders as its own block, default sliders (all 5).
		const base = await page.evaluate(runForRaceExpr('Governor', {}));
		assert.equal(base.races, counts.offices, `expected ${counts.offices} race blocks, got ${base.races}`);

		// 4. Global labor/rights voter -> AG best match is Conine (wp10/cr10), with the badge + a %.
		const ag = await page.evaluate(runForRaceExpr('Attorney General', { worker_power: 10, civil_rights: 10 }));
		assert.equal(ag.best, 'Zach Conine', `AG best should be Conine, got ${ag.best}`);
		assert.ok(ag.bestHasBadge, 'best match should carry the "Your best match" badge');
		assert.ok(/^\d+%$/.test(ag.bestPct || ''), `expected a match %, got ${ag.bestPct}`);

		// 5. Same global sliders also pick a Reno Mayor best match (independently).
		const reno = await page.evaluate(runForRaceExpr('Reno Mayor', { worker_power: 10, civil_rights: 10 }));
		assert.ok(['Kate Marshall', 'Devon Reese'].includes(reno.best), `Reno best should be Marshall or Reese, got ${reno.best}`);
		assert.ok(reno.resultsText.includes('Greg Nuttle'), 'unscored Greg Nuttle should still be listed under his race');

		// 6. Flip to a safety voter -> AG best becomes Cannizzaro (sm9 > Conine sm6).
		const agSafety = await page.evaluate(runForRaceExpr('Attorney General', { safety_model: 10, worker_power: 3, transparency_style: 3 }));
		assert.equal(agSafety.best, 'Nicole Cannizzaro', `safety voter AG best should be Cannizzaro, got ${agSafety.best}`);

		// 7. A race with NO scored candidates (State Controller) shows the no-score note,
		//    and the on-ballot names (MacDougall) are still listed.
		const controller = await page.evaluate(runForRaceExpr('State Controller', { worker_power: 6 }));
		assert.ok(controller.noScore, 'State Controller should show the no-score note (all candidates null)');
		assert.equal(controller.best, null, 'State Controller should have no scored best match');
		assert.ok(controller.text.includes('Michael MacDougall'), 'MacDougall should still be listed on the Controller ballot');

		// 8. Withdrawn handling: Commission D2 best = Rodriguez; Kamesch shown as withdrawn, not the match.
		const d2 = await page.evaluate(runForRaceExpr('Washoe County Commission D2', { growth_governance: 7 }));
		assert.equal(d2.best, 'Marie Rodriguez', `D2 best should be Rodriguez, got ${d2.best}`);
		assert.ok(d2.text.includes('Susan Broili Kamesch') && d2.text.includes('Withdrawn'), 'withdrawn Kamesch should be listed under D2');

		// 9. Skipping every issue -> the nothing-to-match notice.
		const allSkip = await page.evaluate(runForRaceExpr('Governor', {},
			['public_investment', 'growth_governance', 'housing_intervention', 'worker_power', 'civil_rights', 'safety_model', 'transparency_style']));
		assert.ok(allSkip.resultsText.includes('nothing to match on'), 'skipping all issues should show the nothing-to-match notice');

		// 10. No uncaught JS errors.
		assert.equal(page.consoleErrors.length, 0, `console errors: ${JSON.stringify(page.consoleErrors)}`);

		page.socket.close();
	} catch (error) {
		if (stderr) process.stderr.write(stderr.split('\n').slice(0, 4).join('\n') + '\n');
		throw error;
	} finally {
		chrome.kill();
		await wait(200);
		try { chrome.kill('SIGKILL'); } catch (_) {}
		try { rmSync(profile, { recursive: true, force: true }); } catch (_) {}
	}
}

run().then(() => console.log('PASS politics.of.today matcher (10 checks)'))
	.catch((error) => { console.error(error.stack || error); process.exitCode = 1; });
