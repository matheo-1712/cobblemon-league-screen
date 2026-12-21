// L'éditeur : la scène (le screenshot et son mur), les panneaux, les interactions, l'export.

import { L, h, prefs, toast, download, clamp, slug, dataUrlToBytes, bytesToDataUrl } from './util.js';
import * as M from './model.js';
import { POKEDEX, PACKS, species, pokemonUrl, DEFAULT_TEAMS } from './pokedex.js';
import { renderWall, setOnAssetLoad, getImage, imageStatus, resetFontMetrics, FONT } from './render.js';
import { zip, unzip } from './zip.js';

// Le screenshot et la place du mur de 8 × 5 blocs dedans, en pixels de l'image.
const SCENE = { w: 1920, h: 1009 };
const WALL = { x: 543, y: 155, w: 804, h: 502 };
const REPO = 'matheo-1712/cobblemon-league-screen';
const VICTORY_KEY = 'board.cobblemon-league-screen.victory';

const $ = (sel) => document.querySelector(sel);
const stage = $('#stage');
const sceneEl = $('#scene');
const canvas = $('#wall');
const frameEl = $('#frame');
const topEl = $('#top');
const leftEl = $('#left');
const railEl = $('#rail');
const ctxEl = $('#ctx');
const statusEl = $('#status');
const zoomEl = $('#zoomctl');

const DEFAULT_SLOTS = {
  left: ['fainted', 'active', 'bench', 'bench', 'hidden', 'hidden'],
  right: ['active', 'bench', 'bench', 'hidden', 'hidden', 'hidden'],
};

const app = {
  project: null,
  fallback: null,
  lang: { fr: {}, en: {} },
  scene: 'live',
  sel: null,
  hover: null,
  sim: loadSim(),
  view: { s: 1, tx: 0, ty: 0, mode: 'wall' },
  history: [],
  hi: -1,
  clipboard: null,
  report: { errors: [], warnings: [] },
  reportOpen: false,
  drawer: 'add',
  back: 'add',
  showBoxes: false,
  guides: [],
  frame: { x: WALL.x, y: WALL.y, w: WALL.w, h: WALL.h },
  space: false,
};

function loadSim() {
  try {
    const s = JSON.parse(localStorage.getItem('lse.sim'));
    if (s && s.slots && s.names) {
      if (!s.team) s.team = structuredClone(DEFAULT_TEAMS);
      return s;
    }
  } catch { /* rien */ }
  return { winner: 'left', names: { left: 'Lumi', right: 'Kael' }, slots: structuredClone(DEFAULT_SLOTS), team: structuredClone(DEFAULT_TEAMS) };
}
const saveSim = () => localStorage.setItem('lse.sim', JSON.stringify(app.sim));

// ================================================================ projet

const newId = () => Math.random().toString(36).slice(2, 10);
function ensureIds(theme) {
  for (const s of ['live', 'victory']) {
    if (Array.isArray(theme[s])) for (const l of theme[s]) if (l && typeof l === 'object' && !l.$id) l.$id = newId();
  }
}

const translate = (key) => app.lang[prefs.lang]?.[key] ?? app.lang.fr?.[key] ?? key;
const displayName = () => {
  const n = app.project.theme.name;
  return typeof n === 'string' && n ? translate(n) : `${app.project.ns}:${app.project.path}`;
};
const eff = () => M.effective(app.project.theme, app.fallback);
const layers = () => {
  const t = app.project.theme;
  if (!Array.isArray(t[app.scene])) t[app.scene] = [];
  return t[app.scene];
};
const findLayer = (id) => (id && layers().find((l) => l && l.$id === id)) || null;
const selected = () => findLayer(app.sel);

function knownImage(id) {
  return id === M.POKE_BALL || M.BUILTIN.includes(id) || !!app.project.images[id] || id.startsWith('cobblemon:');
}

function loadProject(project, { keepView } = {}) {
  if (!project.theme || typeof project.theme !== 'object') project.theme = {};
  project.images ||= {};
  ensureIds(project.theme);
  app.project = project;
  app.sel = null;
  app.scene = 'live';
  resetHistory();
  save();
  refreshAll();
  if (!keepView) fit(app.view.mode === 'scene' ? 'scene' : 'wall');
}

let warnedQuota = false;
function save() {
  try {
    localStorage.setItem('lse.project', JSON.stringify(app.project));
  } catch {
    if (!warnedQuota) {
      toast(L('Sauvegarde automatique impossible : les images sont trop lourdes pour le navigateur. Exporte ton thème pour le garder.',
        'Autosave failed: the images are too large for the browser. Export your theme to keep it.'), 'warn');
      warnedQuota = true;
    }
  }
}

// ================================================================ historique

const snapshot = () => JSON.stringify(app.project.theme);
function resetHistory() {
  app.history = [snapshot()];
  app.hi = 0;
}
let commitTimer;
function commit(now) {
  clearTimeout(commitTimer);
  const run = () => {
    const s = snapshot();
    if (s === app.history[app.hi]) return;
    app.history = app.history.slice(0, app.hi + 1);
    app.history.push(s);
    if (app.history.length > 200) app.history.shift();
    app.hi = app.history.length - 1;
    save();
    renderTop();
  };
  if (now) run();
  else commitTimer = setTimeout(run, 350);
}
function undo() {
  commit(true);
  if (app.hi <= 0) return;
  app.hi--;
  restore();
}
function redo() {
  if (app.hi >= app.history.length - 1) return;
  app.hi++;
  restore();
}
function restore() {
  app.project.theme = JSON.parse(app.history[app.hi]);
  if (!findLayer(app.sel)) app.sel = null;
  save();
  refreshAll();
}

/** Après chaque modification du thème. */
function changed({ list = true } = {}) {
  requestDraw();
  commit();
  scheduleValidate();
  if (list) {
    if (app.drawer === 'layers') renderLeft();
    renderCtx();
  }
}

// ================================================================ validation

let validateTimer;
function scheduleValidate() {
  clearTimeout(validateTimer);
  validateTimer = setTimeout(runValidate, 250);
}
function runValidate() {
  const report = M.validate(M.cleanTheme(app.project.theme), app.fallback, knownImage);
  const { ns, path } = app.project;
  if (!M.validNamespace(ns)) report.errors.unshift({ path: 'id', fr: 'nom du pack invalide : minuscules, chiffres, _ - . seulement', en: 'invalid pack name: lowercase, digits, _ - . only' });
  if (!M.validPath(path)) report.errors.unshift({ path: 'id', fr: 'nom du fichier invalide : minuscules, chiffres, _ - . / seulement', en: 'invalid file name: lowercase, digits, _ - . / only' });
  app.report = report;
  renderStatus();
  return report;
}

// ================================================================ vue (zoom, déplacement)

// Le décor couvre toujours toute la fenêtre : on ne dézoome ni ne glisse au-delà de ses bords.
const minScale = (r) => Math.max(r.width / SCENE.w, r.height / SCENE.h);

function applyView(animate) {
  const v = app.view;
  const r = stage.getBoundingClientRect();
  v.s = Math.max(v.s, minScale(r));
  v.tx = clamp(v.tx, r.width - SCENE.w * v.s, 0);
  v.ty = clamp(v.ty, r.height - SCENE.h * v.s, 0);
  sceneEl.style.transition = animate ? 'transform .5s cubic-bezier(.2,.8,.2,1)' : 'none';
  sceneEl.style.transform = `translate(${v.tx}px, ${v.ty}px) scale(${v.s})`;
  sceneEl.style.setProperty('--s', v.s);
  requestDraw();
  renderZoomCtl();
}

function availRect() {
  const r = stage.getBoundingClientRect();
  const rail = railEl.getBoundingClientRect();
  const t = topEl.getBoundingClientRect();
  // Comme si le panneau de gauche était ouvert : l'écran ne bouge pas quand il s'ouvre ou se ferme.
  const x = rail.right - r.left + DRAWER_W + 24;
  // Sous la barre d'outils, au-dessus des boutons de zoom.
  const y = t.bottom - r.top + 64;
  return { x, y, w: Math.max(200, r.width - 24 - x), h: Math.max(200, r.height - y - 76) };
}
const DRAWER_W = 308;

function fit(mode, animate = true) {
  const v = app.view;
  const r = stage.getBoundingClientRect();
  const a = availRect();
  if (mode === 'wall') {
    v.s = Math.max(Math.min(a.w / WALL.w, a.h / WALL.h) * 0.96, minScale(r));
  } else {
    v.s = minScale(r);
  }
  v.tx = a.x + a.w / 2 - (WALL.x + WALL.w / 2) * v.s;
  v.ty = a.y + a.h / 2 - (WALL.y + WALL.h / 2) * v.s;
  v.mode = mode;
  applyView(animate);
}

function zoomAt(factor, cx, cy) {
  const v = app.view;
  const r = stage.getBoundingClientRect();
  const mx = cx - r.left;
  const my = cy - r.top;
  const s = clamp(v.s * factor, minScale(r), 12);
  v.tx = mx - ((mx - v.tx) * s) / v.s;
  v.ty = my - ((my - v.ty) * s) / v.s;
  v.s = s;
  v.mode = 'free';
  applyView(false);
}

// ================================================================ dessin

let drawQueued = false;
function requestDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    draw();
  });
}

const renderOpts = (editing) => ({
  theme: app.project.theme,
  fallback: app.fallback,
  sim: { ...app.sim, scene: app.scene },
  customs: app.project.images,
  translate,
  editing,
});

function draw() {
  if (!app.project) return;
  const dpr = window.devicePixelRatio || 1;
  const k = Math.min(app.view.s * dpr, 4096 / WALL.w);
  const W = Math.max(1, Math.round(WALL.w * k));
  const H = Math.max(1, Math.round(WALL.h * k));
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W;
    canvas.height = H;
  }
  const f = renderWall(canvas.getContext('2d'), W, H, renderOpts(true));
  app.frame = { x: WALL.x + f.x / k, y: WALL.y + f.y / k, w: f.w / k, h: f.h / k };
  placeOverlay();
}

const boxOk = (l) => l && typeof l.w === 'number' && typeof l.h === 'number';
function norm(l) {
  let { x = 0, y = 0, w, h: hh } = l;
  if (w < 0) { x += w; w = -w; }
  if (hh < 0) { y += hh; hh = -hh; }
  return { x, y, w, h: hh };
}

function placeOverlay() {
  const f = app.frame;
  Object.assign(frameEl.style, { left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, height: `${f.h}px` });
  const { cw, ch } = eff();
  const pct = (b) => ({ left: `${(b.x / cw) * 100}%`, top: `${(b.y / ch) * 100}%`, width: `${(b.w / cw) * 100}%`, height: `${(b.h / ch) * 100}%` });
  const kids = [];
  if (app.showBoxes) {
    for (const l of layers()) if (boxOk(l) && !l.$hidden && l.$id !== app.sel) kids.push(h('div', { class: 'box ghost', style: pct(norm(l)) }));
  }
  const hover = app.hover !== app.sel && findLayer(app.hover);
  if (boxOk(hover)) kids.push(h('div', { class: 'box hover', style: pct(norm(hover)) }));
  const s = selected();
  if (boxOk(s)) {
    const b = h('div', { class: `box sel${s.$locked ? ' locked' : ''}`, style: pct(norm(s)) },
      h('div', { class: 'tag' }, layerTitle(s), s.$locked ? ` · ${L('verrouillé', 'locked')}` : ''));
    if (!s.$locked) for (const d of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']) b.append(h('div', { class: `handle ${d}`, 'data-h': d }));
    kids.push(b);
  }
  for (const g of app.guides) {
    kids.push(h('div', { class: `guide ${g.axis}`, style: g.axis === 'v' ? { left: `${(g.v / cw) * 100}%` } : { top: `${(g.v / ch) * 100}%` } }));
  }
  frameEl.replaceChildren(...kids);
}

// ================================================================ souris et clavier

function toDesign(e) {
  const r = frameEl.getBoundingClientRect();
  const { cw, ch } = eff();
  return { x: ((e.clientX - r.left) / r.width) * cw, y: ((e.clientY - r.top) / r.height) * ch, k: r.width / cw };
}

function hitTest(p) {
  const list = layers();
  for (let i = list.length - 1; i >= 0; i--) {
    const l = list[i];
    if (!boxOk(l) || l.$hidden) continue;
    const b = norm(l);
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return l;
  }
  return null;
}

function snapTargets(exclude) {
  const { cw, ch } = eff();
  const xs = [0, cw / 2, cw];
  const ys = [0, ch / 2, ch];
  for (const l of layers()) {
    if (l === exclude || !boxOk(l) || l.$hidden) continue;
    const b = norm(l);
    xs.push(b.x, b.x + b.w / 2, b.x + b.w);
    ys.push(b.y, b.y + b.h / 2, b.y + b.h);
  }
  return { xs, ys };
}
function snapAxis(points, targets, thr) {
  let best = null;
  for (const p of points) {
    for (const t of targets) {
      const d = t - p;
      if (Math.abs(d) <= thr && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, v: t };
    }
  }
  return best;
}

let drag = null;

stage.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  const hit = hitTest(toDesign(e));
  if (!hit) return;
  if (hit.$id !== app.sel) select(hit.$id);
  openPopover({ x: e.clientX, y: e.clientY }, () => quickMenu(hit));
});

stage.addEventListener('pointerdown', (e) => {
  if (e.button === 1 || (e.button === 0 && app.space)) {
    drag = { mode: 'pan', cx: e.clientX, cy: e.clientY, tx: app.view.tx, ty: app.view.ty };
  } else if (e.button === 0) {
    closeMenus();
    const p = toDesign(e);
    const handle = e.target.closest('.handle');
    const sel = selected();
    if (handle && sel) {
      drag = { mode: 'resize', dir: handle.dataset.h, start: norm(sel), p0: p, layer: sel };
    } else {
      const hit = hitTest(p);
      if (hit) {
        if (hit.$id !== app.sel) select(hit.$id);
        if (!hit.$locked) drag = { mode: 'move', start: norm(hit), p0: p, layer: hit };
      } else {
        if (app.sel) select(null);
        drag = { mode: 'pan', cx: e.clientX, cy: e.clientY, tx: app.view.tx, ty: app.view.ty };
      }
    }
  } else return;
  stage.setPointerCapture(e.pointerId);
  if (drag?.mode === 'pan') stage.classList.add('panning');
});

