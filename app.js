'use strict';
/* ツタエテ（tsutaete）試作 v0.5.1 — ビルド不要。index.html を開くだけで動く。
   地図：国土地理院 最適化ベクトルタイル（建物の輪郭線つき）
   通信：Trystero（WebRTC の端末間通信。位置や写真を溜めるサーバーは無い） */

// ───────── 設定
const Q = new URLSearchParams(location.search);
const TILES = Q.get('tiles') || 'https://cyberjapandata.gsi.go.jp/xyz/optimal_bvmap-v1/{z}/{x}/{y}.pbf';
const START = window.START0 = [130.2972, 33.2631];             // GPS を使わないときの開始点（佐賀駅の南側）
const DEMO_GOAL = { p: [130.30086, 33.2633], text: '佐賀市役所に集合' };
const ALERT_MIN = 10;                          // 「注意」が自動で消えるまでの分数
const ARRIVE = 30;                             // 到着とみなす距離 m
const DEMO_SPEED = 4.5;                        // デモの歩行速度 m/s（実際の約3倍速）
const COLORS = ['#ffffff', '#ffd25e', '#7fd3ff', '#ff9d7a', '#c9b3ff', '#8fe39a', '#ff9ecb'];
const THEME = {
  night: { ground: '#0f2b2e', water: '#0a4460', road: '#1f474b', fill: '#133438', bld: '#9fc9bd', bldS: '#e2f7ed', rail: '#7fa39c', txt: '#b9d6cc' },
  day:   { ground: '#e9efe9', water: '#9fcfe8', road: '#ffffff', fill: '#d5e0d9', bld: '#3f625d', bldS: '#0f2b2a', rail: '#5c7772', txt: '#2a4643' },
};

// ───────── 小道具
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); if (props.c) e.style.setProperty('--c', props.c); e.append(...kids.filter(k => k != null)); return e; };
const btn = (label, fn, cls = '') => el('button', { textContent: label, onclick: fn, className: cls });
const uid = () => Math.random().toString(36).slice(2, 10);
const now = () => Date.now();
const KY = 111320, kx = lat => KY * Math.cos(lat * Math.PI / 180);
const dist = (a, b) => Math.hypot((b[0] - a[0]) * kx(a[1]), (b[1] - a[1]) * KY);
const bearing = (a, b) => (Math.atan2((b[0] - a[0]) * kx(a[1]), (b[1] - a[1]) * KY) * 180 / Math.PI + 360) % 360;
const move = (p, brg, m) => { const r = brg * Math.PI / 180; return [p[0] + Math.sin(r) * m / kx(p[1]), p[1] + Math.cos(r) * m / KY]; };
const turn = (from, to) => ((to - from + 540) % 360) - 180;
const fmtD = m => m < 1000 ? `${Math.round(m / 5) * 5}m` : `${(m / 1000).toFixed(1)}km`;
const walk = m => `徒歩${Math.max(1, Math.round(m / 80))}分`;   // 不動産表示と同じ 80m/分
const ago = t => { const s = Math.round((now() - t) / 1000); return s < 10 ? 'たった今' : s < 60 ? `${s}秒前` : `${Math.floor(s / 60)}分前`; };
const DIR = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
const dirName = b => DIR[Math.round(b / 45) % 8];

// 名前・配色・声・地図の向きだけ、この端末に覚えておく（位置や会話は保存しない）
const memo = (() => { try { return JSON.parse(localStorage.getItem('tsutaete')) || {}; } catch { return {}; } })();
const keep = x => { Object.assign(memo, x); try { localStorage.setItem('tsutaete', JSON.stringify(memo)); } catch { } };

// ───────── 状態
const me = { id: 'me', name: memo.name || 'あなた', color: COLORS[0], p: START.slice(), h: 90, share: true, gps: false, acc: 0, batt: null };
const mates = new Map();   // id → {name,color,p,to,h,t,demo?,mk,edge}
const objs = new Map();    // id → {k:'pin'|'alert'|'photo'|'voice'|'draw', p, text, by, color, t, exp, line, url, blob}
const chat = [];           // {from,name,color,text,to,t}
let goal = null, follow = true, headUp = memo.headUp !== false, theme = 'night', room = null, net = null, drawing = null, call = null, openWith = null;

// ───────── 地図
const RD = ['match', ['get', 'vt_rnkwidth'], '3m未満', 1.4, '3m-5.5m未満', 2.6, '5.5m-13m未満', 5, '13m-19.5m未満', 8, '19.5m以上', 11, 2];
const STRONG = [3102, 3103, 3112];             // 堅ろう建物・高層建物は線を強く
const src = { source: 'v' };
function style(c) {
  return {
    version: 8, glyphs: 'https://gsi-cyberjapan.github.io/optimal_bvmap/glyphs/{fontstack}/{range}.pbf',
    sources: { v: { type: 'vector', tiles: [TILES], minzoom: 4, maxzoom: 16 }, draw: { type: 'geojson', data: fc([]) }, route: { type: 'geojson', data: fc([]) } },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': c.ground } },
      { id: 'wa', type: 'fill', ...src, 'source-layer': 'WA', paint: { 'fill-color': c.water } },
      { id: 'rv', type: 'line', ...src, 'source-layer': 'RvrCL', paint: { 'line-color': c.water, 'line-width': 2 } },
      { id: 'rd', type: 'line', ...src, 'source-layer': 'RdCL', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': c.road, 'line-width': ['interpolate', ['exponential', 2], ['zoom'], 14, ['*', RD, .35], 18, ['*', RD, 4]] } },
      { id: 'rl', type: 'line', ...src, 'source-layer': 'RailCL', paint: { 'line-color': c.rail, 'line-width': 2.5, 'line-dasharray': [3, 2] } },
      { id: 'bf', type: 'fill', ...src, 'source-layer': 'BldA', minzoom: 14, paint: { 'fill-color': c.fill } },
      { id: 'bl', type: 'line', ...src, 'source-layer': 'BldA', minzoom: 14, paint: { 'line-color': ['match', ['get', 'vt_code'], STRONG, c.bldS, c.bld], 'line-width': ['interpolate', ['linear'], ['zoom'], 14, .3, 16, .8, 18, 1.6] } },
      { id: 'route', type: 'line', source: 'route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#ffd25e', 'line-width': 4, 'line-dasharray': [.1, 2] } },
      { id: 'draw', type: 'line', source: 'draw', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': 5, 'line-opacity': .85 } },
      { id: 'an', type: 'symbol', ...src, 'source-layer': 'Anno', minzoom: 15, filter: ['in', ['get', 'vt_code'], ['literal', [422, 880, 881, 882, 883, 884, 885, 886, 887, 888, 899, 681]]], layout: { 'text-field': ['get', 'vt_text'], 'text-font': ['NotoSansJP-Regular'], 'text-size': 11, 'text-max-width': 8 }, paint: { 'text-color': c.txt, 'text-halo-color': c.ground, 'text-halo-width': 1.5 } },
    ],
  };
}
function fc(f) { return { type: 'FeatureCollection', features: f }; }
const lineF = (coordinates, properties = {}) => ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates } });
const map = new maplibregl.Map({ container: 'map', style: style(THEME.night), center: START, zoom: 16.6, bearing: 90, minZoom: 5, maxZoom: 20, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, keyboard: false, doubleClickZoom: false });
map.on('error', e => { if (/fetch|load|network/i.test(e.error?.message || '') && !map._warned) { map._warned = 1; toast('地図データを読み込めません。ネット接続を確認してください。'); } });

function setTheme(t) {
  theme = t; keep({ theme: t }); document.documentElement.dataset.m = t;
  const c = THEME[t], s = style(c);
  for (const l of s.layers) for (const [k, v] of Object.entries(l.paint)) if (/color/.test(k)) map.setPaintProperty(l.id, k, v);
  map.setPaintProperty('route', 'line-color', t === 'day' ? '#b85c00' : '#ffd25e');
  $('bDay').textContent = t === 'day' ? '夜の色' : '昼の色';
  refreshDraw();
}
// 白は昼の配色で見えないので濃くする
const shown = c => theme === 'day' && c === '#ffffff' ? '#0f2b2a' : c;

// ───────── 道のグラフ（経路とデモ隊員の歩行に使う）
let G = null;
function buildGraph() {
  const N = new Map(), key = p => `${Math.round(p[0] * 4e4)},${Math.round(p[1] * 4e4)}`;
  const node = p => { const k = key(p); let n = N.get(k); if (!n) N.set(k, n = { p, a: new Map() }); return n; };
  const link = (a, b) => { if (a !== b) { const d = dist(a.p, b.p); a.a.set(b, d); b.a.set(a, d); } };
  for (const f of map.querySourceFeatures('v', { sourceLayer: 'RdCL' })) {
    const g = f.geometry, L = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
    for (const c of L) for (let i = 1; i < c.length; i++) link(node(c[i - 1]), node(c[i]));
  }
  const all = [...N.values()];
  // タイルの継ぎ目で切れた端点を、近くの点につなぐ
  for (const n of all) if (n.a.size === 1) { let b = null, bd = 20; for (const m of all) if (m !== n && !n.a.has(m)) { const d = dist(n.p, m.p); if (d < bd) { bd = d; b = m; } } if (b) link(n, b); }
  G = all.length > 20 ? all : null;
}
const nearest = p => { let b = null, bd = 1e9; for (const n of G) { const d = dist(p, n.p); if (d < bd) { bd = d; b = n; } } return b; };
function route(from, to) {
  const straight = { pts: [from, to], d: dist(from, to), road: false };
  if (!G) return straight;
  const s = nearest(from), e = nearest(to);
  if (dist(from, s.p) > 150 || dist(to, e.p) > 150) return straight;
  const D = new Map([[s, 0]]), prev = new Map(), done = new Set(), H = [[0, s]];
  const push = x => { let i = H.push(x) - 1; while (i) { const q = (i - 1) >> 1; if (H[q][0] <= H[i][0]) break; [H[q], H[i]] = [H[i], H[q]]; i = q; } };
  const pop = () => { const t = H[0], l = H.pop(); if (H.length) { H[0] = l; for (let i = 0; ;) { let c = 2 * i + 1; if (c >= H.length) break; if (c + 1 < H.length && H[c + 1][0] < H[c][0]) c++; if (H[i][0] <= H[c][0]) break; [H[c], H[i]] = [H[i], H[c]]; i = c; } } return t; };
  while (H.length) {
    const [, n] = pop(); if (done.has(n)) continue; done.add(n); if (n === e) break;
    for (const [m, w] of n.a) { const d = D.get(n) + w; if (d < (D.get(m) ?? 1e12)) { D.set(m, d); prev.set(m, n); push([d + dist(m.p, e.p), m]); } }
  }
  if (!D.has(e)) return straight;
  const pts = [to]; for (let n = e; n; n = prev.get(n)) pts.unshift(n.p); pts.unshift(from);
  let d = 0; for (let i = 1; i < pts.length; i++) d += dist(pts[i - 1], pts[i]);
  return { pts, d, road: true };
}

