// 一宮の天気の予報と観測を記録する（GitHub Actions で1日4回）
// GitHub の定時は何時間も遅れる（2026年12月の実績で3〜13時間）。だから「前日夕の予報」「当日朝の予報」は、動いた時刻の予報ではなく、
// 気象庁のモデルの計算の時刻でそろえて後から取り直す（runs/。2026-12-30〜）。遅れても抜けても、次に動いた時に同じ物が取れる
// 出す物（data/ の下、GitHub Pages からそのまま読める）
//   fc/YYYY-MM-DD_HH.json  動いた時刻の予報（Open-Meteo の気象庁モデル＋別モデルの降水確率・突風、気象庁の予報・週間予報）。後から取り直せない物はここだけ
//   runs/YYYY-MM-DD.json   その日に向けた「前日夕」と「当日朝」の計算（Open-Meteo の single-runs、気象庁MSM。一宮と愛西の2地点）
//   obs/YYYY-MM-DD.json    実際の天気（気象庁アメダス：雨＝一宮、気温・風・湿度＝愛西）を1時間ごとに
//   prev/YYYY-MM-DD.json   その日に向けた1〜7日前の予報（Open-Meteo の過去の予報、気象庁モデル）
//   yasumi.json            平日の休み（YASUMI_ICS があればそこから。無ければ手で置いた物をそのまま使う）
//   daily.json             日ごとの答え合わせ（kiroku-core.js で毎回ぜんぶ数え直す）。ページと週1の見直しはこれを読む
//   index.json             上の一覧
// 元の部品は手元の weather-src/record.mjs。ここ（tools/record.mjs）は build-public.mjs が写した物
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path'; import { fileURLToPath } from 'node:url';

const LAT = 35.303, LON = 136.799;
const LAT_A = 35.217, LON_A = 136.698; // 愛西の観測所。風は、比べる観測所と同じ場所の予報も取る（一宮駅の地点は風が弱く出るので、そのまま比べると外れに見えてしまう）
const SINCE = '2026-12-13'; // 答え合わせを始める日（この前の日の夕方から記録がある）
const LOOK = 40; // runs が抜けていたら、この日数までさかのぼって埋める
const DATA = 'data';
const ST_RAIN = '51011', ST_OTHER = '51031'; // アメダス：一宮（雨だけ）・愛西（気温・風・湿度・雨）
const OBS_DAYS = 9; // アメダスの10分値は10日ほどで消えるので、毎回さかのぼって埋める
for (const d of ['fc', 'obs', 'prev', 'runs']) mkdirSync(path.join(DATA, d), { recursive: true });

const pad = n => String(n).padStart(2, '0');
const jstNow = new Date(Date.now() + 9 * 3600e3); // getUTC* で日本時間として読む
const ymdU = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const addDays = (ds, n) => { const d = new Date(ds + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return ymdU(d); };
const today = ymdU(jstNow), hourNow = jstNow.getUTCHours();
const r1 = v => (v == null || Number.isNaN(v) ? null : Math.round(v * 10) / 10);
const write = (f, o) => writeFileSync(path.join(DATA, f), JSON.stringify(o));
const log = (...a) => console.log(...a);
const load = f => { try { return JSON.parse(readFileSync(path.join(DATA, f), 'utf8')); } catch { return null; } };

async function get(u, { json = true, tries = 3 } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(u, { headers: { 'user-agent': 'wx-record (github actions)' } });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`${r.status} ${u}`);
      return json ? await r.json() : await r.text();
    } catch (e) { last = e; await new Promise(ok => setTimeout(ok, 2000 * (i + 1))); }
  }
  throw last;
}

