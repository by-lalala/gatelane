import { describe, it, expect } from 'vitest';
import {
  buildAuthCandidates,
  buildAuthedRemoteUrl,
  extractUrlCredentials,
  hasEmbeddedCredentials,
  isHttpRemote,
  looksLikeAuthError,
  sanitizeGitOutput,
  stripUrlCredentials,
} from '../../../src/adapters/git/remoteAuth';

describe('git remote auth helpers', () => {
  it('detects/removes embedded credentials from HTTP(S) URLs only', () => {
    expect(isHttpRemote('https://github.com/acme/repo.git')).toBe(true);
    expect(isHttpRemote('git@github.com:acme/repo.git')).toBe(false);
    expect(hasEmbeddedCredentials('https://user:pass@github.com/acme/repo.git')).toBe(true);
    expect(hasEmbeddedCredentials('https://github.com/acme/repo.git')).toBe(false);
    expect(stripUrlCredentials('https://user:pass@github.com/acme/repo.git')).toBe('https://github.com/acme/repo.git');
    expect(stripUrlCredentials('git@github.com:acme/repo.git')).toBe('git@github.com:acme/repo.git');
    expect(extractUrlCredentials('https://u%40x:p%3Ass@host/repo.git')).toEqual({ username: 'u@x', password: 'p:ss' });
    expect(extractUrlCredentials('git@host:repo.git')).toBeNull();
  });

  it('builds auth candidates for username+password, token-only and username-only', () => {
    expect(buildAuthCandidates('alice', 's3cret')).toEqual([{ username: 'alice', password: 's3cret' }]);
    expect(buildAuthCandidates('', 'tok')).toEqual([
      { username: 'oauth2', password: 'tok' },
      { username: 'x-access-token', password: 'tok' },
      { username: 'tok', password: '' },
    ]);
    expect(buildAuthCandidates('alice', '')).toEqual([{ username: 'alice', password: '' }]);
    expect(buildAuthCandidates('', '')).toEqual([]);
  });

  it('injects credentials into HTTP(S) URLs and leaves SSH/local remotes untouched', () => {
    const authed = buildAuthedRemoteUrl('https://github.com/acme/repo.git', { username: 'alice', password: 'p@ss word' });
    expect(authed).toBe('https://alice:p%40ss%20word@github.com/acme/repo.git');
    expect(authed).not.toContain('p@ss word');
    expect(buildAuthedRemoteUrl('git@github.com:acme/repo.git', { username: 'alice', password: 'x' })).toBe('git@github.com:acme/repo.git');
    expect(buildAuthedRemoteUrl('/tmp/bare.git', { username: 'alice', password: 'x' })).toBe('/tmp/bare.git');
  });

  it('sanitizes credentials/secrets out of git error output', () => {
    const out = sanitizeGitOutput(
      "fatal: Authentication failed for 'https://alice:ghp_secret123@github.com/acme/repo.git/' token=ghp_secret123",
      ['ghp_secret123'],
    );
    expect(out).not.toContain('ghp_secret123');
    expect(out).not.toContain('alice:');
    expect(out).toContain('https://***@github.com/acme/repo.git');
    expect(looksLikeAuthError('fatal: Authentication failed for https://github.com')).toBe(true);
    expect(looksLikeAuthError('fatal: not a git repository')).toBe(false);
  });
});