// ───────── 人
const arrow = (c, s = 34) => `<svg width="${s}" height="${s}" viewBox="-17 -17 34 34"><path d="M0-13 10 10 0 5-10 10Z" fill="${c}" stroke="#04191b" stroke-width="2" stroke-linejoin="round"/></svg>`;
function drawWho(m) {
  const e = el('div', { className: 'who', c: m.color });
  e.innerHTML = arrow(m.color); e.append(el('div', { className: 'nm', textContent: m.name }));
  e.onclick = ev => { ev.stopPropagation(); m.id === 'me' ? sheetMe() : sheetWho(m); };
  m.mk?.remove(); m.mk = new maplibregl.Marker({ element: e }).setLngLat(m.p).addTo(map); m.el = e;
}
function putMate(id, d) {
  let m = mates.get(id);
  if (!m) { m = { id, p: d.p.slice(), h: d.h || 0 }; mates.set(id, m); Object.assign(m, d); drawWho(m); m.edge = el('div', { className: 'ed', c: m.color }); m.edge.append(el('div'), el('span')); $('edges').append(m.edge); drawSquad(); }
  else { const re = d.name !== undefined && (d.name !== m.name || d.color !== m.color); Object.assign(m, d, { p: m.p, to: d.p }); if (re) { drawWho(m); m.edge.style.setProperty('--c', m.color); drawSquad(); } }
  m.to = d.p; m.t = d.t || now(); return m;
}
function dropMate(id) { const m = mates.get(id); if (!m) return; m.mk.remove(); m.edge.remove(); mates.delete(id); drawSquad(); if (openWith === m) closeSheet(); }
function say(m, text) { m.el.querySelector('.say')?.remove(); const s = el('div', { className: 'say', textContent: text }); m.el.append(s); setTimeout(() => s.remove(), 6000); }
function drawSquad() {
  const S = $('squad'); S.replaceChildren();
  for (const m of [me, ...mates.values()]) {
    const b = btn('', () => { if (m === me) { follow = true; sheetMe(); } else { follow = false; map.easeTo({ center: m.p, duration: 500 }); sheetWho(m); } });
    b.innerHTML = arrow(shown(m.color), 24); b.append(el('b', { textContent: m.name }), m.sm = el('small')); S.append(b);
  }
  tickSlow();
}

// ───────── 地図に置いたもの
function addObj(o, mine) {
  if (objs.has(o.id)) return;
  objs.set(o.id, o); o.mine = mine;
  if (o.k === 'draw') refreshDraw(); else {
    const e = el('div', { className: 'ob ' + ({ enemy: 'alert enemy', help: 'alert help' }[o.k] || o.k), c: o.color }), ic = el('em');
    if (o.k === 'photo') ic.style.backgroundImage = `url(${o.url})`; else ic.append(el('b', { textContent: { alert: '!', enemy: '敵', help: '助', pin: '▼', voice: '▶' }[o.k] }));
    e.append(ic); if (o.text) e.append(el('span', { textContent: o.text }));
    e.onclick = ev => { ev.stopPropagation(); sheetObj(o); };
    o.mk = new maplibregl.Marker({ element: e, anchor: o.text ? 'left' : 'center', offset: o.text ? [-15, 0] : [0, 0] }).setLngLat(o.p).addTo(map); o.el = e;
  }
  if (o.exp) o.life = o.exp - now();
  if (/alert|enemy|help/.test(o.k) && !(mine && net)) emit({ k: o.k, p: o.p, text: o.text, n: o.n, from: mine ? 'me' : o.by, name: o.name, obj: o.id });
  if (mine) { sendObj(o); if (net && /alert|enemy|help/.test(o.k)) toast('仲間のポポに渡しました'); if (!net && /alert|enemy|help/.test(o.k)) setTimeout(() => { const e = ev.find(e => e.obj === o.id); const n = e && Object.values(e.res).filter(x => x.text).length; if (e) toast(n ? `${n}人に伝わりました` : '今は、近くに関係する人がいません'); }, 1500); }
  else if (!o.quiet && !/alert|enemy|help/.test(o.k)) toast(`${o.name}が${{ pin: 'ピン', photo: '写真', voice: '音声', draw: '手描き' }[o.k]}を置きました${o.text ? '：' + o.text : ''}`, o.color);
}
function sendObj(o, target) {
  if (!net) return;
  const { id, k, p, text, color, t, exp, line, n } = o, meta = { id, k, p, text, color, t, exp, line, n, name: me.name };
  o.blob ? net.media.send(o.blob, { metadata: meta, target }) : net.obj.send(meta, { target });
}
function delObj(id, tell) { const o = objs.get(id); if (!o) return; o.mk?.remove(); if (o.url) URL.revokeObjectURL(o.url); objs.delete(id); refreshDraw(); if (tell) net?.obj.send({ del: id }); }
function refreshDraw() { map.getSource('draw')?.setData(fc([...objs.values()].filter(o => o.k === 'draw').map(o => lineF(o.line, { c: shown(o.color) })).concat(drawing?.line?.length > 1 ? [lineF(drawing.line, { c: shown(me.color) })] : []))); }
const newObj = (k, p, x = {}) => ({ id: uid(), k, p, by: 'me', name: me.name, color: me.color, t: now(), exp: /alert|help/.test(k) ? now() + ALERT_MIN * 6e4 : k === 'enemy' ? now() + 30000 : 0, text: '', ...x });

let goalMk = null, myRoute = null;
function setGoal(g, tell) {
  if (g && !g.quiet) emit({ k: 'goal', p: g.p, text: g.text, from: tell ? 'me' : 'x', name: tell ? me.name : '主催者' });
  goal = g; goalMk?.remove(); goalMk = null; myRoute = null;
  if (g) goalMk = new maplibregl.Marker({ element: el('div') }).setLngLat(g.p).addTo(map), goalMk.getElement().append(el('div', { className: 'gl' })), goalMk.getElement().onclick = sheetGoal;
  if (tell) net?.goal.set(g);
  for (const m of mates.values()) if (m.demo) { m.path = null; if (g && tell) setTimeout(() => say(m, ['了解です', '向かいます', '今から行きます', 'すぐ着きます'][m.i]), 700 + 600 * m.i); }
  reroute(); tickSlow();
}
function reroute() {
  myRoute = goal ? route(me.p, goal.p) : null;
  map.getSource('route')?.setData(fc(myRoute && dist(me.p, goal.p) > ARRIVE ? [lineF(myRoute.pts)] : []));
}

// ───────── 下から出るパネル
function sheet(title, sub, ...kids) { const s = $('sheet'); openWith = null; s.onclose?.(); s.onclose = null; s.replaceChildren(el('button', { className: 'x', textContent: '×', title: '閉じる', onclick: closeSheet }), el('h2', { textContent: title }), ...(sub ? [el('p', { textContent: sub })] : []), ...kids.filter(k => k != null)); s.hidden = false; s.scrollTop = 0; measure(); }
function closeSheet() { const s = $('sheet'); s.onclose?.(); s.onclose = null; s.hidden = true; openWith = null; }
const grid = (...b) => el('div', { className: 'g' }, ...b);
const form = (ph, label, fn, val = '') => { const i = el('input', { placeholder: ph, value: val, maxLength: 80, ariaLabel: ph }); return el('form', { className: 'f', onsubmit: e => { e.preventDefault(); fn(i.value.trim()); i.value = ''; } }, i, el('button', { className: 'main', textContent: label })); };
const whoLine = m => `${lost() ? '' : `${dirName(bearing(me.p, m.p))}へ${apart(m.p)}　`}${ago(m.t)}に更新${m.batt != null ? `　電池${m.batt}%` : ''}`;

function sheetWho(m) {
  sheet(m.name, whoLine(m),
    grid(btn('通話する', () => startCall(m), 'main'), btn('ここへ向かう', () => { setGoal({ p: m.p.slice(), text: `${m.name}と合流` }, true); closeSheet(); }), btn('会話を見る', () => sheetChat(m)), team?.host ? btn('グループから外す', () => kick(m), 'warn') : ''),
    form(`${m.name}だけに送る`, '送る', t => { if (t) { sendMsg(t, m); closeSheet(); } }));
  openWith = m;
}
function sheetMe() {
  sheet(me.name, me.gps ? `この端末のGPSを使用中（誤差 約${Math.round(me.acc)}m）` : 'GPSは未使用です。PCでは W・S で前後、A・D で向きを変えて歩けます。',
    grid(btn(me.gps ? 'GPSを止める' : 'GPSで現在地を使う', toggleGps, me.gps ? '' : 'main'), btn(me.share ? '位置を隠す' : '位置を見せる', () => { me.share = !me.share; publish(); toast(me.share ? '位置の共有を再開しました' : '位置を隠しました。仲間の地図から消えます'); sheetMe(); })),
    form('名前', '変える', t => { if (t) { me.name = t; keep({ name: t }); drawWho(me); drawSquad(); publish(); sheetMe(); } }, me.name));
  openWith = 'me';
}
function sheetPut(p, far) {
  const d = dist(me.p, p), base = far ?? (d < 5 ? 0 : null), close = f => () => { closeSheet(); f(); };
  let input;
  const f = form('ひとこと（なくても可）', 'ピンを置く', t => { addObj(newObj('pin', p, { text: t }), true); closeSheet(); }); input = f.querySelector('input');
  const spots = base == null ? null : el('div', { className: 'seg' }, ...[[0, '足元'], [30, '30m先'], [60, '60m先'], [100, '100m先']].map(([m, t]) => { const b = btn(t, () => { const v = input.value; sheetPut(m ? move(me.p, me.h, m) : me.p.slice(), m); $('sheet').querySelector('input').value = v; }); b.ariaPressed = m === base; return b; }));
  sheet('ここに置く', base === 0 ? '自分の足元。ほかの場所は、地図を長押し' : base ? `向いている方向の${base}m先` : `自分から${dirName(bearing(me.p, p))}へ${fmtD(d)}`, spots, f, grid(
    btn('目標にする', () => { setGoal({ p, text: input.value.trim() || 'ここに集合' }, true); closeSheet(); }),
    btn('敵を見た', () => { addObj(newObj('enemy', p, { text: '', n: 0 }), true); closeSheet(); }, 'warn'),
    btn('注意', () => { addObj(newObj('alert', p, { text: input.value.trim() }), true); closeSheet(); }, 'warn'),
    btn('写真', close(() => { $('file').onchange = e => { const x = e.target.files[0]; if (x) putPhoto(x, p); e.target.value = ''; }; $('file').click(); })),
    btn('音声', () => recordVoice(p)),
    btn('手描き', close(startDraw))));
}
function sheetObj(o) {
  const left = o.exp ? `　${o.k === 'enemy' ? '30秒' : `あと${Math.max(1, Math.ceil((o.exp - now()) / 6e4))}分`}で消えます` : '';
  sheet(o.text || { alert: '注意', enemy: '敵を発見', help: '助けを求めています', pin: 'ピン', photo: '写真', voice: '音声メモ' }[o.k], `${o.name}　${ago(o.t)}　${dirName(bearing(me.p, o.p))}へ${fmtD(dist(me.p, o.p))}${left}`,
    o.k === 'photo' ? el('img', { src: o.url, alt: `${o.name}が置いた写真` }) : null, o.k === 'voice' ? el('audio', { src: o.url, controls: true, autoplay: true }) : null,
    grid(btn('目標にする', () => { setGoal({ p: o.p, text: o.text || `${o.name}の印` }, true); closeSheet(); }, 'main'), o.mine ? btn('消す', () => { delObj(o.id, true); closeSheet(); }) : btn('自分の地図から消す', () => { delObj(o.id); closeSheet(); })));
}
function sheetGoal() {
  if (!goal) return sheetPut(me.p.slice());
  const all = [me, ...mates.values()].map(m => ({ m, d: dist(m.p, goal.p) })).sort((a, b) => a.d - b.d), log = el('div', { id: 'log' });
  for (const { m, d } of all) log.append(el('div', { c: shown(m.color) }, el('b', { textContent: m.name }), d < ARRIVE ? '到着' : `あと${fmtD(d)}`));
  sheet(goal.text, '目標までの直線距離', log, grid(btn('地図で見る', () => { follow = false; map.easeTo({ center: goal.p }); closeSheet(); }), btn('目標を取り下げる', () => { setGoal(null, true); closeSheet(); })));
}
function sheetChat(m) {
  const log = el('div', { id: 'log' }), draw = () => { log.replaceChildren(...chat.filter(c => m ? (c.from === m.id || c.to === m.id) && c.to : !c.to).map(c => el('div', { c: shown(c.color) }, el('b', { textContent: c.name }), c.text))); if (!log.childNodes.length) log.append(el('div', { textContent: 'まだ会話はありません。' })); log.scrollTop = 1e6; };
  sheet(m ? `${m.name}との会話` : 'みんなの会話', '', log, form(m ? `${m.name}だけに送る` : '全員に送る', '送る', t => { if (t) sendMsg(t, m); })); draw(); sheetChat.draw = draw; $('sheet').onclose = () => sheetChat.draw = null;
}
function toast(text, c) { const t = el('div', { textContent: text, c: c ? shown(c) : undefined }); $('toasts').append(t); setTimeout(() => t.remove(), 5000); while ($('toasts').children.length > 4) $('toasts').firstChild.remove(); }

