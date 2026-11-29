#!/usr/bin/env node
/*
 * Records the gameplay GIFs in docs/gifs/ by driving the real game in a browser.
 *
 *     cd tools && npm install && npx playwright install chromium     (once)
 *     node tools/make-gifs.mjs [--scene 01,03] [--regrow] [--debug]
 *
 * Dev-only. The game itself has no build step and never loads anything from tools/.
 *
 * How it works
 *   - serves the repo folder on a random local port, so nothing is written to the live site;
 *   - Three.js is answered from tools/node_modules (the page asks jsdelivr), so it runs offline;
 *   - every scene gets a brand-new browser context, so it starts from empty localStorage and
 *     never touches anyone's real save;
 *   - scenes drive the real UI with real mouse events (clicks, drags, the wheel). Tile
 *     positions are only *read* from the page to know where to click;
 *   - scenes 02-04 need a city that already exists. tools/grow-city.js plays a few years of
 *     the real game, through the game's own place(), and the game's own save() is kept in
 *     tools/tmp/city.json. Each scene loads it as a normal "continue" in its own context;
 *   - frames come from the browser's screencast (JPEG), are kept in tools/tmp/<scene>/ with a
 *     frame list, and ffmpeg turns them into a GIF with a two-pass palette.
 *
 * Needs ffmpeg on the PATH and a browser that has a real GPU. Software WebGL (SwiftShader)
 * renders about 2 frames a second, which makes a slideshow, so it is refused unless
 * AR_ALLOW_SOFTWARE=1 is set.
 */
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const TOOLS = import.meta.dirname;
const ROOT = path.resolve(TOOLS, '..');
const OUT = path.join(ROOT, 'docs', 'gifs');
const TMP = path.join(TOOLS, 'tmp');
const SAVE_KEY = 'absheron-rising-v14';          /* SAVE in index.html; bump here when the game's save key changes */
const VIEW = { width: 1280, height: 720 };
const MAX_BYTES = 3 * 1024 * 1024;
const argv = process.argv.slice(2);
const flag = n => argv.includes('--' + n);
const opt = n => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : null };
const DEBUG = flag('debug');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(...a);

/* ------------------------------------------------------------------ preflight */

function need(cmd, how) {
  const r = spawnSync(cmd, ['-version'], { encoding: 'utf8' });
  if (r.error || r.status !== 0) {
    console.error(`${cmd} was not found on the PATH.\n${how}`);
    process.exit(1);
  }
}
need('ffmpeg', 'Install it (nothing here installs system packages for you):\n  macOS:          brew install ffmpeg\n  Debian/Ubuntu:  sudo apt-get install ffmpeg\n  Windows:        winget install Gyan.FFmpeg');

/* ------------------------------------------------------------------ static server */

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.webmanifest': 'application/manifest+json' };

function serve() {
  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    const f = path.join(ROOT, u === '/' ? 'index.html' : path.normalize(u));
    if (!f.startsWith(ROOT) || f.startsWith(TOOLS) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end() }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise(r => srv.listen(0, '127.0.0.1', () => r({ srv, url: `http://127.0.0.1:${srv.address().port}/` })));
}

/* ------------------------------------------------------------------ browser */

async function launch() {
  const soft = process.env.AR_ALLOW_SOFTWARE === '1';
  const args = ['--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'];
  if (soft) args.push('--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader');
  const order = process.env.AR_BROWSER === 'chromium' ? ['chromium'] : ['chrome', 'chromium'];
  let err;
  for (const which of order) {
    try {
      const browser = await chromium.launch(which === 'chrome' ? { channel: 'chrome', args } : { args });
      const page = await browser.newPage();
      const gl = await page.evaluate(() => {
        const c = document.createElement('canvas').getContext('webgl');
        if (!c) return '';
        const e = c.getExtension('WEBGL_debug_renderer_info');
        return e ? c.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'unknown';
      });
      await page.close();
      if (!gl) { await browser.close(); err = new Error(`${which}: no WebGL`); continue }
      if (/swiftshader|llvmpipe|software/i.test(gl) && !soft) {
        await browser.close();
        err = new Error(`${which} renders with software GL (${gl}): about 2 frames a second, the GIFs would be a slideshow. ` +
          'Use a machine with a GPU, or set AR_ALLOW_SOFTWARE=1 to accept low frame rates.');
        continue;
      }
      log(`browser: ${which}, WebGL: ${gl}`);
      return browser;
    } catch (e) { err = e }
  }
  console.error(String(err && err.message || err).split('\n')[0]);
  console.error('Install a browser for Playwright with:  cd tools && npx playwright install chromium');
  process.exit(1);
}

