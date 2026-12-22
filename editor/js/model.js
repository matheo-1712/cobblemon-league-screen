// Le format des thèmes, tel que le mod le lit (voir ThemeParser.kt) : couleurs, valeurs par
// défaut, validation avec les mêmes messages, et nettoyage avant l'export.

export const MOD = 'cobblemon-league-screen';
export const RES = 'res/';
export const STATES = ['empty', 'hidden', 'bench', 'active', 'fainted'];
export const TYPES = ['fill', 'image', 'text', 'name', 'portrait', 'slot', 'active'];
export const POKE_BALL = 'cobblemon:textures/item/poke_balls/poke_ball.png';
export const BUILTIN = [
  'circle', 'ring', 'halo', 'paint_border', 'paint_border2', 'paint_vs', 'vs-mc', 'vs-color',
  'background-couronne-theme', 'background-soleil-lune',
  'background-kalos', 'kalos-victory', 'vs-kalos', 'kalos-panel-blue', 'kalos-panel-red',
  'kalos-cell', 'kalos-ring', 'kalos-glow', 'kalos-plate', 'kalos-fade',
].map((f) => `${MOD}:textures/board/${f}.png`);
export const TEMPLATES = ['couronne', 'glace_feu', 'soleil_lune', 'default_theme'];
export const DEFAULT_POKEMON = { fit: 0.68, yaw: 35, depth: 0.15, fainted: '#595959' };
export const WHITE = [255, 255, 255, 255];

const NS_RE = /^[a-z0-9_.-]+$/;
const PATH_RE = /^[a-z0-9_./-]+$/;
export const validNamespace = (s) => typeof s === 'string' && NS_RE.test(s);
export const validPath = (s) => typeof s === 'string' && PATH_RE.test(s) && !s.startsWith('/') && !s.endsWith('/');

/** Un identifiant de ressource valide (`pack:textures/…`), comme ResourceLocation.tryParse. */
export function validLocation(s) {
  if (typeof s !== 'string' || !s) return false;
  const i = s.indexOf(':');
  const ns = i < 0 ? 'minecraft' : s.slice(0, i) || 'minecraft';
  const path = i < 0 ? s : s.slice(i + 1);
  return NS_RE.test(ns) && PATH_RE.test(path);
}

/** L'adresse d'une texture du mod, servie avec l'éditeur ; `null` pour les autres. */
export function textureUrl(id) {
  const m = /^cobblemon-league-screen:(textures\/[a-z0-9_./-]+\.png)$/.exec(id || '');
  return m ? RES + m[1] : null;
}

const M = (fr, en) => ({ fr, en });

/**
 * Lit une couleur : `{ fixed: [a, r, g, b] }`, `{ named, shade }` ou `{ error }`.
 */
export function parseColor(text) {
  if (typeof text !== 'string') return { error: M('texte attendu', 'text expected') };
  if (text.startsWith('@') && text.length > 1) {
    const body = text.slice(1);
    const i = body.indexOf(':');
    const name = i < 0 ? body : body.slice(0, i);
    let shade = 1;
    if (i >= 0) {
      const s = body.slice(i + 1);
      if (s !== '') {
        const f = Number(s);
        if (s.trim() === '' || !Number.isFinite(f) || f < 0) {
          return { error: M(`assombrissement attendu après « : », un nombre comme 0.5 (reçu « ${text} »)`, `shade expected after ":", a number like 0.5 (got "${text}")`) };
        }
        shade = f;
      }
    }
    if (!name) return { error: M('nom de couleur attendu après @', 'colour name expected after @') };
    return { named: name, shade };
  }
  const hex = text.slice(1);
  if (!text.startsWith('#') || (hex.length !== 6 && hex.length !== 8) || !/^[0-9a-fA-F]+$/.test(hex)) {
    return { error: M(`couleur attendue (#RRGGBB, #AARRGGBB ou @nom), reçu « ${text} »`, `colour expected (#RRGGBB, #AARRGGBB or @name), got "${text}"`) };
  }
  const n = (s) => parseInt(s, 16);
  return hex.length === 6
    ? { fixed: [255, n(hex.slice(0, 2)), n(hex.slice(2, 4)), n(hex.slice(4, 6))] }
    : { fixed: [n(hex.slice(0, 2)), n(hex.slice(2, 4)), n(hex.slice(4, 6)), n(hex.slice(6, 8))] };
}