// ───────── 会話・写真・音声・手描き
function sendMsg(text, m) {
  chat.push({ from: 'me', name: me.name, color: me.color, text, to: m?.id }); say(me, text); if (!net) emit({ k: 'msg', p: me.p.slice(), text, to: m?.id || 'all', from: 'me', name: me.name });
  if (net) net.msg.send({ text, dm: !!m }, { target: m?.id });
  if (m?.demo) setTimeout(() => gotMsg(m, '了解です（デモの自動返信）', true), 1200);
  sheetChat.draw?.();
}
function gotMsg(m, text, dm) { chat.push({ from: m.id, name: m.name, color: m.color, text, to: dm ? 'me' : undefined }); if (m.el) say(m, text); if (!m.demo) emit({ k: 'msg', p: m.p, text, to: dm ? 'me' : 'all', from: m.id, name: m.name }); if (!dm || m.demo) toast(`${m.name}：${text}`, m.color); sheetChat.draw?.(); }
async function putPhoto(file, p) {
  try {
    const im = await createImageBitmap(file), k = Math.min(1, 1280 / Math.max(im.width, im.height)), cv = el('canvas', { width: im.width * k, height: im.height * k });
    cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);   // 描き直すので撮影情報（Exif）は送られない
    const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', .82)); addObj(newObj('photo', p, { blob, url: URL.createObjectURL(blob) }), true);
  } catch { toast('この画像は開けませんでした。JPEGかPNGで試してください。'); }
}
const mic = () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
async function recordVoice(p) {
  let st; try { st = await mic(); } catch { return toast('マイクを使えません。ブラウザのマイク許可を確認してください。'); }
  const r = new MediaRecorder(st), parts = []; let keep = false;
  r.ondataavailable = e => parts.push(e.data);
  r.onstop = () => { st.getTracks().forEach(t => t.stop()); if (keep) { const blob = new Blob(parts, { type: r.mimeType }); addObj(newObj('voice', p, { blob, url: URL.createObjectURL(blob) }), true); } };
  sheet('録音中', '話し終えたら「置く」を押してください。', grid(btn('置く', () => { keep = true; closeSheet(); }, 'main'), btn('やめる', closeSheet)));
  $('sheet').onclose = () => r.state !== 'inactive' && r.stop(); r.start();
}
function startDraw() { drawing = { line: null }; document.documentElement.classList.add('drawing'); map.dragPan.disable(); map.touchZoomRotate.disable(); $('drawbar').hidden = false; map.getCanvas().style.cursor = 'crosshair'; }
function endDraw() { drawing = null; document.documentElement.classList.remove('drawing'); map.dragPan.enable(); map.touchZoomRotate.enable(); $('drawbar').hidden = true; map.getCanvas().style.cursor = ''; refreshDraw(); }
{
  const c = map.getCanvasContainer(), at = e => { const r = c.getBoundingClientRect(), l = map.unproject([e.clientX - r.left, e.clientY - r.top]); return [+l.lng.toFixed(6), +l.lat.toFixed(6)]; };
  let hold = 0, down = null, lastPut = 0;
  const put = e => { if (now() - lastPut > 800) { lastPut = now(); sheetPut(at(e)); } };
  c.addEventListener('pointerdown', e => { if (drawing) { drawing.line = [at(e)]; return; } if (e.target !== map.getCanvas()) return; down = e; if (e.pointerType !== 'mouse') hold = setTimeout(() => put(e), 520); });
  c.addEventListener('pointermove', e => { if (drawing?.line) { drawing.line.push(at(e)); refreshDraw(); } else if (down && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 8) clearTimeout(hold); });
  addEventListener('pointerup', () => { clearTimeout(hold); down = null; if (drawing?.line) { const line = drawing.line; drawing.line = null; if (line.length > 2) addObj(newObj('draw', line[0], { line: line.filter((_, i) => i % 2 === 0 || i === line.length - 1) }), true); } });
  c.addEventListener('contextmenu', e => { e.preventDefault(); if (!drawing && e.target === map.getCanvas()) put(e); });
}

// ───────── グループ（QRで申し込み → 主催者が承認 → 時間で解散）
// 受付用の部屋と本番の部屋を分ける。QRに入るのは受付の鍵だけで、本番の鍵は承認した相手にだけ渡す。
const APP = 'fps-map-proto-v2';
const rnd = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
const enterRoom = (key, identity) => Trystero.joinRoom({ appId: APP, password: key, identity, ...(Q.get('relay') ? { relayConfig: { urls: [Q.get('relay')] } } : {}) }, key.slice(0, 8));
const codeOf = id => 10 + [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 90, 7);   // 本人確認用の2桁
const leftText = t => { const m = Math.max(0, Math.ceil((t - now()) / 6e4)); return m >= 60 ? `${Math.floor(m / 60)}時間${m % 60 ? m % 60 + '分' : ''}` : `${m}分`; };
const shortLeft = t => { const m = Math.max(0, Math.ceil((t - now()) / 6e4)); return m >= 60 ? `残り${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}` : `残り${m}分`; };
let team = null;           // {host, hostId, ident, lobby, gate, lobbyKey, key, end, asks}

async function makeTeam(hours) {
  const ident = await Trystero.createUserIdentity();
  team = { host: true, hostId: ident.userId, ident, lobbyKey: rnd(20), key: rnd(24), end: now() + hours * 36e5, asks: new Map() };
  team.lobby = enterRoom(team.lobbyKey, ident); team.gate = team.lobby.makeAction('gate');
  team.gate.onMessage((d, x) => {
    if (d.k !== 'ask' || team.asks.has(x.userId)) return;
    const name = String(d.name).slice(0, 12); team.asks.set(x.userId, name); toast(`${name}が参加を申し込んでいます`);
    if ($('sheet').hidden || openWith === 'team') sheetTeam(); joinLabel();
  });
  team.lobby.onUserLeave(({ userId }) => { if (team?.asks.delete(userId)) { joinLabel(); if (openWith === 'team') sheetTeam(); } });
  enter(team.key); sheetTeam();
}
function answer(id, ok) {
  const name = team.asks.get(id); team.asks.delete(id);
  team.gate.send(ok ? { k: 'ok', key: team.key, end: team.end } : { k: 'no' }, { target: id });
  toast(ok ? `${name}を承認しました` : `${name}の申し込みを断りました`); joinLabel(); sheetTeam();
}
async function askJoin(name, lobbyKey, hostId) {
  me.name = name; const ident = await Trystero.createUserIdentity(), lobby = enterRoom(lobbyKey, ident), gate = lobby.makeAction('gate');
  const stop = () => { clearTimeout(slow); lobby.leave(); pending = false; };
  const wait = t => { sheet('主催者の承認待ち', t, el('div', { className: 'code', textContent: codeOf(ident.userId) }), el('p', { textContent: '主催者の画面に出る番号と同じか、見せて確かめてください。' }), grid(btn('申し込みをやめる', () => { stop(); closeSheet(); }))); };
  const slow = setTimeout(() => wait('主催者が見つかりません。主催者の画面が開いているか確かめてください。'), 20000);
  wait('主催者を探しています。');
  lobby.onUserJoin(({ userId }) => { if (userId === hostId) { clearTimeout(slow); gate.send({ k: 'ask', name }, { target: hostId }); wait('申し込みを送りました。'); } });
  gate.onMessage((d, x) => {
    if (x.userId !== hostId) return;   // QRに書かれた主催者以外の返事は受け取らない
    stop(); if (d.k !== 'ok') return sheet('参加できませんでした', '主催者が申し込みを断りました。', grid(btn('閉じる', closeSheet)));
    team = { host: false, hostId, ident, end: d.end }; enter(d.key); closeSheet(); toast(`参加しました。${leftText(d.end)}後に自動で解散します`);
  });
}
const inviteURL = () => `${location.href.split('#')[0]}#j=${team.lobbyKey}.${team.hostId}`;
function qrSvg(text) { const q = qrcode(0, 'M'); q.addData(text); q.make(); const d = el('div', { className: 'qr' }); d.innerHTML = q.createSvgTag({ cellSize: 4, margin: 12, scalable: true }); return d; }
function sheetTeam() {
  if (!team) return sheetStart();
  const rest = `あと${leftText(team.end)}で自動解散します。`;
  if (!team.host) { sheet('グループに参加中', rest, grid(btn('抜ける', () => finish('抜けました。位置の共有は止まっています'), 'warn'))); openWith = 'team'; return; }
  const asks = [...team.asks].map(([id, name]) => el('div', { className: 'ask' }, el('span', { className: 'code', textContent: codeOf(id) }), el('b', { textContent: name }), btn('承認', () => answer(id, true), 'main'), btn('断る', () => answer(id, false))));
  sheet(asks.length ? '参加の申し込み' : '仲間を招く', asks.length ? '相手の画面の番号と同じか、確かめてから承認してください。' : `このQRコードを相手のカメラで読み取ってもらいます。${rest}`, ...asks, qrSvg(inviteURL()),
    /^file/.test(location.protocol) ? el('p', { textContent: 'いまはPCのファイルとして開いているため、スマホでは開けません。リンクを別のタブに貼ると試せます。' }) : null,
    grid(btn('リンクをコピー', async () => { try { await navigator.clipboard.writeText(inviteURL()); toast('招待リンクをコピーしました'); } catch { const i = el('input', { value: inviteURL(), readOnly: true }); $('sheet').append(i); i.select(); } }),
      btn('30分延ばす', () => { team.end += 18e5; net.ctl.send({ k: 'time', end: team.end }); joinLabel(); sheetTeam(); }), btn('いま解散する', () => { net.ctl.send({ k: 'end' }); setTimeout(() => finish('解散しました。位置と記録を消しました'), 400); }, 'warn')));
  openWith = 'team';
}
function sheetStart() {
  const n = el('input', { value: me.name === 'あなた' ? '' : me.name, maxLength: 12, id: 'jn', placeholder: '例：タカ' });
  const go = h => () => { if (!n.value.trim()) return toast('名前を入れてください'); me.name = n.value.trim(); keep({ name: me.name }); pending = true; startGps(); makeTeam(h); };
  sheet('グループを作る', '時間がくると自動で解散し、位置も記録も消えます。', el('label', { htmlFor: 'jn', textContent: '名前' }), n, el('label', { textContent: '解散までの時間' }), grid(btn('1時間', go(1)), btn('3時間', go(3), 'main'), btn('6時間', go(6))), el('p', { className: 'gap', textContent: '参加する人は、主催者のQRコードをカメラで読み取ってください。' }));
}
function sheetAsk() {
  const [k, h] = location.hash.slice(3).split('.'); if (!k || !h) return toast('招待リンクが途中で切れています。もう一度読み取ってください。');
  const n = el('input', { value: me.name === 'あなた' ? '' : me.name, maxLength: 12, id: 'jn', placeholder: '例：リク' });
  sheet('グループに参加する', '次に、位置情報の許可を求めます。承認されると、終了時刻まで同じグループの人にだけ位置が見えます。', el('form', { onsubmit: e => { e.preventDefault(); if (!n.value.trim()) return toast('名前を入れてください'); history.replaceState(null, '', location.pathname + location.search); keep({ name: n.value.trim() }); pending = true; startGps(); askJoin(n.value.trim(), k, h); } }, el('label', { htmlFor: 'jn', textContent: '名前' }), n, el('div', { className: 'f' }, el('button', { className: 'main', textContent: '参加を申し込む' }))));
}
// 外すときは本番の鍵を作り直し、残る人にだけ新しい鍵を配る。外された人は元の部屋に取り残される
function kick(m) {
  const key = rnd(24); for (const id of net.users) net.ctl.send(id === m.id ? { k: 'bye' } : { k: 'move', key }, { target: id });
  closeSheet(); toast(`${m.name}を外しました。鍵を作り直しています`); setTimeout(() => { if (team) { team.key = key; enter(key); } }, 700);
}
function onCtl(d, x) {
  if (!team || team.host || x.userId !== team.hostId) return;   // 主催者の指示だけに従う
  if (d.k === 'time') { team.end = d.end; toast(`解散まであと${leftText(d.end)}に変わりました`); joinLabel(); }
  if (d.k === 'move') enter(d.key);
  if (d.k === 'end') finish('主催者が解散しました。位置と記録を消しました');
  if (d.k === 'bye') finish('主催者がグループから外しました。位置の共有は止まっています');
}
function joinLabel() { $('bJoin').textContent = !team ? 'つなぐ' : team.asks?.size ? `申込み${team.asks.size}件` : shortLeft(team.end); $('bJoin').classList.toggle('main', !!team?.asks?.size); }
function finish(msg) {
  endCall(); room?.leave(); team?.lobby?.leave(); room = net = team = null; lastPub = '';
  for (const id of [...mates.keys()]) dropMate(id); for (const id of [...objs.keys()]) delObj(id); chat.length = 0; setGoal(null); me.share = true;
  joinLabel(); drawSquad(); closeSheet(); toast(msg);
}