// ── 1) 予報のスナップショット
async function snapshot() {
  const base = `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&timezone=Asia%2FTokyo&forecast_days=8&wind_speed_unit=ms`;
  const MV = ['temperature_2m', 'relative_humidity_2m', 'precipitation', 'weather_code', 'wind_speed_10m', 'wind_direction_10m', 'shortwave_radiation', 'apparent_temperature', 'pressure_msl'];
  const PV = ['precipitation_probability', 'precipitation', 'wind_gusts_10m', 'shortwave_radiation'];
  const [m, p, jma] = await Promise.all([
    get(base + '&models=jma_seamless&daily=sunset&hourly=' + MV.join(',')),
    get(base + '&hourly=' + PV.join(',')).catch(e => { log('best_match failed', e.message); return null; }),
    get('https://www.jma.go.jp/bosai/forecast/data/forecast/230000.json').catch(e => { log('jma failed', e.message); return null; }),
  ]);
  const trim = (o, keys) => {
    const h = { time: o.hourly.time };
    for (const k of keys) h[k] = o.hourly[k].map(v => (k === 'weather_code' || k === 'precipitation_probability' || k === 'relative_humidity_2m' || k === 'wind_direction_10m' || k === 'shortwave_radiation') ? (v == null ? null : Math.round(v)) : r1(v));
    return h;
  };
  const snap = { at: `${today}T${pad(hourNow)}:${pad(jstNow.getUTCMinutes())}`, m: { hourly: trim(m, MV), daily: m.daily }, p: p ? { hourly: trim(p, PV) } : null, jma: null };
  if (jma) {
    try {
      const west = ts => ({ ...ts, areas: ts.areas.filter(a => a.area.name.includes('西部')) });
      snap.jma = [
        { reportDatetime: jma[0].reportDatetime, timeSeries: [west(jma[0].timeSeries[0]), west(jma[0].timeSeries[1])] },
        { reportDatetime: jma[1].reportDatetime, timeSeries: [{ ...jma[1].timeSeries[0], areas: [jma[1].timeSeries[0].areas[0]] }] },
      ];
    } catch (e) { log('jma shape changed', e.message); }
  }
  const name = `${today}_${pad(hourNow)}.json`;
  write('fc/' + name, snap);
  log('snapshot', name);
}

