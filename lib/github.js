'use strict';

const API_ORIGIN = 'https://api.github.com';
const SEARCH_PATH = '/search/repositories';

class GitHubError extends Error {
  constructor(message, code, status = 0) {
    super(message);
    this.name = 'GitHubError';
    this.code = code;
    this.status = status;
  }
}

function normalizeRepository(repo) {
  return {
    id: repo.full_name,
    name: repo.name || repo.full_name,
    fullName: repo.full_name,
    kind: 'github',
    description: repo.description || '这个仓库暂时没有填写用途说明。',
    url: repo.html_url,
    homepage: repo.homepage || '',
    stars: repo.stargazers_count || 0,
    forks: repo.forks_count || 0,
    language: repo.language || '未标注',
    topics: Array.isArray(repo.topics) ? repo.topics.slice(0, 6) : [],
    updatedAt: repo.updated_at || '',
    archived: !!repo.archived,
    owner: repo.owner && repo.owner.login ? repo.owner.login : '',
    source: 'GitHub 公开仓库'
  };
}

async function searchGitHub(query, options = {}) {
  const text = String(query || '').trim();
  if (!text || text.length > 100) {
    throw new GitHubError('搜索关键词需要为 1–100 个字符。', 'INVALID_QUERY');
  }
  const sort = options.sort === undefined ? 'stars' : options.sort;
  if (!['stars', 'updated'].includes(sort)) {
    throw new GitHubError('排序方式仅支持 stars 或 updated。', 'INVALID_SORT');
  }
  const page = Math.max(1, Math.min(Number(options.page) || 1, 34));
  const perPage = Math.max(1, Math.min(Number(options.perPage) || 12, 30));
  const url = new URL(SEARCH_PATH, API_ORIGIN);
  url.searchParams.set('q', text);
  url.searchParams.set('sort', sort);
  url.searchParams.set('order', 'desc');
  url.searchParams.set('page', String(page));
  url.searchParams.set('per_page', String(perPage));
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const response = await fetchImpl(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Project-Wheel',
      'X-GitHub-Api-Version': '2022-11-28'
    },
    signal: options.signal
  });
  if (!response.ok) {
    if (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') {
      throw new GitHubError('GitHub 免登录搜索已达到频率上限，请稍后再试。', 'RATE_LIMITED', response.status);
    }
    if (response.status === 422) {
      throw new GitHubError('GitHub 无法识别这个搜索条件，请换一个关键词。', 'INVALID_QUERY', response.status);
    }
    throw new GitHubError(`GitHub 搜索暂时不可用（HTTP ${response.status}）。`, 'SEARCH_FAILED', response.status);
  }
  const data = await response.json();
  return {
    query: text,
    sort,
    page,
    perPage,
    totalCount: data.total_count || 0,
    items: (Array.isArray(data.items) ? data.items : []).map(normalizeRepository)
  };
}

module.exports = { GitHubError, normalizeRepository, searchGitHub };