// ───────── 仲間との通信（端末どうしを直接つなぐ）
function enter(key) {
  const held = goal && !goal.demo ? goal : null; room?.leave(); lastPub = ''; clearDemo();
  for (const m of [...mates.values()]) dropMate(m.id);
  
  room = enterRoom(key, team.ident); const mine = room;
  net = { users: new Set(), prof: room.makeUserState('prof', null), pos: room.makeAction('pos'), count: 0, goal: room.makeState('goal', null), obj: room.makeAction('obj'), media: room.makeAction('media'), msg: room.makeAction('msg'), call: room.makeAction('call'), ctl: room.makeAction('ctl') };
  net.ctl.onMessage((d, x) => { if (room === mine) onCtl(d, x); });
  net.prof.onChange((f, x) => { if (x.self) return; if (!f || x.removed || !x.online || !f.share) return dropMate(x.userId); if (!f.at && !noted.has(x.userId)) { noted.add(x.userId); toast(`${f.name}が入りました。位置はまだ届いていません`); }
    const m = mates.get(x.userId); if (m) putMate(x.userId, { name: f.name, color: f.color, p: m.to || m.p }); });
  net.pos.onMessage((b, x) => gotPos(b, x.userId));
  net.goal.onChange((g, x) => { if ((!g && !x?.userId) || JSON.stringify(g) === JSON.stringify(goal)) return; setGoal(g); });
  net.obj.onMessage((d, x) => { if (d.del) { const o = objs.get(d.del); if (o?.by === x.userId) delObj(d.del); return; } addObj({ ...d, by: x.userId }); });
  net.media.onReceive(x => x.byteLength < 8e6);
  net.media.onMessage((b, x) => { const blob = b instanceof Blob ? b : new Blob([b], { type: x.metadata.k === 'photo' ? 'image/jpeg' : 'audio/webm' }); addObj({ ...x.metadata, blob, url: URL.createObjectURL(blob), by: x.userId }); });
  net.msg.onMessage((d, x) => { const f = net.prof.get(x.userId), m = mates.get(x.userId) || (f && { id: x.userId, name: f.name, color: f.color, p: me.p }); if (m) gotMsg(m, String(d.text), d.dm); });
  net.call.onMessage((d, x) => onCall(d, x.userId));
  room.onUserJoin(({ userId }) => { if (room === mine) net.users.add(userId); setTimeout(() => { if (room === mine && me.share && placed()) net.pos.send(pack(sent || { p: me.p, h: me.h, v: 0, c: 0 }), { target: userId }); }, 300); for (const o of objs.values()) if (o.mine) sendObj(o, userId); });
  room.onUserLeave(({ userId }) => { if (room === mine) net.users.delete(userId); const m = mates.get(userId); if (m) { toast(`${m.name}が抜けました`, m.color); dropMate(userId); } if (call?.id === userId) endCall(); });
  room.onPeerStream((s, x) => { if (call?.id === x.userId) { call.audio = el('audio', { srcObject: s, autoplay: true }); call.audio.play().catch(() => {}); } });
  if (me.color === COLORS[0]) me.color = COLORS[1 + Math.floor(Math.random() * (COLORS.length - 1))]; drawWho(me); drawSquad(); publish();
  pending = false; joinLabel(); if (held && team.host) net.goal.set(held);
}
// 位置の同期。FPSのオンライン対戦と同じ考え方で、受け手は「最後の速さと向きで進み続ける」と予測して描く。
// 送り手も同じ予測を計算し、実際の位置が DRIFT m 以上ずれたとき（曲がった・止まった等）だけ送る。
const DRIFT = 4, BEAT = 15000, TURN = 40;       // ずれ m／最低でもこの間隔で送る ms／向きの変化 度
let lastPub = '', sent = null; const trail = [], noted = new Set();
const guess = (f, t) => f.v ? move(f.p, f.c, f.v * Math.min(t - f.t, BEAT) / 1000) : f.p;
function motion() {                             // 直近4秒の動きから速さと進む向きを出す
  const t = now(); trail.push({ p: me.p.slice(), t }); while (trail.length > 2 && t - trail[0].t > 4500) trail.shift();
  const a = trail[0], s = (t - a.t) / 1000, d = dist(a.p, me.p), v = s > 1 ? d / s : 0; return v > .4 ? { v: Math.min(v, 25), c: bearing(a.p, me.p) } : { v: 0, c: 0 };
}
function pack(f) { const b = new DataView(new ArrayBuffer(12)); b.setInt32(0, Math.round(f.p[0] * 1e6)); b.setInt32(4, Math.round(f.p[1] * 1e6)); b.setUint8(8, f.h / 2); b.setUint8(9, f.c / 2); b.setUint8(10, f.v * 10); b.setUint8(11, me.batt ?? 255); return b.buffer; }
function unpack(x) { const u = x instanceof ArrayBuffer ? new Uint8Array(x) : x, b = new DataView(u.buffer, u.byteOffset, 12), k = b.getUint8(11); return { p: [b.getInt32(0) / 1e6, b.getInt32(4) / 1e6], h: b.getUint8(8) * 2, c: b.getUint8(9) * 2, v: b.getUint8(10) / 10, batt: k === 255 ? null : k }; }
const placed = () => me.gps || me.moved;          // GPSか、PCで歩いた位置があるときだけ本物とみなす
const lost = () => net && !placed();              // 本番なのに自分の位置が分からない
const apart = p => lost() ? '' : fmtD(dist(me.p, p));
function publish() {
  if (!net) return; const prof = { name: me.name, color: me.color, share: me.share, at: !!placed() }, s = JSON.stringify(prof);
  if (s !== lastPub) { lastPub = s; net.prof.set(prof); sent = null; }
  const m = motion(); if (!me.share || !placed()) return; const t = now();
  if (sent && t - sent.t < BEAT && dist(guess(sent, t), me.p) < DRIFT && Math.abs(turn(sent.h, me.h)) < TURN) return;
  sent = { p: me.p.slice(), h: me.h, ...m, t }; net.pos.send(pack(sent)); net.count++;
}
function gotPos(x, id) { const f = net.prof.get(id); if (!f?.share) return; const fresh = !mates.has(id), d = unpack(x), m = putMate(id, { name: f.name, color: f.color, ...d }); m.fix = { ...d, t: m.t }; if (fresh) { toast(`${m.name}が入りました`, m.color); if (lost()) { follow = false; map.easeTo({ center: m.p }); } if (openWith === 'team') sheetTeam(); } }

async function startCall(m) {
  if (m.demo) return toast('デモ隊員とは通話できません。「つなぐ」で本物の仲間とつながると通話できます。');
  if (call) return toast('通話中です'); let st; try { st = await mic(); } catch { return toast('マイクを使えません。ブラウザのマイク許可を確認してください。'); }
  call = { id: m.id, st }; net.call.send({ k: 'ring' }, { target: m.id }); sheet(`${m.name}を呼び出し中`, '', grid(btn('切る', () => endCall(true), 'warn')));
}
async function onCall(d, id) {
  const m = mates.get(id); if (!m) return;
  if (d.k === 'ring') { if (call) return net.call.send({ k: 'end' }, { target: id }); call = { id }; sheet(`${m.name}から着信`, whoLine(m), grid(btn('出る', async () => { try { call.st = await mic(); } catch { toast('マイクを使えません'); return endCall(true); } net.call.send({ k: 'ok' }, { target: id }); room.addStream(call.st, { target: id }); talking(m); }, 'main'), btn('断る', () => endCall(true), 'warn'))); }
  else if (d.k === 'ok' && call?.id === id) { room.addStream(call.st, { target: id }); talking(m); }
  else if (d.k === 'end' && call?.id === id) { endCall(); toast('通話が終わりました'); }
}
function talking(m) { sheet(`${m.name}と通話中`, 'このまま地図を動かせます。', grid(btn('切る', () => endCall(true), 'warn'))); }
function endCall(tell) { if (!call) return; if (tell) net?.call.send({ k: 'end' }, { target: call.id }); if (call.st) { try { room?.removeStream(call.st, { target: call.id }); } catch { } call.st.getTracks().forEach(t => t.stop()); } call.audio?.pause(); call = null; closeSheet(); }