export const toCss = (c) => `rgba(${c[1]},${c[2]},${c[3]},${(c[0] / 255).toFixed(3)})`;
export const toHex6 = (c) => '#' + c.slice(1).map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase();

/** La palette d'un thème : celle de la Couronne, puis la sienne par-dessus. */
export function palette(theme, fallback) {
  const out = {};
  for (const src of [fallback?.colors, theme?.colors]) {
    if (!src || typeof src !== 'object') continue;
    for (const [k, v] of Object.entries(src)) {
      const c = parseColor(v);
      if (c.fixed) out[k] = c.fixed;
    }
  }
  return out;
}

/** La couleur ARGB d'une référence ; `side` vaut 'left', 'right' ou null. Inconnue : blanc. */
export function resolve(ref, side, pal) {
  const c = parseColor(ref);
  if (c.error) return WHITE;
  if (c.fixed) return c.fixed;
  const base = (c.named === 'side' ? (side ? pal[side] : null) : pal[c.named]) || WHITE;
  if (c.shade === 1) return base;
  const f = c.shade;
  const s = (v) => Math.max(0, Math.min(255, Math.trunc(v * f)));
  return [base[0], s(base[1]), s(base[2]), s(base[3])];
}

/** Multiplie l'opacité par `alpha`, comme Colors.fade. */
export function fade(c, alpha) {
  if (alpha == null || alpha >= 1) return c;
  return [Math.trunc(c[0] * Math.max(0, alpha)), c[1], c[2], c[3]];
}

const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
export const alphaOf = (v) => Math.max(0, Math.min(1, num(v, 1)));

/** Les valeurs effectives d'un thème, défauts et Couronne compris. Tolérant : sert à l'aperçu. */
export function effective(theme, fallback) {
  const canvas = Array.isArray(theme?.canvas) && theme.canvas.length === 2 && theme.canvas[0] > 0 && theme.canvas[1] > 0
    ? theme.canvas : [1500, 900];
  const basePk = { ...DEFAULT_POKEMON, ...(fallback?.pokemon || {}) };
  const pk = theme?.pokemon && typeof theme.pokemon === 'object' ? theme.pokemon : {};
  const slots = { ...(fallback?.slots || {}) };
  if (theme?.slots && typeof theme.slots === 'object') Object.assign(slots, theme.slots);
  const background = typeof theme?.background === 'string' ? theme.background : '#000000';
  return {
    cw: canvas[0],
    ch: canvas[1],
    background,
    victoryBackground: typeof theme?.victoryBackground === 'string' ? theme.victoryBackground : background,
    pal: palette(theme, fallback),
    pokemon: {
      fit: num(pk.fit, basePk.fit),
      yaw: num(pk.yaw, basePk.yaw),
      depth: num(pk.depth, basePk.depth),
      fainted: typeof pk.fainted === 'string' ? pk.fainted : basePk.fainted,
    },
    slots,
  };
}

/** Le plus grand cadre de proportion `ratio` qui tient dans w × h, centré (ThemeGeometry.frame). */
export function fitFrame(w, h, ratio) {
  if (w / h > ratio) {
    const fw = h * ratio;
    return { x: (w - fw) / 2, y: 0, w: fw, h };
  }
  const fh = w / ratio;
  return { x: 0, y: (h - fh) / 2, w, h: fh };
}

/** Le thème tel qu'il sera écrit : sans les champs propres à l'éditeur (`$…`). */
export function cleanTheme(theme) {
  return JSON.parse(JSON.stringify(theme, (k, v) => (k.startsWith('$') ? undefined : v)));
}

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

/**
 * Vérifie un thème comme le mod le ferait. Le mod s'arrête à la première erreur ; ici on les
 * liste toutes. `knownImage(id)` dit si une image sera trouvée chez les joueurs.
 */