stage.addEventListener('pointermove', (e) => {
  if (!drag) {
    const hit = hitTest(toDesign(e));
    const id = hit?.$id || null;
    if (id !== app.hover) {
      app.hover = id;
      placeOverlay();
    }
    stage.style.cursor = app.space ? 'grab' : hit && !hit.$locked ? 'move' : '';
    return;
  }
  if (drag.mode === 'pan') {
    app.view.tx = drag.tx + e.clientX - drag.cx;
    app.view.ty = drag.ty + e.clientY - drag.cy;
    app.view.mode = 'free';
    applyView(false);
    return;
  }
  const p = toDesign(e);
  let dx = p.x - drag.p0.x;
  let dy = p.y - drag.p0.y;
  if (!drag.moved && Math.abs(dx) * p.k < 2 && Math.abs(dy) * p.k < 2) return;
  drag.moved = true;
  const thr = 6 / p.k;
  const snap = !e.altKey;
  const { xs, ys } = snapTargets(drag.layer);
  const s = drag.start;
  const l = drag.layer;
  app.guides = [];

  if (drag.mode === 'move') {
    if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
    let x = s.x + dx;
    let y = s.y + dy;
    if (snap) {
      const sx = snapAxis([x, x + s.w / 2, x + s.w], xs, thr);
      if (sx) { x += sx.d; app.guides.push({ axis: 'v', v: sx.v }); }
      const sy = snapAxis([y, y + s.h / 2, y + s.h], ys, thr);
      if (sy) { y += sy.d; app.guides.push({ axis: 'h', v: sy.v }); }
    }
    l.x = Math.round(x);
    l.y = Math.round(y);
    l.w = s.w;
    l.h = s.h;
  } else {
    const dir = drag.dir;
    let x0 = s.x;
    let y0 = s.y;
    let x1 = s.x + s.w;
    let y1 = s.y + s.h;
    const edge = (val, targets, axis) => {
      if (!snap) return val;
      const sn = snapAxis([val], targets, thr);
      if (!sn) return val;
      app.guides.push({ axis, v: sn.v });
      return val + sn.d;
    };
    if (dir.includes('w')) x0 = edge(s.x + dx, xs, 'v');
    if (dir.includes('e')) x1 = edge(s.x + s.w + dx, xs, 'v');
    if (dir.includes('n')) y0 = edge(s.y + dy, ys, 'h');
    if (dir.includes('s')) y1 = edge(s.y + s.h + dy, ys, 'h');
    if (e.shiftKey && dir.length === 2 && s.h > 0) {
      const ratio = s.w / s.h;
      const w = x1 - x0;
      const hh = y1 - y0;
      if (Math.abs(w / ratio) > Math.abs(hh)) {
        const nh = w / ratio;
        if (dir.includes('n')) y0 = y1 - nh; else y1 = y0 + nh;
      } else {
        const nw = hh * ratio;
        if (dir.includes('w')) x0 = x1 - nw; else x1 = x0 + nw;
      }
      app.guides = [];
    }
    if (x1 - x0 < 1) { if (dir.includes('w')) x0 = x1 - 1; else x1 = x0 + 1; }
    if (y1 - y0 < 1) { if (dir.includes('n')) y0 = y1 - 1; else y1 = y0 + 1; }
    l.x = Math.round(x0);
    l.y = Math.round(y0);
    l.w = Math.round(x1 - x0);
    l.h = Math.round(y1 - y0);
  }
  requestDraw();
  syncBoxInputs();
});

function endDrag() {
  if (!drag) return;
  if (drag.moved && drag.mode !== 'pan') changed();
  stage.classList.remove('panning');
  drag = null;
  app.guides = [];
  requestDraw();
}
stage.addEventListener('pointerup', endDrag);
stage.addEventListener('pointercancel', endDrag);

stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY);
}, { passive: false });

document.addEventListener('keydown', (e) => {
  const typing = e.target.closest?.('input, textarea, select, [contenteditable]');
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (mod && key === 'z' && !typing) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (mod && key === 'y' && !typing) { e.preventDefault(); redo(); return; }
  if (e.key === 'Escape') {
    if (document.querySelector('.modal-bg, .menu')) { closeMenus(); document.querySelector('.modal-bg')?.remove(); return; }
    if (!typing) select(null);
    return;
  }
  if (typing || document.querySelector('.modal-bg')) return;
  if (e.key === ' ') { app.space = true; stage.style.cursor = 'grab'; e.preventDefault(); return; }
  if (mod && key === 'v') { e.preventDefault(); paste(); return; }
  const s = selected();
  if (!s) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeLayer(s); return; }
  if (mod && key === 'd') { e.preventDefault(); duplicate(s); return; }
  if (mod && key === 'c') { app.clipboard = structuredClone(s); toast(L('Calque copié', 'Layer copied')); return; }
  if (e.key === '}') { e.preventDefault(); moveLayer(s, 999); return; }
  if (e.key === '{') { e.preventDefault(); moveLayer(s, -999); return; }
  if (e.key === ']' || e.key === 'PageUp') { e.preventDefault(); moveLayer(s, e.shiftKey ? 999 : 1); return; }
  if (e.key === '[' || e.key === 'PageDown') { e.preventDefault(); moveLayer(s, e.shiftKey ? -999 : -1); return; }
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  if (arrows[e.key] && !s.$locked) {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    s.x = (s.x || 0) + arrows[e.key][0] * step;
    s.y = (s.y || 0) + arrows[e.key][1] * step;
    syncBoxInputs();
    changed({ list: false });
  }
});
document.addEventListener('keyup', (e) => {
  if (e.key === ' ') { app.space = false; stage.style.cursor = ''; }
});

window.addEventListener('resize', () => fit(app.view.mode === 'scene' ? 'scene' : 'wall', false));

// Glisser un fichier sur la page l'importe.
window.addEventListener('dragover', (e) => {
  if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault();
});
window.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  e.preventDefault();
  importFile(file);
});

// ================================================================ calques

const TYPE_LABEL = () => ({
  fill: L('Rectangle', 'Rectangle'),
  image: L('Image', 'Image'),
  text: L('Texte', 'Text'),
  name: L('Nom du dresseur', 'Trainer name'),
  portrait: L('Dresseur', 'Trainer'),
  slot: L('Case d\'équipe', 'Team slot'),
  active: L('Pokémon au combat', 'Battling Pokémon'),
});
const TYPE_HELP = () => ({
  fill: L('Un rectangle de couleur unie.', 'A plain coloured rectangle.'),
  image: L('Une image, étirée à la taille du calque et teintée par sa couleur (blanc : sans teinte).', 'An image, stretched to the layer and tinted by its colour (white: no tint).'),
  text: L('Un texte fixe, ou une clé de traduction. Il est réduit s\'il dépasse la largeur.', 'A fixed text, or a translation key. It shrinks if wider than the box.'),
  name: L('Le nom du dresseur de ce camp.', 'The name of this side\'s trainer.'),
  portrait: L('Le dresseur : son buste à plat, ou en pied et en 3D. En jeu, c\'est le skin du joueur ; l\'aperçu prend celui de RereBleue.', 'The trainer: a flat bust, or full body in 3D. In game it is the player\'s skin; the preview uses RereBleue\'s.'),
  slot: L('Une place de l\'équipe (1 à 6) : les images de son état, puis le Pokémon par-dessus.', 'A team spot (1 to 6): the images of its state, then the Pokémon on top.'),
  active: L('Le Pokémon que ce camp a sur le terrain, en grand, debout sur le bas du calque. L\'aperçu suppose un Pokémon de 1 m.', 'The Pokémon this side has in battle, large, standing on the bottom of the box. The preview assumes a 1 m Pokémon.'),
});
const SIDE_LABEL = (s) => ({ left: L('gauche', 'left'), right: L('droite', 'right'), winner: L('vainqueur', 'winner') })[String(s).toLowerCase()] || '?';
const layerTitle = (l) => TYPE_LABEL()[l.type] || String(l.type);
function layerDetail(l) {
  switch (l.type) {
    case 'fill': return l.color || '#FFFFFF';
    case 'image': return String(l.image || '').split('/').pop();
    case 'text': return `« ${translate(String(l.value ?? ''))} »`;
    case 'name': return SIDE_LABEL(l.side);
    case 'portrait': return `${SIDE_LABEL(l.side)} · ${l.style === 'figure' ? L('en pied', 'full body') : L('buste', 'bust')}`;
    case 'slot': return `n° ${l.index} · ${SIDE_LABEL(l.side)}`;
    case 'active': return `${SIDE_LABEL(l.side)}${l.index > 1 ? ` · n° ${l.index}` : ''}`;
    default: return L('type inconnu', 'unknown type');
  }
}

function defaultLayer(type) {
  const { cw, ch } = eff();
  const vic = app.scene === 'victory';
  const c = (w, hh) => ({ x: Math.round((cw - w) / 2), y: Math.round((ch - hh) / 2), w, h: hh });
  switch (type) {
    case 'fill': return { type, color: '@accent', ...c(400, 240) };
    case 'image': return { type, image: `${M.MOD}:textures/board/halo.png`, color: '@accent', ...c(320, 320) };
    case 'text': return { type, value: vic ? VICTORY_KEY : L('TEXTE', 'TEXT'), color: '#FFFFFF', ...c(600, 90) };
    case 'name': return { type, side: vic ? 'winner' : 'left', ...c(400, 50) };
    case 'portrait': return { type, side: vic ? 'winner' : 'left', style: 'figure', frame: '#00000000', fill: '#00000000', border: 0, yaw: vic ? 0 : 40, ...c(280, 500) };
    case 'slot': return { type, side: 'left', index: nextFreeSlot('left'), ...c(96, 96) };
    case 'active': return { type, side: vic ? 'winner' : 'left', fit: 1, ...c(300, 300) };
    default: return null;
  }
}
function nextFreeSlot(side) {
  const used = new Set(layers().filter((l) => l.type === 'slot' && l.side === side).map((l) => l.index));
  for (let i = 1; i <= 6; i++) if (!used.has(i)) return i;
  return 1;
}

function insertLayer(layer) {
  layer.$id = newId();
  layers().push(layer);
  changed();
  select(layer.$id);
}
function addLayer(type) {
  const l = defaultLayer(type);
  if (l) insertLayer(l);
}
function addSlotRow(side) {
  const { cw, ch } = eff();
  const size = 96;
  const gap = 104;
  for (let i = 0; i < 6; i++) {
    const l = side === 'left'
      ? { type: 'slot', side, index: i + 1, x: 40 + i * gap, y: ch - size - 24, w: size, h: size }
      : { type: 'slot', side, index: i + 1, x: cw - 40 - size - (5 - i) * gap, y: 24, w: size, h: size };
    l.$id = newId();
    layers().push(l);
    app.sel = l.$id;
  }
  changed();
  select(app.sel);
}
function removeLayer(l) {
  const list = layers();
  const i = list.indexOf(l);
  if (i < 0) return;
  list.splice(i, 1);
  changed();
  select(null);
}
function duplicate(l) {
  const copy = structuredClone(l);
  copy.x = (copy.x || 0) + 20;
  copy.y = (copy.y || 0) + 20;
  delete copy.$locked;
  const list = layers();
  copy.$id = newId();
  list.splice(list.indexOf(l) + 1, 0, copy);
  changed();
  select(copy.$id);
}
function paste() {
  if (!app.clipboard) return;
  const copy = structuredClone(app.clipboard);
  copy.x = (copy.x || 0) + 20;
  copy.y = (copy.y || 0) + 20;
  app.clipboard = structuredClone(copy);
  insertLayer(copy);
}
/** Vers l'avant (+) ou l'arrière (−) de `by` places. */
function moveLayer(l, by) {
  const list = layers();
  const i = list.indexOf(l);
  const j = clamp(i + by, 0, list.length - 1);
  if (i === j) return;
  list.splice(i, 1);
  list.splice(j, 0, l);
  changed();
}

/**
 * Sélectionne un élément (ou aucun). Ses réglages s'ouvrent à gauche, sauf si la liste des
 * calques y est ouverte ; sans sélection, le panneau d'avant revient.
 */
function select(id) {
  app.sel = id && findLayer(id) ? id : null;
  if (app.sel) {
    if (app.drawer !== 'layers') {
      if (app.drawer !== 'element') app.back = app.drawer;
      app.drawer = 'element';
    }
  } else if (app.drawer === 'element') {
    app.drawer = app.back;
  }
  renderLeft();
  renderRail();
  renderCtx();
  requestDraw();
}
/** Un panneau du menu de gauche ; le même bouton le referme. */
function openDrawer(id) {
  app.drawer = app.drawer === id ? null : id;
  if (app.drawer !== 'element') app.back = app.drawer;
  renderLeft();
  renderRail();
  renderCtx();
}
/** Après un réglage qui change la forme du panneau ouvert. */
function renderRight() {
  renderLeft();
  renderCtx();
}
function setScene(scene) {
  if (scene === app.scene) return;
  app.scene = scene;
  renderTop();
  select(null);
}

// ================================================================ champs de formulaire

function field(label, control, hint) {
  return h('div', { class: 'field' }, label && h('label', null, label), control, hint && h('div', { class: 'hint' }, hint));
}
const grid = (...kids) => h('div', { class: 'grid' }, ...kids);
const section = (title, ...kids) => h('section', { class: 'sec' }, title && h('h3', null, title), ...kids);
/** Des réglages repliés par défaut ; `key` garde le pli ouvert d'un affichage à l'autre. */
const opened = new Set();
function more(key, title, ...kids) {
  const d = h('details', { class: 'more', open: opened.has(key) }, h('summary', null, title), h('div', { class: 'more-body' }, ...kids));
  d.addEventListener('toggle', () => { if (d.open) opened.add(key); else opened.delete(key); });
  return d;
}