// ───────── GPS と方位
let pending = false, watch = null, compassOn = false, fixAt = 0, warnAt = 0;
const awake = () => { if (me.gps && document.visibilityState === 'visible') navigator.wakeLock?.request('screen').catch(() => { }); };
document.addEventListener('visibilitychange', awake);   // ほかのアプリから戻ると画面の点灯が解けるので、取り直す
async function toggleGps() {
  if (me.gps) { navigator.geolocation.clearWatch(watch); watch = null; me.gps = false; return sheetMe(); }
  await startGps();
}
async function startGps() {
  if (watch != null) return;
  if (!navigator.geolocation) return toast('この端末ではGPSを使えません');
  try { await window.DeviceOrientationEvent?.requestPermission?.(); } catch { }
  const o = e => { const h = e.webkitCompassHeading ?? (e.absolute && e.alpha != null ? 360 - e.alpha : null); if (h != null && me.gps) { compassOn = true; me.h = (h + (screen.orientation?.angle || 0)) % 360; } };
  addEventListener('deviceorientationabsolute', o); addEventListener('deviceorientation', o);
  watch = navigator.geolocation.watchPosition(({ coords: c }) => {
    const first = !me.gps; me.gps = true; me.to = [c.longitude, c.latitude]; me.acc = c.accuracy; if (first) { me.p = me.to.slice(); follow = true; G = null; graphAt = null; respawn = !net && !team && !pending; awake(); publish(); if (openWith === 'me') sheetMe(); }
    if (!compassOn && c.heading != null && c.speed > .5) me.h = c.heading;
    fixAt = now();
  }, e => (e.code === 1 || now() - Math.max(fixAt, warnAt) > 15000) && (warnAt = now(), e.code === 1 && (navigator.geolocation.clearWatch(watch), watch = null), toast(e.code === 1 ? `位置情報が許可されていません。${team || pending ? '仲間にあなたの位置は見えません。' : ''}ブラウザの設定で許可してください。` : '現在地を取得できません。空の見える場所で試してください。')), { enableHighAccuracy: true, maximumAge: 1000 });
}
navigator.getBattery?.().then(b => { const f = () => me.batt = Math.round(b.level * 100); f(); b.onlevelchange = f; });

// ───────── ポポ（一人ひとりの端末にいて、その人に必要なことだけ話す）
// 端末の間を流れるのは「出来事」だけ。話すか黙るかは、受け取った側が自分の位置と進む先から決める。AIは使っていない。
const GAP = 60000;                              // 急ぎでない話は、前の発言からこれだけ空ける ms
const NEAR = 120, AHEAD = 200;                  // 敵が近いとみなす距離、進む先として見る道のり m
const TTL = { enemy: 30000, goal: 20000, msg: 30000, arrive: 30000, stop: 40000 };
const ev = [], AID = new Map(), tally = { all: 0, said: 0 }; let ear = 'me', voice = !!memo.voice, aideDirty = true;
const aid = id => { let a = AID.get(id); if (!a) AID.set(id, a = { said: new Set(), held: new Map(), last: 0 }); return a; };
const person = id => id === 'me' ? me : mates.get(id);
const SIDE = ['前', '右前', '右', '右後ろ', '後ろ', '左後ろ', '左', '左前'];
const side = (m, p) => SIDE[Math.round(((bearing(m.p, p) - m.h + 360) % 360) / 45) % 8];
function segD(p, a, b) { const x = v => (v[0] - p[0]) * kx(p[1]), y = v => (v[1] - p[1]) * KY, dx = x(b) - x(a), dy = y(b) - y(a), L = dx * dx + dy * dy, t = L ? Math.max(0, Math.min(1, -(x(a) * dx + y(a) * dy) / L)) : 0; return [Math.hypot(x(a) + dx * t, y(a) + dy * t), t]; }
// 進む先の道のり。目標への道が分かればその道沿い、なければ向いている方向で判断する
function ahead(m, p) {
  const pts = m === me ? (goal && myRoute ? [me.p, ...myRoute.pts.slice(1)] : null) : m.path?.length ? [m.p, ...m.path] : null;
  if (!pts) { const d = dist(m.p, p); return d < AHEAD && Math.abs(turn(m.h, bearing(m.p, p))) < 40 ? d : null; }
  let run = 0; for (let i = 1; i < pts.length && run < AHEAD; i++) { const L = dist(pts[i - 1], pts[i]), [d, t] = segD(p, pts[i - 1], pts[i]); if (d < 25) return run + L * t; run += L; } return null;
}
const inGoal = m => goal && dist(m.p, goal.p) < ARRIVE;
function judge(m, e) {
  const yes = (lv, text) => ({ lv, text }), no = why => ({ why }), d = e.p ? dist(m.p, e.p) : 0, where = e.p ? `${side(m, e.p)}${fmtD(d)}` : '';
  if (m === me && lost()) return e.k === 'goal' ? yes(1, `目標変更。${e.text}`) : e.k === 'help' ? yes(1, `${e.name}が助けを求めています。地図で場所を見てください`) : e.k === 'msg' && e.to === 'me' ? yes(1, `${e.name}から。${e.text}`) : e.k === 'msg' && e.to === 'all' ? yes(2, `${e.name}からみんなへ。${e.text}`) : no('あなたの位置が分からない');
  if (e.k === 'goal') return yes(1, `目標変更。${e.text}。${side(m, e.p)}へ${fmtD(d)}`);
  if (e.k === 'enemy') { if (d < NEAR) return yes(1, `${where}、敵${e.n || ''}${e.n ? '人' : 'です'}`); const a = ahead(m, e.p); return a != null ? yes(1, `この先${fmtD(a)}、敵${e.n || ''}${e.n ? '人' : 'です'}`) : no(`${fmtD(d)}離れていて、進む先でもない`); }
  if (e.k === 'alert') { const a = ahead(m, e.p); return a != null ? yes(1, `この先${fmtD(a)}、${e.text || '注意'}`) : no('進む先にない'); }
  if (e.k === 'msg') return e.to === m.id ? yes(1, `${e.name}から。${e.text}`) : e.to === 'all' ? yes(2, `${e.name}からみんなへ。${e.text}`) : no('ほかの人あて');
  if (e.k === 'help') return yes(1, `${e.name}が助けを求めています。${where}`);
  if (e.k === 'arrive') return inGoal(m) ? yes(2, `${e.name}が到着。残り${[me, ...mates.values()].filter(x => !inGoal(x)).length}人`) : no('移動中なので急がない');
  if (e.k === 'stop') { const s = person(e.from), n = [me, ...mates.values()].filter(x => x !== s).sort((a, b) => dist(a.p, e.p) - dist(b.p, e.p))[0]; return n === m ? yes(1, `${e.name}が止まっています。${where}`) : no('もっと近い人がいる'); }
  return no('');
}
const LABEL = { goal: e => `目標変更「${e.text}」`, enemy: e => `「敵${e.n ? e.n + '人' : ''}」`, alert: e => `「${e.text || '注意'}」`, msg: e => `「${e.to === 'all' ? 'みんな' : person(e.to)?.name || ''}、${e.text}」`, help: () => '「助けて」', arrive: () => '到着', stop: () => '動きが止まった' };
const describe = e => `${e.name}：${LABEL[e.k](e)}`;
function emit(e) { ev.push({ id: uid(), t: now(), res: {}, ...e }); while (ev.length > 60) ev.shift(); aideDirty = true; }
const alive = e => e.obj ? objs.has(e.obj) : now() - e.t < (TTL[e.k] || 30000);
function aideTick() {
  const all = net ? [me] : [me, ...mates.values()];   // 本番では自分の分だけ。デモでは全員分を計算して聞き比べる
  for (const m of all) for (const e of ev) {
    if (e.from === m.id || !alive(e)) continue; const a = aid(m.id); if (a.said.has(e.id)) continue;
    const r = judge(m, e); if (!e.res[m.id]) { tally.all++; e.res[m.id] = {}; aideDirty = true; }
    if (r.text && (r.lv === 1 || now() - a.last > GAP)) { a.said.add(e.id); a.held.delete(e.id); a.last = now(); e.res[m.id] = { text: r.text }; tally.said++; aideDirty = true; if (m.id === ear) speak(r.text, r.lv === 1); }
    else { const why = r.text ? '前の話から1分たっていない' : r.why; if (e.res[m.id].why !== why) { e.res[m.id] = { why }; a.held.set(e.id, e); aideDirty = true; } }
  }
  if (aideDirty) { aideDirty = false; const n = aid(ear).held.size; $('aideN').textContent = n ? `黙った ${n}件` : ''; $('aideWho').textContent = ear === 'me' ? 'ポポ' : `${person(ear)?.name || ''}のポポ`; if (openWith === 'aide') sheetAide(true); }
}
function speak(text, now1) {
  $('aideText').textContent = text; $('aide').classList.remove('new'); void $('aide').offsetWidth; $('aide').classList.add('new'); navigator.vibrate?.(now1 ? [80, 60, 80] : 60);
  if (!voice || !window.speechSynthesis) return; if (hearing) { later.push(text); return; }   // 聞いている間は話さない
  if (now1) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text.replace(/([\d.]+)km/g, '$1キロ').replace(/(\d+)m/g, '$1メートル')); u.lang = 'ja-JP'; u.rate = 1.15; speechSynthesis.speak(u);
}
function setEar(id) { ear = id; speechSynthesis?.cancel?.(); $('aideText').textContent = `${id === 'me' ? 'あなた' : person(id).name}のポポに切り替えました`; aideDirty = true; if (id !== 'me') { follow = false; map.easeTo({ center: person(id).p, duration: 500 }); } else follow = true; }
function askRest() { const a = aid(ear), L = [...a.held.values()].slice(-6); a.held.clear(); aideDirty = true; speak(L.length ? L.map(describe).join('。') : 'ほかにはありません', true); }
function sheetAide(keep) {
  const s = $('sheet'), top = s.scrollTop, last = [...ev].reverse().find(e => Object.keys(e.res).length), box = el('div', { id: 'cmp' });
  if (last) { box.append(el('p', { textContent: `いちばん新しい出来事　${describe(last)}` })); for (const m of net ? [me] : [me, ...mates.values()]) { const r = m.id === last.from ? { self: 1 } : last.res[m.id] || {}; const b = btn('', () => setEar(m.id)); b.className = 'row' + (m.id === ear ? ' on' : ''); b.style.setProperty('--c', shown(m.color)); b.append(el('b', { textContent: m.name }), el('span', { textContent: r.self ? '本人が伝えた' : r.text || `黙った（${r.why || '判断中'}）`, className: r.text ? 'said' : '' })); box.append(b); } }
  const cut = tally.all ? Math.round(100 * (1 - tally.said / tally.all)) : 0;
  sheet(`${ear === 'me' ? 'あなた' : person(ear)?.name || ''}のポポ`, tally.all ? `全員に流すと${tally.all}回のところ、話したのは${tally.said}回（${cut}%減）` : '出来事を待っています。',
    grid(btn(voice ? '声を止める' : '声を出す', () => { voice = !voice; keep({ voice }); if (voice) speak('声で伝えます', true); else speechSynthesis?.cancel?.(); sheetAide(true); }, voice ? '' : 'main'), btn('ほかに何かあった？', askRest)), box, net ? null : el('p', { className: 'gap', textContent: '名前を押すと、その人のポポの声に切り替わります。' }));
  openWith = 'aide'; if (keep) s.scrollTop = top;
}
// ───────── ポポに話す（聞き取った文を、敵・注意・助け・集合・名指しの伝言・質問に分ける。AIは使っていない）
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, hearing = false, turnNo = 0, heardLog = []; const later = [];
const ALIAS = { ハル: '春|晴|遥', ミオ: '澪|美緒|美央|未央', ケン: '健|剣|賢', ユイ: '唯|結衣|優衣|由衣' };   // 音声認識は名前を漢字で返すことがある
const kata = t => t.replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 96));
const kanNum = t => { let sum = 0, d = 0; for (const c of t) { const i = '〇一二三四五六七八九'.indexOf(c); if (i >= 0) d = d * 10 + i; else { sum += (d || 1) * (c === '百' ? 100 : 10); d = 0; } } return sum + d; };
const tidy = t => t.normalize('NFKC').replace(/[\s。！!]/g, '').replace(/,/g, '、').replace(/ひとり/g, '1人').replace(/ふたり/g, '2人').replace(/さんにん/g, '3人').replace(/メートル|メーター|ｍ/g, 'm').replace(/[〇一二三四五六七八九十百]+(?=人|名|m)/g, kanNum).replace(/(\d)名/g, '$1人');
const WAY = [['右斜め前', 45], ['左斜め前', -45], ['右斜め後ろ', 135], ['左斜め後ろ', -135], ['右後ろ', 135], ['左後ろ', -135], ['右前', 45], ['左前', -45], ['後ろ', 180], ['うしろ', 180], ['正面', 0], ['この先', 0], ['右', 90], ['左', -90], ['前', 0]];
const spotRe = new RegExp(`(北東|北西|南東|南西|北|南|東|西)(側|の方|方向)|${WAY.map(w => w[0]).join('|')}|\\d+m|ここ|足元|この場所`, 'g');