// ── 2) 実際の天気（アメダス）
async function amedasDay(st, ds) {
  const out = {};
  const ymd = ds.replace(/-/g, '');
  const blocks = [];
  for (let h = 0; h < 24; h += 3) if (ds < today || h <= hourNow) blocks.push(h);
  // その日の24時（＝次の日の0時）の値も要る
  // 一度にたくさん頼むと取りこぼすので、1つずつ（取れなければ少し待ってもう1回）
  for (const h of blocks) {
    const u = `https://www.jma.go.jp/bosai/amedas/data/point/${st}/${ymd}_${pad(h)}.json`;
    let r = await get(u).catch(() => null);
    if (!r) { await new Promise(ok => setTimeout(ok, 1500)); r = await get(u).catch(() => null); }
    if (r) Object.assign(out, r); else log('amedas missing', st, ymd, h);
  }
  return out;
}
async function observe(ds) {
  const [rain, oth, rainN, othN] = await Promise.all([amedasDay(ST_RAIN, ds), amedasDay(ST_OTHER, ds),
    ds < today ? get(`https://www.jma.go.jp/bosai/amedas/data/point/${ST_RAIN}/${addDays(ds, 1).replace(/-/g, '')}_00.json`).catch(() => null) : null,
    ds < today ? get(`https://www.jma.go.jp/bosai/amedas/data/point/${ST_OTHER}/${addDays(ds, 1).replace(/-/g, '')}_00.json`).catch(() => null) : null]);
  if (rainN) Object.assign(rain, rainN);
  if (othN) Object.assign(oth, othN);
  const key = (d, h, mi = 0) => `${d.replace(/-/g, '')}${pad(h)}${pad(mi)}00`;
  const val = (o, k, f) => (o[k] && o[k][f] ? o[k][f][0] : null);
  // 1時間ごと（Open-Meteo と同じ決まり：時刻Tの雨量はT−1時間〜Tの合計、気温・風はTの値）。時刻0時はその日の0時
  const H = { time: [], precipitation: [], precipitation_other: [], temperature_2m: [], relative_humidity_2m: [], wind_speed_10m: [], wind_speed_max: [], wind_direction_10m: [], wind_gusts_10m: [], apparent_temperature: [] };
  let prevGust = null;
  for (let h = 0; h < 24; h++) {
    const k = key(ds, h);
    let mm = val(rain, k, 'precipitation1h');
    if (mm == null) {
      const tens = [0, 1, 2, 3, 4, 5].map(i => { const t = new Date(Date.UTC(+ds.slice(0, 4), +ds.slice(5, 7) - 1, +ds.slice(8, 10), h, 0) - i * 600e3); const kk = `${ymdU(t)}${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}00`.replace(/-/g, ''); return val(rain, kk, 'precipitation10m'); });
      if (tens.every(v => v != null)) mm = r1(tens.reduce((a, b) => a + b, 0));
    }
    const ws = val(oth, k, 'wind'), dcode = val(oth, k, 'windDirection'), t = val(oth, k, 'temp'), rh = val(oth, k, 'humidity');
    // 10分ごとの風の最大（その1時間）
    let wmax = null;
    for (let i = 0; i < 6; i++) {
      const tt = new Date(Date.UTC(+ds.slice(0, 4), +ds.slice(5, 7) - 1, +ds.slice(8, 10), h, 0) - i * 600e3);
      const w = val(oth, `${ymdU(tt).replace(/-/g, '')}${pad(tt.getUTCHours())}${pad(tt.getUTCMinutes())}00`, 'wind');
      if (w != null) wmax = Math.max(wmax ?? 0, w);
    }
    // 突風：アメダスはその日の最大（0時から）だけを返す。1時間のうちに最大が更新された時だけ、その時間の突風として残す
    const g = val(oth, k, 'gust');
    let gust = null;
    if (g != null && h > 0 && prevGust != null && g > prevGust) gust = g;
    if (g != null) prevGust = g;
    H.time.push(`${ds}T${pad(h)}:00`);
    H.precipitation.push(mm);
    H.precipitation_other.push(val(oth, k, 'precipitation1h'));
    H.temperature_2m.push(t);
    H.relative_humidity_2m.push(rh);
    H.wind_speed_10m.push(ws);
    H.wind_speed_max.push(wmax);
    H.wind_direction_10m.push(dcode == null ? null : dcode === 0 ? 0 : dcode * 22.5);
    H.wind_gusts_10m.push(gust);
    H.apparent_temperature.push(t == null || rh == null || ws == null ? null : r1(t + 0.33 * (rh / 100 * 6.105 * Math.exp(17.27 * t / (237.7 + t))) - 0.70 * ws - 4.00));
  }
  const complete = ds < today && H.precipitation.every(v => v != null) && H.temperature_2m.every(v => v != null);
  return { date: ds, stations: { rain: '一宮', other: '愛西' }, complete, hourly: H };
}
async function observations() {
  for (let i = OBS_DAYS; i >= 0; i--) {
    const ds = addDays(today, -i), f = path.join(DATA, 'obs', ds + '.json');
    if (existsSync(f)) { try { if (JSON.parse(readFileSync(f, 'utf8')).complete) continue; } catch {} }
    const o = await observe(ds);
    if (o.hourly.temperature_2m.every(v => v == null) && o.hourly.precipitation.every(v => v == null)) { log('obs empty', ds); continue; }
    write('obs/' + ds + '.json', o);
    log('obs', ds, o.complete ? 'complete' : 'partial');
  }
}