function setOrDelete(obj, key, v) {
  if (v === undefined) delete obj[key];
  else obj[key] = v;
}

function numberInput(obj, key, { step = 1, min, max, placeholder, int, box, onSet } = {}) {
  const inp = h('input', { type: 'number', step, min, max, placeholder: placeholder ?? '', value: obj[key] ?? '', 'data-box': box ? key : null });
  inp.addEventListener('input', () => {
    if (inp.value === '') setOrDelete(obj, key, undefined);
    else {
      let v = Number(inp.value);
      if (!Number.isFinite(v)) return;
      if (int) v = Math.trunc(v);
      obj[key] = v;
    }
    onSet?.();
    changed({ list: false });
  });
  return inp;
}

function textInput(obj, key, { placeholder, list, onSet, onCommit } = {}) {
  const inp = h('input', { type: 'text', spellcheck: 'false', placeholder: placeholder ?? '', value: obj[key] ?? '', list });
  inp.addEventListener('input', () => {
    setOrDelete(obj, key, inp.value === '' ? undefined : inp.value);
    onSet?.(inp.value);
    changed();
  });
  if (onCommit) inp.addEventListener('change', () => onCommit(inp.value));
  return inp;
}

/** Des boutons côte à côte ; `def` est la valeur quand le champ est absent. */
function seg(obj, key, options, { def, onSet, keepDefault } = {}) {
  const wrap = h('div', { class: 'seg' });
  const current = () => obj[key] ?? def;
  const paint = () => wrap.querySelectorAll('button').forEach((b) => b.classList.toggle('on', String(current()) === b.dataset.v));
  for (const [value, label] of options) {
    wrap.append(h('button', {
      type: 'button',
      'data-v': String(value),
      onClick: () => {
        setOrDelete(obj, key, value === def && !keepDefault ? undefined : value);
        paint();
        onSet?.(value);
        changed();
      },
    }, label));
  }
  paint();
  return wrap;
}

/** Un curseur et sa valeur. Égal à `def`, le champ est retiré du thème. */
function slider(obj, key, { min = 0, max = 1, step = 0.01, def = 1 } = {}) {
  const range = h('input', { type: 'range', min, max, step, value: obj[key] ?? def });
  const num = h('input', { type: 'number', min, max, step, value: obj[key] ?? def, class: 'small' });
  const set = (v, from) => {
    if (!Number.isFinite(v)) return;
    setOrDelete(obj, key, v === def ? undefined : v);
    if (from !== range) range.value = v;
    if (from !== num) num.value = v;
    changed({ list: false });
  };
  range.addEventListener('input', () => set(Number(range.value), range));
  num.addEventListener('input', () => num.value !== '' && set(Number(num.value), num));
  return h('div', { class: 'slider' }, range, num);
}

/** Une couleur : pastille (sélecteur), texte libre, et la palette du thème. */
function colorField(obj, key, { def = '#FFFFFF', side = true, named = true, onSet } = {}) {
  const wrap = h('div', { class: 'cf' });
  const chip = h('span', { class: 'chip' });
  const picker = h('input', { type: 'color' });
  const swatch = h('label', { class: 'swatch', title: L('Choisir une couleur', 'Pick a colour') }, chip, picker);
  const text = h('input', { type: 'text', spellcheck: 'false', placeholder: def });
  const pal = h('select', { title: L('Couleur de la palette', 'Palette colour') });
  const shadeRow = h('div', { class: 'shade' });
  const shade = h('input', { type: 'range', min: 0, max: 1.5, step: 0.05 });
  const shadeVal = h('span');
  shadeRow.append(h('span', null, L('Luminosité', 'Brightness')), shade, shadeVal);

  if (named) {
    pal.append(h('option', { value: '' }, '@'));
    for (const name of Object.keys(eff().pal)) pal.append(h('option', { value: `@${name}` }, `@${name}`));
    if (side) pal.append(h('option', { value: '@side' }, `@side · ${L('couleur du camp', 'side colour')}`));
    pal.append(h('option', { value: 'transparent' }, L('transparent', 'transparent')));
  }

  const value = () => obj[key];
  const refresh = (skipText) => {
    const v = value();
    if (!skipText) text.value = v ?? '';
    const c = M.parseColor(v ?? def);
    text.classList.toggle('bad', v !== undefined && !!c.error);
    const resolved = M.resolve(v ?? def, side ? 'left' : null, eff().pal);
    chip.style.background = M.toCss(resolved);
    picker.value = M.toHex6(resolved).toLowerCase();
    if (named) pal.value = c.named ? (pal.querySelector(`option[value="@${CSS.escape(c.named)}"]`) ? `@${c.named}` : '') : (v === '#00000000' ? 'transparent' : '');
    shadeRow.style.display = c.named ? '' : 'none';
    if (c.named) {
      shade.value = c.shade;
      shadeVal.textContent = `${Math.round(c.shade * 100)} %`;
    }
  };
  const set = (v) => {
    setOrDelete(obj, key, v);
    onSet?.(v);
    changed();
  };
  picker.addEventListener('input', () => {
    const v = value();
    const keepAlpha = typeof v === 'string' && /^#[0-9a-f]{8}$/i.test(v) && v.slice(1, 3).toUpperCase() !== '00' ? v.slice(1, 3) : '';
    set(`#${keepAlpha}${picker.value.slice(1)}`.toUpperCase());
    refresh();
  });
  text.addEventListener('input', () => {
    set(text.value.trim() === '' ? undefined : text.value.trim());
    refresh(true);
  });
  pal.addEventListener('change', () => {
    if (!pal.value) return;
    if (pal.value === 'transparent') set('#00000000');
    else {
      const c = M.parseColor(value() ?? '');
      set(pal.value + (c.named && c.shade !== 1 ? `:${c.shade}` : ''));
    }
    refresh();
  });
  shade.addEventListener('input', () => {
    const c = M.parseColor(value() ?? def);
    if (!c.named) return;
    const f = Math.round(Number(shade.value) * 100) / 100;
    set(`@${c.named}${f === 1 ? '' : `:${f}`}`);
    refresh();
  });
  refresh();
  wrap.append(h('div', { class: 'cf-row' }, swatch, text, named && pal));
  if (named) wrap.append(shadeRow);
  return wrap;
}

/** Une image : celles du mod, de Cobblemon, celles importées, ou un identifiant libre. */
function imageField(obj, key, { onSet } = {}) {
  const wrap = h('div', { class: 'imgf' });
  const thumb = h('div', { class: 'thumb' });
  const sel = h('select');
  const text = h('input', { type: 'text', spellcheck: 'false', placeholder: 'pack:textures/board/image.png' });
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
  const up = h('button', { type: 'button', class: 'btn small', title: L('Importer une image', 'Upload an image'), onClick: () => file.click() }, L('Importer', 'Upload'));

  const fill = () => {
    sel.replaceChildren(h('option', { value: '' }, L('— choisir —', '— pick —')));
    const group = (label, ids, name) => {
      if (!ids.length) return;
      const g = h('optgroup', { label });
      for (const id of ids) g.append(h('option', { value: id }, name(id)));
      sel.append(g);
    };
    group(L('Images du mod', 'Mod images'), M.BUILTIN, (id) => id.split('/').pop());
    group('Cobblemon', [M.POKE_BALL], () => 'poke_ball.png');
    group(L('Tes images', 'Your images'), Object.keys(app.project.images), (id) => id.split('/').pop());
  };
  const refresh = (skipText) => {
    const v = obj[key] ?? '';
    if (!skipText) text.value = v;
    sel.value = sel.querySelector(`option[value="${CSS.escape(v)}"]`) ? v : '';
    const status = imageStatus(v, app.project.images);
    thumb.replaceChildren();
    thumb.classList.toggle('missing', status === 'missing');
    const img = getImage(v, app.project.images);
    if (img) {
      const c = h('canvas', { width: 64, height: 64 });
      const ctx = c.getContext('2d');
      const r = Math.min(64 / (img.naturalWidth || img.width), 64 / (img.naturalHeight || img.height));
      const w = (img.naturalWidth || img.width) * r;
      const hh = (img.naturalHeight || img.height) * r;
      ctx.drawImage(img, (64 - w) / 2, (64 - hh) / 2, w, hh);
      thumb.append(c);
    } else thumb.append(status === 'loading' ? '…' : '?');
  };
  const set = (v) => {
    setOrDelete(obj, key, v || undefined);
    onSet?.(v);
    changed();
  };
  sel.addEventListener('change', () => { if (sel.value) { set(sel.value); refresh(); } });
  text.addEventListener('input', () => { set(text.value.trim()); refresh(true); });
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    const id = await uploadImage(f);
    fill();
    set(id);
    refresh();
    setTimeout(() => refresh(), 150);
  });
  fill();
  refresh();
  wrap.append(thumb, h('div', { class: 'imgf-ctl' }, h('div', { class: 'cf-row' }, sel, up), text, file));
  return wrap;
}

async function uploadImage(file) {
  let url = await new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
  if (file.type !== 'image/png') {
    // Minecraft ne lit que le PNG : on convertit.
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
    const c = h('canvas', { width: img.naturalWidth, height: img.naturalHeight });
    c.getContext('2d').drawImage(img, 0, 0);
    url = c.toDataURL('image/png');
  }
  const ns = M.validNamespace(app.project.ns) ? app.project.ns : 'mon_pack';
  const base = slug(file.name.replace(/\.[^.]+$/, '')) || 'image';
  let id = `${ns}:textures/board/${base}.png`;
  for (let n = 2; app.project.images[id] && app.project.images[id] !== url; n++) id = `${ns}:textures/board/${base}_${n}.png`;
  app.project.images[id] = url;
  save();
  toast(L(`Image ajoutée : ${id}`, `Image added: ${id}`));
  return id;
}

/** Le pack change de nom : ses images importées aussi, et les calques qui les utilisent. */
function renameNamespace(from, to) {
  if (from === to || !M.validNamespace(to)) return;
  const map = {};
  for (const id of Object.keys(app.project.images)) {
    if (id.startsWith(`${from}:`)) map[id] = `${to}:${id.slice(from.length + 1)}`;
  }
  if (!Object.keys(map).length) return;
  for (const [a, b] of Object.entries(map)) {
    app.project.images[b] = app.project.images[a];
    delete app.project.images[a];
  }
  const walk = (o) => {
    if (Array.isArray(o)) o.forEach((v, i) => { if (typeof v === 'string' && map[v]) o[i] = map[v]; else walk(v); });
    else if (o && typeof o === 'object') for (const k of Object.keys(o)) { if (typeof o[k] === 'string' && map[o[k]]) o[k] = map[o[k]]; else walk(o[k]); }
  };
  walk(app.project.theme);
  changed();
}

function syncBoxInputs() {
  const s = selected();
  if (!s) return;
  leftEl.querySelectorAll('input[data-box]').forEach((inp) => {
    if (document.activeElement !== inp) inp.value = s[inp.dataset.box] ?? '';
  });
}

/** Un petit bouton texte ; `title` donne l'explication complète au survol. */
function iconBtn(label, title, onClick, cls = '') {
  return h('button', { type: 'button', class: `icon-btn ${cls}`, title, onClick }, label);
}

// ================================================================ barre du haut

function renderTop() {
  const vic = app.scene === 'victory';
  const sceneSeg = h('div', { class: 'seg big' },
    h('button', { class: vic ? '' : 'on', onClick: () => setScene('live') }, L('En direct', 'Live')),
    h('button', { class: vic ? 'on' : '', onClick: () => setScene('victory') }, L('Victoire', 'Victory')));
  const winner = vic && h('div', { class: 'winner' }, h('span', null, L('Vainqueur', 'Winner')),
    seg(app.sim, 'winner', [['left', L('Gauche', 'Left')], ['right', L('Droite', 'Right')]], { def: 'left', keepDefault: true, onSet: () => { saveSim(); requestDraw(); } }));

  topEl.replaceChildren(...[
    h('div', { class: 'brand' },
      h('img', { src: 'assets/logo.png', alt: '' }),
      h('div', null, h('b', null, 'League Screen'), h('span', null, L('Éditeur de thèmes', 'Theme editor')))),
    h('div', { class: 'tname', title: `${app.project.ns}:${app.project.path}` }, displayName()),
    sceneSeg,
    winner,
    h('div', { class: 'spacer' }),
    iconBtn(L('Annuler', 'Undo'), 'Ctrl+Z', undo, app.hi <= 0 ? 'dim' : ''),
    iconBtn(L('Rétablir', 'Redo'), 'Ctrl+Y', redo, app.hi >= app.history.length - 1 ? 'dim' : ''),
    h('span', { class: 'sep' }),
    h('div', { class: 'seg lang', title: L('Langue de l\'éditeur', 'Editor language') },
      h('button', { class: prefs.lang === 'en' ? 'on' : '', onClick: () => setLang('en') }, 'EN'),
      h('button', { class: prefs.lang === 'fr' ? 'on' : '', onClick: () => setLang('fr') }, 'FR')),
    h('button', {
      class: 'btn', title: L('Passer en mode clair ou sombre', 'Switch between light and dark mode'),
      onClick: () => setTheme(prefs.theme === 'light' ? 'dark' : 'light'),
    }, h('span', { class: 'theme-dot' }), prefs.theme === 'light' ? L('Clair', 'Light') : L('Sombre', 'Dark')),
    h('span', { class: 'sep' }),
    h('button', { class: 'btn', onClick: (e) => openMenu(e.currentTarget, fileItems()) }, L('Fichier', 'File')),
    h('button', { class: 'btn primary', onClick: (e) => openMenu(e.currentTarget, exportItems()) }, L('Exporter', 'Export')),
  ].filter(Boolean));
}