function whoIn(t) {   // 文の頭の呼びかけ、または「ミオに…と伝えて」から相手を探す
  const K = kata(t);
  for (const m of mates.values()) for (const n of [m.name, ...(ALIAS[m.name]?.split('|') || [])]) {
    const k = kata(n), tail = '(さん|サン|くん|クン|君|ちゃん|チャン)?';
    const a = K.match(new RegExp(`^${esc(k)}${tail}(へ|ヘ|ニ|ハ|、|ッテ)*`)); if (a) return { m, rest: t.slice(a[0].length) };
    const b = K.match(new RegExp(`${esc(k)}${tail}(ハ|ノ|、)`)); if (b) return { m, rest: t };
  }
  return null;
}
const esc = t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const strip = t => t.replace(/(って|と|を)?(伝えて|言って|言っといて|送って|知らせて)(ください|くれ|ね|おいて)?$/, '').replace(/^[、にはがをで]+|[、]+$/g, '');
function spot(t, ahead0) {   // 「右前30m」を、自分の向きから見た場所に直す
  const c = t.match(/(北東|北西|南東|南西|北|南|東|西)(側|の方|方向)/), w = WAY.find(w => t.includes(w[0])), d = t.match(/(\d+)m/);
  if (!c && !w && !d) return ahead0 ? { p: move(me.p, me.h, ahead0), at: `前方およそ${ahead0}m` } : { p: me.p.slice(), at: '自分の足元' };
  const m = Math.min(500, d ? +d[1] : 30), h = c ? DIR.indexOf(c[1]) * 45 : me.h + (w ? w[1] : 0);
  return { p: move(me.p, h, m), at: `${c ? c[1] + 'へ' : w ? w[0] : '前方'}${m}m` };
}
function placeNamed(word) {   // 地図に書かれている名前から場所を探す（読み込み済みの範囲だけ）。同じ名前、末尾が同じ、一部が同じ、の順に選ぶ
  let b = null, rank = 9, bd = 1e9; if (!word) return null;
  for (const f of map.querySourceFeatures('v', { sourceLayer: 'Anno' })) {
    const n = String(f.properties.vt_text || '').replace(/\s/g, ''); if (n.length < 2 || f.geometry.type !== 'Point') continue;
    const k = n === word ? 0 : n.endsWith(word) ? 1 : word.length > 1 && word.includes(n) ? 2 : word.length > 1 && n.includes(word) ? 3 : 9, d = dist(me.p, f.geometry.coordinates);
    if (k < rank || (k === rank && k < 9 && d < bd)) { rank = k; bd = d; b = { name: n, p: f.geometry.coordinates.slice() }; }
  }
  return b;
}
const whereIs = m => lost() ? `${m.name}は地図に出ています` : `${m.name}は${side(me, m.p)}、${apart(m.p)}`;
function parse(raw) {
  const t = tidy(raw), w = whoIn(t), all = [...mates.values()].sort((a, b) => dist(me.p, a.p) - dist(me.p, b.p));
  // 質問：その場でポポが答える
  if (/(ほか|他|なに|何)(に|か)?.*(あった|ある)[?？かの]*$/.test(t) && !w) return { score: 5, ask: askRest };
  if (/どこ|どの辺|どのへん/.test(t) && w) return { score: 6, answer: whereIs(w.m) };
  if (/(目標|旗|集合場所|目的地).*(どこ|どっち|あと|何分|どのくらい)|^あと(何分|どのくらい|何m)/.test(t)) return { score: 6, answer: goal ? `${goal.text}。${side(me, goal.p)}へ${myRoute ? `${fmtD(myRoute.d)}、${walk(myRoute.d)}` : fmtD(dist(me.p, goal.p))}` : '目標はまだありません' };
  if (/(みんな|全員|仲間).*(どこ|どの辺|どのへん)|(誰|だれ).*(近|ちか)|一番近い/.test(t)) return { score: 6, answer: all.length ? all.slice(0, /近|ちか/.test(t) ? 1 : 3).map(whereIs).join('。') : '仲間はまだいません' };
  // 名指しの伝言は、内容に「注意」などが入っていても、その人だけに届ける
  if (w && strip(w.rest)) return { score: 5, to: w.m, text: strip(w.rest) };
  if (/助けて|たすけて|動けない|怪我|けが|ケガ|救助|SOS/i.test(t)) return { score: 4, title: '助けを求める', sub: '自分の場所と一緒に、全員へ', go: () => addObj(newObj('help', me.p.slice(), { text: strip(t) }), true) };
  const g = t.match(/^(.*?)(に|へ|で)?(集合|集まって|集まろう|合流)/) || t.match(/^目標(?:は|を|、)*(.+?)(に|へ|です)?(して|する|変更)?$/);
  if (g) {
    const word = strip(g[1]).replace(/^(みんな|全員)(は|、)*/, ''), here = !word || /^(ここ|この場所|こっち|自分のところ)$/.test(word), at = here ? { p: me.p.slice() } : placeNamed(word);
    if (at) return { score: 4, title: `目標：${here ? 'ここ' : at.name}に集合`, sub: `${here ? '自分の足元' : `${side(me, at.p)}へ${fmtD(dist(me.p, at.p))}`}。全員の目標が変わります`, go: () => setGoal({ p: at.p, text: `${here ? 'ここ' : at.name}に集合` }, true) };
    if (/集合|集ま|合流|して|する|変更/.test(t)) return { score: 2, to: null, text: strip(t), note: `「${word}」が近くの地図に見つからないので、伝言として送ります。` };
  }
  if (/敵/.test(t) && !/いない|いなく|いません|逃げ|消え/.test(t)) { const n = +(t.match(/(\d+)人/)?.[1] || 0), s = spot(t, 30); return { score: 4, title: `敵${n ? n + '人' : ''}`, sub: `${s.at}。近い人と、そこへ向かう人に伝えます`, go: () => addObj(newObj('enemy', s.p, { n }), true) }; }
  if (/注意|危な|あぶな|危険|気をつけ|段差|ぬかる|滑|すべ|通れない|通行止|行き止ま|足場|落とし穴|ハチ|蜂/.test(t)) { const s = spot(t, 0), x = strip(t.replace(spotRe, '').replace(/^(の|に|が|は|、|先)+/, '')) || '注意'; return { score: 4, title: `注意：${x}`, sub: `${s.at}。そこを通る人に伝えます`, go: () => addObj(newObj('alert', s.p, { text: x }), true) }; }
  return { score: 1, to: null, text: strip(t.replace(/^(みんな|全員)(に|へ|、)*/, '')) };
}
const understand = alts => alts.filter(Boolean).map(parse).reduce((a, b) => b.score > a.score ? b : a);   // 聞き取りの候補のうち、意味が取れたものを選ぶ

const flush = () => { while (later.length) speak(later.shift(), false); };
const nap = ms => new Promise(f => setTimeout(f, ms));
function stopRec() { turnNo++; hearing = false; const r = rec; rec = null; if (r) { for (const k of EVS) r['on' + k] = null; try { r.abort(); } catch { } } flush(); }
const EVS = ['start', 'audiostart', 'soundstart', 'speechstart', 'speechend', 'soundend', 'audioend', 'nomatch', 'result', 'error', 'end'];

