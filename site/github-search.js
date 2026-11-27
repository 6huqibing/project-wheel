'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PW = Object.assign(root.PW || {}, api);
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const ENDPOINT = 'https://api.github.com/search/repositories';
  const SORTS = new Set(['stars', 'updated']);

  function normalizeRepository(repo) {
    const language = repo.language || '未标注';
    const topics = Array.isArray(repo.topics) ? repo.topics.slice(0, 6) : [];
    return {
      id: repo.full_name,
      name: repo.full_name,
      kind: 'github',
      description: repo.description || '这个仓库暂时没有填写用途说明。',
      stack: [language, ...topics.slice(0, 2)],
      markers: ['Star ' + (repo.stargazers_count || 0), '更新 ' + String(repo.updated_at || '').slice(0, 10)],
      skills: [],
      source: 'GitHub 公开仓库',
      url: repo.html_url,
      stars: repo.stargazers_count || 0,
      forks: repo.forks_count || 0,
      language,
      topics,
      archived: !!repo.archived,
      demo: false
    };
  }

  async function searchRepositories(query, options = {}) {
    const text = String(query || '').trim();
    if (!text || text.length > 100) throw new Error('搜索关键词需要为 1–100 个字符。');
    const sort = options.sort === undefined ? 'stars' : options.sort;
    if (!SORTS.has(sort)) throw new Error('排序方式无效，请选择 Star 最多或最近更新。');
    const page = Math.max(1, Math.min(Number(options.page) || 1, 34));
    const perPage = Math.max(1, Math.min(Number(options.perPage) || 12, 30));
    const url = new URL(ENDPOINT);
    url.searchParams.set('q', text);
    url.searchParams.set('sort', sort);
    url.searchParams.set('order', 'desc');
    url.searchParams.set('page', String(page));
    url.searchParams.set('per_page', String(perPage));
    let response;
    try {
      response = await (options.fetchImpl || globalThis.fetch)(url, {
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
        credentials: 'omit', referrerPolicy: 'no-referrer', signal: options.signal
      });
    } catch (error) {
      if (error && error.name === 'AbortError') throw error;
      throw new Error('无法连接 GitHub，请检查网络后重试。');
    }
    if (!response.ok) {
      if (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') {
        throw new Error('GitHub 免登录搜索已达到频率上限，请稍后再试。');
      }
      if (response.status === 422) throw new Error('GitHub 无法识别这个搜索条件，请换一个关键词。');
      throw new Error('GitHub 搜索暂时不可用（HTTP ' + response.status + '）。');
    }
    const data = await response.json();
    return {
      query: text, sort, page, perPage, totalCount: data.total_count || 0,
      items: (Array.isArray(data.items) ? data.items : []).map(normalizeRepository)
    };
  }

  return { searchRepositories, normalizeRepository };
});