function fileItems() {
  return [
    { label: L('Nouveau thème', 'New theme'), sub: L('Partir d\'un modèle ou d\'un écran vide', 'Start from a template or a blank screen'), run: openNew },
    { label: L('Importer', 'Import'), sub: L('Un thème .json, un data pack .zip ou un .jar', 'A .json theme, a .zip data pack or a .jar'), run: pickImport },
    { label: L('Proposer mon thème', 'Submit my theme'), sub: L('Pour la liste des thèmes du README', 'For the README theme list'), run: openShare },
    '-',
    { label: L('Aide et raccourcis', 'Help and shortcuts'), run: openHelp },
  ];
}

function setTheme(theme) {
  prefs.theme = theme;
  localStorage.setItem('lse.theme', theme);
  document.documentElement.dataset.theme = theme;
  renderTop();
}

function setLang(lang) {
  prefs.lang = lang;
  localStorage.setItem('lse.lang', lang);
  document.documentElement.lang = lang;
  document.title = `Cobblemon League Screen · ${L('Éditeur de thèmes', 'Theme editor')}`;
  refreshAll();
}

// ================================================================ menu et panneau de gauche

const RAIL = () => [
  ['add', L('Ajouter', 'Add'), L('Ajouter un élément à l\'écran', 'Add an element to the screen')],
  ['sim', L('Combat', 'Battle'), L('L\'équipe de test et le moment du combat', 'The test team and the battle moment')],
  ['theme', L('Thème', 'Theme'), L('Nom, taille, fond et couleurs du thème', 'Theme name, size, background and colours')],
  ['layers', L('Calques', 'Layers'), L('Tous les éléments, du premier plan à l\'arrière-plan', 'Every element, from front to back')],
];

function renderRail() {
  railEl.replaceChildren(...RAIL().map(([id, label, title]) => h('button', {
    class: `rail-btn${app.drawer === id ? ' on' : ''}`, title, onClick: () => openDrawer(id),
  }, label)));
}

function renderLeft() {
  if (app.drawer === 'element' && !selected()) app.drawer = app.back === 'element' ? null : app.back;
  const key = `${app.drawer}:${app.drawer === 'element' ? app.sel : ''}`;
  const scroll = leftEl.querySelector('.scroll, .layers')?.scrollTop || 0;
  const pane = { add: addPanel, sim: simPanel, theme: themeProps, layers: layersPanel, element: () => layerProps(selected()) }[app.drawer];
  document.body.classList.toggle('drawer-open', !!pane);
  if (!pane) {
    leftEl.replaceChildren();
    leftEl.dataset.for = '';
    return;
  }
  leftEl.replaceChildren(pane(), iconBtn(L('Fermer', 'Close'), L('Fermer ce panneau', 'Close this panel'), () => openDrawer(app.drawer), 'drawer-close'));
  const sc = leftEl.querySelector('.scroll, .layers');
  if (sc && leftEl.dataset.for === key) sc.scrollTop = scroll;
  leftEl.dataset.for = key;
}

/** Le panneau « Ajouter » : chaque carte pose un élément au milieu de l'écran. */
function addPanel() {
  const card = (label, sub, run) => h('button', { class: 'add-card', onClick: run }, h('b', null, label), h('small', null, sub));
  const vic = app.scene === 'victory';
  return h('div', { class: 'pane scroll' },
    h('div', { class: 'pane-head' }, h('div', { class: 'title' }, L('Ajouter', 'Add')),
      h('div', { class: 'hint' }, vic ? L('Dans la scène de victoire.', 'To the victory scene.') : L('Dans la scène du combat en direct.', 'To the live battle scene.'))),
    section(L('Dresseurs', 'Trainers'), h('div', { class: 'add-grid' },
      card(TYPE_LABEL().portrait, L('En pied ou en buste', 'Full body or bust'), () => addLayer('portrait')),
      card(TYPE_LABEL().name, L('Son pseudo', 'Their name'), () => addLayer('name')))),
    section(L('Pokémon', 'Pokémon'), h('div', { class: 'add-grid' },
      !vic && card(L('Équipe de gauche', 'Left team'), L('6 cases en bas à gauche', '6 slots, bottom left'), () => addSlotRow('left')),
      !vic && card(L('Équipe de droite', 'Right team'), L('6 cases en haut à droite', '6 slots, top right'), () => addSlotRow('right')),
      card(TYPE_LABEL().slot, L('Une seule place d\'équipe', 'A single team spot'), () => addLayer('slot')),
      card(TYPE_LABEL().active, L('En grand, sur le terrain', 'Large, on the field'), () => addLayer('active')))),
    section(L('Décor', 'Decoration'), h('div', { class: 'add-grid' },
      card(TYPE_LABEL().text, vic ? L('« VICTOIRE », un titre…', '“VICTORY”, a title…') : L('Un titre, « VS »…', 'A title, “VS”…'), () => addLayer('text')),
      card(TYPE_LABEL().image, L('Une texture ou ton image', 'A texture or your image'), () => addLayer('image')),
      card(TYPE_LABEL().fill, L('Un aplat de couleur', 'A block of colour'), () => addLayer('fill')))));
}

function layersPanel() {
  const list = layers();
  const box = h('div', { class: 'layers' });
  for (let i = list.length - 1; i >= 0; i--) box.append(layerRow(list[i]));
  if (!list.length) box.append(h('div', { class: 'empty' }, L('Rien dans cette scène pour l\'instant.', 'Nothing in this scene yet.')));
  return h('div', { class: 'pane' },
    h('div', { class: 'pane-head' },
      h('div', { class: 'title' }, L('Calques', 'Layers'), h('span', { class: 'count' }, list.length)),
      h('div', { class: 'hint' }, L('En haut : au premier plan. Glisse une ligne pour la déplacer.', 'Top: in front. Drag a row to move it.'))),
    box);
}

let dragId = null;
function layerRow(l) {
  const row = h('div', {
    class: `layer${l.$id === app.sel ? ' sel' : ''}${l.$hidden ? ' off' : ''}`,
    draggable: 'true',
    onClick: () => select(l.$id),
    onMouseenter: () => { app.hover = l.$id; placeOverlay(); },
    onMouseleave: () => { app.hover = null; placeOverlay(); },
  },
  h('span', { class: 'lname' }, h('b', null, layerTitle(l)), h('small', null, layerDetail(l))),
  iconBtn(l.$hidden ? L('masqué', 'hidden') : L('masquer', 'hide'), L('Masquer dans l\'aperçu (reste dans le thème)', 'Hide in preview (stays in the theme)'), (e) => {
    e.stopPropagation();
    if (l.$hidden) delete l.$hidden; else l.$hidden = true;
    changed();
  }, l.$hidden ? 'on' : ''),
  iconBtn(l.$locked ? L('verrouillé', 'locked') : L('verrou', 'lock'), L('Verrouiller : ne bouge plus sur le mur', 'Lock: no longer moves on the wall'), (e) => {
    e.stopPropagation();
    if (l.$locked) delete l.$locked; else l.$locked = true;
    changed();
    requestDraw();
  }, l.$locked ? 'on' : ''));

  row.addEventListener('dragstart', (e) => {
    dragId = l.$id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', l.$id);
    row.classList.add('dragging');
  });
  row.addEventListener('dragend', () => { dragId = null; row.classList.remove('dragging'); });
  row.addEventListener('dragover', (e) => {
    if (!dragId || dragId === l.$id) return;
    e.preventDefault();
    const above = e.offsetY < row.offsetHeight / 2;
    row.classList.toggle('drop-above', above);
    row.classList.toggle('drop-below', !above);
  });
  row.addEventListener('dragleave', () => row.classList.remove('drop-above', 'drop-below'));
  row.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const above = row.classList.contains('drop-above');
    row.classList.remove('drop-above', 'drop-below');
    const list = layers();
    const moving = list.find((x) => x.$id === dragId);
    if (!moving || moving === l) return;
    list.splice(list.indexOf(moving), 1);
    const at = list.indexOf(l);
    // La liste est affichée à l'envers : « au-dessus » veut dire « devant ».
    list.splice(above ? at + 1 : at, 0, moving);
    changed();
  });
  return row;
}

const STATE_LABEL = () => ({
  empty: [L('Vide', 'Empty'), L('Pas de Pokémon à cette place', 'No Pokémon in this spot')],
  hidden: [L('Caché', 'Hidden'), L('Pas encore envoyé', 'Not sent out yet')],
  bench: [L('En réserve', 'Benched'), L('Déjà vu, dans sa Poké Ball', 'Already seen, in its Poké Ball')],
  active: [L('Au combat', 'In battle'), L('Sur le terrain', 'On the field')],
  fainted: [L('K.O.', 'Fainted'), L('Hors combat', 'Knocked out')],
});

const STATE_ORDER = ['active', 'bench', 'hidden', 'fainted', 'empty'];
const spName = (sp) => (sp ? L(sp.fr, sp.en) : L('Aucun', 'None'));

function simChanged() {
  saveSim();
  requestDraw();
  renderLeft();
}

/** L'équipe de test d'un camp : six cases, chacune un Pokémon et son état dans le combat. */
function teamCard(side) {
  const team = app.sim.team[side];
  const states = app.sim.slots[side];
  const color = M.toCss(eff().pal[side] || M.WHITE);
  const pick = app.pick?.side === side ? app.pick.i : -1;

  const slot = (i) => {
    const sp = species(team[i]);
    const st = sp ? states[i] : 'empty';
    return h('div', { class: `slot-card st-${st}${pick === i ? ' picking' : ''}` },
      h('button', {
        class: 'slot-pic',
        title: L('Choisir le Pokémon', 'Choose the Pokémon'),
        onClick: () => {
          app.pick = pick === i ? null : { side, i };
          renderLeft();
          leftEl.querySelector('.picker')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        },
      },
      h('span', { class: 'slot-no' }, i + 1),
      sp ? h('img', { src: pokemonUrl(sp), alt: '', class: sp.facing === (side === 'left' ? 'left' : 'right') ? 'flip' : '' })
        : h('span', { class: 'slot-none' }, '+'),
      h('span', { class: 'slot-name' }, sp ? spName(sp) : L('Vide', 'Empty'))),
      h('select', {
        class: 'slot-state',
        disabled: !sp,
        title: sp ? STATE_LABEL()[st][1] : L('Choisis d\'abord un Pokémon', 'Choose a Pokémon first'),
        onChange: (e) => { states[i] = e.target.value; simChanged(); },
      }, STATE_ORDER.filter((k) => k !== 'empty').map((k) => h('option', { value: k, selected: st === k }, STATE_LABEL()[k][0]))));
  };

  // Le choix du Pokémon : une recherche, puis les Pokémon de chaque datapack.
  let picker = null;
  if (pick >= 0) {
    const groups = h('div', { class: 'pick-groups' });
    const fill = () => {
      const q = (app.pickQuery || '').trim().toLowerCase();
      const found = POKEDEX.filter((sp) => !q || sp.fr.toLowerCase().includes(q) || sp.en.toLowerCase().includes(q));
      groups.replaceChildren(...Object.entries(PACKS).map(([key, pack]) => {
        const list = found.filter((sp) => sp.pack === key);
        return list.length && h('div', { class: 'pick-pack' },
          h('div', { class: 'pick-pack-name' }, pack.name, h('small', null, list.length)),
          h('div', { class: 'picker-grid' }, list.map((sp) => h('button', {
            class: `pick${team[pick] === sp.id ? ' on' : ''}`,
            title: spName(sp),
            onClick: () => {
              team[pick] = sp.id;
              if (states[pick] === 'empty') states[pick] = 'bench';
              app.pick = pick < 5 ? { side, i: pick + 1 } : null;
              simChanged();
            },
          }, h('img', { src: pokemonUrl(sp), alt: '', loading: 'lazy' }), h('span', null, spName(sp))))));
      }).filter(Boolean));
      if (!found.length) groups.append(h('div', { class: 'hint' }, L('Aucun Pokémon de ce nom.', 'No Pokémon by that name.')));
    };
    fill();
    picker = h('div', { class: 'picker' },
      h('div', { class: 'picker-head' },
        h('b', null, L(`Case ${pick + 1}`, `Slot ${pick + 1}`)),
        h('span', { class: 'spacer' }),
        team[pick] && h('button', {
          class: 'icon-btn danger',
          onClick: () => { team[pick] = null; states[pick] = 'empty'; app.pick = null; simChanged(); },
        }, L('Vider la case', 'Clear slot')),
        h('button', { class: 'icon-btn', onClick: () => { app.pick = null; renderLeft(); } }, L('Fermer', 'Close'))),
      h('input', {
        type: 'search', class: 'pick-search', value: app.pickQuery || '',
        placeholder: L('Chercher un Pokémon…', 'Search a Pokémon…'),
        onInput: (e) => { app.pickQuery = e.target.value; fill(); },
      }),
      groups);
  }

  const shuffle = () => {
    const pool = [...POKEDEX].sort(() => Math.random() - 0.5);
    app.sim.team[side] = Array.from({ length: 6 }, (_, i) => pool[i % pool.length].id);
    app.sim.slots[side] = app.sim.slots[side].map((st) => (st === 'empty' ? 'bench' : st));
    app.pick = null;
    simChanged();
  };

  return h('div', { class: 'team-card', style: { '--side': color } },
    h('div', { class: 'team-head' },
      h('span', { class: 'side-dot', style: { background: color } }),
      h('input', {
        type: 'text', class: 'team-name', value: app.sim.names[side] || '',
        placeholder: side === 'left' ? L('Dresseur de gauche', 'Left trainer') : L('Dresseur de droite', 'Right trainer'),
        title: L('Nom du dresseur', 'Trainer name'),
        onInput: (e) => { app.sim.names[side] = e.target.value; saveSim(); requestDraw(); },
      }),
      h('button', { class: 'btn small ghost', onClick: shuffle, title: L('Six Pokémon au hasard', 'Six random Pokémon') }, L('Au hasard', 'Random'))),
    h('div', { class: 'slot-grid' }, [0, 1, 2, 3, 4, 5].map(slot)),
    picker);
}