// ── 3) 前日夕・当日朝の予報を、計算の時刻でそろえて取り直す（一宮と愛西）
//   e＝前日の夕方に見られる計算：前日12時の計算（15時半ごろ公開）。無い日は 前日9時 → 前日15時
//   m＝当日の朝に見られる計算　：当日0時の計算（3時半ごろ公開）。無い日は 前日21時 → 当日3時
async function runs() {
  const V = ['temperature_2m', 'relative_humidity_2m', 'precipitation', 'weather_code', 'wind_speed_10m', 'wind_direction_10m', 'shortwave_radiation', 'apparent_temperature', 'pressure_msl'];
  const WANT = { e: ['03', '00', '06'], m: ['15', '12', '18'] }; // 前の日の協定世界時（日本時間−9時間）
  const whole = ['relative_humidity_2m', 'weather_code', 'wind_direction_10m', 'shortwave_radiation'];
  // その回の計算が無い時は 400 が返る＝待たずに次へ。ほかの失敗は少し待って2回まで
  const one = async run => {
    const u = `https://single-runs-api.open-meteo.com/v1/forecast?latitude=${LAT},${LAT_A}&longitude=${LON},${LON_A}&timezone=Asia%2FTokyo&wind_speed_unit=ms&forecast_days=3&models=jma_msm&run=${run}&hourly=${V.join(',')}`;
    for (let i = 0; i < 3; i++) {
      try { const r = await fetch(u, { headers: { 'user-agent': 'wx-record (github actions)' } }); if (r.status === 400) return null; if (r.ok) return await r.json(); } catch {}
      await new Promise(ok => setTimeout(ok, 2000 * (i + 1)));
    }
    throw new Error('single-runs ' + run);
  };
  for (let i = LOOK; i >= 0; i--) {
    const ds = addDays(today, -i), p = addDays(ds, -1);
    if (ds < SINCE) continue;
    const o = load('runs/' + ds + '.json') || { date: ds };
    const late = i > 0 || hourNow >= 12; // ねらいの計算が無い日は、当日の昼を過ぎたら前後の計算で代える
    let n = 0;
    for (const k of ['e', 'm']) {
      if (o[k] !== undefined) continue;
      for (const z of late ? WANT[k] : WANT[k].slice(0, 1)) {
        const j = await one(`${p}T${z}:00`);
        if (!j) continue;
        const idx = j[0].hourly.time.map((t, x) => x).filter(x => j[0].hourly.time[x] >= p + 'T18:00' && j[0].hourly.time[x] <= addDays(ds, 1) + 'T02:00');
        const pick = L => { const H = { time: idx.map(x => L.hourly.time[x]) }; for (const v of V) H[v] = idx.map(x => (whole.includes(v) ? (L.hourly[v][x] == null ? null : Math.round(L.hourly[v][x])) : r1(L.hourly[v][x]))); return H; };
        const jst = new Date(Date.parse(`${p}T${z}:00:00Z`) + 9 * 3600e3);
        o[k] = { run: `${ymdU(jst)}T${pad(jst.getUTCHours())}:00`, i: pick(j[0]), a: pick(j[1]) };
        n++;
        break;
      }
      if (o[k] === undefined && i > 3) { o[k] = null; n++; } // 3日たっても無ければ、もう探さない
    }
    if (n) { write('runs/' + ds + '.json', o); log('runs', ds, 'e=' + (o.e ? o.e.run : '-'), 'm=' + (o.m ? o.m.run : '-')); }
  }
}

// ── 4) 1〜7日前の予報（Open-Meteo の過去の予報）
async function previousRuns() {
  const need = [];
  for (let i = OBS_DAYS; i >= 1; i--) { const ds = addDays(today, -i); if (!existsSync(path.join(DATA, 'prev', ds + '.json'))) need.push(ds); }
  if (!need.length) return;
  const V = ['precipitation', 'temperature_2m', 'wind_speed_10m'];
  const vars = [];
  for (let d = 1; d <= 7; d++) for (const v of V) vars.push(`${v}_previous_day${d}`);
  const j = await get(`https://previous-runs-api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&timezone=Asia%2FTokyo&wind_speed_unit=ms&models=jma_seamless&past_days=${OBS_DAYS + 1}&forecast_days=1&hourly=${vars.join(',')}`);
  for (const ds of need) {
    const idx = j.hourly.time.map((t, i) => [t, i]).filter(([t]) => t.startsWith(ds)).map(([, i]) => i);
    if (idx.length < 24) continue;
    const o = { date: ds, time: idx.map(i => j.hourly.time[i]), lead: {} };
    for (let d = 1; d <= 7; d++) { o.lead[d] = {}; for (const v of V) o.lead[d][v] = idx.map(i => r1(j.hourly[`${v}_previous_day${d}`][i])); }
    write('prev/' + ds + '.json', o);
    log('prev', ds);
  }
}

