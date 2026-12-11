import { merge, sameData, emptyState } from './model.js';

const API = 'https://api.github.com';

function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function b64decode(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export class SyncError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export function makeGitHubRemote({ owner, repo, path = 'grosz.json', token, fetchImpl = fetch }) {
  const url = `${API}/repos/${owner}/${repo}/contents/${path}`;
  const headers = (accept = 'application/vnd.github+json') => ({
    Authorization: `Bearer ${token}`, Accept: accept, 'X-GitHub-Api-Version': '2022-11-28',
  });

  const get = (u) => fetchImpl(u, { headers: headers(), cache: 'no-store' });

  // GitHub answers 404, not 403, when a token lacks access to a private repo, so a 404 alone cannot
  // tell "no file yet" from "token misconfigured". Probing the repo and its root listing can.
  async function diagnose() {
    const repoRes = await get(`${API}/repos/${owner}/${repo}`);
    if (repoRes.status === 401) return 'GitHub rejected the token: it is expired or mistyped. Create a new one and paste it again.';
    if (!repoRes.ok) {
      return `The token cannot see ${owner}/${repo}. Check Owner and Repo above, and in the token set Repository access to "Only select repositories" with ${repo} selected.`;
    }
    const rootRes = await get(`${API}/repos/${owner}/${repo}/contents/`);
    if (!rootRes.ok) return `The token can see ${owner}/${repo} but not its files. Edit the token: Permissions, Contents, Read and write.`;
    return null;
  }

  async function read() {
    const res = await get(url);
    if (res.status === 404 || res.status === 401 || res.status === 403) {
      const problem = await diagnose();
      if (problem) throw new SyncError(problem, res.status);
      if (res.status === 404) return { data: null, sha: null };
    }
    if (!res.ok) throw new SyncError(`GitHub read failed: ${res.status} ${await res.text()}`, res.status);
    const meta = await res.json();
    // The JSON response leaves content empty for files over 1 MB; the raw media type has no such cap.
    let text;
    if (meta.content && meta.encoding === 'base64') text = b64decode(meta.content);
    else {
      const raw = await fetchImpl(url, { headers: headers('application/vnd.github.raw+json'), cache: 'no-store' });
      if (!raw.ok) throw new SyncError(`GitHub raw read failed: ${raw.status}`, raw.status);
      text = await raw.text();
    }
    return { data: JSON.parse(text), sha: meta.sha };
  }

  async function write(data, sha) {
    const body = { message: `sync ${new Date().toISOString()}`, content: b64encode(JSON.stringify(data)) };
    if (sha) body.sha = sha;
    const res = await fetchImpl(url, { method: 'PUT', headers: headers(), body: JSON.stringify(body) });
    if (res.status === 409 || res.status === 422) return { conflict: true };
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      const problem = await diagnose()
        ?? `The token can read ${owner}/${repo} but not write to it. Edit the token: Permissions, Contents, Read and write.`;
      throw new SyncError(problem, res.status);
    }
    if (!res.ok) throw new SyncError(`GitHub write failed: ${res.status} ${await res.text()}`, res.status);
    const out = await res.json();
    return { conflict: false, sha: out.content.sha };
  }

  return { read, write };
}

// Pull, merge, push. A concurrent push from another device makes the write conflict on sha;
// re-reading and re-merging is safe because merge is idempotent and commutative.
export async function syncOnce(local, remote, attempts = 4) {
  for (let i = 0; i < attempts; i++) {
    const { data, sha } = await remote.read();
    const merged = merge(local, data ?? emptyState());
    if (data && sameData(merged, data)) return { state: merged, pushed: false };
    const res = await remote.write(merged, sha);
    if (!res.conflict) return { state: merged, pushed: true };
    local = merged;
  }
  throw new SyncError('Sync kept conflicting, try again.');
}
