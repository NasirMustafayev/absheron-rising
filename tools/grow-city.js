/*
 * Grows a small city for the GIF scenes. Source for page.evaluate (not a module):
 *     await page.evaluate(`(${source})(years, mode, scenario)`)
 *
 * It plays the way a careful player would, month by month: dirt streets first, then power
 * and water, zones filled outward from the middle, services as they unlock, streets upgraded,
 * oil and landmarks once the city can pay. Everything goes through the game's own place(), so
 * costs, unlocks, road ladder and the economy all apply. It does not edit cash, population or
 * any other number; it only starts a normal game with disasters switched off (the game's own
 * option) so the city is not hit mid-growth. At the end it calls the game's save(), and make-gifs.mjs keeps that save.
 */
async (YEARS, MODE, SCN) => {
  pendingMode = MODE; pendingScn = SCN; G = newGame(); allocGrids(); boot(); G.disasterOff = 1; setSpeed(0);
  const log = [], chapters = [];
  const [ox, oy] = MAP.oldCity;
  /* the town goes where the fixture town goes; the pump goes on the nearest shore, with a pipe line to the grid */
  const bx = ox - 6, by = oy - 18;
  let sx = -1, sy = -1;
  for (let r = 1; r < 60 && sx < 0; r++) for (let j = -r; j <= r && sx < 0; j++) for (let i = -r; i <= r; i++) {
    const x = bx + 12 + i, y = by + 10 + j, t = tile(x, y);
    if (!t || !buildable(t.t) || t.b >= 0) continue;
    if ([[1,0],[-1,0],[0,1],[0,-1]].some(([dx, dy]) => { const n = tile(x + dx, y + dy); return n && isWater(n.t) })) { sx = x; sy = y; break }
  }
  if (sx < 0) return { error: 'no shore' };
  const W = 24, H = 20, can = (k, x, y) => canPlace(k, x, y, 0).ok;
  const putU = (k, x, y) => { const t = tile(x, y); return t && t[slotOf(DEFS[k])] < 0 && buildable(t.t) && place(k, x, y, 0).ok };
  const roadsAt = (j, i) => j % 5 === 0 || i % 6 === 0;        /* streets: a grid of 5 x 6 blocks */
  const cells = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) cells.push({ x: bx + i, y: by + j, i, j, road: roadsAt(j, i), d: Math.hypot(i - W / 2, j - 2), spot: !roadsAt(j, i) && (i % 6 === 3 || i % 6 === 4) && j % 5 === 2 });
  cells.sort((a, b) => a.d - b.d);
  let kinds = { r: 0, c: 0, i: 0 };
  const zoneKey = (z, cls) => ({ r: ['res', 'resm', 'resh'], c: ['com', 'comm', 'comh'], i: ['ind', 'indm', 'indh'] })[z][cls];
  const tierOf2 = k => DEFS[k].popReq == null || G.pop >= DEFS[k].popReq || modeNow().free;
  const laidRoad = new Set(), laidPipe = new Set();
  const pwrAt = [bx + 13, by + 1];            /* inside the grid, touching the street at column 12 */
  let step = 0, service = 0, plantDone = false, desalN = 0;
  const placed = { services: {}, stop: 0 };
  const month = () => {
    const md = monthDays(G.year, G.month);
    for (let d = 0; d < md; d++) stepDay(1 / md);
    stepMonth(); checkGoals(); closeSheet();
  };
  const roadTool = () => tierOf2('road') ? 'road' : tierOf2('stone') ? 'stone' : 'dirt';
  for (let m = 0; m < YEARS * 12; m++) {
    const y0 = G.year;
    if (!plantDone && m === 0) { plantDone = place('power', pwrAt[0], pwrAt[1], 0).ok }
    /* 1. streets, as far as the purse allows; always the best street the city has unlocked */
    let spent = 0;
    for (const c of cells) {
      if (!c.road) continue;
      const key = roadTool(), have = inSlot(c.x, c.y, 'b');
      if (have && DEFS[have.key].road && roadTier(DEFS[have.key]) >= roadTier(DEFS[key])) continue;
      if (!have && c.d > 6 + G.pop / 40 + m * 0.4) continue;                /* grow outward with the town */
      if (G.cash < DEFS[key].cost + (have ? 2200 : 900)) break;        /* upgrading a street can wait for a fat purse */
      if (place(key, c.x, c.y, 0).ok) { spent++; if (spent > 60) break }
    }
    for (const b of G.blds) if (b && linkable(b)) b.rm = roadMask(b.x, b.y, slotOf(DEFS[b.key]));
    /* 2. power and water */
    if (!plantDone && G.cash > 1200) { plantDone = place('power', pwrAt[0], pwrAt[1], 0).ok; if (!plantDone) for (let k = 0; k < 40 && !plantDone; k++) plantDone = place('power', pwrAt[0] + (k % 8) - 4, pwrAt[1] - 2 - ((k / 8) | 0) * 2, 0).ok }
    /* water: pipes under every street, wells on the richest ground beside them, and a desalination plant once the
       aquifers are tapped */
    for (const c of cells) {
      if (!c.road || !inSlot(c.x, c.y, 'b')) continue;
      if (tile(c.x, c.y).u >= 0) continue;
      if (G.cash < 200) break; putU('pipe', c.x, c.y);
    }
    const wells = () => G.blds.reduce((n, b) => n + (b && b.key === 'well' ? 1 : 0), 0);
    if ((wells() === 0 || (G.wtR || 1) < 0.97) && G.cash > 170) {
      /* a well must touch the mains and stand on good water: look at the blue, take the richest ground beside a street */
      const nearPipe = (x, y) => [[1,0],[-1,0],[0,1],[0,-1]].some(([dx, dy]) => { const t = tile(x + dx, y + dy); return t && t.u >= 0 });
      const cand = cells.filter(c => !c.road && !c.spot && tile(c.x, c.y) && tile(c.x, c.y).b < 0 && nearPipe(c.x, c.y)).sort((a, b) => aquiferAt(b.x, b.y) - aquiferAt(a.x, a.y));
      for (const c of cand) if (place('well', c.x, c.y, 0).ok) break;
    }
    if (tierOf2('desal') && desalN < 4 && m % 3 === 0 && (G.wtR || 1) < 0.9 && G.cash > 2300) {
      let found = null;
      for (let r = 1; r < 60 && !found; r++) for (let j = -r; j <= r && !found; j++) for (let i = -r; i <= r; i++) { const x = bx + 12 + i, y = by + 10 + j; if (can('desal', x, y)) { found = [x, y]; break } }
      if (found && place('desal', found[0], found[1], 0).ok) {
        desalN++; let cx = found[0], cy = found[1];
        for (let k = 0; k < 160 && (cx !== bx + 12 || cy !== by + 10); k++) { putU('pipe', cx, cy); putU('cable', cx, cy); if (cx < bx + 12) cx++; else if (cx > bx + 12) cx--; else if (cy < by + 10) cy++; else cy-- }
      }
    }
    for (const b of G.blds) if (b && linkable(b)) b.rm = roadMask(b.x, b.y, slotOf(DEFS[b.key]));
    /* a careful mayor adds a second plant or pump the month the grid runs short */
    if (plantDone && (G.pwR || 1) < 0.97 && G.cash > 950) {
      let ok = false; const near = G.blds.filter(b => b && DEFS[b.key].power);
      outer: for (const pb of near) for (let dy = -3; dy <= 4; dy++) for (let dx = -3; dx <= 4; dx++) { if (place('power', pb.x + dx, pb.y + dy, 0).ok) { ok = true; break outer } }
    }
    /* 3. zones: what the city wants, in the best class it has opened and its roads allow */
    const want = (G.dR >= G.dC && G.dR >= G.dI) ? 'r' : (G.dC >= G.dI ? 'c' : 'i');
    let added = 0;
    const emptyLots = z => G.blds.reduce((n, b) => n + (b && DEFS[b.key].zone === z && b.lvl === 0 ? 1 : 0), 0);
    for (const c of cells) {
      if (c.road || c.spot || inSlot(c.x, c.y, 'b')) continue;
      if (c.d > 5 + G.pop / 35 + m * 0.3) continue;
      const z = (added % 7 === 0) ? 'c' : (added % 11 === 0) ? 'i' : want === 'i' && added % 3 ? 'r' : want;
      if (emptyLots(z) >= (z === 'r' ? 7 : 4) + G.pop / 40) continue;   /* nobody zones a hundred plots nothing will fill — but empty shops do not stop anyone building homes */
      /* richer classes on the better-served blocks, poorer on the rest */
      let cls = 0; const rq = roadQ[c.y * GW + c.x];
      if (rq >= 2 && tierOf2(zoneKey(z, 2)) && (c.i + c.j) % 3 === 0) cls = 2;
      else if (rq >= 1 && tierOf2(zoneKey(z, 1)) && (c.i + c.j) % 2 === 0) cls = 1;
      if (z === 'i' && cls === 2 && (c.i % 4)) cls = 1;
      const k = zoneKey(z, cls);
      if (G.cash < DEFS[k].cost + 400) break;
      if (place(k, c.x, c.y, 0).ok) { added++; kinds[z]++; if (added > 24) break }
    }
    /* 4. services, one at a time, roughly in the order a council funds them */
    const order = ['police', 'school', 'park', 'clinic', 'fire', 'park', 'zibil', 'police', 'school', 'park', 'clinic', 'fire', 'park', 'school', 'zibil', 'park', 'police', 'clinic'];
    if (service < order.length * 6) {
      const k = order[service % order.length];
      if (tierOf2(k) && G.cash > DEFS[k].cost + 300) {
        const spots = cells.filter(c => c.spot).sort((a, b) => ((a.i * 5 + a.j * 3 + service * 7) % 11) - ((b.i * 5 + b.j * 3 + service * 7) % 11));
        const wired = c => [[1,0],[-1,0],[0,1],[0,-1]].some(([dx, dy]) => { const t = tile(c.x + dx, c.y + dy); return t && t.b >= 0 });   /* current reaches only what touches something */
        for (const c of spots) { if (inSlot(c.x, c.y, 'b') || !wired(c)) continue; if (can(k, c.x, c.y) && place(k, c.x, c.y, 0).ok) { service++; placed.services[k] = (placed.services[k] || 0) + 1; break } }
      }
    }
    /* the dead need somewhere to go, and a big city wants a hospital, a university and an oven: late services, put on
       the outer plots where they do not compete with the zones */
    for (const k of ['cemetery', 'krem', 'hospital', 'univ']) {
      const have = G.blds.filter(b => b && b.key === k).length;
      const want = k === 'cemetery' ? 1 + Math.floor(G.pop / 3500) : G.pop > 3500 ? 1 : 0;
      if (have >= want || !tierOf2(k) || G.cash < DEFS[k].cost + (k === 'cemetery' ? 150 : 800)) continue;     /* a cemetery is cheap and the dead will not wait */
      const touches = c => [[1,0],[-1,0],[0,1],[0,-1]].some(([dx, dy]) => { const t = tile(c.x + dx, c.y + dy); return t && t.b >= 0 });
      for (const c of cells.slice().reverse()) { if (c.road || inSlot(c.x, c.y, 'b') || !touches(c)) continue; if (can(k, c.x, c.y) && place(k, c.x, c.y, 0).ok) { placed.services[k] = (placed.services[k] || 0) + 1; break } }
    }
    /* oil and the landmarks, once the city is big enough and can pay for them */
    if (tierOf2('rig') && G.cash > 3000 && (G.rigs || 0) < 8 && m % 2 === 0) {
      outer3: for (let y = oy - 60; y < oy + 40; y++) for (let x = ox - 60; x < ox + 60; x++) { const t = tile(x, y); if (t && t.t === T_OILSEA && t.b < 0 && can('rig', x, y) && place('rig', x, y, 0).ok) break outer3 }
    }
    if (G.cash > 6000 && m % 3 === 0) {
      /* landmarks go anywhere now: the cheapest one the city can afford, on the first valid ground near the centre */
      const mk = MONUMENTS.filter(M => !G.built[M.k] && G.pop >= M.pop && M.cost + 2500 < G.cash).sort((a, b) => a.cost - b.cost)[0];
      if (mk) outerM: for (let r = 0; r < 70; r += 2) for (let y = oy - r; y <= oy + r; y += 2) for (let x = ox - r; x <= ox + r; x += 2) { if (Math.max(Math.abs(x - ox), Math.abs(y - oy)) !== r) continue; if (place(mk.k, x, y, 0).ok) break outerM }
    }
    /* 5. a few bus stops once they open */
    if (tierOf2('busdepot') && !placed.depot && G.cash > 900) {
      outerD: for (const c of cells) { if (c.road || c.spot || inSlot(c.x, c.y, 'b') || roadDist[c.y * GW + c.x] !== 1) continue; if (can('busdepot', c.x, c.y) && place('busdepot', c.x, c.y, 0).ok) { placed.depot = 1; break outerD } }
    }
    if (tierOf2('busstop') && placed.stop < 2 && m % 3 === 0 && G.cash > 1200) {
      for (const c of cells) { if (c.road || inSlot(c.x, c.y, 'b') || roadDist[c.y * GW + c.x] !== 1) continue; if (place('busstop', c.x, c.y, 0).ok) { placed.stop++; break } }
    }
    dirtyNet = true; computeNetworks(); buildGrids(); allocUtilities();
    month();
    if (G.month === 0 || m === 0) {
      log.push({ year: G.year, pop: G.pop, cash: Math.round(G.cash), joy: Math.round(G.joy), jobs: G.jobs, unemp: +(G.unemp || 0).toFixed(2),
        net: Math.round((G.income || 0) - (G.expense || 0)), chapter: G.goal, done: Object.keys(G.gdone || {}).length,
        dR: +G.dR.toFixed(2), dC: +G.dC.toFixed(2), dI: +G.dI.toFixed(2), traffic: +(G.traffic || 0).toFixed(2), tourists: G.tourists || 0 });
    }
    if (chapters.length < G.goal) { while (chapters.length < G.goal) chapters.push({ chapter: chapters.length + 1, name: CHAPTERS[chapters.length].az, year: G.year, month: G.month, pop: G.pop }) }
    if (G.bankrupt > 5) { log.push({ bankrupt: true, year: G.year }); break }
    if (G.scnEnd) { log.push({ scenario: G.scn, end: G.scnEnd, year: G.year, month: G.month + 1, pop: G.pop }); break }
  }
  setSpeed(0); save();
  const classes = {}; for (const b of G.blds) if (b && DEFS[b.key].zone && b.lvl > 0) { const k = DEFS[b.key].zone + DEFS[b.key].inc; classes[k] = (classes[k] || 0) + 1 }
  const lv = [0, 0, 0, 0]; for (const b of G.blds) if (b && DEFS[b.key].zone) lv[b.lvl]++;
  const open = CHAPTERS[G.goal] ? CHAPTERS[G.goal].obj.filter(o => !objDone(G.goal, o)).map(o => o.id + ' ' + o.prog().map(Math.round).join('/')) : [];
  const why = { wsR: G.wsR, pwR: G.pwR, wtR: G.wtR, poll: G.poll, crime: G.crime, cov: G.cov, tax: G.tax, unemp: G.unemp, traffic: G.traffic, services: placed.services, problems: cityProblems(), stuck: G.blds.filter(b => b && DEFS[b.key].zone && b.lvl === 0).slice(0, 4).map(b => b.key + '@' + b.x + ',' + b.y + ': ' + whyStuck(b)), wells: G.blds.filter(b => b && b.key === 'well').map(b => [b.x, b.y, +wellYield(b).toFixed(1)]), svc: G.blds.filter(b => b && DEFS[b.key].svc).map(b => b.key + ':' + (b.pw ? 'pw' : 'NOPW') + ':' + b.x + ',' + b.y), desal: G.blds.filter(b => b && b.key === 'desal').map(b => [b.x, b.y, !!b.pw]), cashNow: Math.round(G.cash), wtNeedAll: Math.round(G.blds.reduce((n, b) => n + (b ? wtNeed(DEFS[b.key], b) : 0), 0)) };
  return { log, chapters, classes, levels: lv, open, why, scn: null, final: { pop: G.pop, cash: Math.round(G.cash), points: Math.round(G.points || 0), rank: G.rank } };
}
