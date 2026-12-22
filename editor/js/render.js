// Dessine un thème sur un <canvas>, comme ThemePainter.kt le fait sur le mur. Les dresseurs et les
// Pokémon viennent ici d'assets/preview/ : le skin du dresseur, la Poké Ball, les Pokémon de Solstice.

import { POKE_BALL, textureUrl, effective, resolve, fade, fitFrame, alphaOf, toCss } from './model.js';
import { species, pokemonUrl } from './pokedex.js';

// ---------------------------------------------------------------- images

const images = new Map();
let onAssetLoad = () => {};
export function setOnAssetLoad(fn) { onAssetLoad = fn; }

function sourceOf(id, customs) {
  if (typeof id !== 'string') return null;
  return customs?.[id] || textureUrl(id);
}

/** L'image chargée, ou null (pas encore chargée, introuvable). */
export function getImage(id, customs) {
  if (id === POKE_BALL) return preview('poke_ball.png');
  const src = sourceOf(id, customs);
  if (!src) return null;
  let e = images.get(src);
  if (!e) {
    const img = new Image();
    e = { img, ok: false, failed: false };
    images.set(src, e);
    img.onload = () => { e.ok = true; onAssetLoad(); };
    img.onerror = () => { e.failed = true; onAssetLoad(); };
    img.src = src;
  }
  return e.ok ? e.img : null;
}

/** 'ok', 'loading' ou 'missing'. */
export function imageStatus(id, customs) {
  if (id === POKE_BALL) return preview('poke_ball.png') ? 'ok' : 'missing';
  const src = sourceOf(id, customs);
  if (!src) return 'missing';
  getImage(id, customs);
  const e = images.get(src);
  return e.ok ? 'ok' : e.failed ? 'missing' : 'loading';
}

let uid = 0;
const keyOf = (o) => (o.$k ??= `k${uid++}`);
const tintCache = new Map();

/** L'image multipliée par une couleur (r, g, b), comme une texture teintée en jeu. */
function tinted(src, r, g, b) {
  if (r === 255 && g === 255 && b === 255) return src;
  const key = `${keyOf(src)},${r},${g},${b}`;
  let c = tintCache.get(key);
  if (c) return c;
  const w = src.naturalWidth || src.width;
  const hh = src.naturalHeight || src.height;
  c = document.createElement('canvas');
  c.width = w;
  c.height = hh;
  const x = c.getContext('2d');
  x.drawImage(src, 0, 0);
  x.globalCompositeOperation = 'multiply';
  x.fillStyle = `rgb(${r},${g},${b})`;
  x.fillRect(0, 0, w, hh);
  x.globalCompositeOperation = 'destination-in';
  x.drawImage(src, 0, 0);
  if (tintCache.size > 300) tintCache.clear();
  tintCache.set(key, c);
  return c;
}

function drawTexture(ctx, src, x, y, w, h, color) {
  if (!src || color[0] === 0 || w <= 0 || h <= 0) return;
  ctx.globalAlpha = color[0] / 255;
  // Les petites textures restent en gros pixels, comme en jeu.
  const smooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = (src.naturalWidth || src.width) > 128;
  ctx.drawImage(tinted(src, color[1], color[2], color[3]), x, y, w, h);
  ctx.imageSmoothingEnabled = smooth;
  ctx.globalAlpha = 1;
}

// ---------------------------------------------------------------- dresseurs et Pokémon

// En jeu, ce sont des skins et des modèles 3D. L'aperçu prend les images d'assets/preview/ ;
// sans elles, il ne montre que la place occupée.
const PREVIEW = 'assets/preview/';
const previews = new Map();