/* a fresh context = empty localStorage; the page asks jsdelivr for Three.js, answer it from node_modules */
async function newContext(browser, saveJson) {
  const ctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 1 });
  const three = path.join(TOOLS, 'node_modules', 'three');
  await ctx.route(/cdn\.jsdelivr\.net\/npm\/three@0\.170\.0\//, r => {
    const rel = new URL(r.request().url()).pathname.replace('/npm/three@0.170.0/', '');
    const f = path.join(three, rel);
    if (fs.existsSync(f)) r.fulfill({ path: f, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' } });
    else r.abort();
  });
  if (saveJson) await ctx.addInitScript(([k, v]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, v) }, [SAVE_KEY, saveJson]);
  return ctx;
}

async function openGame(browser, url, saveJson) {
  const ctx = await newContext(browser, saveJson);
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', e => problems.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error' && !/fonts\.(googleapis|gstatic)|ERR_FAILED|ERR_INTERNET/.test(m.text())) problems.push('console: ' + m.text()) });
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction('typeof ready!=="undefined" && ready', null, { timeout: 180000 });
  await page.evaluate(() => document.fonts && document.fonts.ready);
  await page.evaluate(() => { closeSheet(); });
  return { ctx, page, problems };
}

/* ------------------------------------------------------------------ the city the later scenes start from */

async function ensureCity(browser, url) {
  const file = path.join(TMP, 'city.json');
  if (!flag('regrow') && fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  log('growing a city by playing the real game (about ten seconds) ...');
  const { ctx, page } = await openGame(browser, url);
  const src = fs.readFileSync(path.join(TOOLS, 'grow-city.js'), 'utf8');
  const r = await page.evaluate(`(${src.slice(src.indexOf('async (YEARS'))})(10, 1, "")`);
  if (r.error) throw new Error('grow-city: ' + r.error);
  const save = await page.evaluate(k => localStorage.getItem(k), SAVE_KEY);
  await ctx.close();
  fs.mkdirSync(TMP, { recursive: true });
  fs.writeFileSync(file, save);
  log(`  city: ${r.final.pop} residents, year ${r.log[r.log.length - 1].year}`);
  return save;
}

/* ------------------------------------------------------------------ recording */

class Recorder {
  constructor(page, dir) { this.page = page; this.dir = dir; this.frames = []; this.t0 = null }
  async start() {
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(path.join(this.dir, 'frames'), { recursive: true });
    this.cdp = await this.page.context().newCDPSession(this.page);
    this.cdp.on('Page.screencastFrame', ev => {
      const file = path.join('frames', String(this.frames.length).padStart(5, '0') + '.jpg');
      fs.writeFileSync(path.join(this.dir, file), Buffer.from(ev.data, 'base64'));
      this.frames.push({ file, t: ev.metadata.timestamp });
      this.cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => {});
    });
    await this.cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: VIEW.width, maxHeight: VIEW.height, everyNthFrame: 1 });
  }
  async stop() {
    await this.cdp.send('Page.stopScreencast');
    await this.cdp.detach().catch(() => {});
    /* the frame list: each frame is shown until the next one arrived (ffconcat) */
    const f = this.frames, lines = ['ffconcat version 1.0'];
    for (let i = 0; i < f.length; i++) {
      lines.push(`file '${f[i].file}'`);
      lines.push(`duration ${(i + 1 < f.length ? f[i + 1].t - f[i].t : 0.05).toFixed(4)}`);
    }
    if (f.length) lines.push(`file '${f[f.length - 1].file}'`);
    fs.writeFileSync(path.join(this.dir, 'frames.txt'), lines.join('\n') + '\n');
    this.seconds = f.length > 1 ? f[f.length - 1].t - f[0].t : 0;
    return this;
  }
}

/* ------------------------------------------------------------------ encoding */