function simPanel() {
  const moment = (label, hint, make) => h('button', {
    class: 'moment',
    title: hint,
    onClick: () => {
      for (const side of ['left', 'right']) {
        const n = app.sim.team[side].filter(Boolean).length;
        app.sim.slots[side] = app.sim.slots[side].map((_, i) => (app.sim.team[side][i] ? make(i, n) : 'empty'));
      }
      simChanged();
    },
  }, label);
  const boxes = h('label', { class: 'check' }, h('input', {
    type: 'checkbox', checked: app.showBoxes, onChange: (e) => { app.showBoxes = e.target.checked; placeOverlay(); },
  }), L('Montrer le contour de tous les calques', 'Show every layer outline'));

  return h('div', { class: 'pane scroll' },
    h('div', { class: 'pane-head' }, h('div', { class: 'title' }, L('Aperçu du combat', 'Battle preview')),
      h('div', { class: 'hint' }, L('Une équipe de test pour voir ton thème en situation. Rien de tout ça n\'est enregistré dans le thème.',
        'A test team to see your theme in action. None of this is saved in the theme.'))),
    section(L('Moment du combat', 'Battle moment'),
      h('div', { class: 'moments' },
        moment(L('Début', 'Start'), L('Le premier Pokémon au combat, les autres pas encore envoyés', 'First Pokémon in battle, the others not sent out yet'),
          (i) => (i === 0 ? 'active' : 'hidden')),
        moment(L('Milieu', 'Middle'), L('Un K.O., deux en réserve', 'One fainted, two benched'),
          (i) => ['fainted', 'active', 'bench', 'bench', 'hidden', 'hidden'][i]),
        moment(L('Fin', 'End'), L('Tous K.O. sauf le dernier', 'All fainted but the last'),
          (i, n) => (i === n - 1 ? 'active' : 'fainted')))),
    section(L('Équipes', 'Teams'), teamCard('left'), teamCard('right'),
      h('p', { class: 'note' }, L('Clique sur une case pour choisir son Pokémon, et sous elle pour son état.', 'Click a slot to choose its Pokémon, and below it for its state.'))),
    section(L('Affichage', 'Display'), boxes),
    h('p', { class: 'note' }, L('Les dresseurs portent le skin de RereBleue et les Pokémon viennent de Cobblemon Solstice et Cobblemon RLM. En jeu, ce sont les vrais skins et modèles 3D.',
      'Trainers wear RereBleue\'s skin and the Pokémon come from Cobblemon Solstice and Cobblemon RLM. In game they are the real skins and 3D models.')));
}

// ================================================================ barre d'outils de l'élément

const toggleFlag = (l, flag) => {
  if (l[flag]) delete l[flag]; else l[flag] = true;
  changed();
  requestDraw();
};

function renderCtx() {
  const l = selected();
  document.body.classList.toggle('has-sel', !!l);
  if (!l) {
    ctxEl.replaceChildren();
    return;
  }
  const tool = (label, title, run, cls = '') => h('button', { type: 'button', class: `tool ${cls}`, title, onClick: run }, label);
  const sided = ['name', 'portrait', 'slot', 'active'].includes(l.type);
  const opts = [['left', L('Gauche', 'Left')], ['right', L('Droite', 'Right')]];
  if (app.scene === 'victory') opts.push(['winner', L('Vainqueur', 'Winner')]);
  ctxEl.replaceChildren(...[
    h('span', { class: 'ctx-name' }, h('b', null, layerTitle(l)), h('small', null, layerDetail(l))),
    sided && h('span', { class: 'sep' }),
    sided && seg(l, 'side', opts, { keepDefault: true, onSet: () => renderRight() }),
    h('span', { class: 'sep' }),
    tool(L('Position', 'Position'), L('Premier plan, arrière-plan, alignement', 'Front, back, alignment'), (e) => openPopover(e.currentTarget, (redo) => positionPanel(l, redo))),
    tool(L('Dupliquer', 'Duplicate'), 'Ctrl+D', () => duplicate(l)),
    tool(L('Supprimer', 'Delete'), L('Suppr', 'Delete'), () => removeLayer(l), 'danger'),
    l.$locked && tool(L('Verrouillé', 'Locked'), L('Cliquer pour déverrouiller', 'Click to unlock'), () => toggleFlag(l, '$locked'), 'on'),
    l.$hidden && tool(L('Masqué', 'Hidden'), L('Cliquer pour l\'afficher', 'Click to show it'), () => toggleFlag(l, '$hidden'), 'on'),
    tool(L('Plus', 'More'), L('Verrouiller, masquer, copier', 'Lock, hide, copy'), (e) => openPopover(e.currentTarget, () => quickMenu(l))),
  ].filter(Boolean));
}

/** Aligne l'élément sur l'écran : 'left', 'hcenter', 'right', 'top', 'vcenter', 'bottom'. */
function alignLayer(l, how) {
  const { cw, ch } = eff();
  const b = norm(l);
  if (how === 'left') l.x = 0;
  if (how === 'hcenter') l.x = Math.round((cw - b.w) / 2);
  if (how === 'right') l.x = cw - b.w;
  if (how === 'top') l.y = 0;
  if (how === 'vcenter') l.y = Math.round((ch - b.h) / 2);
  if (how === 'bottom') l.y = ch - b.h;
  if (l.w < 0) l.x -= l.w;
  if (l.h < 0) l.y -= l.h;
  syncBoxInputs();
  changed({ list: false });
  placeOverlay();
}

/** Le contenu du bouton « Position » : l'ordre d'empilement et l'alignement sur l'écran. */
function positionPanel(l, redo) {
  const list = layers();
  const i = list.indexOf(l);
  const top = i === list.length - 1;
  const bottom = i === 0;
  const act = (label, keys, run, off) => h('button', {
    class: 'pos-btn', disabled: !!off, title: keys,
    onClick: () => { run(); redo(); },
  }, label);
  return h('div', { class: 'pos' },
    h('h4', null, L('Ordre', 'Order')),
    h('div', { class: 'pos-grid' },
      act(L('Avancer', 'Forward'), ']', () => moveLayer(l, 1), top),
      act(L('Reculer', 'Backward'), '[', () => moveLayer(l, -1), bottom),
      act(L('Premier plan', 'To front'), L('Maj + ]', 'Shift + ]'), () => moveLayer(l, list.length), top),
      act(L('Arrière-plan', 'To back'), L('Maj + [', 'Shift + ['), () => moveLayer(l, -list.length), bottom)),
    h('div', { class: 'hint' }, top ? L('Tout devant.', 'In front of everything.') : bottom ? L('Tout derrière.', 'Behind everything.')
      : L(`${list.length - 1 - i} élément${list.length - 1 - i > 1 ? 's' : ''} devant lui.`, `${list.length - 1 - i} element${list.length - 1 - i > 1 ? 's' : ''} in front of it.`)),
    h('h4', null, L('Aligner sur l\'écran', 'Align to the screen')),
    h('div', { class: 'pos-grid three' },
      act(L('Gauche', 'Left'), '', () => alignLayer(l, 'left')),
      act(L('Centre', 'Centre'), '', () => alignLayer(l, 'hcenter')),
      act(L('Droite', 'Right'), '', () => alignLayer(l, 'right')),
      act(L('Haut', 'Top'), '', () => alignLayer(l, 'top')),
      act(L('Milieu', 'Middle'), '', () => alignLayer(l, 'vcenter')),
      act(L('Bas', 'Bottom'), '', () => alignLayer(l, 'bottom'))),
    h('button', { class: 'link', onClick: () => { closeMenus(); openDrawer('layers'); } }, L('Voir tous les calques', 'See all layers')));
}

/** Le menu du clic droit sur un élément de l'écran. */
function quickMenu(l) {
  const item = (label, keys, run, cls = '') => h('button', { class: `item ${cls}`, onClick: () => { closeMenus(); run(); } },
    h('span', null, h('b', null, label)), keys && h('kbd', null, keys));
  return h('div', null,
    item(L('Premier plan', 'To front'), L('Maj + ]', 'Shift + ]'), () => moveLayer(l, layers().length)),
    item(L('Avancer', 'Forward'), ']', () => moveLayer(l, 1)),
    item(L('Reculer', 'Backward'), '[', () => moveLayer(l, -1)),
    item(L('Arrière-plan', 'To back'), L('Maj + [', 'Shift + ['), () => moveLayer(l, -layers().length)),
    h('div', { class: 'sep' }),
    item(L('Copier', 'Copy'), 'Ctrl+C', () => { app.clipboard = structuredClone(l); toast(L('Élément copié', 'Element copied')); }),
    item(L('Dupliquer', 'Duplicate'), 'Ctrl+D', () => duplicate(l)),
    item(l.$locked ? L('Déverrouiller', 'Unlock') : L('Verrouiller', 'Lock'), '', () => toggleFlag(l, '$locked')),
    item(l.$hidden ? L('Afficher', 'Show') : L('Masquer dans l\'aperçu', 'Hide in preview'), '', () => toggleFlag(l, '$hidden')),
    item(L('Réglages', 'Settings'), '', () => { if (app.drawer === 'layers') { app.back = 'layers'; app.drawer = 'element'; } select(l.$id); }),
    h('div', { class: 'sep' }),
    item(L('Supprimer', 'Delete'), L('Suppr', 'Del'), () => removeLayer(l), 'danger'));
}

// ================================================================ réglages de l'élément et du thème

function sideSeg(l, { winner = app.scene === 'victory' } = {}) {
  const opts = [['left', L('Gauche', 'Left')], ['right', L('Droite', 'Right')]];
  if (winner) opts.push(['winner', L('Vainqueur', 'Winner')]);
  return seg(l, 'side', opts, { keepDefault: true, onSet: () => renderRight() });
}
const alignSeg = (l) => seg(l, 'align', [['left', L('Gauche', 'Left')], ['center', L('Centre', 'Centre')], ['right', L('Droite', 'Right')]], { def: 'center' });

function layerProps(l) {
  const { cw, ch } = eff();
  const head = h('div', { class: 'pane-head' },
    h('div', { class: 'title big' }, layerTitle(l)),
    h('div', { class: 'hint' }, TYPE_HELP()[l.type] || ''));

  const kids = [];
  switch (l.type) {
    case 'fill':
      kids.push(section(L('Couleur', 'Colour'), colorField(l, 'color', { side: false })));
      break;
    case 'image': {
      const ratio = () => {
        const img = getImage(l.image, app.project.images);
        if (!img) return;
        l.h = Math.round((l.w * (img.naturalHeight || img.height)) / (img.naturalWidth || img.width));
        syncBoxInputs();
        changed({ list: false });
      };
      kids.push(section(L('Image', 'Image'),
        imageField(l, 'image'),
        h('button', { class: 'btn small', onClick: ratio }, L('Reprendre les proportions de l\'image', 'Use the image proportions'))));
      kids.push(section(L('Teinte', 'Tint'), colorField(l, 'color', { side: false })));
      break;
    }
    case 'text':
      kids.push(section(L('Texte', 'Text'),
        field(null, textInput(l, 'value', { list: 'lse-keys' }),
          l.value && translate(l.value) !== l.value ? `${L('Traduit', 'Translated')} : « ${translate(l.value)} »` : L('Un texte, ou une clé de traduction comme board.cobblemon-league-screen.victory', 'A text, or a translation key like board.cobblemon-league-screen.victory')),
        field(L('Alignement', 'Alignment'), alignSeg(l))));
      kids.push(section(L('Couleur', 'Colour'), colorField(l, 'color', { side: false })));
      break;
    case 'name':
      kids.push(section(L('Camp', 'Side'), sideSeg(l), field(L('Alignement', 'Alignment'), alignSeg(l))));
      kids.push(section(L('Couleur', 'Colour'), colorField(l, 'color')));
      break;
    case 'portrait': {
      const figure = l.style === 'figure';
      kids.push(section(L('Dresseur', 'Trainer'),
        field(L('Camp', 'Side'), sideSeg(l)),
        field(L('Style', 'Style'), seg(l, 'style', [['bust', L('Buste', 'Bust')], ['figure', L('En pied (3D)', 'Full body (3D)')]], { def: 'bust', onSet: () => renderRight() })),
        figure && field(L('Rotation (vers le centre)', 'Turn (towards the centre)'), slider(l, 'yaw', { min: -90, max: 90, step: 1, def: 0 })),
        figure && field(L('Inclinaison de la tête', 'Head tilt'), slider(l, 'pitch', { min: -60, max: 60, step: 1, def: 0 }))));
      kids.push(section(L('Cadre', 'Frame'),
        field(L('Couleur du cadre', 'Frame colour'), colorField(l, 'frame', { def: '@side' })),
        field(L('Fond du cadre', 'Frame background'), colorField(l, 'fill', { def: '@side:0.25' })),
        field(L('Épaisseur', 'Thickness'), numberInput(l, 'border', { min: 0, placeholder: L('auto (6 %)', 'auto (6%)') })),
        h('button', {
          class: 'btn small',
          onClick: () => { l.frame = '#00000000'; l.fill = '#00000000'; l.border = 0; changed(); renderRight(); },
        }, L('Sans cadre', 'No frame'))));
      break;
    }
    case 'slot': {
      const own = l.style && typeof l.style === 'object';
      kids.push(section(L('Case', 'Slot'),
        field(L('Camp', 'Side'), sideSeg(l, { winner: false })),
        field(L('Place dans l\'équipe', 'Team spot'), seg(l, 'index', [1, 2, 3, 4, 5, 6].map((i) => [i, String(i)]), { keepDefault: true }))));
      kids.push(section(L('Images de la case', 'Slot images'),
        h('label', { class: 'check' }, h('input', {
          type: 'checkbox', checked: own,
          onChange: (e) => {
            if (e.target.checked) l.style = structuredClone(eff().slots);
            else delete l.style;
            changed();
            renderRight();
          },
        }), L('Style propre à cette case', 'Own style for this slot')),
        own ? slotStylesEditor(l.style, null) : h('div', { class: 'hint' }, L('Utilise les images des cases du thème (réglages du thème).', 'Uses the theme\'s slot images (theme settings).'))));
      break;
    }
    case 'active': {
      const scale = () => {
        const side = l.side;
        const p = layers().find((x) => x.type === 'portrait' && x.style === 'figure' && x.side === side);
        if (!p) return toast(L('Aucun dresseur en pied de ce camp dans la scène.', 'No full-body trainer of this side in the scene.'), 'warn');
        l.block = Math.round((p.h / 2.05) * 10) / 10;
        changed();
        renderRight();
      };
      kids.push(section(L('Pokémon', 'Pokémon'),
        field(L('Camp', 'Side'), sideSeg(l)),
        field(L('Lequel (combat double ou triple)', 'Which one (double or triple battle)'), seg(l, 'index', [[1, '1'], [2, '2'], [3, '3']], { def: 1 })),
        field(L('Place occupée dans le calque', 'Share of the box'), slider(l, 'fit', { min: 0.1, max: 1, step: 0.01, def: 1 })),
        field(L('Rotation', 'Turn'), numberInput(l, 'yaw', { placeholder: `${eff().pokemon.yaw} (${L('thème', 'theme')})` })),
        field(L('Échelle : pixels par bloc', 'Scale: pixels per block'), numberInput(l, 'block', { min: 0, step: 0.1, placeholder: L('aucune : remplit le calque', 'none: fills the box') }),
          L('Avec une échelle, le Pokémon prend sa taille du Pokédex (1 m = 1 bloc).', 'With a scale, the Pokémon gets its Pokédex size (1 m = 1 block).')),
        h('button', { class: 'btn small', onClick: scale }, L('À l\'échelle du dresseur du même camp', 'Match the same side\'s trainer'))));
      break;
    }
    default:
      kids.push(h('p', { class: 'note' }, L('Ce type de calque n\'est pas connu du mod : il sera ignoré.', 'This layer type is unknown to the mod: it will be ignored.')));
  }

  const center = (axis) => () => {
    if (axis === 'x') l.x = Math.round((cw - (l.w || 0)) / 2);
    else l.y = Math.round((ch - (l.h || 0)) / 2);
    syncBoxInputs();
    changed({ list: false });
  };
  kids.push(more('box', L('Position, taille et opacité', 'Position, size and opacity'),
    h('div', { class: 'grid four' },
      field('X', numberInput(l, 'x', { box: true, placeholder: '0' })),
      field('Y', numberInput(l, 'y', { box: true, placeholder: '0' })),
      field(L('Largeur', 'Width'), numberInput(l, 'w', { box: true })),
      field(L('Hauteur', 'Height'), numberInput(l, 'h', { box: true }))),
    h('div', { class: 'row-btns' },
      h('button', { class: 'btn small', onClick: center('x') }, L('Centrer ↔', 'Centre ↔')),
      h('button', { class: 'btn small', onClick: center('y') }, L('Centrer ↕', 'Centre ↕')),
      h('button', { class: 'btn small', onClick: () => { Object.assign(l, { x: 0, y: 0, w: cw, h: ch }); syncBoxInputs(); changed({ list: false }); } }, L('Tout le canevas', 'Whole canvas'))),
    field(L('Opacité', 'Opacity'), slider(l, 'alpha', { min: 0, max: 1, step: 0.01, def: 1 }))));

  return h('div', { class: 'pane scroll' }, head, ...kids);
}