// ── 5) 平日の休み（カレンダーの非公開アドレスを YASUMI_ICS に入れた時だけ。日付と「休み」だけを出す）
async function yasumi() {
  const url = process.env.YASUMI_ICS;
  if (!url) { log('yasumi: no YASUMI_ICS, keep file'); return; }
  const txt = await get(url, { json: false });
  const lines = txt.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const from = addDays(today, -35), to = addDays(today, 28), days = {};
  let ev = null;
  for (const ln of lines) {
    if (ln === 'BEGIN:VEVENT') ev = {};
    else if (ln === 'END:VEVENT') {
      if (ev && ev.s && ev.status !== 'CANCELLED') {
        const e = ev.e || addDays(ev.s, 1);
        for (let d = ev.s; d < e; d = addDays(d, 1)) {
          if (d < from || d > to) continue;
          const w = new Date(d + 'T00:00:00Z').getUTCDay();
          if (w === 0 || w === 6) continue;
          days[d] = /仮/.test(ev.sum || '') ? '休み（仮）' : '休み';
        }
      }
      ev = null;
    } else if (ev) {
      const m = ln.match(/^(DTSTART|DTEND)[^:]*:(\d{8})$/);
      if (m) ev[m[1] === 'DTSTART' ? 's' : 'e'] = `${m[2].slice(0, 4)}-${m[2].slice(4, 6)}-${m[2].slice(6, 8)}`;
      else if (ln.startsWith('SUMMARY')) ev.sum = ln.slice(ln.indexOf(':') + 1);
      else if (ln.startsWith('STATUS:')) ev.status = ln.slice(7);
    }
  }
  // 読めたか（中身は出さず、形だけ）。予定が1件も読めない時は、前のファイルを残す（空で上書きしない）
  const nEv = lines.filter(l => l === 'BEGIN:VEVENT').length;
  const kinds = [...new Set(lines.filter(l => /^DT(START|END)/.test(l)).map(l => l.split(':')[0]))];
  log('yasumi ics:', 'head=' + (lines[0] || '').slice(0, 15), 'events=' + nEv, 'dt=' + kinds.join('|'));
  if (!nEv) { log('yasumi: no events read, keep file'); return; }
  write('yasumi.json', { updated: `${today}T${pad(hourNow)}:00`, from, to, days: Object.fromEntries(Object.entries(days).sort()) });
  log('yasumi', Object.keys(days).length);
}

const ls = d => readdirSync(path.join(DATA, d)).filter(f => f.endsWith('.json')).sort();
const stamp = `${today}T${pad(hourNow)}:${pad(jstNow.getUTCMinutes())}`;
function index() {
  const day = d => ls(d).map(f => f.slice(0, 10));
  write('index.json', { updated: stamp, fc: ls('fc'), obs: day('obs'), prev: day('prev'), runs: day('runs') });
}

// ── 6) 日ごとの答え合わせ。判定は画面と同じ部品（wx-core.js）で、毎回ぜんぶの日を数え直す＝境目を直すと過去の日にも効く
function daily() {
  const D = path.dirname(fileURLToPath(import.meta.url)), src = f => readFileSync(path.join(D, f), 'utf8');
  const KRC = new Function(src('wx-core.js') + '\n' + src('kiroku-core.js') + '\n;return KRC;')();
  const day = d => ls(d).map(f => f.slice(0, 10));
  const o = KRC.build({ today, since: SINCE, fc: ls('fc'), obs: day('obs'), runs: day('runs'), prev: day('prev').filter(ds => ds >= SINCE), read: (d, f) => load(d + '/' + f), yasumi: load('yasumi.json') });
  write('daily.json', { updated: stamp, records: ls('fc').length, ...o });
  log('daily', o.days.length);
}

const steps = [['snapshot', snapshot], ['observations', observations], ['runs', runs], ['previousRuns', previousRuns], ['yasumi', yasumi], ['daily', async () => daily()]];
// 手元で試す時：node record.mjs --only=runs,daily（書いた物だけ動かす）
const only = (process.argv.find(a => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const todo = steps.filter(([nm]) => !only.length || only.includes(nm));
let failed = 0;
for (const [nm, fn] of todo) { try { await fn(); } catch (e) { failed++; console.error(nm, 'failed:', e.message); } }
index();
if (failed === todo.length) process.exit(1);