function ffmpeg(args, cwd) {
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error('ffmpeg failed: ' + (r.stderr || '').split('\n').slice(0, 4).join(' | '));
}

/* Two-pass palette (palettegen + paletteuse). `speed` makes the recording play faster; `len` cuts
 * the output to that many seconds. Returns the size in bytes. */
function encode(dir, out, { fps, width, speed = 1, len = null }) {
  /* a light temporal denoise (hqdn3d) keeps the water shimmer and texture grain from being re-coded every frame */
  const pre = `setpts=PTS/${speed},fps=${fps},scale=${width}:-1:flags=lanczos,hqdn3d=3:2:6:4`;
  const cut = len ? ['-t', String(len)] : [];
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', 'frames.txt', ...cut, '-vf', `${pre},palettegen=stats_mode=diff:max_colors=128`, 'palette.png'], dir);
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', 'frames.txt', '-i', 'palette.png', ...cut,
    '-lavfi', `${pre}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`, '-loop', '0', out], dir);
  return fs.statSync(path.join(dir, out)).size;
}

/* under 3 MB: lower fps first, then the width (down to 640), then the length */
function makeGif(name, rec, { speed = 1, maxSeconds = 10 }) {
  const dir = rec.dir, out = path.join(OUT, name + '.gif');
  fs.mkdirSync(OUT, { recursive: true });
  const natural = rec.seconds / speed;
  const full = Math.min(natural, maxSeconds);
  const rungs = [];
  for (const fps of [15, 12, 10]) rungs.push({ fps, width: 800, len: full });
  for (const width of [720, 640]) rungs.push({ fps: 10, width, len: full });
  for (const k of [0.85, 0.7, 0.55, 0.45, 0.35]) rungs.push({ fps: 10, width: 640, len: full * k });
  for (const r of rungs) {
    const tmp = 'out.gif';
    const size = encode(dir, tmp, { ...r, speed });
    if (size <= MAX_BYTES) {
      fs.copyFileSync(path.join(dir, tmp), out);
      return { file: out, size, ...r, speed, seconds: r.len };
    }
    log(`  ${name}: ${(size / 1048576).toFixed(2)} MB at ${r.fps} fps, ${r.width}px, ${r.len.toFixed(1)} s: too big, trying smaller`);
  }
  /* nothing fits: keep the frame list and write a small MP4 for the README to use instead */
  const mp4 = path.join(OUT, name + '.mp4');
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', 'frames.txt', '-t', String(full), '-vf', `setpts=PTS/${speed},fps=15,scale=800:-2:flags=lanczos`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '28', '-movflags', '+faststart', '-an', mp4], dir);
  return { file: mp4, size: fs.statSync(mp4).size, fallback: 'mp4', seconds: full };
}

/* a recording is only worth keeping if it shows something moving */
function looksAlive(rec) {
  const seen = new Set();
  for (const f of rec.frames) seen.add(fs.statSync(path.join(rec.dir, f.file)).size + ':' + fs.readFileSync(path.join(rec.dir, f.file)).subarray(2000, 2064).toString('hex'));
  return rec.frames.length >= 20 && seen.size >= 12;
}

/* ------------------------------------------------------------------ driving the real UI */

