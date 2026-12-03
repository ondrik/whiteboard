import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { versionLabel, BUILD, REPO_URL } from '../src/version.js';

test('a deployed build is labelled with its short commit and date, linking to the commit', () => {
  const commit = '1d34170aa0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5';
  assert.deepEqual(versionLabel({ commit, date: '2026-12-03' }), { text: 'version 1d34170 · 2026-12-03', href: `${REPO_URL}/commit/${commit}` });
  assert.equal(versionLabel({ commit }).text, 'version 1d34170');
});

test('without a build (running from a checkout), or a strange one, it says so', () => {
  assert.equal(BUILD, null);
  assert.equal(versionLabel().text, 'development version');
  assert.equal(versionLabel({ commit: '<b>x</b>', date: '2026-12-03' }).href, REPO_URL);
});

test('the Pages workflow writes the build into the line it replaces', () => {
  const wf = readFileSync(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8');
  const src = readFileSync(new URL('../src/version.js', import.meta.url), 'utf8');
  assert.ok(src.includes('export const BUILD = null;'));
  assert.ok(wf.includes('export const BUILD = null;'), 'pages.yml must replace that line');
});
