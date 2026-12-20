export interface RemoteAuthCandidate {
  username: string;
  password: string;
}

/** True for HTTP(S) remote URLs (the only ones that accept username/password or token auth). */
export function isHttpRemote(url: string): boolean {
  return /^https?:\/\//i.test(String(url ?? '').trim());
}

/** Remove embedded credentials from an HTTP(S) URL for display / storage. */
export function stripUrlCredentials(raw: string): string {
  const url = String(raw ?? '').trim();
  if (!isHttpRemote(url)) return url;
  try {
    const u = new URL(url);
    u.username = '';
    u.password = '';
    return u.toString().replace(/\/$/, url.endsWith('/') ? '/' : '');
  } catch {
    return url.replace(/^(https?:\/\/)[^@/]+@/i, '$1');
  }
}

/** True when an HTTP(S) URL embeds a username or password. */
export function hasEmbeddedCredentials(raw: string): boolean {
  const url = String(raw ?? '').trim();
  if (!isHttpRemote(url)) return false;
  try {
    const u = new URL(url);
    return !!u.username || !!u.password;
  } catch {
    return /^https?:\/\/[^@/]+@/i.test(url);
  }
}

/** Extract embedded username/password from an HTTP(S) URL (used as auth fallback). */
export function extractUrlCredentials(raw: string): RemoteAuthCandidate | null {
  const url = String(raw ?? '').trim();
  if (!isHttpRemote(url)) return null;
  try {
    const u = new URL(url);
    if (!u.username && !u.password) return null;
    return { username: decodeURIComponent(u.username), password: decodeURIComponent(u.password) };
  } catch {
    return null;
  }
}

/**
 * Candidate basic-auth pairs for HTTPS:
 * - username + secret → [username:secret]
 * - secret only → try common token usernames (oauth2 / x-access-token), then token-as-username
 */
export function buildAuthCandidates(username: string, secret: string): RemoteAuthCandidate[] {
  const user = String(username ?? '').trim();
  const pass = String(secret ?? '');
  if (!pass && !user) return [];
  if (user && pass) return [{ username: user, password: pass }];
  if (user && !pass) return [{ username: user, password: '' }];
  return [
    { username: 'oauth2', password: pass },
    { username: 'x-access-token', password: pass },
    { username: pass, password: '' },
  ];
}

/** Build a remote URL with basic-auth credentials injected (HTTP(S) only). */
export function buildAuthedRemoteUrl(plainUrl: string, auth: RemoteAuthCandidate | null): string {
  const url = String(plainUrl ?? '').trim();
  if (!auth || !isHttpRemote(url)) return url;
  try {
    const u = new URL(url);
    u.username = auth.username;
    u.password = auth.password;
    return u.toString();
  } catch {
    // Fallback: insert percent-encoded credentials into the scheme://host part.
    const user = encodeURIComponent(auth.username);
    const pass = encodeURIComponent(auth.password);
    return url.replace(/^(https?:\/\/)/i, `$1${user}${pass ? `:${pass}` : ''}@`);
  }
}

/** Remove credentials and secrets from git error output before showing to users / logs. */
export function sanitizeGitOutput(text: string, secrets: string[] = []): string {
  let out = String(text ?? '');
  // strip credentials embedded in any URL-like token
  out = out.replace(/(https?:\/\/)[^@\s/]+@/gi, '$1***@');
  for (const secret of secrets) {
    if (!secret) continue;
    const variants = new Set<string>([
      secret,
      encodeURIComponent(secret),
      Buffer.from(secret, 'utf8').toString('base64'),
    ]);
    for (const v of variants) {
      if (v && v.length >= 3) out = out.split(v).join('***');
    }
  }
  // token-form usernames in URLs like https://***@host
  out = out.replace(/(https?:\/\/)\*\*\*:/g, '$1***:');
  return out;
}

/** Auth-failure signatures worth retrying with the next candidate username. */
export function looksLikeAuthError(text: string): boolean {
  return /Authentication failed|could not read Username|terminal prompts disabled|returned error: (401|403)|HTTP (401|403)|Invalid username or password|invalid credentials|access denied|not authorized|Permission denied|鉴权失败|认证失败/i.test(
    String(text ?? ''),
  );
}
