const KRC = (() => {
  const { buildHours, dayRating, jmaWeek, judgeDay, offDay } = WXC;
  const RAIN_F = 0.3, RAIN_A = 0.5;
  const DAY_WET = 1;
  const LAU_N = { o: 0, s: 1, x: 2 };
  const add = (ds, n) => { const d = new Date(ds + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const gap = (a, b) => Math.round((new Date(a + 'T00:00:00Z') - new Date(b + 'T00:00:00Z')) / 864e5);
  const r1 = v => (v == null || Number.isNaN(v) ? null : Math.round(v * 10) / 10);
  const sum = a => a.reduce((s, v) => s + (v ?? 0), 0);

  const on = (fc, day) => fc.filter(f => f.startsWith(day)).map(f => ({ f, h: Number(f.slice(11, 13)) })).sort((a, b) => a.h - b.h);
  const pickEve = (fc, ds) => on(fc, add(ds, -1)).filter(x => x.h >= 14).sort((a, b) => Math.abs(a.h - 17) - Math.abs(b.h - 17))[0]?.f || null;
  const pickMorn = (fc, ds) => { const a = on(fc, ds); return (a.filter(x => x.h <= 6).pop() || a.find(x => x.h <= 9))?.f || null; };

  const VI = ['precipitation', 'weather_code', 'shortwave_radiation', 'temperature_2m', 'relative_humidity_2m', 'apparent_temperature', 'pressure_msl'];
  const VA = ['wind_speed_10m', 'wind_direction_10m'];
  function mix(run, before) {
    const H = { time: [] }; [...VI, ...VA].forEach(v => { H[v] = []; });
    const put = (R, from, to) => R.i.time.forEach((t, k) => { if (t < from || t > to) return; H.time.push(t); VI.forEach(v => H[v].push(R.i[v][k])); VA.forEach(v => H[v].push(R.a[v][k])); });
    const t0 = run.i.time.find((t, k) => run.i.precipitation[k] != null);
    if (before && before.i.time[0] < t0) put(before, '', run.i.time[Math.max(0, run.i.time.indexOf(t0) - 1)]);
    put(run, t0, '9');
    return { hourly: H };
  }

  function metrics(all, ds, actual, wk) {
    const hs = all.filter(h => h.date === ds);
    if (hs.length < 20) return null;
    const span = (a, b) => hs.filter(h => h.hour >= a && h.hour <= b), max = (a, k) => { const v = a.map(h => h[k]).filter(x => x != null); return v.length ? Math.max(...v) : null; };
    const win = span(6, 21), thr = actual ? RAIN_A : RAIN_F, wet = win.filter(h => (h.mm ?? 0) >= thr), temps = hs.map(h => h.temp).filter(v => v != null);
    const m = {
      rain: wet.length > 0, start: wet.length ? wet[0].hour : null, end: wet.length ? wet[wet.length - 1].hour : null, mm: r1(sum(win.map(h => h.mm))), day: r1(sum(hs.map(h => h.mm))),
      tmax: temps.length ? r1(Math.max(...temps)) : null, tmin: temps.length ? r1(Math.min(...temps)) : null, wmax: r1(max(span(6, 20), 'ws')),
      noon: r1(sum(span(9, 15).map(h => h.mm))),
    };
    if (actual) m.miss = win.filter(h => h.mm == null).length; else m.pop = max(win, 'pop');
    const full = a => !actual || a.every(h => h.mm != null && h.temp != null);
    const L = full(span(9, 15)) ? dayRating(all, ds, wk || {}) : null;
    if (L) { m.lau = LAU_N[L.r]; m.lauWhy = L.why; }
    const J = full([...span(6, 7), ...span(16, 20)]) ? judgeDay(all, ds) : null;
    if (J && J.go && J.back) { m.go = J.go.r; m.back = J.back.r; m.goWhy = J.go.why; m.backWhy = J.back.why; }
    return m;
  }

  const okA = a => a && a.miss <= 2;
  const cmpRain = (f, a) => (!f || !okA(a) ? '' : f.rain === a.rain ? 'hit' : a.rain ? 'miss' : 'fa');
  const cmpLau = (f, a) => { if (!f || !okA(a) || f.lau == null || f.lau === 1 || a.lau == null) return ''; const wet = a.noon >= RAIN_A; return (f.lau === 2) === wet ? 'hit' : wet ? 'miss' : 'fa'; };
  const cmpBike = (f, a, leg) => { if (!f || !a || f[leg] == null || a[leg] == null) return ''; const x = f[leg] >= 2, y = a[leg] >= 2; return x === y ? 'hit' : y ? 'miss' : 'fa'; };

  function build(io) {
    const { today, fc, read, yasumi } = io, snaps = {}, snap = f => (f ? (snaps[f] ||= read('fc', f)) : null);
    const rep = {};
    fc.forEach(f => { const j = snap(f)?.jma; if (!j) return; const s = j[0].timeSeries[1], a = s.areas[0]; if (a) (rep[j[0].reportDatetime.slice(0, 13)] ||= s.timeDefines.map((t, i) => [t.slice(0, 13), a.pops[i] === '' ? null : Number(a.pops[i])])); });
    const jpop = (key, ds) => { const v = (rep[key] || []).filter(([t, p]) => t.startsWith(ds) && t.slice(11, 13) >= '06' && p != null).map(x => x[1]); return v.length ? Math.max(...v) : null; };
    const obs = {}; io.obs.forEach(ds => { obs[ds] = read('obs', ds + '.json'); });

    const from = io.since, days = [];
    for (let ds = from; ds < today; ds = add(ds, 1)) {
      const R = io.runs.includes(ds) ? read('runs', ds + '.json') : null, D = { ds, off: offDay(ds, yasumi), a: obs[ds] ? metrics(buildHours(obs[ds], null), ds, true) : null };
      for (const [k, f, key] of [['e', pickEve(fc, ds), `${add(ds, -1)}T17`], ['m', pickMorn(fc, ds), `${ds}T05`]]) {
        const S = snap(f), run = R && R[k], src = run ? mix(run, k === 'm' ? R.e : null) : S && S.m;
        if (!src) { D[k] = null; continue; }
        const x = metrics(buildHours(src, S ? S.p : null), ds, false, S ? jmaWeek(S.jma) : {});
        if (x) { x.run = run ? run.run : `記録 ${S.at}`; x.at = S ? S.at : null; x.jpop = jpop(key, ds); if (!S) { delete x.lau; delete x.go; delete x.back; } }
        D[k] = x;
      }
      days.push(D);
    }

    const wetDay = ds => { const o = obs[ds]; if (!o) return null; const p = o.hourly.precipitation; return p.filter(v => v == null).length > 3 ? null : sum(p) >= DAY_WET; };
    const lead = [];
    for (let d = 1; d <= 7; d++) {
      const c = { d, h: 0, m: 0, fa: 0, cn: 0, t: [] };
      for (const ds of io.prev) {
        const w = wetDay(ds), P = read('prev', ds + '.json'), L = P && P.lead[d];
        if (w == null || !L) continue;
        const f = sum(L.precipitation) >= DAY_WET; c[f ? (w ? 'h' : 'fa') : w ? 'm' : 'cn']++;
        const at = obs[ds].hourly.temperature_2m.filter(v => v != null), ft = L.temperature_2m.filter(v => v != null);
        if (at.length >= 20 && ft.length >= 20) c.t.push(Math.abs(Math.max(...ft) - Math.max(...at)));
      }
      lead.push({ ...c, t: undefined, tn: c.t.length, tavg: c.t.length ? r1(sum(c.t) / c.t.length) : null });
    }
    const week = {}, band = {}, off = [];
    for (let ds = from; ds < today; ds = add(ds, 1)) {
      const w = wetDay(ds), a = days.find(x => x.ds === ds)?.a;
      for (let n = 2; n <= 7; n++) {
        const f = pickEve(fc, add(ds, 1 - n)), S = snap(f);
        if (!S) continue;
        const wk = jmaWeek(S.jma), v = wk[ds];
        if (w != null && v && v.pop != null && v.rel) { const ok = (v.pop >= 50) === w, g = week[v.rel] ||= { ok: 0, n: 0 }; g.n++; if (ok) g.ok++; }
        if (n < 3 || !okA(a)) continue;
        const r = dayRating(buildHours(S.m, S.p), ds, wk, n);
        if (!r) continue;
        const wet = a.noon >= RAIN_A, g = band[r.r] ||= { n: 0, wet: 0 }; g.n++; if (wet) g.wet++;
        if ((r.r === 'o' && wet) || (r.r === 'x' && !wet)) off.push({ ds, n, r: r.r, pop: r.pop, jpop: r.jpop, rel: r.rel, split: r.split });
      }
    }
    return { since: from, days, lead, week, band, bandOff: off };
  }

  function tally(days, k, n) {
    const L = days.filter(x => x.a && x[k]).slice(n ? -n : 0), c = () => ({ hit: 0, miss: 0, fa: 0 }), T = { n: L.length, rain: c(), lau: c(), bike: c(), wait: 0, start: [], tmax: [], tmin: [], wmax: [], off: [] };
    for (const { ds, a, [k]: f } of L) {
      const mark = (kind, r, txt, leg) => { if (!r) return; T[kind][r]++; if (r !== 'hit') T.off.push({ ds, kind, r, txt, ...(leg ? { leg } : {}) }); };
      const st = m => (m.rain ? `${m.start}時〜 ${m.mm.toFixed(1)}mm` : 'なし');
      mark('rain', cmpRain(f, a), `予報 ${st(f)}${f.jpop != null ? `（気象庁の確率${f.jpop}%）` : ''} → 実際 ${st(a)}`);
      if (f.rain && a.rain && okA(a)) T.start.push(f.start - a.start);
      if (f.lau === 1 && okA(a)) T.wait++;
      mark('lau', cmpLau(f, a), `予報 ${'○△×'[f.lau]} → 実際 日中の雨${a.noon > 0 ? a.noon.toFixed(1) + 'mm' : 'なし'}`);
      for (const leg of ['go', 'back']) {
        const r = cmpBike(f, a, leg), y = m => { const t = (m[leg + 'Why'] || [])[0]; return t ? `（${m === a ? t.replace(/（\d+%）/, '') : t}）` : ''; };
        mark('bike', r, `予報 ${WXC.RANK[f[leg]]}${r === 'fa' ? y(f) : ''} → 実際 ${WXC.RANK[a[leg]]}${r === 'miss' ? y(a) : ''}`, leg);
      }
      for (const v of ['tmax', 'tmin', 'wmax']) if (f[v] != null && a[v] != null) T[v].push(f[v] - a[v]);
    }
    return T;
  }

  function offs(days, n) {
    const e = tally(days, 'e', n).off, m = tally(days, 'm', n).off, key = x => [x.ds, x.kind, x.r, x.leg || ''].join('|');
    const both = e.map(x => ({ ...x, who: m.some(y => key(y) === key(x)) ? '' : '前日夕の予報だけ' }));
    const late = m.filter(y => !e.some(x => key(x) === key(y))).map(y => ({ ...y, who: '当日朝の予報だけ' }));
    const ord = { rain: 0, lau: 1, bike: 2 };
    return [...both, ...late].sort((a, b) => (a.ds < b.ds ? 1 : a.ds > b.ds ? -1 : ord[a.kind] - ord[b.kind] || (a.leg === 'go' ? -1 : 1)));
  }

  return { add, gap, RAIN_F, RAIN_A, pickEve, pickMorn, mix, metrics, cmpRain, cmpLau, cmpBike, build, tally, offs };
})();
