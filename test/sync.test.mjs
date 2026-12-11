import test from 'node:test';
import assert from 'node:assert/strict';
import { syncOnce, makeGitHubRemote } from '../js/sync.js';
import { emptyState, seedCategories, live, uid } from '../js/model.js';

function memoryRemote() {
  const r = { data: null, sha: null, n: 0, writes: 0, beforeWrite: null };
  r.read = async () => ({ data: r.data && structuredClone(r.data), sha: r.sha });
  r.write = async (data, sha) => {
    if (r.beforeWrite) { const f = r.beforeWrite; r.beforeWrite = null; await f(); }
    if (sha !== r.sha) return { conflict: true };
    r.data = structuredClone(data); r.sha = `sha${++r.n}`; r.writes++;
    return { conflict: false, sha: r.sha };
  };
  return r;
}

const addTx = (s, note, t = Date.now()) => {
  const id = uid();
  s.txs[id] = { id, type: 'expense', catId: 'c', amount: 100, currency: 'PLN', note, date: '2026-12-11', createdAt: t, updatedAt: t };
  return id;
};

test('two devices converge, deletions propagate, seeded categories do not duplicate', async () => {
  const remote = memoryRemote();
  let a = seedCategories(emptyState());
  let b = seedCategories(emptyState());
  const idA = addTx(a, 'phone A');
  addTx(b, 'phone B');
  a = (await syncOnce(a, remote)).state;
  b = (await syncOnce(b, remote)).state;
  a = (await syncOnce(a, remote)).state;
  assert.deepEqual(a, b);
  assert.equal(live(a.txs).length, 2);
  assert.equal(live(a.cats).length, live(seedCategories(emptyState()).cats).length);

  b.txs[idA] = { ...b.txs[idA], deleted: true, updatedAt: Date.now() + 1 };
  b = (await syncOnce(b, remote)).state;
  a = (await syncOnce(a, remote)).state;
  assert.equal(live(a.txs).length, 1);
});

test('a write conflict from another device is re-merged, nothing lost', async () => {
  const remote = memoryRemote();
  let a = emptyState();
  let b = emptyState();
  addTx(a, 'A1');
  await syncOnce(a, remote);
  addTx(b, 'B1');
  addTx(a, 'A2');
  remote.beforeWrite = async () => { b = (await syncOnce(b, remote)).state; };
  a = (await syncOnce(a, remote)).state;
  assert.deepEqual(live(a.txs).map((t) => t.note).sort(), ['A1', 'A2', 'B1']);
  assert.deepEqual(live(remote.data.txs).map((t) => t.note).sort(), ['A1', 'A2', 'B1']);
});

test('no push when nothing changed', async () => {
  const remote = memoryRemote();
  const a = emptyState();
  addTx(a, 'x');
  await syncOnce(a, remote);
  const res = await syncOnce(a, remote);
  assert.equal(res.pushed, false);
  assert.equal(remote.writes, 1);
});

test('GitHub remote round-trips UTF-8 and falls back to raw for big files', async () => {
  const files = {};
  const fetchImpl = async (url, opts = {}) => {
    if (url.endsWith('/repos/o/r') || url.endsWith('/repos/o/r/contents/')) return Response.json({});
    const f = files[url];
    if (opts.method === 'PUT') {
      const body = JSON.parse(opts.body);
      if ((f?.sha ?? undefined) !== body.sha) return new Response('conflict', { status: 409 });
      files[url] = { sha: 'abc' + Math.random(), content: body.content };
      return Response.json({ content: { sha: files[url].sha } });
    }
    if (!f) return new Response('nope', { status: 404 });
    const text = Buffer.from(f.content, 'base64').toString('utf8');
    if (opts.headers.Accept.includes('raw')) return new Response(text);
    return Response.json({ sha: f.sha, content: '', encoding: 'none' });
  };
  const remote = makeGitHubRemote({ owner: 'o', repo: 'r', token: 't', fetchImpl });
  const s = emptyState();
  addTx(s, 'żabka – ąęś');
  await syncOnce(s, remote);
  const back = await remote.read();
  assert.equal(live(back.data.txs)[0].note, 'żabka – ąęś');
});

function fakeGitHub({ repoVisible = true, contents = 'write', token = 'ok' }) {
  const repoUrl = 'https://api.github.com/repos/o/r';
  return async (url, opts = {}) => {
    if (token === 'bad') return new Response('Bad credentials', { status: 401 });
    if (!repoVisible) return new Response('Not Found', { status: 404 });
    if (url === repoUrl) return Response.json({ private: true });
    if (contents === 'none') return new Response('Not Found', { status: 404 });
    if (url === `${repoUrl}/contents/`) return Response.json([{ name: 'README.md' }]);
    if (opts.method === 'PUT') {
      return contents === 'read'
        ? new Response('Resource not accessible by personal access token', { status: 403 })
        : Response.json({ content: { sha: 's1' } });
    }
    return new Response('Not Found', { status: 404 });
  };
}

const syncWith = (cfg) => {
  const s = emptyState();
  addTx(s, 'x');
  return syncOnce(s, makeGitHubRemote({ owner: 'o', repo: 'r', token: 't', fetchImpl: fakeGitHub(cfg) }));
};

test('sync errors name the token problem instead of a bare 404', async () => {
  await assert.rejects(syncWith({ repoVisible: false }), /cannot see o\/r.*Only select repositories/);
  await assert.rejects(syncWith({ contents: 'none' }), /can see o\/r but not its files.*Contents, Read and write/);
  await assert.rejects(syncWith({ contents: 'read' }), /can read o\/r but not write/);
  await assert.rejects(syncWith({ token: 'bad' }), /expired or mistyped/);
  assert.equal((await syncWith({})).pushed, true);
});