function makeUi(page) {
  const ui = {
    page,
    /* where a tile centre is on screen (read-only: used to know where to click). It refuses a point that
       is not on the map, e.g. under the top bar, so a scene fails loudly instead of clicking a button */
    async at(x, y) {
      const p = await page.evaluate(([x, y]) => {
        const r = cv.getBoundingClientRect(), s = screenOf(x + 0.5, y + 0.5), px = r.left + s[0], py = r.top + s[1];
        const el = document.elementFromPoint(px, py);
        return { px, py, onMap: el === cv };
      }, [x, y]);
      if (!p.onMap) throw new Error(`tile ${x},${y} is at ${Math.round(p.px)},${Math.round(p.py)}, which is covered by interface; reframe the camera`);
      return [p.px, p.py];
    },
    /* frame a set of tiles so that all of them sit in the free part of the screen */
    async fit(tiles, { yaw, pitch = 0.9, zmax = 1.8, box = [70, 215, 1090, 560] } = {}) {
      const cx = tiles.reduce((a, t) => a + t[0], 0) / tiles.length + 0.5, cy = tiles.reduce((a, t) => a + t[1], 0) / tiles.length + 0.5;
      for (let z = zmax; z >= 0.3; z -= 0.05) {
        await ui.frame({ x: cx, y: cy, z, pitch, yaw, settle: 120 });
        const inside = await page.evaluate(([tiles, box]) => tiles.every(([x, y]) => {
          const s = screenOf(x + 0.5, y + 0.5); return s[0] >= box[0] && s[0] <= box[2] && s[1] >= box[1] && s[1] <= box[3];
        }), [tiles, box]);
        if (DEBUG && Math.abs(z - 1.0) < 0.03) log('   fit z=1.0', JSON.stringify(await page.evaluate(([tiles]) => ({ cam: camSnapshot(), pts: tiles.map(([x, y]) => screenOf(x + 0.5, y + 0.5).map(Math.round)) }), [tiles])));
        if (inside) return z;
      }
      throw new Error('could not fit the tiles on screen');
    },
    async cat(c) { await page.click(`#cats [data-cat="${c}"]`); await sleep(120) },
    /* open the tab a tool lives in, then press its button */
    async tool(k) {
      const c = await page.evaluate(k => DEFS[k].cat, k);
      await ui.cat(c);
      await page.click(`#dock button.t[data-k="${k}"]`);
      await sleep(120);
    },
    /* press, glide the pointer through the points, release */
    async drag(points, { ms = 450, button = 'left', keys = [] } = {}) {
      for (const k of keys) await page.keyboard.down(k);
      await page.mouse.move(points[0][0], points[0][1]);
      await page.mouse.down({ button });
      const n = Math.max(6, Math.round(ms / 25));
      for (let i = 1; i <= n; i++) {
        const t = i / n, seg = t * (points.length - 1), j = Math.min(points.length - 2, Math.floor(seg)), u = seg - j;
        await page.mouse.move(points[j][0] + (points[j + 1][0] - points[j][0]) * u, points[j][1] + (points[j + 1][1] - points[j][1]) * u);
        await sleep(ms / n);
      }
      await page.mouse.up({ button });
      for (const k of keys) await page.keyboard.up(k);
    },
    async dragTiles(a, b, opts) {
      const A = await ui.at(a[0], a[1]), B = await ui.at(b[0], b[1]);
      await ui.drag([A, B], opts);
    },
    async clickTile(x, y) { const p = await ui.at(x, y); await page.mouse.move(p[0], p[1]); await sleep(80); await page.mouse.click(p[0], p[1]); await sleep(120) },
    /* camera framing before a scene starts (the same call "Göstər" uses) */
    async frame({ x, y, z = 1.1, pitch, yaw, settle = 400 }) {
      await page.evaluate(([x, y, z, pitch, yaw]) => {
        centerOn(x, y); cam.tz = cam.z = z;
        if (pitch != null) cam.pitch = pitch;
        if (yaw != null) { cam.yaw = yaw; cam.tyaw = yaw }
        clampCam(); dirtyOver = true;
      }, [x, y, z, pitch, yaw]);
      await sleep(settle);
    },
    /* DEBUG only: a line of game state */
    async state(label) {
      if (!DEBUG) return;
      const r = await page.evaluate(() => ({ d: G.year + '-' + (G.month + 1) + '-' + Math.floor(G.dom), pop: G.pop, cash: Math.round(G.cash), pwR: G.pwR, wtR: G.wtR,
        lots: G.blds.filter(b => b && DEFS[b.key].zone).map(b => b.lvl).join(''), under: !!window.ugView, speed: G.speed,
        others: G.blds.filter(b => b && !DEFS[b.key].zone && !DEFS[b.key].road).map(b => b.key + '@' + b.x + ',' + b.y + ' pw=' + b.pw + ' wt=' + b.wt) }));
      log('   state', label, JSON.stringify(r));
    },
    async speed(n) { await page.click('#sp' + n); await sleep(80) },
    async shot(name) { if (DEBUG) { fs.mkdirSync(path.join(TMP, 'debug'), { recursive: true }); await page.screenshot({ path: path.join(TMP, 'debug', name + '.png') }) } },
    async wheel(dy, n = 1, gap = 40) { for (let i = 0; i < n; i++) { await page.mouse.wheel(0, dy); await sleep(gap) } },
  };
  return ui;
}

