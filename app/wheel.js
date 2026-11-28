'use strict';
/** 齿轮轮盘：复用 DOM 节点 + transform/opacity 过渡实现 FLIP，selectedId 为唯一状态源。 */
(function (global) {
  const PW = global.PW = global.PW || {};
  const MAX_VISIBLE = 9;
  const STEP_PX = 112;
  let el = null, onSelect = null, nodeMap = new Map(), list = [], selectedId = null;

  function init(wheelEl, callback) {
    el = wheelEl; onSelect = callback;
  }
  function render(projects, selId) {
    if (!el) return;
    list = projects || [];
    selectedId = selId || (list[0] && list[0].id) || null;
    if (!list.length) {
      el.innerHTML = '<div class="wheel-empty">暂无项目，请在设置中添加扫描根目录</div>';
      for (const [, node] of nodeMap) node.remove();
      nodeMap.clear();
      return;
    }
    const empty = el.querySelector('.wheel-empty');
    if (empty) empty.remove();
    const idx = Math.max(0, list.findIndex((p) => p.id === selectedId));
    const vertical = document.body.getAttribute('data-dock') === 'right';
    const count = Math.min(vertical ? MAX_VISIBLE : 5, list.length);
    const half = Math.floor(count / 2);
    const visible = [], ids = new Set();
    for (let k = -half; k <= half && visible.length < count; k++) {
      const i = ((idx + k) % list.length + list.length) % list.length;
      if (ids.has(list[i].id)) continue;
      ids.add(list[i].id);
      visible.push({ p: list[i], k, angle: k * (360 / list.length) }); // 角度纯派生，不写回状态
    }
    for (const [id, node] of nodeMap) {
      if (!ids.has(id)) { node.remove(); nodeMap.delete(id); }
    }
    for (const v of visible) {
      let node = nodeMap.get(v.p.id);
      if (!node) {
        node = document.createElement('button');
        node.type = 'button';
        node.className = 'wheel-node';
        node.draggable = true;   // v0.9：卡片本身就是拖拽把手，可直接拖进对话窗口
        node.setAttribute('role', 'option');
        node.innerHTML = '<span class="wheel-glyph"></span><span class="wheel-label"></span>';
        node.addEventListener('click', () => { if (onSelect) onSelect(v.p.id); });
        el.appendChild(node);
        nodeMap.set(v.p.id, node);
      }
      node.dataset.projectId = v.p.id;
      node.classList.toggle('is-skill', v.p.kind === 'skill');
      node.querySelector('.wheel-glyph').innerHTML = PW.icon(v.p.kind === 'skill' ? 'ri-links-line' : 'ri-code-box-line', 16);
      node.querySelector('.wheel-label').textContent = v.p.name;
      const depth = Math.abs(v.k);
      // opacity 只用于存在性过渡与选中/禁用态，不写常驻中间值（H 门禁）
      // 竖向按可用高度铺开；横版限制为 5 个节点，避免侵入分类和箭头。
      let step = vertical ? STEP_PX : 104;
      if (vertical) {
        const avail = (el.clientHeight || 520) - 120;
        step = Math.max(56, Math.min(84, Math.round(avail / MAX_VISIBLE)));
      }
      const axis = vertical ? 'translateY(' : 'translateX(';
      node.style.transform = 'translate(-50%,-50%) ' + axis + (v.k * step) + 'px)' +
        ' translateZ(' + (-depth * 70) + 'px) scale(' + (1 - depth * 0.1) + ')';
      node.style.zIndex = String(20 - depth);
      node.dataset.angle = String(v.angle);
      node.classList.toggle('is-selected', v.k === 0);
      node.classList.toggle('is-dimmed', depth > 0);
      node.setAttribute('aria-selected', v.k === 0 ? 'true' : 'false');
    }
  }
  function rotate(delta) {
    if (!list.length) return;
    const i = list.findIndex((p) => p.id === selectedId);
    const next = ((i + delta) % list.length + list.length) % list.length;
    if (onSelect) onSelect(list[next].id);
  }
  PW.wheel = { init, render, rotate, getSelected: () => selectedId };
})(window);
