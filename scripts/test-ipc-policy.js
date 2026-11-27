'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const policy = require('../lib/ipc-policy');

const ENTRY = path.resolve(__dirname, '..', 'app', 'index.html');
function sender(url, main = true) {
  const frame = { url };
  return { senderFrame: frame, sender: { mainFrame: main ? frame : null } };
}

test('only the app main frame at the local entry can invoke IPC', () => {
  const good = sender(require('node:url').pathToFileURL(ENTRY).href);
  assert.equal(policy.isTrustedSender(good), true);
  assert.equal(policy.isTrustedSender(sender('https://example.com')), false);
  assert.equal(policy.isTrustedSender(sender(good.senderFrame.url, false)), false);
  assert.equal(policy.isTrustedSender({ senderFrame: null }), false);
});

test('config patch accepts supported fields and preserves existing values', () => {
  const current = { fmt: 'brief', roots: ['C:\\work'], alwaysOnTop: true };
  assert.deepEqual(policy.validateConfigPatch({ fmt: 'full', alwaysOnTop: false }, current),
    { fmt: 'full', roots: ['C:\\work'], alwaysOnTop: false });
});

test('config patch rejects unknown fields and invalid values', () => {
  const current = { fmt: 'brief', roots: [], maxDepth: 3, alwaysOnTop: true };
  for (const patch of [
    { shell: true }, { fmt: 'everything' }, { theme: 'neon' }, { dock: 'left' },
    { drawer: 'open' }, { viewMode: 'max' }, { roots: 'C:/work' },
    { roots: [42] }, { maxDepth: 0 }, { maxDepth: 99 }, { alwaysOnTop: 'yes' },
    { clipboardFallback: 1 }, { schemaVersion: 1 }
  ]) assert.throws(() => policy.validateConfigPatch(patch));
});

test('folder opening is limited to indexed project roots', () => {
  const root = path.resolve('C:/work/app');
  const index = { projects: [{ absPath: root }] };
  assert.equal(policy.isIndexedPath(root, index, 'projects'), true);
  assert.equal(policy.isIndexedPath(path.join(root, 'src'), index, 'projects'), false);
});

test('external opening accepts only HTTPS GitHub repository pages', () => {
  assert.equal(policy.isGitHubRepositoryUrl('https://github.com/owner/project'), true);
  assert.equal(policy.isGitHubRepositoryUrl('https://github.com/owner/project/'), true);
  assert.equal(policy.isGitHubRepositoryUrl('http://github.com/owner/project'), false);
  assert.equal(policy.isGitHubRepositoryUrl('https://github.com.evil.test/owner/project'), false);
  assert.equal(policy.isGitHubRepositoryUrl('https://github.com/login'), false);
  assert.equal(policy.isGitHubRepositoryUrl('https://github.com/owner/project/issues'), false);
  assert.equal(policy.isGitHubRepositoryUrl('not a url'), false);
});

test('native file drag APIs are not exposed', () => {
  assert.equal(policy.isAllowedDragPath, undefined);
  assert.equal(policy.readAllowedDragText, undefined);
});
