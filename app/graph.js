'use strict';
/**
 * 全图：Canvas 单元素渲染，DOM 挂载数恒为 1。
 * 边置信度用线宽 + 线型二维编码，不用透明度；颜色全部取自主题 token。
 * A23：只要任一端点在视口内即绘制该边，另一端被裁剪不丢边。
 */
(function (global) {
  const PW = global.PW = global.PW || {};
  const VIRTUALIZE_THRESHOLD = 100;
  const BUFFER = 80;
  let canvas = null, ctx = null, onNodeClick = null, onNodeHover = null, onResize = null;
  let nodes = [], edges = [], scale = 1, ox = 0, oy = 0;
  let selectedId = null, focusSkillId = null, pointer = null;
  const stats = { total: 0, drawn: 0, edges: 0, virtualized: false, domNodes: 1, frameMs: 0 };

  function color(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }
  function rrect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function layout(index) {
    nodes = []; edges = [];
    const projects = (index && index.projects) || [];
    const skills = (index && index.skills) || [];
    const groups = {};
    for (const p of projects) {
      const g = (p.techStack && p.techStack[0]) || '其他';
      (groups[g] = groups[g] || []).push(p);
    }
    let row = 0;
    for (const arr of Object.values(groups)) {
      arr.forEach((p, i) => nodes.push({
        id: p.id, kind: 'project', label: p.name, x: 160 + i * 170, y: 100 + row * 130, raw: p
      }));
      row++;
    }
    skills.forEach((s, i) => nodes.push({
      id: s.id, kind: 'skill', label: s.name,
      x: 700 + (i % 3) * 170, y: 100 + Math.floor(i / 3) * 120, raw: s
    }));
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    edges = ((index && index.edges) || []).map((e) => ({
      ...e, a: byId[e.fromId], b: byId[e.toId]
    })).filter((e) => e.a && e.b);
    stats.total = nodes.length;
    stats.edges = edges.length;
    stats.virtualized = nodes.length > VIRTUALIZE_THRESHOLD;
  }
  function view(n, w, h) {
    const x = n.x * scale + ox, y = n.y * scale + oy;
    return { x, y, in: x > -BUFFER && x < w + BUFFER && y > -BUFFER && y < h + BUFFER };
  }
  function draw() {
    if (!ctx || !canvas) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (w < 10 || h < 10) return;
    const started = performance.now();
    const dpr = global.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    stats.drawn = 0;

    ctx.strokeStyle = color('--edge');
    for (const e of edges) {
      const a = view(e.a, w, h), b = view(e.b, w, h);
      if (!a.in && !b.in) continue; // A23 邻接边保活
      const conf = e.confidence || 0;
      ctx.lineWidth = conf >= 0.9 ? 1.5 : 1;
      ctx.setLineDash(conf < 0.6 ? [5, 4] : []);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo((a.x + b.x) / 2, Math.min(a.y, b.y) - 30 * scale, b.x, b.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    ctx.font = '12px "Inter", "Noto Sans SC", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    for (const n of nodes) {
      const v = view(n, w, h);
      if (!v.in) continue;
      stats.drawn++;
      const active = n.id === selectedId || n.id === focusSkillId;
      ctx.fillStyle = n.kind === 'project' ? color('--node-project') : color('--node-skill');
      ctx.strokeStyle = active ? color('--ring') : color('--border');
      ctx.lineWidth = active ? 3 : 1;
      if (n.kind === 'project') rrect(v.x - 52 * scale, v.y - 18 * scale, 104 * scale, 36 * scale, 8);
      else {
        ctx.beginPath();
        ctx.moveTo(v.x, v.y - 22 * scale);
        ctx.lineTo(v.x + 26 * scale, v.y);
        ctx.lineTo(v.x, v.y + 22 * scale);
        ctx.lineTo(v.x - 26 * scale, v.y);
        ctx.closePath();
      }
      ctx.fill(); ctx.stroke();
      const label = n.label.length > 16 ? n.label.slice(0, 15) + '…' : n.label;
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = color('--surface');
      ctx.fillRect(v.x - tw / 2 - 5, v.y + 22 * scale, tw + 10, 18);
      ctx.fillStyle = color('--text');
      ctx.fillText(label, v.x - tw / 2, v.y + 31 * scale);
    }
    stats.frameMs = Math.round((performance.now() - started) * 100) / 100;
    const el = document.getElementById('graph-stats');
    if (el) el.textContent = `节点 ${stats.total} · 绘制 ${stats.drawn} · 边 ${stats.edges}` +
      (stats.virtualized ? ` · 视口裁剪已启用（阈值 ${VIRTUALIZE_THRESHOLD}）` : '') +
      ` · DOM 节点 1 · 帧 ${stats.frameMs}ms`;
  }
  function hit(mx, my) {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i], v = view(n, w, h);
      if (!v.in) continue;
      if (Math.abs(v.x - mx) < (n.kind === 'project' ? 56 : 30) && Math.abs(v.y - my) < 24) return n;
    }
    return null;
  }
  function init(canvasEl, callback, hoverCallback) {
    canvas = canvasEl; ctx = canvas.getContext('2d');
    onNodeClick = callback; onNodeHover = hoverCallback || null;
    canvas.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      scale = Math.max(0.4, Math.min(2.5, scale * (ev.deltaY > 0 ? 0.9 : 1.1)));
      draw();
    }, { passive: false });
    canvas.addEventListener('pointerdown', (ev) => {
      pointer = { x: ev.clientX, y: ev.clientY, ox, oy, moved: false };
      canvas.setPointerCapture(ev.pointerId);
    });
    canvas.addEventListener('pointermove', (ev) => {
      if (!pointer) {
        if (!onNodeHover) return;
        const r = canvas.getBoundingClientRect();
        onNodeHover(hit(ev.clientX - r.left, ev.clientY - r.top), ev.clientX, ev.clientY);
        return;
      }
      const dx = ev.clientX - pointer.x, dy = ev.clientY - pointer.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) pointer.moved = true;
      ox = pointer.ox + dx; oy = pointer.oy + dy;
      draw();
    });
    canvas.addEventListener('pointerleave', () => {
      if (onNodeHover) onNodeHover(null, 0, 0);
    });
    canvas.addEventListener('pointerup', (ev) => {
      if (!pointer) return;
      if (!pointer.moved && onNodeClick) {
        const r = canvas.getBoundingClientRect();
        const n = hit(ev.clientX - r.left, ev.clientY - r.top);
        if (n) { selectedId = n.id; if (n.kind === 'skill') focusSkillId = n.id; draw(); onNodeClick(n); }
      }
      pointer = null;
    });
    onResize = () => draw();
    global.addEventListener('resize', onResize);
  }
  PW.graph = {
    init, draw, layout,
    setData(index) { layout(index); draw(); },
    setSelected(id) { selectedId = id; draw(); },
    setFocus(id) { focusSkillId = id; draw(); },
    zoom(factor) { scale = Math.max(0.4, Math.min(2.5, scale * factor)); draw(); },
    reset() { scale = 1; ox = 0; oy = 0; focusSkillId = null; draw(); },
    stats: () => ({ ...stats, scale, virtualizeThreshold: VIRTUALIZE_THRESHOLD })
  };
})(window);