/* ------------------------------------------------------------------ the scenes */

const SCENES = [];
const scene = (id, name, o) => SCENES.push({ id, name, ...o });

/* 01: from bare land in 1900 to the first houses: a street, zones, power, water */
scene('01', '01-build-city', {
  caption: 'Start in 1900: a dirt street, zones, power and water, and the first houses appear',
  save: false, speed: 1.5, maxSeconds: 10,
  async run({ page, ui, rec }) {
    await scenes.buildCity({ page, ui, rec });
  },
});

/* 02: orbit, zoom and pan over the coast and Baku */
scene('02', '02-camera', {
  caption: 'A free camera over the Caspian coast and Baku',
  save: true, speed: 1, maxSeconds: 6,
  async run({ page, ui, rec }) { await scenes.camera({ page, ui, rec }) },
});

/* 03: an oil field, then the budget */
scene('03', '03-oil-and-economy', {
  caption: 'Derricks on an oil field, and the budget that pays for them',
  save: true, speed: 1, maxSeconds: 10,
  async run({ page, ui, rec }) { await scenes.oil({ page, ui, rec }) },
});

/* 04: a landmark, and its history card with the period photograph */
scene('04', '04-landmarks', {
  caption: 'Landmarks come with their history and a period photograph',
  save: true, speed: 1, maxSeconds: 10,
  async run({ page, ui, rec }) { await scenes.landmarks({ page, ui, rec }) },
});

const scenes = {};

/* ---- scene bodies are filled in below ---- */

scenes.camera = async ({ page, ui, rec }) => {
  await ui.frame({ x: 88, y: 90, z: 1.3, pitch: 0.95, yaw: Math.PI / 4 });
  await page.click('#bTcX').catch(() => {});
  await rec.start();
  await sleep(300);
  /* orbit round the town (middle button), pull back over the bay (wheel), glide to the shore (right button) */
  await ui.drag([[700, 400], [480, 380]], { ms: 1300, button: 'middle' });
  await ui.wheel(260, 6, 60);
  await ui.drag([[600, 420], [760, 330]], { ms: 1000, button: 'right' });
  await sleep(300);
};

scenes.buildCity = async ({ page, ui, rec }) => {
  /* the site, west of the old city on ground with fresh water under it: a street along y = 80 and a cross street at x = 78 */
  await ui.speed(0);
  const z = await ui.fit([[71, 76], [85, 76], [71, 84], [85, 84]], { yaw: 0.25, pitch: 0.85 });
  if (DEBUG) log('   fit z', z.toFixed(2));
  await ui.shot('01-a-bare');
  await rec.start();
  await sleep(600);
  await ui.tool('dirt');                                  /* 1. the first street */
  await ui.dragTiles([72, 80], [85, 80], { ms: 450 });
  await ui.dragTiles([78, 76], [78, 84], { ms: 350 });
  await ui.shot('01-b-roads');
  await ui.tool('res');                                   /* 2. zones: homes along the street, shops further on */
  await ui.dragTiles([73, 78], [77, 79], { ms: 350, keys: ['Shift'] });
  await ui.dragTiles([73, 81], [77, 82], { ms: 350, keys: ['Shift'] });
  await ui.tool('com');
  await ui.dragTiles([79, 81], [84, 82], { ms: 350, keys: ['Shift'] });
  await ui.shot('01-c-zones');
  await ui.tool('diesel');                                /* 3. current: a generator at the end of the street */
  await ui.clickTile(71, 80);
  await ui.tool('pipe');                                  /* 4. water: a main under the street, and a well beside it */
  await ui.dragTiles([72, 80], [84, 80], { ms: 400 });
  await ui.tool('well');
  await ui.clickTile(72, 81);
  await ui.shot('01-d-utilities');
  await page.click('#bUnder');                            /* back to the surface, tool put down */
  await page.click('#bTcX');
  await ui.cat('zones');
  await ui.speed(5);                                      /* 5. let the days run */
  for (let i = 0; i < 6; i++) { await sleep(1000); await ui.shot('01-e-' + i); await ui.state('t' + i) }
};