/** Les images d'une case pour chaque état. `inherit` : les états absents viennent de là (null : vides). */
function slotStylesEditor(map, inherit) {
  const wrap = h('div', { class: 'states' });
  const rerender = () => wrap.replaceWith(slotStylesEditor(map, inherit));
  for (const st of M.STATES) {
    const [label, help] = STATE_LABEL()[st];
    const own = Array.isArray(map[st]);
    const list = own ? map[st] : null;
    const card = h('div', { class: 'state' },
      h('div', { class: 'state-head' }, h('span', { class: `lg ${st}` }, h('i')), h('b', null, label), h('small', null, help),
        h('button', {
          class: 'btn tiny', title: L('Voir cet état dans l\'aperçu', 'See this state in the preview'),
          onClick: () => {
            app.sim.slots = { left: Array(6).fill(st), right: Array(6).fill(st) };
            saveSim();
            requestDraw();
            if (app.drawer === 'sim') renderLeft();
          },
        }, L('Voir', 'Show'))));
    if (!own && inherit) {
      const n = Array.isArray(inherit[st]) ? inherit[st].length : 0;
      card.append(h('div', { class: 'hint' }, L(`Repris de la Couronne (${n} image${n > 1 ? 's' : ''}).`, `Taken from Couronne (${n} image${n > 1 ? 's' : ''}).`)),
        h('button', { class: 'btn small', onClick: () => { map[st] = structuredClone(inherit[st] || []); changed(); rerender(); } }, L('Modifier', 'Edit')));
    } else {
      (list || []).forEach((img, i) => {
        card.append(h('div', { class: 'simg' },
          imageField(img, 'image'),
          h('div', { class: 'grid' },
            field(L('Couleur', 'Colour'), colorField(img, 'color')),
            field(L('Taille', 'Size'), numberInput(img, 'scale', { step: 0.05, placeholder: '1' }))),
          field(L('Opacité', 'Opacity'), slider(img, 'alpha', { def: 1 })),
          h('div', { class: 'row-btns' },
            i > 0 && h('button', { class: 'btn tiny', onClick: () => { list.splice(i - 1, 0, list.splice(i, 1)[0]); changed(); rerender(); } }, '↑'),
            h('span', { class: 'spacer' }),
            h('button', { class: 'btn tiny danger', onClick: () => { list.splice(i, 1); changed(); rerender(); } }, L('Retirer', 'Remove')))));
      });
      card.append(h('div', { class: 'row-btns' },
        h('button', {
          class: 'btn small',
          onClick: () => {
            if (!Array.isArray(map[st])) map[st] = [];
            map[st].push({ image: `${M.MOD}:textures/board/circle.png`, color: '#000000', alpha: 0.35 });
            changed();
            rerender();
          },
        }, L('+ Image', '+ Image')),
        own && inherit && h('button', { class: 'btn small ghost', onClick: () => { delete map[st]; changed(); rerender(); } }, L('Reprendre la Couronne', 'Use Couronne\'s'))));
    }
    wrap.append(card);
  }
  return wrap;
}

function themeProps() {
  const t = app.project.theme;
  const p = app.project;
  const { cw, ch } = eff();

  const nsInput = h('input', { type: 'text', spellcheck: 'false', value: p.ns });
  const pathInput = h('input', { type: 'text', spellcheck: 'false', value: p.path });
  const idPreview = h('code', null, `${p.ns}:${p.path}`);
  nsInput.addEventListener('input', () => { nsInput.classList.toggle('bad', !M.validNamespace(nsInput.value)); });
  nsInput.addEventListener('change', () => {
    const old = p.ns;
    p.ns = nsInput.value.trim();
    renameNamespace(old, p.ns);
    idPreview.textContent = `${p.ns}:${p.path}`;
    save();
    runValidate();
    renderTop();
  });
  pathInput.addEventListener('input', () => {
    p.path = pathInput.value.trim();
    pathInput.classList.toggle('bad', !M.validPath(p.path));
    idPreview.textContent = `${p.ns}:${p.path}`;
    save();
    scheduleValidate();
  });

  const general = section(L('Nom', 'Name'),
    field(null, textInput(t, 'name', { placeholder: `${p.ns}:${p.path}`, onSet: () => { renderTop(); } }), L('Affiché dans le jeu, dans la liste des thèmes.', 'Shown in game, in the theme list.')));
  const idSec = section(L('Fichier du thème', 'Theme file'),
    h('div', { class: 'grid' },
      field(L('Nom du pack', 'Pack name'), nsInput),
      field(L('Nom du fichier', 'File name'), pathInput)),
    h('div', { class: 'hint' }, L('Identifiant du thème : ', 'Theme id: '), idPreview));

  const canvasSec = section(L('Canevas', 'Canvas'),
    h('div', { class: 'grid' },
      field(L('Largeur', 'Width'), canvasInput(0, cw)),
      field(L('Hauteur', 'Height'), canvasInput(1, ch))),
    h('div', { class: 'row-btns' }, [[1500, 900], [1600, 900], [1600, 1000]].map(([w, hh]) => h('button', {
      class: `btn small${cw === w && ch === hh ? ' on' : ''}`,
      onClick: () => { t.canvas = [w, hh]; changed(); renderRight(); },
    }, `${w} × ${hh}`))),
    h('div', { class: 'hint' }, L('Le canevas est agrandi pour tenir dans le mur en gardant ses proportions, puis centré. Le mur de l\'aperçu fait 8 × 5 blocs (1600 × 1000 le remplit).',
      'The canvas is scaled to fit the wall, keeping its proportions, then centred. The preview wall is 8 × 5 blocks (1600 × 1000 fills it).')));

  const bgSec = section(L('Fond du mur', 'Wall background'),
    field(L('Pendant le combat', 'During the battle'), colorField(t, 'background', { def: '#000000', side: false })),
    field(L('Écran de victoire', 'Victory screen'), colorField(t, 'victoryBackground', { def: t.background || '#000000' }),
      L('@side y prend la couleur du vainqueur.', '@side takes the winner\'s colour here.')));

  const palSec = section(L('Palette', 'Palette'), paletteEditor());

  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const pk = isObj(t.pokemon) ? t.pokemon : {};
  const ensurePk = () => { if (t.pokemon !== pk) t.pokemon = pk; };
  const base = { ...M.DEFAULT_POKEMON, ...(app.fallback?.pokemon || {}) };
  const pkNum = (key, opts) => {
    const inp = numberInput(pk, key, { ...opts, placeholder: String(base[key]), onSet: () => { ensurePk(); if (!Object.keys(pk).length) delete t.pokemon; } });
    return inp;
  };
  const pkSec = section(L('Pokémon dans les cases', 'Pokémon in slots'),
    h('div', { class: 'grid three' },
      field(L('Taille', 'Size'), pkNum('fit', { step: 0.01, min: 0 })),
      field(L('Rotation', 'Turn'), pkNum('yaw', { step: 1 })),
      field(L('Épaisseur', 'Depth'), pkNum('depth', { step: 0.01, min: 0 }))),
    field(L('Teinte quand il est K.O.', 'Tint when fainted'), colorField(pk, 'fainted', { def: base.fainted, onSet: () => { ensurePk(); if (!Object.keys(pk).length) delete t.pokemon; } })));

  const slotsMap = isObj(t.slots) ? t.slots : {};
  const slotsSec = section(L('Images des cases', 'Slot images'),
    h('div', { class: 'hint' }, L('Chaque état est une liste d\'images centrées sur la case, sous le Pokémon. Un état non modifié reprend celui de la Couronne.',
      'Each state is a list of images centred on the slot, under the Pokémon. A state left untouched uses Couronne\'s.')),
    slotStylesEditor(new Proxy(slotsMap, {
      set(o, k, v) { o[k] = v; t.slots = o; return true; },
      deleteProperty(o, k) { delete o[k]; if (!Object.keys(o).length) delete t.slots; return true; },
    }), app.fallback?.slots || {}));

  const imgList = h('div', { class: 'imglist' });
  for (const [id, url] of Object.entries(p.images)) {
    imgList.append(h('div', { class: 'imgitem' }, h('img', { src: url, alt: '' }), h('code', null, id),
      iconBtn(L('Supprimer', 'Delete'), L('Supprimer l\'image', 'Delete the image'), () => {
        if (!confirm(L(`Supprimer ${id} ? Les calques qui l'utilisent n'auront plus d'image.`, `Delete ${id}? Layers using it will have no image.`))) return;
        delete p.images[id];
        save();
        changed();
        renderRight();
      }, 'danger')));
  }
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true, multiple: true });
  file.addEventListener('change', async () => {
    for (const f of file.files) await uploadImage(f);
    renderRight();
    scheduleValidate();
  });
  const imgSec = section(L('Tes images', 'Your images'),
    Object.keys(p.images).length ? imgList : h('div', { class: 'hint' }, L('Aucune. Les images importées partent dans un resource pack (ou dans le .jar).', 'None. Uploaded images go into a resource pack (or into the .jar).')),
    h('button', { class: 'btn small', onClick: () => file.click() }, L('Importer des images', 'Upload images')), file);

  return h('div', { class: 'pane scroll' },
    h('div', { class: 'pane-head' }, h('div', { class: 'title big' }, L('Thème', 'Theme')),
      h('div', { class: 'hint' }, L('Ce qui vaut pour tout l\'écran.', 'What applies to the whole screen.'))),
    general, bgSec, palSec,
    more('theme-adv', L('Réglages avancés', 'Advanced settings'), idSec, canvasSec, pkSec, slotsSec, imgSec));
}

function canvasInput(i, value) {
  const inp = h('input', { type: 'number', min: 1, step: 1, value });
  inp.addEventListener('input', () => {
    const v = Math.trunc(Number(inp.value));
    if (!(v > 0)) return;
    const c = eff();
    app.project.theme.canvas = i === 0 ? [v, c.ch] : [c.cw, v];
    changed({ list: false });
  });
  return inp;
}