export function validate(theme, fallback, knownImage = () => true) {
  const errors = [];
  const warnings = [];
  const err = (path, m) => errors.push({ path, ...m });
  const warn = (path, m) => warnings.push({ path, ...m });
  if (!isObj(theme)) {
    err('', M('le thème doit être un objet JSON', 'the theme must be a JSON object'));
    return { errors, warnings };
  }

  const names = new Set(['side', ...Object.keys(fallback?.colors || {}), ...Object.keys(isObj(theme.colors) ? theme.colors : {})]);
  const number = (v, path) => {
    if (typeof v !== 'number') return err(path, M('nombre attendu', 'number expected')), false;
    if (!Number.isFinite(v)) return err(path, M('nombre fini attendu', 'finite number expected')), false;
    return true;
  };
  const string = (v, path) => (typeof v === 'string' ? true : (err(path, M('texte attendu', 'text expected')), false));
  const color = (v, path, hasSide) => {
    if (!string(v, path)) return;
    const c = parseColor(v);
    if (c.error) return err(path, c.error);
    if (c.named && !names.has(c.named)) warn(path, M(`couleur « @${c.named} » absente de la palette : dessinée en blanc`, `colour "@${c.named}" is not in the palette: drawn white`));
    if (c.named === 'side' && !hasSide) warn(path, M('@side n\'a pas de camp ici : dessiné en blanc', '@side has no side here: drawn white'));
  };
  const location = (v, path) => {
    if (!string(v, path)) return;
    if (!validLocation(v)) return err(path, M('identifiant de ressource attendu (pack:textures/…)', 'resource id expected (pack:textures/…)'));
    if (!knownImage(v)) warn(path, M(`image « ${v} » inconnue de l'éditeur : elle doit être dans un resource pack`, `image "${v}" is unknown to the editor: it must be in a resource pack`));
  };
  const alpha = (v, path) => v === undefined || number(v, path);

  if ('name' in theme) string(theme.name, 'name');
  if ('canvas' in theme) {
    const c = theme.canvas;
    if (!Array.isArray(c)) err('canvas', M('liste attendue', 'list expected'));
    else if (c.length !== 2) err('canvas', M('deux nombres attendus, [largeur, hauteur]', 'two numbers expected, [width, height]'));
    else if ((number(c[0], 'canvas[0]') & number(c[1], 'canvas[1]')) && (c[0] <= 0 || c[1] <= 0)) {
      err('canvas', M('la largeur et la hauteur doivent être positives', 'width and height must be positive'));
    }
  }
  if ('colors' in theme) {
    if (!isObj(theme.colors)) err('colors', M('objet attendu', 'object expected'));
    else for (const [k, v] of Object.entries(theme.colors)) {
      if (!string(v, `colors.${k}`)) continue;
      const c = parseColor(v);
      if (c.error) err(`colors.${k}`, c.error);
      else if (!c.fixed) err(`colors.${k}`, M('une couleur de la palette doit être fixe (#RRGGBB)', 'a palette colour must be fixed (#RRGGBB)'));
    }
  }
  const slotStyles = (v, path) => {
    if (!isObj(v)) return err(path, M('objet attendu', 'object expected'));
    for (const [state, images] of Object.entries(v)) {
      const p = `${path}.${state}`;
      if (!STATES.includes(state.toLowerCase())) { err(p, M('état inconnu (empty, hidden, bench, active, fainted)', 'unknown state (empty, hidden, bench, active, fainted)')); continue; }
      if (!Array.isArray(images)) { err(p, M('liste attendue', 'list expected')); continue; }
      images.forEach((img, i) => {
        const ip = `${p}[${i}]`;
        if (!isObj(img)) return err(ip, M('objet attendu', 'object expected'));
        if (img.image === undefined) err(`${ip}.image`, M('champ obligatoire', 'required field'));
        else location(img.image, `${ip}.image`);
        if (img.color !== undefined) color(img.color, `${ip}.color`, true);
        alpha(img.alpha, `${ip}.alpha`);
        if (img.scale !== undefined) number(img.scale, `${ip}.scale`);
      });
    }
  };
  if ('slots' in theme) slotStyles(theme.slots, 'slots');
  if ('background' in theme) color(theme.background, 'background', false);
  if ('victoryBackground' in theme) color(theme.victoryBackground, 'victoryBackground', true);
  if ('pokemon' in theme) {
    const p = theme.pokemon;
    if (!isObj(p)) err('pokemon', M('objet attendu', 'object expected'));
    else {
      for (const k of ['fit', 'yaw', 'depth']) if (p[k] !== undefined) number(p[k], `pokemon.${k}`);
      if (p.fainted !== undefined) color(p.fainted, 'pokemon.fainted', true);
    }
  }

  for (const scene of ['live', 'victory']) {
    if (!(scene in theme)) continue;
    const list = theme[scene];
    if (!Array.isArray(list)) { err(scene, M('liste attendue', 'list expected')); continue; }
    const victory = scene === 'victory';
    list.forEach((o, i) => {
      const path = `${scene}[${i}]`;
      if (!isObj(o)) return err(path, M('objet attendu', 'object expected'));
      if (o.type === undefined) return err(`${path}.type`, M('champ obligatoire', 'required field'));
      if (!string(o.type, `${path}.type`)) return;
      for (const k of ['x', 'y']) if (o[k] !== undefined) number(o[k], `${path}.${k}`);
      for (const k of ['w', 'h']) {
        if (o[k] === undefined) err(`${path}.${k}`, M('champ obligatoire', 'required field'));
        else number(o[k], `${path}.${k}`);
      }
      alpha(o.alpha, `${path}.alpha`);
      const colorOr = (k, hasSide) => o[k] !== undefined && color(o[k], `${path}.${k}`, hasSide);
      const align = () => {
        if (o.align === undefined || !string(o.align, `${path}.align`)) return;
        if (!['left', 'center', 'right'].includes(o.align.toLowerCase())) err(`${path}.align`, M('left, center ou right attendu', 'left, center or right expected'));
      };
      const side = () => {
        if (o.side === undefined) return err(`${path}.side`, M('champ obligatoire', 'required field')), null;
        if (!string(o.side, `${path}.side`)) return null;
        const s = o.side.toLowerCase();
        if (!['left', 'right', 'winner'].includes(s)) return err(`${path}.side`, M('left, right ou winner attendu', 'left, right or winner expected')), null;
        if (s === 'winner' && !victory) {
          warn(path, M('le camp « winner » n\'existe que dans la scène de victoire, calque ignoré', 'the "winner" side only exists in the victory scene, layer ignored'));
          return null;
        }
        return s;
      };
      switch (o.type) {
        case 'fill': colorOr('color', false); break;
        case 'image':
          if (o.image === undefined) err(`${path}.image`, M('champ obligatoire', 'required field'));
          else location(o.image, `${path}.image`);
          colorOr('color', false);
          break;
        case 'text':
          if (o.value === undefined) err(`${path}.value`, M('champ obligatoire', 'required field'));
          else string(o.value, `${path}.value`);
          colorOr('color', false);
          align();
          break;
        // Comme le mod : un calque sans camp valable n'est pas lu plus loin.
        case 'name':
          if (!side()) break;
          colorOr('color', true); align();
          break;
        case 'portrait':
          if (!side()) break;
          colorOr('frame', true); colorOr('fill', true);
          if (o.border !== undefined) number(o.border, `${path}.border`);
          if (o.style !== undefined && string(o.style, `${path}.style`) && !['bust', 'figure'].includes(o.style)) {
            err(`${path}.style`, M(`bust ou figure attendu, reçu « ${o.style} »`, `bust or figure expected, got "${o.style}"`));
          }
          if (o.yaw !== undefined) number(o.yaw, `${path}.yaw`);
          if (o.pitch !== undefined) number(o.pitch, `${path}.pitch`);
          break;
        case 'slot': {
          const s = side();
          if (!s) break;
          if (s === 'winner') err(`${path}.side`, M('une case appartient à left ou right', 'a slot belongs to left or right'));
          if (o.index === undefined) err(`${path}.index`, M('champ obligatoire', 'required field'));
          else if (number(o.index, `${path}.index`) && (Math.trunc(o.index) < 1 || Math.trunc(o.index) > 6)) err(`${path}.index`, M('de 1 à 6', 'from 1 to 6'));
          if (o.style !== undefined) slotStyles(o.style, `${path}.style`);
          break;
        }
        case 'active':
          if (!side()) break;
          if (o.index !== undefined && number(o.index, `${path}.index`) && (Math.trunc(o.index) < 1 || Math.trunc(o.index) > 3)) err(`${path}.index`, M('de 1 à 3', 'from 1 to 3'));
          if (o.yaw !== undefined) number(o.yaw, `${path}.yaw`);
          if (o.fit !== undefined) number(o.fit, `${path}.fit`);
          if (o.block !== undefined && number(o.block, `${path}.block`) && !(o.block > 0)) err(`${path}.block`, M('nombre positif attendu', 'positive number expected'));
          break;
        default:
          warn(path, M(`type de calque inconnu « ${o.type} », calque ignoré`, `unknown layer type "${o.type}", layer ignored`));
      }
    });
  }
  return { errors, warnings };
}
