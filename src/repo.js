// Lectura pública del repositorio (sin escritura y sin claves expuestas).
const CACHE_TTL_MS = 60000;
const REPO_PATTERN = /^[A-Za-z0-9._-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;

const cache = new Map();

async function ghFetch(path, token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'glenis-ia',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`https://api.github.com${path}`, { headers, signal: AbortSignal.timeout(12000) });
  return res;
}

async function repoStatus(name, { token = process.env.GITHUB_TOKEN, now = Date.now() } = {}) {
  if (typeof name !== 'string' || !REPO_PATTERN.test(name.trim())) {
    const err = new Error('Formato de repositorio inválido: usa propietario/nombre.');
    err.status = 400;
    throw err;
  }

  const key = name.trim().toLowerCase();
  const hit = cache.get(key);
  if (hit && now - hit.fetchedAt < CACHE_TTL_MS) {
    return { ...hit.value, cached: true };
  }

  const repoRes = await ghFetch(`/repos/${key}`, token);
  if (repoRes.status === 404) {
    const value = {
      found: false,
      reason: 'not_found',
      message: 'El repositorio no existe o es privado: la lectura pública no puede verlo.',
      fetchedAt: now,
    };
    cache.set(key, { value, fetchedAt: now });
    return { ...value, cached: false };
  }
  if (repoRes.status === 403 || repoRes.status === 429) {
    const value = {
      found: false,
      reason: 'rate_limited',
      message: 'GitHub limitó las consultas anónimas. Espera un minuto o define GITHUB_TOKEN en el servidor.',
      fetchedAt: now,
    };
    cache.set(key, { value, fetchedAt: now });
    return { ...value, cached: false };
  }
  if (!repoRes.ok) {
    const err = new Error(`GitHub respondió ${repoRes.status}.`);
    err.status = 502;
    throw err;
  }

  const repo = await repoRes.json();
  const [commitsRes, pullsRes] = await Promise.all([
    ghFetch(`/repos/${key}/commits?per_page=5`, token),
    ghFetch(`/repos/${key}/pulls?state=open&per_page=5`, token),
  ]);

  const commits = commitsRes.ok
    ? (await commitsRes.json()).map((c) => ({
        sha: String(c.sha || '').slice(0, 7),
        message: String((c.commit && c.commit.message) || '').split('\n')[0].slice(0, 120),
        author: (c.commit && c.commit.author && c.commit.author.name) || '',
        date: (c.commit && c.commit.author && c.commit.author.date) || null,
        url: c.html_url,
      }))
    : [];

  const pulls = pullsRes.ok
    ? (await pullsRes.json()).map((p) => ({
        number: p.number,
        title: String(p.title || '').slice(0, 120),
        user: (p.user && p.user.login) || '',
        draft: Boolean(p.draft),
        updatedAt: p.updated_at,
        url: p.html_url,
      }))
    : [];

  const value = {
    found: true,
    repo: {
      fullName: repo.full_name,
      private: Boolean(repo.private),
      defaultBranch: repo.default_branch,
      pushedAt: repo.pushed_at,
      stars: repo.stargazers_count,
      url: repo.html_url,
      openIssues: repo.open_issues_count,
    },
    commits,
    pulls,
    fetchedAt: now,
  };
  cache.set(key, { value, fetchedAt: now });
  return { ...value, cached: false };
}

module.exports = { repoStatus, REPO_PATTERN, CACHE_TTL_MS };
