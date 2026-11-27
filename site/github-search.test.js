'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { searchRepositories, normalizeRepository } = require('./github-search');

test('browser search normalizes repositories for display', () => {
  const item = normalizeRepository({
    full_name: 'owner/repo', name: 'repo', description: null, html_url: 'https://github.com/owner/repo',
    stargazers_count: 1200, forks_count: 20, language: 'JavaScript', topics: ['web'], archived: true,
    owner: { login: 'owner' }
  });
  assert.equal(item.id, 'owner/repo');
  assert.equal(item.stack[0], 'JavaScript');
  assert.equal(item.archived, true);
  assert.equal(item.url, 'https://github.com/owner/repo');
});

test('browser search rejects empty and oversized queries', async () => {
  await assert.rejects(searchRepositories(''), /1–100/);
  await assert.rejects(searchRepositories('x'.repeat(101)), /1–100/);
});

test('browser search calls only the fixed public endpoint with sorting and pagination', async () => {
  let request;
  const result = await searchRepositories('markdown editor', {
    page: 2,
    fetchImpl: async (url, options) => {
      request = { url: String(url), options };
      return { ok: true, json: async () => ({ total_count: 30, items: [] }) };
    }
  });
  const url = new URL(request.url);
  assert.equal(url.origin + url.pathname, 'https://api.github.com/search/repositories');
  assert.equal(url.searchParams.get('q'), 'markdown editor');
  assert.equal(url.searchParams.get('sort'), 'stars');
  assert.equal(url.searchParams.get('page'), '2');
  assert.equal(request.options.headers['X-GitHub-Api-Version'], '2022-11-28');
  assert.equal(result.totalCount, 30);
});

test('browser search reports rate limits without retrying', async () => {
  let calls = 0;
  await assert.rejects(searchRepositories('agent', {
    fetchImpl: async () => {
      calls++;
      return { ok: false, status: 403, headers: { get: () => '0' } };
    }
  }), /频率上限/);
  assert.equal(calls, 1);
});