scenes.oil = async ({ page, ui, rec }) => {
  /* the oil land nearest the city: three neighbouring tiles where a derrick can stand */
  const t = await page.evaluate(() => {
    const [ox, oy] = MAP.oldCity; let best = null;
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      if (!canPlace('nobel', x, y, 0).ok || !canPlace('nobel', x + 2, y, 0).ok || !canPlace('nobel', x + 4, y, 0).ok) continue;
      const d = Math.hypot(x - ox, y - oy); if (!best || d < best.d) best = { x, y, d };
    }
    return best;
  });
  if (!t) throw new Error('no oil land found');
  await page.click('#bTcX').catch(() => {});
  await ui.fit([[t.x, t.y], [t.x + 4, t.y], [t.x, t.y + 3], [t.x + 4, t.y + 3]], { yaw: 0.3, pitch: 0.85, zmax: 1.6 });
  await rec.start();
  await sleep(500);
  await ui.tool('nobel');                                 /* derricks on the oil field */
  for (const dx of [0, 2, 4]) await ui.clickTile(t.x + dx, t.y);
  await page.click('#bTcX').catch(() => {});
  await sleep(900);
  await page.click('#bBudget');                           /* the budget, then its oil tab */
  await sleep(900);
  await page.getByText('Neft', { exact: true }).first().click();
  await sleep(1400);
};

scenes.landmarks = async ({ page, ui, rec }) => {
  await ui.frame({ x: 82, y: 94, z: 1.0, pitch: 0.9 });
  await page.click('#bTcX').catch(() => {});
  await rec.start();
  await sleep(500);
  await page.click('#bMon');                              /* the landmarks sheet */
  await sleep(1100);
  await page.locator('[data-lore="filar"]').click();     /* its history card, with the period photograph */
  await sleep(2200);
  await page.keyboard.press('Escape');
  await sleep(400);
  await page.click('#bMon');
  await sleep(700);
  await page.locator('[data-lore="hokumet"]').click();
  await sleep(2200);
};

/*SCENES*/

/* ------------------------------------------------------------------ main */

const only = (opt('scene') || '').split(',').filter(Boolean);
const wanted = SCENES.filter(s => !only.length || only.some(o => s.id === o || s.name === o || s.name.startsWith(o)));
fs.mkdirSync(TMP, { recursive: true });
const { srv, url } = await serve();
const browser = await launch();
const results = [];
try {
  const save = wanted.some(s => s.save) ? await ensureCity(browser, url) : null;
  for (const s of wanted) {
    log(`\n[${s.id}] ${s.name}`);
    const { ctx, page, problems } = await openGame(browser, url, s.save ? save : null);
    const ui = makeUi(page);
    const rec = new Recorder(page, path.join(TMP, s.name));
    try {
      await s.run({ page, ui, rec });
      if (!rec.cdp) throw new Error('the scene never started recording');
      await rec.stop();
      log(`  recorded ${rec.frames.length} frames, ${rec.seconds.toFixed(1)} s`);
      if (!looksAlive(rec)) throw new Error('the recording looks blank or frozen; not encoding it');
      const g = makeGif(s.name, rec, s);
      results.push({ ...s, ...g, problems });
      log(`  ${path.relative(ROOT, g.file)}: ${(g.size / 1048576).toFixed(2)} MB` + (g.fallback ? ` (${g.fallback} fallback: GIF would not fit)` : `, ${g.fps} fps, ${g.width}px, ${g.seconds.toFixed(1)} s`));
    } catch (e) {
      log(`  FAILED: ${e.message}`);
      if (DEBUG) await page.screenshot({ path: path.join(TMP, `${s.name}-failed.png`) }).catch(() => {});
      results.push({ ...s, failed: e.message, problems });
    }
    if (problems.length) log('  page messages:\n    ' + [...new Set(problems)].slice(0, 5).join('\n    '));
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.close();
}

log('\nsummary');
for (const r of results) log(`  ${r.name}: ` + (r.failed ? 'FAILED ' + r.failed : `${(r.size / 1048576).toFixed(2)} MB`));
fs.writeFileSync(path.join(TMP, 'results.json'), JSON.stringify(results.map(({ run, ...r }) => r), null, 2));
process.exit(results.some(r => r.failed) ? 1 : 0);
