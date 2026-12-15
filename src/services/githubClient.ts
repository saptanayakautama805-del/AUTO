export interface GitHubUser {
  login: string;
  avatarUrl?: string;
  htmlUrl: string;
}

export interface GitHubPushFile {
  path: string;
  content: string;
}

function utf8ToBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function ghHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token.trim()}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function parseGitHubError(res: Response): Promise<string> {
  try {
    const json = await res.json();
    if (json?.message) return String(json.message);
  } catch {
    // Ignore parse error
  }
  return `HTTP ${res.status}`;
}

export async function verifyGitHubToken(token: string): Promise<GitHubUser> {
  const clean = token.trim();
  if (!clean) {
    throw new Error('GitHub Personal Access Token belum diisi.');
  }

  const res = await fetch('https://api.github.com/user', {
    headers: ghHeaders(clean),
  });

  if (!res.ok) {
    const msg = await parseGitHubError(res);
    if (res.status === 401) {
      throw new Error('Token GitHub tidak valid atau kedaluwarsa (401).');
    }
    throw new Error(`Gagal mengakses akun GitHub: ${msg}`);
  }

  const data = await res.json();
  return {
    login: String(data.login),
    avatarUrl: data.avatar_url ? String(data.avatar_url) : undefined,
    htmlUrl: String(data.html_url || `https://github.com/${data.login}`),
  };
}

export async function ensureOrRenameGitHubRepo(params: {
  token: string;
  owner: string;
  targetRepo: string;
  renameFromRepo?: string;
}): Promise<{ repoName: string; defaultBranch: string; action: 'existing' | 'renamed' | 'created' }> {
  const headers = ghHeaders(params.token);
  const checkTarget = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.targetRepo)}`,
    { headers }
  );

  if (checkTarget.ok) {
    const repoJson = await checkTarget.json();
    return {
      repoName: String(repoJson.name || params.targetRepo),
      defaultBranch: String(repoJson.default_branch || 'main'),
      action: 'existing',
    };
  }

  const source = params.renameFromRepo?.trim();
  if (source && source.toLowerCase() !== params.targetRepo.toLowerCase()) {
    const checkOld = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(source)}`,
      { headers }
    );
    if (checkOld.ok) {
      const renameRes = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(source)}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ name: params.targetRepo }),
        }
      );
      if (!renameRes.ok) {
        throw new Error(`Gagal mengganti nama repo "${source}" menjadi "${params.targetRepo}": ${await parseGitHubError(renameRes)}`);
      }
      const renamedJson = await renameRes.json();
      return {
        repoName: String(renamedJson.name || params.targetRepo),
        defaultBranch: String(renamedJson.default_branch || 'main'),
        action: 'renamed',
      };
    }
  }

  // Create new repository under authenticated user
  const createRes = await fetch('https://api.github.com/user/repos', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      name: params.targetRepo,
      description: 'Free AI Video Studio - 100% Client-Side AI Video Maker',
      private: false,
      auto_init: true,
    }),
  });

  if (!createRes.ok) {
    throw new Error(`Gagal membuat repository "${params.targetRepo}": ${await parseGitHubError(createRes)}`);
  }

  const created = await createRes.json();
  return {
    repoName: String(created.name || params.targetRepo),
    defaultBranch: String(created.default_branch || 'main'),
    action: 'created',
  };
}

export async function pushFilesToGitHubRepo(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  files: GitHubPushFile[];
  onProgress?: (msg: string) => void;
}): Promise<void> {
  const headers = ghHeaders(params.token);

  for (let i = 0; i < params.files.length; i++) {
    const file = params.files[i];
    params.onProgress?.(`Mengunggah ${file.path} (${i + 1}/${params.files.length})...`);

    const contentUrl = `https://api.github.com/repos/${encodeURIComponent(
      params.owner
    )}/${encodeURIComponent(params.repo)}/contents/${file.path}`;

    let existingSha: string | undefined;
    const getRes = await fetch(`${contentUrl}?ref=${encodeURIComponent(params.branch)}`, {
      headers,
    });
    if (getRes.ok) {
      const existingJson = await getRes.json();
      if (existingJson?.sha) {
        existingSha = String(existingJson.sha);
      }
    }

    const putRes = await fetch(contentUrl, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        message: `Deploy ${file.path} via Free AI Video Studio`,
        content: utf8ToBase64(file.content),
        branch: params.branch,
        ...(existingSha ? { sha: existingSha } : {}),
      }),
    });

    if (!putRes.ok) {
      throw new Error(`Gagal mengunggah ${file.path}: ${await parseGitHubError(putRes)}`);
    }
  }
}

export async function enableGitHubPagesSite(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
}): Promise<string> {
  const headers = ghHeaders(params.token);
  const pagesUrl = `https://api.github.com/repos/${encodeURIComponent(
    params.owner
  )}/${encodeURIComponent(params.repo)}/pages`;

  const check = await fetch(pagesUrl, { headers });
  if (check.ok) {
    const existing = await check.json();
    if (existing?.html_url) return String(existing.html_url);
  }

  const create = await fetch(pagesUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      source: {
        branch: params.branch,
        path: '/',
      },
    }),
  });

  if (create.ok) {
    const created = await create.json();
    if (created?.html_url) return String(created.html_url);
  }

  return `https://${params.owner}.github.io/${params.repo}/`;
}