function paletteEditor() {
  const t = app.project.theme;
  const wrap = h('div', { class: 'palette' });
  const inherited = app.fallback?.colors || {};
  const names = [...new Set(['left', 'right', 'accent', ...Object.keys(t.colors || {})])];
  const label = { left: L('Camp de gauche', 'Left side'), right: L('Camp de droite', 'Right side'), accent: L('Accent', 'Accent') };
  for (const name of names) {
    const colors = t.colors || {};
    const proxy = new Proxy(colors, {
      set(o, k, v) { o[k] = v; t.colors = o; return true; },
      deleteProperty(o, k) { delete o[k]; if (!Object.keys(o).length) delete t.colors; return true; },
    });
    wrap.append(h('div', { class: 'palrow' },
      h('div', { class: 'palname' }, h('code', null, `@${name}`), label[name] && h('small', null, label[name])),
      colorField(proxy, name, { def: inherited[name] || '#FFFFFF', named: false, onSet: () => setTimeout(renderLeft) }),
      !label[name] && iconBtn(L('Retirer', 'Remove'), L('Retirer de la palette', 'Remove from the palette'), () => { delete proxy[name]; changed(); renderRight(); }, 'danger')));
  }
  const newName = h('input', { type: 'text', placeholder: L('nom (ex. or)', 'name (e.g. gold)'), spellcheck: 'false' });
  wrap.append(h('div', { class: 'cf-row' }, newName, h('button', {
    class: 'btn small',
    onClick: () => {
      const n = newName.value.trim();
      if (!/^[A-Za-z0-9_.-]+$/.test(n) || n === 'side') return toast(L('Nom invalide (lettres, chiffres, _ . -)', 'Invalid name (letters, digits, _ . -)'), 'warn');
      t.colors = { ...(t.colors || {}), [n]: '#FFFFFF' };
      changed();
      renderRight();
    },
  }, L('+ Couleur', '+ Colour'))));
  wrap.append(h('div', { class: 'hint' }, L('Un calque utilise une couleur de la palette avec @nom ; @side prend celle de son camp.', 'A layer uses a palette colour with @name; @side takes its side\'s.')));
  return wrap;
}

// ================================================================ état, zoom

function renderStatus() {
  const { errors, warnings } = app.report;
  const cls = errors.length ? 'bad' : warnings.length ? 'warn' : 'ok';
  const text = errors.length
    ? `${errors.length} ${L(errors.length > 1 ? 'erreurs' : 'erreur', errors.length > 1 ? 'errors' : 'error')}${warnings.length ? ` · ${warnings.length} ⚠` : ''}`
    : warnings.length ? `${warnings.length} ${L(warnings.length > 1 ? 'avertissements' : 'avertissement', warnings.length > 1 ? 'warnings' : 'warning')}` : L('Thème valide', 'Valid theme');
  const kids = [h('button', { class: `pill ${cls}`, onClick: () => { app.reportOpen = !app.reportOpen; renderStatus(); } }, text)];
  if (app.reportOpen && (errors.length || warnings.length)) {
    const item = (r, kind) => h('button', { class: `rep ${kind}`, onClick: () => goto(r.path) }, h('code', null, r.path || '—'), h('span', null, prefs.lang === 'en' ? r.en : r.fr));
    kids.push(h('div', { class: 'report' },
      h('div', { class: 'hint' }, L('Un thème avec une erreur est écarté en entier par le mod.', 'The mod discards a theme with any error.')),
      errors.map((r) => item(r, 'bad')), warnings.map((r) => item(r, 'warn'))));
  }
  statusEl.replaceChildren(...kids);
}
function goto(path) {
  const m = /^(live|victory)\[(\d+)\]/.exec(path || '');
  if (!m) { select(null); return; }
  setScene(m[1]);
  const l = layers()[Number(m[2])];
  if (l) select(l.$id);
}

function renderCredit() {
  $('#credit').replaceChildren(
    h('span', null, L('Idée de design par ', 'Design idea by '),
      h('a', { href: 'https://github.com/matheo-1712', target: '_blank', rel: 'noopener' }, 'matheo-1712')),
    h('span', null, L('Modèles Pokémon de l\'aperçu issus des datapacks ', 'Preview Pokémon models from the '),
      h('a', { href: PACKS.solstice.url, target: '_blank', rel: 'noopener' }, PACKS.solstice.name),
      L(' et ', ' and '),
      h('a', { href: PACKS.rlm.url, target: '_blank', rel: 'noopener' }, PACKS.rlm.name),
      L('', ' data packs')));
}

function renderZoomCtl() {
  const v = app.view;
  zoomEl.replaceChildren(
    h('button', { class: v.mode === 'scene' ? 'on' : '', title: L('Voir tout le décor', 'See the whole scene'), onClick: () => fit('scene') }, L('Décor', 'Scene')),
    h('button', { class: v.mode === 'wall' ? 'on' : '', title: L('Zoomer sur l\'écran', 'Zoom on the screen'), onClick: () => fit('wall') }, L('Écran', 'Screen')),
    h('span', { class: 'sep' }),
    h('button', { onClick: () => { const r = stage.getBoundingClientRect(); zoomAt(1 / 1.25, r.left + r.width / 2, r.top + r.height / 2); } }, '−'),
    h('span', { class: 'pct' }, `${Math.round((v.s * WALL.w) / 8)} px/${L('bloc', 'block')}`),
    h('button', { onClick: () => { const r = stage.getBoundingClientRect(); zoomAt(1.25, r.left + r.width / 2, r.top + r.height / 2); } }, '+'));
}

// ================================================================ menus et fenêtres

function closeMenus() {
  document.querySelectorAll('.menu').forEach((m) => m.remove());
}
/**
 * Une fenêtre flottante sous `anchor` (un élément, ou un point { x, y }). `build(redo)` en donne
 * le contenu ; `redo()` le reconstruit après une action, la fenêtre restant ouverte.
 */
function openPopover(anchor, build) {
  closeMenus();
  const m = h('div', { class: 'menu pop' });
  const redo = () => m.replaceChildren(build(redo));
  redo();
  document.body.append(m);
  const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
  m.style.left = `${clamp(r.left, 8, window.innerWidth - m.offsetWidth - 8)}px`;
  m.style.top = `${clamp(r.bottom + 6, 8, window.innerHeight - m.offsetHeight - 8)}px`;
  const outside = (e) => {
    if (!m.isConnected) { document.removeEventListener('pointerdown', outside, true); return; }
    if (!m.contains(e.target) && !(anchor.contains && anchor.contains(e.target))) {
      m.remove();
      document.removeEventListener('pointerdown', outside, true);
    }
  };
  setTimeout(() => document.addEventListener('pointerdown', outside, true));
}
function openMenu(anchor, items, { wide } = {}) {
  closeMenus();
  const m = h('div', { class: `menu${wide ? ' wide' : ''}` }, items.map((it) => (it === '-' ? h('div', { class: 'sep' }) : h('button', {
    class: 'item',
    onClick: () => { closeMenus(); it.run(); },
  }, h('span', null, h('b', null, it.label), it.sub && h('small', null, it.sub))))));
  document.body.append(m);
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth;
  m.style.left = `${clamp(r.left, 8, window.innerWidth - mw - 8)}px`;
  m.style.top = `${r.bottom + 6}px`;
  m.style.maxHeight = `${window.innerHeight - r.bottom - 20}px`;
  const outside = (e) => {
    if (!m.contains(e.target) && !anchor.contains(e.target)) {
      m.remove();
      document.removeEventListener('pointerdown', outside, true);
    }
  };
  setTimeout(() => document.addEventListener('pointerdown', outside, true));
}

function modal(title, body, { wide } = {}) {
  document.querySelector('.modal-bg')?.remove();
  const bg = h('div', { class: 'modal-bg' });
  const close = () => bg.remove();
  bg.addEventListener('pointerdown', (e) => { if (e.target === bg) close(); });
  bg.append(h('div', { class: `modal${wide ? ' wide' : ''}` },
    h('div', { class: 'modal-head' }, h('h2', null, title), iconBtn(L('Fermer', 'Close'), 'Échap', close)),
    h('div', { class: 'modal-body' }, body)));
  document.body.append(bg);
  return close;
}

// ---------------------------------------------------------------- nouveau

const simpleTheme = () => {
  const live = [
    { type: 'fill', color: '@left:0.3', x: 0, y: 0, w: 800, h: 1000 },
    { type: 'fill', color: '@right:0.3', x: 800, y: 0, w: 800, h: 1000 },
    { type: 'portrait', side: 'left', style: 'figure', frame: '#00000000', fill: '#00000000', border: 0, yaw: 40, x: 180, y: 150, w: 300, h: 560 },
    { type: 'name', side: 'left', x: 130, y: 730, w: 400, h: 56 },
    { type: 'portrait', side: 'right', style: 'figure', frame: '#00000000', fill: '#00000000', border: 0, yaw: 40, x: 1120, y: 150, w: 300, h: 560 },
    { type: 'name', side: 'right', x: 1070, y: 730, w: 400, h: 56 },
    { type: 'text', value: 'VS', color: '@accent', x: 650, y: 400, w: 300, h: 150 },
  ];
  for (let i = 0; i < 6; i++) {
    live.push({ type: 'slot', side: 'left', index: i + 1, x: 40 + i * 104, y: 880, w: 96, h: 96 });
    live.push({ type: 'slot', side: 'right', index: i + 1, x: 1600 - 40 - 96 - (5 - i) * 104, y: 24, w: 96, h: 96 });
  }
  return {
    name: L('Mon thème', 'My theme'),
    canvas: [1600, 1000],
    background: '#101820',
    victoryBackground: '@side:0.45',
    colors: { left: '#2E86DE', right: '#EE5253', accent: '#FECA57' },
    live,
    victory: [
      { type: 'portrait', side: 'winner', style: 'figure', frame: '#00000000', fill: '#00000000', border: 0, x: 650, y: 90, w: 300, h: 560 },
      { type: 'name', side: 'winner', x: 350, y: 670, w: 900, h: 70 },
      { type: 'text', value: VICTORY_KEY, color: '@accent', x: 200, y: 760, w: 1200, h: 120 },
    ],
  };
};
const emptyTheme = () => ({ name: L('Mon thème', 'My theme'), canvas: [1600, 1000], background: '#000000', live: [], victory: [] });

const templateCache = {};
async function template(name) {
  if (!templateCache[name]) templateCache[name] = await fetchJSON(`${M.RES}themes/${name}.json`);
  return structuredClone(templateCache[name]);
}

function openNew() {
  const cards = h('div', { class: 'cards' });
  const add = async (key, label, desc, get) => {
    const theme = await get();
    const thumb = h('canvas', { width: 320, height: 200 });
    renderWall(thumb.getContext('2d'), 320, 200, { theme, fallback: app.fallback, sim: { ...app.sim, scene: 'live' }, customs: {}, translate });
    // Les images se chargent peut-être encore : on redessine un peu plus tard.
    setTimeout(() => renderWall(thumb.getContext('2d'), 320, 200, { theme, fallback: app.fallback, sim: { ...app.sim, scene: 'live' }, customs: {}, translate }), 600);
    cards.append(h('button', {
      class: 'card',
      onClick: () => {
        if (!confirm(L('Remplacer le thème en cours ? (Exporte-le d\'abord pour le garder.)', 'Replace the current theme? (Export it first to keep it.)'))) return;
        theme.name = typeof theme.name === 'string' && theme.name.startsWith('theme.') ? `${translate(theme.name)} ${L('(copie)', '(copy)')}` : theme.name;
        loadProject({ ns: 'mon_pack', path: slug(key === 'empty' || key === 'simple' ? 'mon_theme' : `mon_${key}`), theme, images: {} });
        close();
      },
    }, thumb, h('b', null, label), h('small', null, desc)));
  };
  const close = modal(L('Nouveau thème', 'New theme'), h('div', null,
    h('p', { class: 'hint' }, L('Pars d\'un thème du mod ou d\'une base, puis modifie tout ce que tu veux.', 'Start from a mod theme or a base, then change anything you like.')),
    cards), { wide: true });
  (async () => {
    await add('simple', L('Base simple', 'Simple base'), L('Deux camps, deux dresseurs, douze cases.', 'Two sides, two trainers, twelve slots.'), async () => simpleTheme());
    for (const n of M.TEMPLATES) {
      const t = await template(n);
      await add(n, translate(t.name), L('Thème fourni avec le mod', 'Theme shipped with the mod'), async () => template(n));
    }
    await add('empty', L('Vide', 'Empty'), L('Un canevas noir, rien d\'autre.', 'A black canvas, nothing else.'), async () => emptyTheme());
  })();
}

// ---------------------------------------------------------------- import

function pickImport() {
  const inp = h('input', { type: 'file', accept: '.json,.zip,.jar' });
  inp.addEventListener('change', () => inp.files?.[0] && importFile(inp.files[0]));
  inp.click();
}

async function importFile(file) {
  try {
    const name = file.name.toLowerCase();
    if (/\.(png|jpe?g|webp|gif)$/.test(name)) {
      const id = await uploadImage(file);
      const l = defaultLayer('image');
      l.image = id;
      l.color = '#FFFFFF';
      insertLayer(l);
      return;
    }
    if (!confirm(L('Remplacer le thème en cours par celui du fichier ?', 'Replace the current theme with the file\'s?'))) return;
    if (name.endsWith('.json')) {
      const theme = JSON.parse(await file.text());
      loadProject({ ns: 'mon_pack', path: slug(file.name.replace(/\.json$/i, '')) || 'mon_theme', theme, images: {} });
    } else {
      const files = await unzip(await file.arrayBuffer());
      const re = /^data\/([^/]+)\/leaguescreen\/themes\/(.+)\.json$/;
      const themes = [...files.keys()].filter((n) => re.test(n));
      if (!themes.length) throw new Error(L('aucun thème dans data/<pack>/leaguescreen/themes/', 'no theme in data/<pack>/leaguescreen/themes/'));
      const [, ns, path] = re.exec(themes[0]);
      const theme = JSON.parse(new TextDecoder().decode(files.get(themes[0])));
      const images = {};
      for (const [n, data] of files) {
        const m = /^assets\/([^/]+)\/(textures\/.+\.png)$/.exec(n);
        if (m) images[`${m[1]}:${m[2]}`] = bytesToDataUrl(data);
      }
      loadProject({ ns, path, theme, images });
      if (themes.length > 1) toast(L(`${themes.length} thèmes dans l'archive : le premier est ouvert.`, `${themes.length} themes in the archive: the first one is open.`), 'warn');
    }
    toast(L('Thème importé', 'Theme imported'), 'ok');
  } catch (e) {
    toast(`${L('Import impossible', 'Import failed')} : ${e.message}`, 'bad');
  }
}

// ---------------------------------------------------------------- export