// 1回ぶんの聞き取り。始まらない、返事がない、のどちらも時間で見切る（端末によっては何の合図も返らないため）
function hearOnce(show, plain, mark) {
  return new Promise(done => {
    const r = rec = new SR(); let text = '', alts = null, bad = '', over = false, timer;
    const end = why => { if (over) return; over = true; clearTimeout(timer); for (const k of EVS) r['on' + k] = null; try { r.abort(); } catch { } if (rec === r) rec = null; done({ alts: alts || (text ? [text] : null), bad: why }); };
    const wait = (ms, why) => { clearTimeout(timer); timer = setTimeout(() => { mark(`時間切れ:${why}`); end(why); }, ms); };
    r.lang = 'ja-JP'; r.interimResults = !plain; r.maxAlternatives = plain ? 1 : 5;
    for (const k of EVS) r['on' + k] = e => {
      mark(k + (e.error ? `:${e.error}` : ''));
      if (k === 'start' || k === 'audiostart') { show('どうぞ、話してください', true); wait(7000, 'silent'); }
      if (k === 'soundstart' || k === 'speechstart') { if (!text) show('声が入っています', true); wait(7000, 'noanswer'); }
      if (k === 'result') { const x = e.results[e.results.length - 1]; text = [...e.results].map(y => y[0].transcript).join(''); show(text, true); if (x.isFinal) { alts = e.results.length > 1 ? [text] : [...x].map(a => a.transcript); end(''); } else wait(2500, ''); }
      if (k === 'error') bad = e.error;
      if (k === 'end') end(bad || 'noanswer');
    };
    wait(5000, 'nostart');
    try { r.start(); } catch (e) { mark(`例外:${e.name}`); end('nostart'); }
  });
}
// マイクに音が入っているかを2秒だけ測る。認識側とマイク側のどちらが原因かを切り分ける
async function micLevel() {
  let st; try { st = await mic(); } catch (e) { return -1; }
  const c = new AudioContext(), a = c.createAnalyser(), d = new Float32Array(a.fftSize); let p = 0;
  await c.resume?.(); c.createMediaStreamSource(st).connect(a);
  for (let i = 0; i < 20; i++) { await nap(100); a.getFloatTimeDomainData(d); for (const v of d) p = Math.max(p, Math.abs(v)); }
  st.getTracks().forEach(t => t.stop()); c.close(); return p;
}
async function listen(out, input) {
  stopRec(); const no = ++turnNo, gone = () => no !== turnNo, t0 = now(); heardLog = [];
  const mark = x => heardLog.push(`${((now() - t0) / 1000).toFixed(1)} ${x}`), show = (t, on) => { if (!gone()) { out.textContent = t; out.classList.toggle('on', !!on); } };
  hearing = true; $('logs').hidden = true;
  const ps = await navigator.permissions?.query({ name: 'microphone' }).then(x => x.state, () => '不明'); mark(`マイク許可:${ps}`);
  if (ps !== 'granted') {                          // 先に許可をもらう。音声認識だけだと、許可の画面が出ない端末がある
    show('マイクの許可を確かめています');
    try { (await mic()).getTracks().forEach(t => t.stop()); mark('マイク取得'); await nap(300); }
    catch (e) { mark(`マイク取得失敗:${e.name}`); if (gone()) return; return giveUp(out, input, 'not-allowed'); }
  }
  if (window.speechSynthesis && (speechSynthesis.speaking || speechSynthesis.pending)) { speechSynthesis.cancel(); mark('声を止めた'); await nap(300); }
  if (gone()) return;
  show('準備しています'); let a = await hearOnce(show, false, mark);
  if (gone()) return;
  if (!a.alts && /nostart|noanswer|silent|aborted/.test(a.bad)) { mark('設定を変えて再試行'); show('つなぎ直しています'); await nap(400); if (gone()) return; a = await hearOnce(show, true, mark); if (gone()) return; }
  if (a.alts) { hearing = false; mark(`聞き取り:${a.alts.join('／')}`); flush(); return plan(understand(a.alts)); }
  let why = a.bad;
  if (!/not-allowed|service|network|language|no-speech/.test(why)) { show('マイクに声が入るか確かめます。何か話してください', true); const p = await micLevel(); mark(`マイク音量:${p.toFixed(3)}`); if (gone()) return; why = p < 0 ? 'not-allowed' : p < .015 ? 'mute' : 'engine'; }
  giveUp(out, input, why);
}
const WHY = {
  'not-allowed': 'マイクが許可されていません。アドレス欄の左の印を押し、マイクを許可してください。',
  mute: 'マイクに音が入っていません。通話や録音など、ほかのアプリがマイクを使っていないか確かめてください。',
  network: '音声認識につながりません。電波を確かめてください。',
  'no-speech': '声が聞こえませんでした。「もう一度話す」を押してください。',
  'service-not-allowed': 'このブラウザでは音声認識が使えない設定です。',
  engine: 'マイクに声は入っていますが、ブラウザの音声認識が答えません。',
};
function giveUp(out, input, why) {
  hearing = false; flush(); out.classList.remove('on'); out.textContent = WHY[why] || WHY.engine;
  $('logs').hidden = false; if (why === 'engine' || /service/.test(why)) { keep({ kb: true }); $('byKey').className = 'main'; $('byEar').className = ''; }
}
const logText = () => ['ツタエテ v0.5.1 聞き取りの記録', navigator.userAgent, `音声認識:${window.SpeechRecognition ? '標準' : ''}${window.webkitSpeechRecognition ? ' webkit' : ''}${matchMedia('(display-mode: standalone)').matches ? ' ホーム画面から' : ''}`, ...heardLog].join('\n');
function sheetTalk() {
  const who = [...mates.values()][0]?.name || 'ハル', out = el('div', { className: 'hear' }), f = form('ここに入力', '伝える', t => t && plan(understand([t]))), input = f.querySelector('input');
  const kb = btn('キーボードのマイクで話す', () => { stopRec(); out.classList.remove('on'); out.textContent = 'キーボードのマイクの印を押して話し、「伝える」を押してください'; input.focus(); }, memo.kb || !SR ? 'main' : ''); kb.id = 'byKey';
  const ear2 = SR && btn('もう一度話す', () => { keep({ kb: false }); listen(out, input); }, memo.kb ? '' : 'main'); if (ear2) ear2.id = 'byEar';
  sheet('ポポに話す', '', out, el('p', { textContent: `例：「敵2人、右前30メートル」「${who}、少し待って」「ここ、段差あり」「${who}はどこ？」` }), f,
    grid(...[ear2, kb].filter(Boolean)),
    el('button', { id: 'logs', hidden: true, textContent: '聞き取りの記録をコピー', onclick: async () => { try { await navigator.clipboard.writeText(logText()); toast('コピーしました。そのまま相談に貼れます'); } catch { input.value = ''; const t = el('textarea', { value: logText(), readOnly: true }); $('logs').replaceWith(t); t.select(); } } }),
    el('p', { className: 'gap', textContent: '声は、ブラウザやキーボードの音声認識の会社（多くはGoogle）に送られて文字になります。' }));
  openWith = 'talk'; $('sheet').onclose = stopRec;
  if (!SR || memo.kb) kb.onclick(); else listen(out, input);      // 前に音声認識が使えなかった端末では、最初からキーボードで聞く
}
// 伝える前に3秒だけ見せる。手がふさがっていても、待てばそのまま届く
function plan(r) {
  if (r.answer || r.ask) { closeSheet(); return r.ask ? r.ask() : speak(r.answer, true); }
  if (!r.go && !r.text) return sheetTalk();
  if (!r.go && !mates.size) { closeSheet(); return speak('伝える相手がまだいません', true); }
  let done = false; const go = () => { if (done) return; done = true; closeSheet(); if (r.go) r.go(); else { sendMsg(r.text, r.to || undefined); toast(`${r.to ? r.to.name : 'みんな'}に伝えました`); } };
  const who = r.go ? null : el('div', { className: 'seg wrap' }, ...[null, ...mates.values()].map(m => { const b = btn(m ? m.name : 'みんな', () => plan({ ...r, to: m, note: '' })); b.ariaPressed = (m || null) === (r.to || null); return b; }));
  sheet(r.go ? r.title : `「${r.text}」`, r.go ? r.sub : `${r.to ? `${r.to.name}だけ` : 'みんな'}に伝えます。${r.note || ''}`, el('div', { className: 'wait' }), who, grid(btn('やめる', closeSheet), btn('すぐ伝える', go, 'main')));
  const timer = setTimeout(go, 3000); $('sheet').onclose = () => clearTimeout(timer);
}

// 到着と、動きが止まったことを出来事にする
function watch1(m) {
  const g = !!inGoal(m), t = now(); if (g && !m.wasIn && m.seen) emit({ k: 'arrive', p: m.p.slice(), from: m.id, name: m.name }); m.wasIn = g; m.seen = true;
  if (!m.anchor || dist(m.anchor, m.p) > 6) { m.anchor = m.p.slice(); m.still = t; m.told = false; }
  if (!g && !m.told && t - m.still > (m.demo ? 15000 : 600000) && m !== me) { m.told = true; emit({ k: 'stop', p: m.p.slice(), from: m.id, name: m.name }); }
}

// ───────── デモ：見えない敵と、出来事の種
const foes = [];
function stepFoe(f, dt) { if (!f.path?.length) { const c = G?.filter(n => dist(n.p, me.p) < 320); if (!c?.length) return; f.path = route(f.p, c[Math.floor(Math.random() * c.length)].p).pts.slice(1); } let left = pace() * .7 * dt; while (left > 0 && f.path.length) { const d = dist(f.p, f.path[0]); if (d <= left) { f.p = f.path.shift().slice(); left -= d; } else { f.p = move(f.p, bearing(f.p, f.path[0]), left); left = 0; } } }
const TIPS = ['ぬかるみ', '足場が悪い', '通り抜けできない', '段差あり'], CALLS = ['右から回って', '少し待って', '後ろを見て', 'こっちに来て'];
let nextTip = 0;
function demoTick() {
  if (net || !mates.size) return; const t = now(), M = [...mates.values()], pick = a => a[Math.floor(Math.random() * a.length)];
  for (const f of foes) if (t > f.hide) { const m = M.find(m => dist(m.p, f.p) < 70); if (m) { f.hide = t + 45000; say(m, `敵${f.n}人！`); addObj({ ...newObj('enemy', f.p.slice(), { n: f.n }), by: m.id, name: m.name, color: m.color, demo: true }); } }
  if (t > nextTip) {
    nextTip = t + 9000 + Math.random() * 6000; const m = pick(M), k = Math.random();
    if (k < .45) { const x = pick(TIPS), o = pick([me, ...M.filter(y => y !== m)]), r = o === me ? myRoute?.pts : o.path, p = r?.length > 2 && Math.random() < .6 ? r[Math.min(r.length - 1, 2)].slice() : m.p.slice(); say(m, x); addObj({ ...newObj('alert', p, { text: x }), by: m.id, name: m.name, color: m.color, demo: true }); for (const q of [...objs.values()].filter(q => q.demo && q.k === 'alert').slice(0, -4)) delObj(q.id); }
    else if (k < .75) { const to = pick([me, ...M.filter(y => y !== m)]), x = pick(CALLS); say(m, `${to.name}、${x}`); emit({ k: 'msg', p: m.p.slice(), text: x, to: to.id, from: m.id, name: m.name }); }
    else if (k > .9 && !inGoal(m)) m.pause = t + 24000;
  }
  if (goal?.demo && M.filter(inGoal).length === M.length) { goal.done ??= t; if (t - goal.done > 9000) { const g = farNode(goal.p); if (g) setGoal({ p: g, text: '次の旗', demo: true }); } }
}
const farNode = c => { const L = (G || []).filter(n => { const d = dist(n.p, c); return d > 230 && d < 380; }); return L.length ? L[Math.floor(Math.random() * L.length)].p.slice() : null; };
const pace = () => me.gps ? 1.3 : DEMO_SPEED;   // 1人で実際に歩くときは、仮想の仲間も人の速さにする

// ───────── デモ隊員
function clearDemo() { for (const m of [...mates.values()]) if (m.demo) dropMate(m.id); for (const o of [...objs.values()]) if (o.demo) delObj(o.id); if (goal?.demo) setGoal(null); foes.length = ev.length = 0; AID.clear(); tally.all = tally.said = 0; ear = 'me'; }
function startDemo(at) {
  const near = p => G ? nearest(p).p.slice() : p, START = at || window.START0; clearDemo();
  if (!at) me.p = near(START);
  [['ハル', -160, 60], ['ミオ', 150, -150], ['ケン', 330, 190], ['ユイ', 60, -260]].forEach(([name, x, y], i) => putMate('demo' + i, { name, color: COLORS[i + 1], p: near([START[0] + x / kx(START[1]), START[1] + y / KY]), h: 0, demo: true, i, batt: [82, 47, 91, 23][i] }));
  for (const [x, y, n] of [[230, 40, 2], [120, 210, 1]]) foes.push({ p: near([START[0] + x / kx(START[1]), START[1] + y / KY]), n, hide: now() + 7000 });
  setGoal(at ? { p: farNode(at) || near(at), text: '最初の旗', demo: true, quiet: true } : { ...DEMO_GOAL, demo: true, quiet: true }); drawSquad(); nextTip = now() + 5000;
}
function stepDemo(m, dt) {
  if (m.pause > now()) return m.t = now();
  if (!m.path?.length) {
    if (goal && dist(m.p, goal.p) < 12 + m.i * 4) return m.t = now();
    let to = goal?.p; if (!to) { if (!G) return; const c = G.filter(n => dist(n.p, me.p) < 350); to = c[Math.floor(Math.random() * c.length)]?.p || me.p; }
    m.path = route(m.p, to).pts.slice(1);
  }
  let left = pace() * (.85 + .1 * m.i) * dt; if (goal && dist(m.p, goal.p) < 12 + m.i * 4) return m.path = null;
  while (left > 0 && m.path.length) { const q = m.path[0], d = dist(m.p, q); if (d > .5) m.hTo = bearing(m.p, q); if (d <= left) { m.p = q.slice(); m.path.shift(); left -= d; } else { m.p = move(m.p, bearing(m.p, q), left); left = 0; } }
  if (m.hTo != null) m.h = (m.h + turn(m.h, m.hTo) * Math.min(1, dt * 6) + 360) % 360; m.to = m.p; m.t = now();
}

