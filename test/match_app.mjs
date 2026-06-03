#!/usr/bin/env node
// End-to-end DOM + interaction test for the politics.of.today candidate matcher.
//
// Loads the live page in headless Chrome (DevTools Protocol, no test deps),
// runs the real match.js, drives the UI, and asserts the matching logic,
// null handling, and withdrawn handling behave correctly.
//
// Usage: BASE_URL=http://127.0.0.1:8088 node test/match_app.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import net from 'node:net';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:8088';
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
		if (msg.method === 'Runtime.exceptionThrown') {
			consoleErrors.push(msg.params?.exceptionDetails?.exception?.description || 'exception');
		}
		if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
			consoleErrors.push((msg.params.args || []).map((a) => a.value).join(' '));
		}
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

// Pick an office, set named axes, run the match, return rendered card names in order.
function runMatchExpr(office, axisValues, skips = []) {
	return `(() => {
		const sel = document.getElementById('pot-office');
		sel.value = ${JSON.stringify(office)};
		sel.dispatchEvent(new Event('change'));
		const set = ${JSON.stringify(axisValues)};
		for (const k of Object.keys(set)) {
			const r = document.getElementById('r_' + k);
			r.value = String(set[k]);
			r.dispatchEvent(new Event('input'));
		}
		for (const k of ${JSON.stringify(skips)}) {
			const cb = document.getElementById('s_' + k);
			cb.checked = true; cb.dispatchEvent(new Event('change'));
		}
		document.getElementById('pot-run').click();
		const cards = Array.from(document.querySelectorAll('#pot-results .pot-card'));
		const ranked = Array.from(document.querySelectorAll('#pot-results .pot-card .pot-card-rank'))
			.map((r) => r.closest('.pot-card').querySelector('.pot-card-name').textContent);
		return {
			resultsText: document.getElementById('pot-results').textContent,
			rankedNames: ranked,
			firstMatchPct: (document.querySelector('#pot-results .pot-match-pct') || {}).textContent || null,
			cardCount: cards.length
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

		// 1. Data + init ran: office picker populated with the 10 offices (+ placeholder).
		const officeCount = await page.waitFor('document.querySelectorAll("#pot-office option").length');
		assert.equal(officeCount, 11, `office picker should have 10 offices + placeholder, got ${officeCount}`);

		// 2. Candidate data fully loaded into the client.
		const counts = await page.evaluate(`(() => ({
			candidates: window.__BALLOT__.candidates.length,
			axes: window.__BALLOT__.axes.length,
			scored: window.__BALLOT__.candidates.filter(c => c.scores.public_investment !== null).length
		}))()`);
		assert.equal(counts.candidates, 45, `expected 45 candidates, got ${counts.candidates}`);
		assert.equal(counts.axes, 7, `expected 7 axes, got ${counts.axes}`);
		assert.equal(counts.scored, 17, `expected 17 scored candidates, got ${counts.scored}`);

		// 3. Attorney General: a strong worker/civil-rights voter ranks Conine #1
		//    (Conine wp10/cr10 vs Cannizzaro wp8/cr10 — closer to a 10/10 voter).
		const ag = await page.evaluate(runMatchExpr('Attorney General', { worker_power: 10, civil_rights: 10 }));
		assert.deepEqual(ag.rankedNames, ['Zach Conine', 'Nicole Cannizzaro'],
			`AG ranking wrong: ${JSON.stringify(ag.rankedNames)}`);
		assert.ok(/^\d+%$/.test(ag.firstMatchPct || ''), `expected a match %, got ${ag.firstMatchPct}`);

		// 4. Flip the voter: a prosecutor/public-safety voter ranks Cannizzaro #1
		//    (safety 10 -> Cannizzaro sm9 beats Conine sm6).
		const agSafety = await page.evaluate(runMatchExpr('Attorney General',
			{ safety_model: 10, worker_power: 3, transparency_style: 3 }));
		assert.equal(agSafety.rankedNames[0], 'Nicole Cannizzaro',
			`safety voter should rank Cannizzaro first, got ${JSON.stringify(agSafety.rankedNames)}`);

		// 5. Null handling: Reno Mayor has 2 scored + several unscored. Unscored
		//    candidates appear but are not ranked, and a non-responder is listed.
		const reno = await page.evaluate(runMatchExpr('Reno Mayor', { worker_power: 6 }));
		assert.deepEqual(reno.rankedNames.slice(0, 2).sort(), ['Devon Reese', 'Kate Marshall'],
			`Reno scored ranking wrong: ${JSON.stringify(reno.rankedNames)}`);
		assert.ok(reno.resultsText.includes('not enough public record'),
			'Reno results should include the unscored section');
		assert.ok(reno.resultsText.includes('Greg Nuttle'), 'unscored Greg Nuttle should be listed');
		assert.equal(reno.rankedNames.includes('Greg Nuttle'), false, 'unscored candidate must not be ranked');

		// 6. Withdrawn handling: Commission D2 -> Kamesch is shown as withdrawn, not ranked.
		const d2 = await page.evaluate(runMatchExpr('Washoe County Commission D2', { growth_governance: 7 }));
		assert.equal(d2.rankedNames[0], 'Marie Rodriguez', 'Rodriguez should be the ranked D2 candidate');
		assert.ok(d2.resultsText.includes('Withdrawn'), 'D2 should show a withdrawn section');
		assert.ok(d2.resultsText.includes('Susan Broili Kamesch'), 'withdrawn Kamesch should be listed');
		assert.equal(d2.rankedNames.includes('Susan Broili Kamesch'), false, 'withdrawn candidate must not be ranked');

		// 7. Skip an issue: skipping every axis yields the "nothing to match on" notice.
		const allSkip = await page.evaluate(runMatchExpr('Governor', {},
			['public_investment', 'growth_governance', 'housing_intervention', 'worker_power', 'civil_rights', 'safety_model', 'transparency_style']));
		assert.ok(allSkip.resultsText.includes('nothing to match on'),
			'skipping all issues should show the nothing-to-match notice');

		// 8. No uncaught JS errors anywhere in the run.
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

run().then(() => console.log('PASS politics.of.today matcher (8 checks)'))
	.catch((error) => { console.error(error.stack || error); process.exitCode = 1; });
