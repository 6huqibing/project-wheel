'use strict';
/** 唯一 IPC 边界：通道白名单 + 输入枚举校验，非法值大声失败，不静默兜底。 */
const { contextBridge, ipcRenderer } = require('electron');

const VALID_FMT = Object.freeze(['brief', 'standard', 'full']);
const INVOKE = new Set([
  'config:get', 'config:set', 'app:paths', 'app:quit', 'app:versions',
  'index:read', 'index:scan', 'index:autodiscover', 'index:search', 'payload:render', 'github:search', 'repo:open',
  'clipboard:write', 'temp:clean', 'folder:open', 'window:set-mode', 'window:set-dock',
  'window:set-drawer', 'app:pick-dir'
]);
const SEND = new Set(['drag:start']);
const EVENTS = new Set(['drag:started', 'drag:error']);

contextBridge.exposeInMainWorld('wheelAPI', {
  isElectron: true,
  fmtDefault: 'brief',
  validFmt: VALID_FMT.slice(),
  invoke(channel, args) {
    if (!INVOKE.has(channel)) throw new Error(`未授权的 IPC 通道：${channel}`);
    if (channel === 'payload:render') {
      const fmt = args && args.fmt;
      if (fmt !== undefined && fmt !== null && fmt !== '' && !VALID_FMT.includes(fmt)) {
        throw new Error(`非法载荷档位 fmt=${fmt}，允许值：${VALID_FMT.join(' | ')}`);
      }
    }
    if (channel === 'window:set-mode' && !['mini', 'full'].includes(args)) {
      throw new Error(`非法视图模式：${args}`);
    }
    if (channel === 'window:set-dock' && !['top', 'right'].includes(args)) {
      throw new Error(`非法停靠位置：${args}`);
    }
    if (channel === 'window:set-drawer' && !['collapsed', 'expanded'].includes(args)) {
      throw new Error(`非法抽屉状态：${args}`);
    }
    return ipcRenderer.invoke(channel, args);
  },
  send(channel, args) {
    if (!SEND.has(channel)) throw new Error(`未授权的 IPC 通道：${channel}`);
    ipcRenderer.send(channel, args);
  },
  on(channel, callback) {
    if (!EVENTS.has(channel) || typeof callback !== 'function') return () => {};
    const listener = (_event, data) => callback(data);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  }
});