const fileBase = () => `${app.project.ns}-${app.project.path.replace(/\//g, '-')}`;
const mcmeta = (format, name) => JSON.stringify({ pack: { pack_format: format, description: `${name} · Cobblemon League Screen` } }, null, 2);

function exportParts() {
  const theme = M.cleanTheme(app.project.theme);
  const json = `${JSON.stringify(theme, null, 2)}\n`;
  const { ns, path } = app.project;
  const themeFile = { name: `data/${ns}/leaguescreen/themes/${path}.json`, data: json };
  const images = Object.entries(app.project.images).map(([id, url]) => {
    const i = id.indexOf(':');
    return { name: `assets/${id.slice(0, i)}/${id.slice(i + 1)}`, data: dataUrlToBytes(url) };
  });
  return { json, themeFile, images, name: displayName() };
}

function checkExport() {
  const { errors } = runValidate();
  if (!errors.length) return true;
  return confirm(L(`Le thème a ${errors.length} erreur(s) : le mod l'écartera tant qu'elles restent. Exporter quand même ?`,
    `The theme has ${errors.length} error(s): the mod will discard it until they are fixed. Export anyway?`));
}

function exportDatapack() {
  if (!checkExport()) return;
  const e = exportParts();
  download(`${fileBase()}-datapack.zip`, zip([{ name: 'pack.mcmeta', data: mcmeta(48, e.name) }, e.themeFile]));
  if (e.images.length) {
    setTimeout(() => download(`${fileBase()}-resourcepack.zip`, zip([{ name: 'pack.mcmeta', data: mcmeta(34, e.name) }, ...e.images])), 500);
    toast(L('Data pack et resource pack (tes images) téléchargés.', 'Data pack and resource pack (your images) downloaded.'), 'ok');
  } else toast(L('Data pack téléchargé.', 'Data pack downloaded.'), 'ok');
}

function modId() {
  let id = slug(`${app.project.ns}_${app.project.path}`).replace(/[^a-z0-9_]/g, '_');
  if (!/^[a-z]/.test(id)) id = `theme_${id}`;
  return id.slice(0, 64);
}

function exportJar() {
  if (!checkExport()) return;
  const e = exportParts();
  const mod = {
    schemaVersion: 1,
    id: modId(),
    version: '1.0.0',
    name: `${e.name} (League Screen)`,
    description: L(`Thème « ${e.name} » pour Cobblemon League Screen.`, `"${e.name}" theme for Cobblemon League Screen.`),
    environment: '*',
    depends: { 'cobblemon-league-screen': '*', 'fabric-api': '*' },
  };
  download(`${fileBase()}.jar`, zip([
    { name: 'META-INF/MANIFEST.MF', data: 'Manifest-Version: 1.0\r\n\r\n' },
    { name: 'fabric.mod.json', data: JSON.stringify(mod, null, 2) },
    e.themeFile,
    ...e.images,
  ]));
  toast(L('Mod téléchargé : mets-le dans le dossier mods du serveur et des joueurs.', 'Mod downloaded: put it in the mods folder of the server and players.'), 'ok');
}

function exportJson() {
  const e = exportParts();
  download(`${app.project.path.split('/').pop()}.json`, new Blob([e.json], { type: 'application/json' }));
}

function capture(withScene) {
  const opts = { ...renderOpts(false) };
  let c;
  if (withScene) {
    const crop = { x: 343, y: 45, w: 1204, h: 760 };
    const k = 2;
    c = h('canvas', { width: crop.w * k, height: crop.h * k });
    const ctx = c.getContext('2d');
    ctx.drawImage(sceneEl.querySelector('img'), crop.x, crop.y, crop.w, crop.h, 0, 0, crop.w * k, crop.h * k);
    const wall = h('canvas', { width: WALL.w * k, height: WALL.h * k });
    renderWall(wall.getContext('2d'), wall.width, wall.height, opts);
    ctx.drawImage(wall, (WALL.x - crop.x) * k, (WALL.y - crop.y) * k);
  } else {
    const { cw, ch } = eff();
    c = h('canvas', { width: Math.round(cw), height: Math.round(ch) });
    renderWall(c.getContext('2d'), c.width, c.height, opts);
  }
  c.toBlob((blob) => download(`${fileBase()}-${app.scene}${withScene ? '-decor' : ''}.png`, blob), 'image/png');
}

function exportItems() {
  const imgs = Object.keys(app.project.images).length;
  return [
    { icon: 'download', label: L('Data pack (.zip)', 'Data pack (.zip)'), sub: imgs ? L('+ un resource pack pour tes images. À mettre dans saves/<monde>/datapacks.', '+ a resource pack for your images. Goes in saves/<world>/datapacks.') : L('À mettre dans saves/<monde>/datapacks, puis /reload.', 'Goes in saves/<world>/datapacks, then /reload.'), run: exportDatapack },
    { icon: 'file', label: L('Mod tout-en-un (.jar)', 'All-in-one mod (.jar)'), sub: L('Thème et images dans un seul fichier, pour le dossier mods.', 'Theme and images in one file, for the mods folder.'), run: exportJar },
    { icon: 'text', label: L('JSON du thème', 'Theme JSON'), sub: L('Le fichier seul, pour un pack existant.', 'The file alone, for an existing pack.'), run: exportJson },
    '-',
    { icon: 'camera', label: L('Capture de l\'écran (PNG)', 'Screen capture (PNG)'), sub: L('La scène affichée, à la taille du canevas.', 'The shown scene, at canvas size.'), run: () => capture(false) },
    { icon: 'scene', label: L('Capture dans le décor (PNG)', 'Capture in the scene (PNG)'), sub: L('L\'écran sur son mur, comme ici.', 'The screen on its wall, as shown here.'), run: () => capture(true) },
  ];
}

// ---------------------------------------------------------------- partage

function openShare() {
  const e = exportParts();
  const { ns, path } = app.project;
  const { cw, ch } = eff();
  const fr = prefs.lang !== 'en';
  let body = fr
    ? `## Nouveau thème : ${e.name}\n\n- Identifiant : \`${ns}:${path}\`\n- Canevas : ${cw} × ${ch}\n- Fait avec l'éditeur en ligne\n\n### Aperçu\n<!-- Glisse ici la capture téléchargée depuis l'éditeur -->\n\n### Fichiers\n<!-- Glisse ici le data pack (.zip) ou le mod (.jar) -->\n`
    : `## New theme: ${e.name}\n\n- Id: \`${ns}:${path}\`\n- Canvas: ${cw} × ${ch}\n- Made with the online editor\n\n### Preview\n<!-- Drop the capture downloaded from the editor here -->\n\n### Files\n<!-- Drop the data pack (.zip) or the mod (.jar) here -->\n`;
  const withJson = `${body}\n<details><summary>${fr ? 'JSON du thème' : 'Theme JSON'}</summary>\n\n\`\`\`json\n${e.json}\`\`\`\n\n</details>\n`;
  if (encodeURIComponent(withJson).length < 6500) body = withJson;
  const url = `https://github.com/${REPO}/issues/new?title=${encodeURIComponent(`[${fr ? 'Thème' : 'Theme'}] ${e.name}`)}&body=${encodeURIComponent(body)}`;

  const step = (n, title, desc, ...btns) => h('div', { class: 'step' }, h('span', { class: 'num' }, n), h('div', null, h('b', null, title), h('p', null, desc), h('div', { class: 'row-btns' }, ...btns)));
  modal(L('Proposer mon thème', 'Submit my theme'), h('div', { class: 'share' },
    h('p', null, L('Les thèmes des joueurs sont listés dans le README du mod. Pour proposer le tien :', 'Player themes are listed in the mod\'s README. To submit yours:')),
    step(1, L('Télécharge ton thème', 'Download your theme'), L('Le data pack, ou le mod tout-en-un si tu as importé des images.', 'The data pack, or the all-in-one mod if you uploaded images.'),
      h('button', { class: 'btn', onClick: exportDatapack }, 'Data pack'),
      h('button', { class: 'btn', onClick: exportJar }, '.jar')),
    step(2, L('Télécharge une capture', 'Download a capture'), L('Pour montrer ton écran dans la liste.', 'To show your screen in the list.'),
      h('button', { class: 'btn', onClick: () => capture(true) }, L('Capture dans le décor', 'Capture in the scene')),
      h('button', { class: 'btn', onClick: () => capture(false) }, L('Écran seul', 'Screen only'))),
    step(3, L('Ouvre la demande sur GitHub', 'Open the request on GitHub'), L('Elle est déjà remplie : glisse-y tes deux fichiers, puis envoie-la. Il faut un compte GitHub.', 'It is already filled in: drop your two files in it, then send it. A GitHub account is needed.'),
      h('a', { class: 'btn primary', href: url, target: '_blank', rel: 'noopener' }, L('Ouvrir GitHub', 'Open GitHub')))));
}

// ---------------------------------------------------------------- aide

function openHelp() {
  const keys = [
    [L('Clic', 'Click'), L('Sélectionner un élément de l\'écran', 'Select an element of the screen')],
    [L('Glisser', 'Drag'), L('Déplacer ; les poignées redimensionnent', 'Move; the handles resize')],
    ['Maj', L('Garder l\'axe (déplacement) ou les proportions (coin)', 'Keep the axis (move) or proportions (corner)')],
    ['Alt', L('Sans aimantation', 'No snapping')],
    [L('Flèches', 'Arrows'), L('Déplacer de 1 px (Maj : 10 px)', 'Move by 1 px (Shift: 10 px)')],
    [L('Molette', 'Wheel'), L('Zoomer', 'Zoom')],
    [L('Glisser le fond, Espace ou clic milieu', 'Drag the background, Space or middle click'), L('Se déplacer dans le décor', 'Pan around')],
    ['Ctrl+Z / Ctrl+Y', L('Annuler / rétablir', 'Undo / redo')],
    ['Ctrl+D', L('Dupliquer', 'Duplicate')],
    ['Ctrl+C / Ctrl+V', L('Copier / coller', 'Copy / paste')],
    ['[ ]', L('Vers l\'arrière / l\'avant (Maj : tout au bout)', 'Backward / forward (Shift: all the way)')],
    [L('Suppr', 'Delete'), L('Supprimer', 'Delete')],
  ];
  const guide = `https://github.com/${REPO}/blob/master/docs/DATAPACK.${prefs.lang === 'en' ? 'en' : 'fr'}.md`;
  modal(L('Aide', 'Help'), h('div', { class: 'help' },
    h('h3', null, L('Raccourcis', 'Shortcuts')),
    h('table', null, keys.map(([k, v]) => h('tr', null, h('td', null, h('kbd', null, k)), h('td', null, v)))),
    h('h3', null, L('Installer ton thème', 'Install your theme')),
    h('ul', null,
      h('li', null, h('b', null, 'Data pack : '), L('mets le .zip dans saves/<ton monde>/datapacks (ou world/datapacks sur un serveur), puis lance /reload. Si tu as des images, le resource pack doit être actif chez chaque joueur.', 'put the .zip in saves/<your world>/datapacks (or world/datapacks on a server), then run /reload. With images, every player needs the resource pack.')),
      h('li', null, h('b', null, 'Mod (.jar) : '), L('mets-le dans le dossier mods du serveur et de chaque joueur. Le thème et ses images s\'y chargent tout seuls.', 'put it in the mods folder of the server and every player. The theme and its images load on their own.')),
      h('li', null, L('Puis accroupis-toi, clic droit sur le terminal d\'inscription, onglet Thème.', 'Then sneak, right-click the registration terminal, Theme tab.'))),
    h('h3', null, L('Bon à savoir', 'Good to know')),
    h('ul', null,
      h('li', null, L('Ton travail est enregistré dans ce navigateur. Exporte-le pour le garder ailleurs ; tu peux le réimporter (.zip, .jar ou .json).', 'Your work is saved in this browser. Export it to keep it elsewhere; you can import it back (.zip, .jar or .json).')),
      h('li', null, L('Glisse un fichier sur la page pour l\'importer : un thème, ou une image qui devient un calque.', 'Drop a file on the page to import it: a theme, or an image that becomes a layer.')),
      h('li', null, h('a', { href: guide, target: '_blank', rel: 'noopener' }, L('Le guide complet des thèmes', 'The full theme guide'))))));
}

// ================================================================ démarrage

function refreshAll() {
  renderTop();
  renderRail();
  renderLeft();
  renderCtx();
  renderZoomCtl();
  renderCredit();
  requestDraw();
  runValidate();
}

async function fetchJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} : ${r.status}`);
  return r.json();
}

async function init() {
  document.documentElement.lang = prefs.lang;
  document.documentElement.dataset.theme = prefs.theme;
  document.title = `Cobblemon League Screen · ${L('Éditeur de thèmes', 'Theme editor')}`;
  setOnAssetLoad(requestDraw);
  const [fallback, fr, en] = await Promise.all([
    fetchJSON(`${M.RES}themes/couronne.json`),
    fetchJSON(`${M.RES}lang/fr_fr.json`).catch(() => ({})),
    fetchJSON(`${M.RES}lang/en_us.json`).catch(() => ({})),
  ]);
  app.fallback = fallback;
  app.lang = { fr, en };
  document.body.append(h('datalist', { id: 'lse-keys' }, h('option', { value: VICTORY_KEY })));

  let project = null;
  try { project = JSON.parse(localStorage.getItem('lse.project')); } catch { /* rien */ }
  if (!project?.theme) project = { ns: 'mon_pack', path: 'mon_theme', theme: simpleTheme(), images: {} };
  loadProject(project, { keepView: true });
  const img = sceneEl.querySelector('img');
  const ready = () => requestAnimationFrame(() => { fit('wall', false); document.body.classList.add('ready'); });
  if (img.complete) ready(); else img.addEventListener('load', ready);
  document.fonts?.load(`40px ${FONT}`).then(() => { resetFontMetrics(); requestDraw(); });
}

init().catch((e) => {
  console.error(e);
  document.body.classList.add('ready');
  toast(`${L('Chargement impossible', 'Loading failed')} : ${e.message}`, 'bad');
});
