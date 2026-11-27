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

test('browser search maps both UI sort choices to GitHub API values', async () => {
  for (const [sort, expected] of [['stars', 'stars'], ['updated', 'updated']]) {
    let requestedSort;
    await searchRepositories('CLI tool', {
      sort,
      fetchImpl: async (url) => {
        const request = new URL(String(url));
        requestedSort = request.searchParams.get('sort');
        assert.equal(request.searchParams.get('order'), 'desc');
        assert.equal(request.searchParams.get('page'), '1');
        return { ok: true, json: async () => ({ total_count: 1, items: [] }) };
      }
    });
    assert.equal(requestedSort, expected);
  }
});

test('browser search defaults to stars and rejects sorts outside the whitelist before fetching', async () => {
  let calls = 0;
  const fetchImpl = async (url) => {
    calls++;
    assert.equal(new URL(String(url)).searchParams.get('sort'), 'stars');
    return { ok: true, json: async () => ({ total_count: 0, items: [] }) };
  };
  await searchRepositories('agent', { fetchImpl });
  for (const sort of ['forks', 'created', '', null]) {
    await assert.rejects(searchRepositories('agent', { sort, fetchImpl }), /排序/);
  }
  assert.equal(calls, 1);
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

test('browser search trims queries and preserves totalCount for the 1000-result UI cap', async () => {
  let request;
  const result = await searchRepositories('  markdown editor  ', {
    fetchImpl: async (url) => {
      request = String(url);
      return { ok: true, json: async () => ({ total_count: 2345, items: [] }) };
    }
  });
  assert.equal(new URL(request).searchParams.get('q'), 'markdown editor');
  assert.equal(result.totalCount, 2345);
});

test('browser search never requests a page beyond GitHub search page 34', async () => {
  let requestedPage;
  await searchRepositories('agent', {
    page: 99,
    fetchImpl: async (url) => {
      requestedPage = new URL(String(url)).searchParams.get('page');
      return { ok: true, json: async () => ({ total_count: 2000, items: [] }) };
    }
  });
  assert.equal(requestedPage, '34');
});

test('browser search distinguishes service errors from rate limits', async () => {
  await assert.rejects(searchRepositories('agent', {
    fetchImpl: async () => ({ ok: false, status: 500, headers: { get: () => '49' } })
  }), /HTTP 500/);
});

test('browser search preserves abort errors for realtime cancellation', async () => {
  await assert.rejects(searchRepositories('agent', {
    fetchImpl: async () => { throw new DOMException('aborted', 'AbortError'); }
  }), (error) => error.name === 'AbortError');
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
