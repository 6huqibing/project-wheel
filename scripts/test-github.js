'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeRepository, searchGitHub, GitHubError } = require('../lib/github');

const repository = {
  id: 42,
  full_name: 'octo/project-wheel',
  name: 'project-wheel',
  description: 'A project wheel for developers.',
  html_url: 'https://github.com/octo/project-wheel',
  homepage: 'https://example.com',
  stargazers_count: 120,
  forks_count: 12,
  language: 'JavaScript',
  topics: ['electron', 'productivity'],
  updated_at: '2026-11-27T00:00:00Z',
  archived: false,
  owner: { login: 'octo', avatar_url: 'https://avatars.githubusercontent.com/u/1' }
};

test('normalizeRepository keeps only safe display fields', () => {
  assert.deepEqual(normalizeRepository(repository), {
    id: 'octo/project-wheel',
    name: 'project-wheel',
    fullName: 'octo/project-wheel',
    kind: 'github',
    description: 'A project wheel for developers.',
    url: 'https://github.com/octo/project-wheel',
    homepage: 'https://example.com',
    stars: 120,
    forks: 12,
    language: 'JavaScript',
    topics: ['electron', 'productivity'],
    updatedAt: '2026-11-27T00:00:00Z',
    archived: false,
    owner: 'octo',
    source: 'GitHub 公开仓库'
  });
});

test('searchGitHub rejects blank and oversized queries', async () => {
  await assert.rejects(searchGitHub('   '), (error) => error instanceof GitHubError && error.code === 'INVALID_QUERY');
  await assert.rejects(searchGitHub('x'.repeat(101)), (error) => error instanceof GitHubError && error.code === 'INVALID_QUERY');
});

test('searchGitHub calls only the fixed public search endpoint', async () => {
  let request;
  const fetchImpl = async (url, options) => {
    request = { url: String(url), options };
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ items: [repository], total_count: 1 }) };
  };
  const result = await searchGitHub('electron wheel', { fetchImpl, page: 2, perPage: 5 });
  const url = new URL(request.url);
  assert.equal(url.origin, 'https://api.github.com');
  assert.equal(url.pathname, '/search/repositories');
  assert.equal(url.searchParams.get('q'), 'electron wheel');
  assert.equal(url.searchParams.get('sort'), 'stars');
  assert.equal(url.searchParams.get('order'), 'desc');
  assert.equal(url.searchParams.get('page'), '2');
  assert.equal(url.searchParams.get('per_page'), '5');
  assert.equal(request.options.headers['User-Agent'], 'Project-Wheel');
  assert.equal(result.totalCount, 1);
  assert.equal(result.items[0].id, 'octo/project-wheel');
});

test('searchGitHub supports updated sorting and rejects unknown sort values', async () => {
  let request;
  const fetchImpl = async (url) => {
    request = String(url);
    return { ok: true, status: 200, headers: new Headers(), json: async () => ({ items: [], total_count: 0 }) };
  };
  await searchGitHub('electron', { fetchImpl, sort: 'updated' });
  assert.equal(new URL(request).searchParams.get('sort'), 'updated');
  await assert.rejects(searchGitHub('electron', { fetchImpl, sort: 'forks' }),
    (error) => error instanceof GitHubError && error.code === 'INVALID_SORT');
});

test('searchGitHub reports rate limits without retrying', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return { ok: false, status: 403, headers: new Headers({ 'x-ratelimit-remaining': '0' }), json: async () => ({ message: 'rate limited' }) };
  };
  await assert.rejects(searchGitHub('electron', { fetchImpl }), (error) => error instanceof GitHubError && error.code === 'RATE_LIMITED');
  assert.equal(calls, 1);
});