// ───────── 毎フレーム
const keys = {}; let last = 0, bear = 90, gesture = 0, graphAt = null;
addEventListener('keydown', e => { if (/INPUT/.test(e.target.tagName)) return; if (e.key === 'Escape') drawing ? endDraw() : closeSheet(); keys[e.code] = 1; if (/Arrow/.test(e.code)) e.preventDefault(); });
addEventListener('keyup', e => delete keys[e.code]); addEventListener('blur', () => { for (const k in keys) delete keys[k]; });
for (const t of ['wheel', 'touchmove']) $('map').addEventListener(t, () => gesture = performance.now(), { passive: true });
map.on('dragstart', () => follow = false);

function frame(ts) {
  requestAnimationFrame(frame); const dt = Math.min(.1, (ts - last) / 1000 || 0); last = ts;
  if (!me.gps) {
    const f = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0), r = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
    if (r) me.h = (me.h + r * 110 * dt + 360) % 360; if (f) me.p = move(me.p, me.h, f * DEMO_SPEED * dt); if (f || r) follow = me.moved = true;
  } else if (me.to) me.p = me.p.map((v, i) => v + (me.to[i] - v) * Math.min(1, dt * 3));
  for (const m of mates.values()) if (m.demo) stepDemo(m, dt); else if (m.to) { const q = m.fix ? guess(m.fix, now()) : m.to; m.p = dist(m.p, q) > 200 ? q.slice() : m.p.map((v, i) => v + (q[i] - v) * Math.min(1, dt * 2)); }

  for (const f of foes) stepFoe(f, dt);

  const want = headUp ? me.h : 0; bear = (bear + turn(bear, want) * Math.min(1, dt * 5) + 360) % 360;
  if (performance.now() - gesture > 350 && !map.isZooming()) {
    const c = map.getCenter(), pad = headUp ? innerHeight * .22 : 0;
    if (follow) { if (dist([c.lng, c.lat], me.p) > .05 || Math.abs(turn(map.getBearing(), bear)) > .05 || map.getPadding().top !== pad) map.jumpTo({ center: me.p, bearing: bear, padding: { top: pad, bottom: 0, left: 0, right: 0 } }); }
    else if (!map.isMoving()) bear = (map.getBearing() + 360) % 360;
  }
  const b = map.getBearing();
  for (const m of [me, ...mates.values()]) { if (!m.mk) continue; m.mk.setLngLat(m.p); m.el.firstChild.style.transform = `rotate(${m.h - b}deg)`; m.el.classList.toggle('old', m !== me && now() - m.t > 30000); }
  $('bHome').hidden = follow; drawEdges(); drawCompass(b);
}
// 端の矢印が、上の目標・下の帯・右のボタンに隠れないように、空いている範囲を測る
const box = { top: 120, bottom: innerHeight - 200, tools: 320 };
const measure = () => { box.top = $('goal').getBoundingClientRect().bottom + 4; box.bottom = $('aide').getBoundingClientRect().top; box.tools = $('tools').getBoundingClientRect().bottom + 20; document.documentElement.style.setProperty('--foot', `${innerHeight - box.bottom + 8}px`); };
function drawEdges() {
  const W = innerWidth, T = box.top + 22, B = box.bottom - 40, L = 26, R = W - 84, cx = (L + R) / 2, cy = (T + B) / 2;
  for (const m of mates.values()) {
    const s = map.project(m.p), out = s.x < 0 || s.x > W - (s.y < box.tools ? 66 : 0) || s.y < box.top || s.y > box.bottom - 8; m.edge.hidden = !out; if (!out) continue;
    const dx = s.x - cx, dy = s.y - cy, k = Math.min((dx > 0 ? R - cx : cx - L) / Math.abs(dx || 1), (dy > 0 ? B - cy : cy - T) / Math.abs(dy || 1)), x = cx + dx * k, y = cy + dy * k, a = Math.atan2(dx, -dy) * 180 / Math.PI;
    m.edge.style.transform = `translate(${x}px,${y}px)`; const [i, t] = m.edge.children;
    if (m.edge._c !== m.color) { m.edge._c = m.color; i.innerHTML = `<svg width="22" height="22" viewBox="-11 -11 22 22" style="display:block"><path d="M0-9 8 6-8 6Z" fill="${m.color}" stroke="#04191b" stroke-width="1.5"/></svg>`; }
    i.style.transform = `translate(-50%,-50%) rotate(${a}deg)`; t.textContent = `${m.name} ${apart(m.p)}`; t.style.transform = `translate(${dx > 0 ? '-100%' : '0'},-50%) translate(${dx > 0 ? -14 : 14}px,0)`;
  }
}
const cv = $('compass'), cx2 = cv.getContext('2d');
function drawCompass(b) {
  const w = innerWidth, h = 54, d = devicePixelRatio || 1; if (cv.width !== Math.round(w * d)) { cv.width = Math.round(w * d); cv.height = h * d; }
  const g = cx2, day = theme === 'day', ink = day ? '#0f2b2a' : '#e6f4ee', span = Math.min(200, 90 + w / 9), X = a => w / 2 + turn(b, a) / span * w;
  g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h); g.textAlign = 'center'; g.strokeStyle = g.fillStyle = ink;
  for (let a = 0; a < 360; a += 15) { const x = X(a); if (x < -20 || x > w + 20) continue; const big = a % 45 === 0; g.globalAlpha = big ? 1 : .5; g.fillRect(x - .75, 30, 1.5, big ? 8 : 5); g.font = big ? '700 16px "BIZ UDPGothic","Noto Sans JP",sans-serif' : '11px sans-serif'; g.fillText(big ? DIR[a / 45] : a, x, 24); }
  g.globalAlpha = 1; g.beginPath(); g.moveTo(w / 2 - 5, 0); g.lineTo(w / 2 + 5, 0); g.lineTo(w / 2, 7); g.fill();
  const mark = (p, c, goalMark) => { const x = Math.max(9, Math.min(w - 9, X(bearing(me.p, p)))); g.fillStyle = c; g.strokeStyle = '#04191b'; g.lineWidth = 1.5; g.beginPath(); if (goalMark) { g.moveTo(x, 37); g.lineTo(x + 7, 44); g.lineTo(x, 51); g.lineTo(x - 7, 44); } else { g.moveTo(x, 38); g.lineTo(x + 6, 49); g.lineTo(x - 6, 49); } g.closePath(); g.fill(); g.stroke(); };
  for (const m of mates.values()) mark(m.p, m.color); if (goal && dist(me.p, goal.p) > 5) mark(goal.p, day ? '#b85c00' : '#ffd25e', true);
}

// ───────── 1秒ごと
function tickSlow() {
  for (const m of [me, ...mates.values()]) if (m.sm) m.sm.textContent = m === me ? (me.share ? (lost() ? '位置なし' : net ? '共有中' : '自分') : '非表示中') : goal && dist(m.p, goal.p) < ARRIVE ? '到着' : apart(m.p) || '共有中';
  const B = $('goal'); B.replaceChildren();
  if (goal) {
    const all = [me, ...mates.values()], inn = all.filter(m => dist(m.p, goal.p) < ARRIVE), mine = dist(me.p, goal.p) < ARRIVE;
    B.append(el('div', {}, el('b', { textContent: goal.text }), el('div', { className: 'n', textContent: (mine ? '到着しました' : myRoute ? `${myRoute.road ? '道のり' : '直線'}${fmtD(myRoute.d)}　${walk(myRoute.d)}` : '') + (all.length > 1 ? `　到着 ${inn.length}/${all.length}` : '') })),
      el('div', { className: 'dots' }, ...all.map(m => el('i', { className: inn.includes(m) ? 'in' : '', c: shown(m.color) }))));
  } else B.append(el('span', { textContent: '目標はまだありません。押すと決められます' }));
}
$('goal').onclick = sheetGoal;
setInterval(() => {
  if (goal && (!reroute.at || dist(reroute.at, me.p) > 8)) { reroute.at = me.p.slice(); reroute(); }
  for (const o of [...objs.values()]) if (o.exp) { if (now() > o.exp) delObj(o.id); else o.el.style.opacity = .35 + .65 * (o.exp - now()) / (o.life || 6e5); }
  for (const m of [...mates.values()]) if (!m.demo && now() - m.t > 180000) dropMate(m.id);
  if (team) { if (now() > team.end) finish('時間になったので解散しました。位置と記録を消しました'); else joinLabel(); }
  if (net) {                                     // 色が重なったら、片方が空いている色に変える
    const F = [...net.users].map(id => [id, net.prof.get(id)?.color]);
    if (F.some(([id, c]) => c === me.color && id < team.ident.userId)) { const c = COLORS.slice(1).find(c => !F.some(x => x[1] === c)); if (c) { me.color = c; drawWho(me); drawSquad(); } }
  }
  if (openWith?.p) $('sheet').querySelector('p').textContent = whoLine(openWith);
  tickSlow(); measure(); publish();
}, 1000);
addEventListener('resize', measure);
// 遠くへ移動したら、その場所の道路データで経路を作り直す
let respawn = false;
setInterval(() => { if (map.getZoom() < 15 || !follow || (graphAt && dist(graphAt, me.p) < 400) || !map.areTilesLoaded()) return; buildGraph(); if (!G) return; graphAt = me.p.slice(); if (respawn) { respawn = false; startDemo(me.p.slice()); speak('仲間が4人来ました。点線の先の旗へどうぞ', true); } reroute(); }, 1500);
setInterval(() => { for (const m of [me, ...mates.values()]) watch1(m); demoTick(); aideTick(); }, 500);

// ───────── ボタン
$('bRot').textContent = headUp ? '北を上' : '前を上';
$('bRot').onclick = () => { headUp = !headUp; keep({ headUp }); follow = true; $('bRot').textContent = headUp ? '北を上' : '前を上'; };
$('bIn').onclick = () => { gesture = performance.now(); map.easeTo({ zoom: map.getZoom() + .7, duration: 250 }); };
$('bOut').onclick = () => { gesture = performance.now(); map.easeTo({ zoom: map.getZoom() - .7, duration: 250 }); };
$('bDay').onclick = () => setTheme(theme === 'day' ? 'night' : 'day');
$('bHome').onclick = () => { follow = true; closeSheet(); };
$('bPut').onclick = () => sheetPut(me.p.slice());
$('aide').onclick = () => sheetAide();
$('bTalk').onclick = sheetTalk; $('bChat').onclick = () => sheetChat(); $('bJoin').onclick = sheetTeam; $('bDrawEnd').onclick = endDraw;

addEventListener('hashchange', () => { if (location.hash.startsWith('#j=') && !team) sheetAsk(); });
drawWho(me); drawSquad(); $('bDay').textContent = '昼の色'; requestAnimationFrame(frame); measure();
if (memo.theme === 'day') map.once('load', () => setTheme('day'));

// ───────── 最初の画面
function sheetHello() {
  sheet('ツタエテ', '仲間の位置と、必要なことだけが届く地図です。', el('div', { className: 'hello' },
    btn('今いる場所で試す', () => { closeSheet(); voice = true; keep({ voice }); speak('現在地を探しています', true); startGps(); }, 'main'), el('p', { textContent: '仮想の仲間4人が現れ、相棒の「ポポ」が声で伝えます。あなたの位置は誰にも送りません。' }),
    btn('グループを作る', sheetStart), el('p', { textContent: '本物の仲間とつながります。' }),
    btn('佐賀駅の見本を眺める', () => { closeSheet(); toast('仲間4人が旗へ向かっています（約3倍速）。「話す」を押すと、ポポに伝言を頼めます。'); })));
}
map.once('idle', () => { buildGraph(); graphAt = START; if (!me.gps && !team && !pending && !location.hash.startsWith('#j=')) startDemo(); });
location.hash.startsWith('#j=') ? sheetAsk() : sheetHello();
