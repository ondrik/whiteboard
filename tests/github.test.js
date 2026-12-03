import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GitHub, isConflict, isSafePath, bytesToBase64 } from '../src/github.js';

/** A fake fetch: answers by "METHOD path" from `routes`, records the calls. */
function fake(routes) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const u = new URL(url);
    const key = `${init.method} ${u.pathname}${u.search}`;
    calls.push({ key, init, body: init.body ? JSON.parse(init.body) : undefined });
    const r = routes[key];
    if (!r) return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
    const [status, data] = typeof r === 'function' ? r(init) : r;
    return new Response(status === 204 ? null : JSON.stringify(data), { status });
  };
  return { fetchImpl, calls };
}

const b64 = (s) => bytesToBase64(new TextEncoder().encode(s));

test('a file is read as text, with its sha; a missing one is null', async () => {
  const { fetchImpl, calls } = fake({
    'GET /repos/o/r/contents/boards/a%20b.svg?ref=main': [200, { type: 'file', sha: 'f'.repeat(40), size: 9, encoding: 'base64', content: b64('<svg>č</svg>') }],
  });
  const gh = new GitHub('tok', fetchImpl);
  assert.deepEqual(await gh.getFile('o', 'r', 'boards/a b.svg', 'main'), { text: '<svg>č</svg>', sha: 'f'.repeat(40) });
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok');
  assert.equal(await gh.getFile('o', 'r', 'nothing.svg', 'main'), null);
});

test('a file over 1 MB comes from the blob API', async () => {
  const sha = 'a'.repeat(40);
  const { fetchImpl } = fake({
    'GET /repos/o/r/contents/big.svg?ref=main': [200, { type: 'file', sha, size: 2e6, encoding: 'none', content: '' }],
    [`GET /repos/o/r/git/blobs/${sha}`]: [200, { content: b64('big') }],
  });
  assert.equal((await new GitHub('t', fetchImpl).getFile('o', 'r', 'big.svg', 'main')).text, 'big');
});

test('a write sends the old sha; a changed file is a conflict', async () => {
  const { fetchImpl, calls } = fake({
    'PUT /repos/o/r/contents/b.svg': (init) => (JSON.parse(init.body).sha === 'old'
      ? [409, { message: 'b.svg does not match 1234' }]
      : [200, { content: { sha: 'new' }, commit: { sha: 'c', html_url: 'https://github.com/o/r/commit/c' } }]),
  });
  const gh = new GitHub('t', fetchImpl);
  const r = await gh.putFile('o', 'r', 'b.svg', { text: 'x', message: 'm', branch: 'main', sha: 'current' });
  assert.equal(r.sha, 'new');
  assert.deepEqual(calls[0].body, { message: 'm', content: b64('x'), branch: 'main', sha: 'current' });
  const e = await gh.putFile('o', 'r', 'b.svg', { text: 'x', message: 'm', branch: 'main', sha: 'old' }).catch((x) => x);
  assert.ok(isConflict(e));
});

test('names that could leave the repository are refused before any request', async () => {
  const { fetchImpl, calls } = fake({});
  const gh = new GitHub('t', fetchImpl);
  for (const [owner, name, path] of [['o', 'r', '../x.svg'], ['o', 'r', 'a/%2e%2e/b'], ['o/x', 'r', 'a'], ['o', '..', 'a'], ['o', 'r', 'a\\b']]) {
    await assert.rejects(gh.getFile(owner, name, path, 'main'));
  }
  assert.equal(calls.length, 0);
  assert.ok(isSafePath('boards/my board.svg'));
});

test('the .svg files of a branch', async () => {
  const { fetchImpl } = fake({
    'GET /repos/o/r/git/trees/main?recursive=1': [200, { truncated: false, tree: [
      { type: 'blob', path: 'README.md', sha: '1', size: 3 },
      { type: 'tree', path: 'boards', sha: '2' },
      { type: 'blob', path: 'boards/a.svg', sha: '3', size: 30 },
      { type: 'blob', path: 'b.SVG', sha: '4', size: 40 },
    ] }],
  });
  const r = await new GitHub('t', fetchImpl).svgFiles('o', 'r', 'main');
  assert.deepEqual(r.files.map((f) => f.path), ['boards/a.svg', 'b.SVG']);
});