function preview(name) {
  return loadImage(PREVIEW + name);
}
function loadImage(url) {
  let e = previews.get(url);
  if (!e) {
    const img = new Image();
    e = { img, ok: false };
    previews.set(url, e);
    img.onload = () => { e.ok = true; onAssetLoad(); };
    img.src = url;
  }
  return e.ok ? e.img : null;
}
/** Une image ajustée dans la boîte (sans déformation), centrée ou posée sur le bas, retournée si `mirror`. */
function drawFitted(ctx, img, box, { bottom = false, mirror = false, color = [255, 255, 255, 255] } = {}) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const s = Math.min(box.w / iw, box.h / ih);
  const w = iw * s;
  const hh = ih * s;
  const x = box.x + (box.w - w) / 2;
  const y = bottom ? box.y + box.h - hh : box.y + (box.h - hh) / 2;
  if (!mirror) return drawTexture(ctx, img, x, y, w, hh, color);
  ctx.save();
  ctx.translate(x + w, y);
  ctx.scale(-1, 1);
  drawTexture(ctx, img, 0, 0, w, hh, color);
  ctx.restore();
}

/** Sans image d'aperçu : la place qu'occupera le modèle, seulement pendant l'édition. */
function placeholder(ctx, box, label) {
  if (box.w <= 0 || box.h <= 0) return;
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.07)';
  ctx.fillRect(box.x, box.y, box.w, box.h);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = Math.max(1, Math.min(box.w, box.h) / 80);
  ctx.setLineDash([ctx.lineWidth * 4, ctx.lineWidth * 3]);
  ctx.strokeRect(box.x, box.y, box.w, box.h);
  const size = Math.min(box.h * 0.12, box.w * 0.16);
  if (label && size >= 7) {
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = `${size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, box.x + box.w / 2, box.y + box.h / 2, box.w * 0.9);
  }
  ctx.restore();
}

/**
 * Le Pokémon `id` ajusté dans `box`, tourné vers le centre de l'écran (vers la droite pour le camp
 * de gauche). `height` (pixels) : sa taille du Pokédex, quand le calque en demande une.
 */
function drawPokemon(ctx, id, side, box, { bottom = false, color, editing, metres = 0, away = false } = {}) {
  if (box.w <= 0 || box.h <= 0) return;
  const sp = species(id);
  const img = sp && loadImage(pokemonUrl(sp));
  if (!img) {
    if (editing) placeholder(ctx, box, sp ? '' : 'Pokémon');
    return;
  }
  let b = box;
  if (metres > 0) {
    const hh = Math.min(box.h, sp.height * metres);
    b = { x: box.x, y: box.y + box.h - hh, w: box.w, h: hh };
  }
  // Un yaw négatif tourne le Pokémon vers l'extérieur, comme en jeu.
  const toward = (side === 'right') !== away ? 'left' : 'right';
  drawFitted(ctx, img, b, { bottom, mirror: sp.facing === (toward === 'right' ? 'left' : 'right'), color });
}

// ---------------------------------------------------------------- modèle de joueur

// Les boîtes du modèle de joueur (bras larges), en pixels de skin : x vers la droite de l'écran
// (le côté droit du personnage est donc à gauche), y vers le haut depuis les pieds, z vers le
// spectateur. `uv` : coin de la boîte dans le skin 64 × 64 ; `over` : sa seconde couche.
const PLAYER = [
  { box: [-4, 0, -2, 4, 12, 4], uv: [0, 16], over: [0, 32] }, // jambe droite
  { box: [0, 0, -2, 4, 12, 4], uv: [16, 48], over: [0, 48] }, // jambe gauche
  { box: [-4, 12, -2, 8, 12, 4], uv: [16, 16], over: [16, 32] }, // torse
  { box: [-8, 12, -2, 4, 12, 4], uv: [40, 16], over: [40, 32] }, // bras droit
  { box: [4, 12, -2, 4, 12, 4], uv: [32, 48], over: [48, 48] }, // bras gauche
  { box: [-4, 24, -4, 8, 8, 8], uv: [0, 0], over: [32, 0], inflate: 0.5 }, // tête
];

/** Les faces visibles d'une boîte tournée de `a` radians (positif : vers la droite de l'écran). */
function faces(part, layer, a) {
  const [x0, y0, z0, w, hh, d] = part.box;
  const [u, v] = layer ? part.over : part.uv;
  const g = layer ? part.inflate ?? 0.25 : 0;
  const X0 = x0 - g, X1 = x0 + w + g, Y0 = y0 - g, Y1 = y0 + hh + g, Z0 = z0 - g, Z1 = z0 + d + g;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const px = (x, z) => x * cos + z * sin;
  const depth = (x, z) => -x * sin + z * cos;
  const out = [];
  const face = (xa, za, xb, zb, src) => {
    const p = px(xa, za);
    const q = px(xb, zb);
    out.push({ x: Math.min(p, q), w: Math.abs(q - p), y0: Y0, y1: Y1, z: depth((xa + xb) / 2, (za + zb) / 2), src });
  };
  if (cos > 0.01) face(X0, Z1, X1, Z1, [u + d, v + d, w, hh]);
  if (sin > 0.01) face(X0, Z0, X0, Z1, [u, v + d, d, hh]);
  if (sin < -0.01) face(X1, Z1, X1, Z0, [u + d + w, v + d, d, hh]);
  return out;
}

/** Le dresseur en pied, les pieds sur le bas de `box` (FigurePainter : 1,1 × 2,05 blocs). */
function drawFigure(ctx, box, side, yaw, alpha, editing) {
  const skin = preview('skin.png');
  const s = Math.min(box.h / 2.05, box.w / 1.1);
  if (!skin) {
    if (editing) placeholder(ctx, { x: box.x + (box.w - 1.1 * s) / 2, y: box.y + box.h - 2.05 * s, w: 1.1 * s, h: 2.05 * s }, 'Dresseur');
    return;
  }
  if (s <= 0) return;
  const p = s / 16;
  const cx = box.x + box.w / 2;
  const bottom = box.y + box.h;
  // Comme en jeu : un yaw positif tourne vers le centre, le camp de droite en miroir.
  const a = ((side === 'right' ? -yaw : yaw) * Math.PI) / 180;
  const all = [];
  for (const part of PLAYER) all.push(...faces(part, false, a), ...faces(part, true, a));
  all.sort((f, g) => f.z - g.z);
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = alpha;
  for (const f of all) {
    const [sx, sy, sw, sh] = f.src;
    // Un rien plus large : pas de jour entre deux faces voisines.
    ctx.drawImage(skin, sx, sy, sw, sh, cx + f.x * p - 0.3, bottom - f.y1 * p - 0.3, f.w * p + 0.6, (f.y1 - f.y0) * p + 0.6);
  }
  ctx.restore();
}

/** Tête et buste vus de face, dans un carré de 16 × 16 pixels de skin (PortraitPainter.bust). */
function drawBust(ctx, box, alpha, editing) {
  const d = Math.min(box.w, box.h);
  const square = { x: box.x + (box.w - d) / 2, y: box.y + (box.h - d) / 2, w: d, h: d };
  const skin = preview('skin.png');
  if (!skin) {
    if (editing) placeholder(ctx, square, 'Dresseur');
    return;
  }
  const p = d / 16;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = alpha;
  const part = (gx, gy, w, hh, u, v) => ctx.drawImage(skin, u, v, w, hh, square.x + gx * p, square.y + gy * p, w * p, hh * p);
  part(4, 9, 8, 7, 20, 20); // torse
  part(0, 9, 4, 7, 44, 20); // bras droit (à gauche vu de face)
  part(12, 9, 4, 7, 36, 52); // bras gauche
  part(4, 9, 8, 7, 20, 36); // veste
  part(4, 1, 8, 8, 8, 8); // tête
  part(4, 1, 8, 8, 40, 8); // chapeau, cheveux
  ctx.restore();
}

// ---------------------------------------------------------------- texte

export const FONT = '"Pixelify Sans", "Courier New", monospace';
let capRatio = 0;
export function resetFontMetrics() { capRatio = 0; }
function capOf(ctx) {
  if (!capRatio) {
    ctx.font = `100px ${FONT}`;
    capRatio = ctx.measureText('H').actualBoundingBoxAscent / 100 || 0.7;
  }
  return capRatio;
}

/** Un texte haut de `h`, réduit s'il dépasse `w`, comme WallCanvas.text (police de Minecraft : 9 px de haut, 7 de capitales). */
function drawText(ctx, text, x, w, cy, h, color, align) {
  if (!text || color[0] === 0 || h <= 0 || w <= 0) return;
  const cap = capOf(ctx);
  let size = ((7 / 9) * h) / cap;
  ctx.font = `${size}px ${FONT}`;
  let tw = Math.max(1, ctx.measureText(text).width);
  if (tw > w) {
    size *= w / tw;
    ctx.font = `${size}px ${FONT}`;
    tw = w;
  }
  const left = align === 'left' ? x : align === 'right' ? x + w - tw : x + (w - tw) / 2;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = toCss(color);
  ctx.fillText(text, left, cy + (size * cap) / 2);
}

// ---------------------------------------------------------------- scène

const lower = (v) => (typeof v === 'string' ? v.toLowerCase() : v);

/**
 * Dessine la scène sur `ctx`, dans un mur de `W` × `H` pixels.
 *
 * @param opts { theme, fallback, sim, customs, translate(key), editing }
 * @returns le cadre du canevas dans le mur { x, y, w, h }
 */
export function renderWall(ctx, W, H, opts) {
  const { theme, fallback, sim, customs, translate = (k) => k, editing } = opts;
  const eff = effective(theme, fallback);
  const frame = fitFrame(W, H, eff.cw / eff.ch);
  const unit = frame.w / eff.cw;
  const victory = sim.scene === 'victory';
  const winner = sim.winner === 'right' ? 'right' : 'left';
  const pal = eff.pal;

  ctx.clearRect(0, 0, W, H);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const bg = victory ? resolve(eff.victoryBackground, winner, pal) : resolve(eff.background, null, pal);
  ctx.fillStyle = toCss(bg);
  ctx.fillRect(0, 0, W, H);

  const list = Array.isArray(theme?.[sim.scene]) ? theme[sim.scene] : [];
  const sideOf = (ref) => {
    const s = lower(ref);
    if (s === 'winner') return victory ? winner : null;
    return s === 'left' || s === 'right' ? s : null;
  };

  for (const layer of list) {
    if (!layer || typeof layer !== 'object' || layer.$hidden) continue;
    if (!(typeof layer.w === 'number' && typeof layer.h === 'number')) continue;
    const box = {
      x: frame.x + (layer.x || 0) * unit,
      y: frame.y + (layer.y || 0) * unit,
      w: layer.w * unit,
      h: layer.h * unit,
    };
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const alpha = alphaOf(layer.alpha);
    const color = (ref, side, def = '#FFFFFF') => fade(resolve(ref ?? def, side, pal), alpha);

    switch (layer.type) {
      case 'fill': {
        const c = color(layer.color, null);
        ctx.fillStyle = toCss(c);
        ctx.fillRect(box.x, box.y, box.w, box.h);
        break;
      }
      case 'image': {
        const img = getImage(layer.image, customs);
        if (img) drawTexture(ctx, img, box.x, box.y, box.w, box.h, color(layer.color, null));
        else if (editing) missing(ctx, box, unit);
        break;
      }
      case 'text': {
        const value = typeof layer.value === 'string' ? translate(layer.value) : '';
        drawText(ctx, value, box.x, box.w, cy, box.h, color(layer.color, null), lower(layer.align) || 'center');
        break;
      }
      case 'name': {
        const side = sideOf(layer.side);
        if (!side) break;
        drawText(ctx, sim.names?.[side] || '', box.x, box.w, cy, box.h, color(layer.color, side), lower(layer.align) || 'center');
        break;
      }
      case 'portrait': {
        const side = sideOf(layer.side);
        if (!side) break;
        portrait(ctx, layer, box, unit, side, pal, alpha, editing);
        break;
      }
      case 'slot': {
        const side = sideOf(layer.side);
        if (!side) break;
        const index = Math.trunc(layer.index) || 0;
        const state = sim.slots?.[side]?.[index - 1];
        if (!state) break;
        const styles = layer.style && typeof layer.style === 'object' ? layer.style : eff.slots;
        const list2 = Array.isArray(styles[state]) ? styles[state] : [];
        for (const image of list2) {
          if (!image || typeof image !== 'object') continue;
          const img = getImage(image.image, customs);
          const scale = typeof image.scale === 'number' ? image.scale : 1;
          const w = box.w * scale;
          const h = box.h * scale;
          const c = fade(resolve(image.color ?? '#FFFFFF', side, pal), alphaOf(image.alpha) * alpha);
          if (img) drawTexture(ctx, img, cx - w / 2, cy - h / 2, w, h, c);
        }
        if (state === 'bench' || state === 'active' || state === 'fainted') {
          const d = Math.min(box.w, box.h) * eff.pokemon.fit;
          const tint = state === 'fainted' ? fade(resolve(eff.pokemon.fainted, side, pal), alpha) : [Math.trunc(255 * alpha), 255, 255, 255];
          const id = sim.team?.[side]?.[index - 1];
          drawPokemon(ctx, id, side, { x: cx - d / 2, y: cy - d / 2, w: d, h: d }, { color: tint, editing });
        }
        break;
      }
      case 'active': {
        const side = sideOf(layer.side);
        if (!side) break;
        const states = sim.slots?.[side] || [];
        const actives = states.map((s, i) => (s === 'active' ? i : -1)).filter((i) => i >= 0);
        const index = actives[(Math.trunc(layer.index) || 1) - 1];
        if (index === undefined) break;
        // Comme PokemonModels.drawStanding : debout sur le bas de la boîte, au plus `fit` de sa
        // place ; avec `block`, à sa taille du Pokédex (1 m = 1 bloc).
        const fit = typeof layer.fit === 'number' ? layer.fit : 1;
        const w = box.w * fit;
        const hh = box.h * fit;
        const metres = typeof layer.block === 'number' && layer.block > 0 ? layer.block * unit : 0;
        drawPokemon(ctx, sim.team?.[side]?.[index], side, { x: cx - w / 2, y: box.y + box.h - hh, w, h: hh },
          { bottom: true, color: [Math.trunc(255 * alpha), 255, 255, 255], editing, metres, away: (typeof layer.yaw === 'number' ? layer.yaw : eff.pokemon.yaw) < 0 });
        break;
      }
      default:
        break;
    }
  }
  return frame;
}

function portrait(ctx, layer, box, unit, side, pal, alpha, editing) {
  const border = typeof layer.border === 'number' ? layer.border * unit : Math.min(box.w, box.h) * 0.06;
  const frameC = fade(resolve(layer.frame ?? '@side', side, pal), alpha);
  const fillC = fade(resolve(layer.fill ?? '@side:0.25', side, pal), alpha);
  const inner = { x: box.x + border, y: box.y + border, w: box.w - 2 * border, h: box.h - 2 * border };
  if (inner.w <= 0 || inner.h <= 0) {
    ctx.fillStyle = toCss(frameC);
    ctx.fillRect(box.x, box.y, box.w, box.h);
    return;
  }
  ctx.fillStyle = toCss(frameC);
  ctx.fillRect(box.x, box.y, box.w, border);
  ctx.fillRect(box.x, inner.y + inner.h, box.w, border);
  ctx.fillRect(box.x, inner.y, border, inner.h);
  ctx.fillRect(inner.x + inner.w, inner.y, border, inner.h);
  ctx.fillStyle = toCss(fillC);
  ctx.fillRect(inner.x, inner.y, inner.w, inner.h);

  if (layer.style === 'figure') drawFigure(ctx, inner, side, typeof layer.yaw === 'number' ? layer.yaw : 0, alpha, editing);
  else drawBust(ctx, inner, alpha, editing);
}

/** Une image introuvable : rien en jeu, des hachures dans l'éditeur. */
function missing(ctx, box, unit) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  ctx.strokeStyle = 'rgba(255,122,31,.55)';
  ctx.lineWidth = Math.max(1, 2 * unit);
  const step = Math.max(6, 24 * unit);
  for (let d = -box.h; d < box.w; d += step) {
    ctx.beginPath();
    ctx.moveTo(box.x + d, box.y + box.h);
    ctx.lineTo(box.x + d + box.h, box.y);
    ctx.stroke();
  }
  ctx.restore();
}
