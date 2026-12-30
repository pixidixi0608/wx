const WXC = (() => {
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const deg = v => { const r = Math.round(v); return `${r < 0 ? '−' : ''}${Math.abs(r)}°`; };
  const avg = a => a.reduce((s, v) => s + v, 0) / a.length;
  const DIRS = ['北', '北北東', '北東', '東北東', '東', '東南東', '南東', '南南東', '南', '南南西', '南西', '西南西', '西', '西北西', '北西', '北北西'];
  const dirName = d => DIRS[Math.round(((d % 360) + 360) % 360 / 22.5) % 16];
  const DIR8 = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
  const dir8 = d => DIR8[Math.round(((d % 360) + 360) % 360 / 45) % 8];
  const WD = ['日', '月', '火', '水', '木', '金', '土'];

  function icon(c, night) {
    if (c == null) return ['・', ''];
    if (c === 0) return night ? ['🌙', '晴れ'] : ['☀️', '晴れ'];
    if (c <= 2) return night ? ['🌙', '晴れ時々くもり'] : ['🌤️', '晴れ時々くもり'];
    if (c === 3) return ['☁️', 'くもり'];
    if (c === 45 || c === 48) return ['🌫️', '霧'];
    if (c >= 51 && c <= 57) return ['🌦️', '霧雨'];
    if (c >= 61 && c <= 67) return ['🌧️', '雨'];
    if (c >= 71 && c <= 77) return ['🌨️', '雪'];
    if (c >= 80 && c <= 82) return ['🌦️', 'にわか雨'];
    if (c >= 85 && c <= 86) return ['🌨️', 'にわか雪'];
    if (c >= 95) return ['⛈️', '雷雨'];
    return ['・', ''];
  }

  function buildHours(m, p) {
    const H = m.hourly, all = [];
    const v = (k, i) => (H[k] ? H[k][i] : null);
    for (let i = 0; i < H.time.length; i++) {
      const t = H.time[i];
      const h = {
        t, date: t.slice(0, 10), day: Number(t.slice(8, 10)), hour: Number(t.slice(11, 13)),
        temp: v('temperature_2m', i), rh: v('relative_humidity_2m', i), mm: v('precipitation', i), wc: v('weather_code', i),
        ws: v('wind_speed_10m', i), wd: v('wind_direction_10m', i), sw: v('shortwave_radiation', i),
        at: v('apparent_temperature', i), pres: v('pressure_msl', i),
      };
      const pi = p ? p.hourly.time.indexOf(t) : -1;
      h.pop = pi >= 0 ? p.hourly.precipitation_probability[pi] : (H.precipitation_probability ? H.precipitation_probability[i] : null);
      h.mm2 = pi >= 0 ? p.hourly.precipitation[pi] : (H.precipitation2 ? H.precipitation2[i] : null);
      h.gust = pi >= 0 ? p.hourly.wind_gusts_10m[pi] : v('wind_gusts_10m', i);
      if (h.sw == null && pi >= 0 && p.hourly.shortwave_radiation) h.sw = p.hourly.shortwave_radiation[pi];
      if (h.ws == null) h.ws = 0;
      if (h.wd == null) h.wd = 0;
      h.night = (h.sw ?? 0) < 1 && (h.hour < 7 || h.hour > 16);
      const w2 = pi >= 0 && p.hourly.weather_code ? p.hourly.weather_code[pi] : null;
      h.wcDry = w2 != null && w2 < 51 ? w2 : 3;
      if (h.wc >= 51 && h.wc <= 57 && (h.mm ?? 0) < 0.1) h.wc = h.wcDry;
      h.lau = laundry(h);
      all.push(h);
    }
    return all;
  }
  const mark = h => (h.wc >= 51 && h.wc <= 57 && (h.mm ?? 0) < 0.3 && (h.pop ?? 0) < 30 ? h.wcDry : h.wc);
  function apparent(t, rh, ws) {
    if (t == null || rh == null || ws == null) return null;
    const e = rh / 100 * 6.105 * Math.exp(17.27 * t / (237.7 + t));
    return Math.round((t + 0.33 * e - 0.70 * ws - 4.00) * 10) / 10;
  }

  function laundry(h) {
    if (h.hour < 7 || h.hour > 16) return '';
    if ((h.mm ?? 0) >= 0.3 || (h.pop ?? 0) >= 50) return 'x';
    if ((h.pop ?? 0) >= 30 || (h.ws ?? 0) >= 7) return 's';
    return 'o';
  }
  const LAU = { o: '<span class="lau-o">○</span>', s: '<span class="lau-s">△</span>', x: '<span class="lau-x">×</span>', '': '' };

  function jmaWeek(jma) {
    const m = {};
    try {
      const ts = jma[1].timeSeries[0], a = ts.areas[0];
      ts.timeDefines.forEach((t, i) => { m[t.slice(0, 10)] = { pop: a.pops[i] === '' || a.pops[i] == null ? null : Number(a.pops[i]), rel: a.reliabilities[i] || '' }; });
    } catch {}
    return m;
  }
  const FAR = 3, POP_FAR = 30;
  function dayRating(all, ds, wk, ahead) {
    const hs = all.filter(h => h.date === ds && h.hour >= 9 && h.hour <= 15);
    if (hs.length < 5) return null;
    const xs = hs.filter(h => h.lau === 'x'), ss = hs.filter(h => h.lau === 's');
    let r = xs.length >= 3 ? 'x' : xs.length || ss.length ? 's' : 'o';
    const pop = Math.max(...hs.map(h => h.pop ?? 0)), wsMax = Math.max(...hs.map(h => h.ws));
    const why = [], far = ahead >= FAR;
    if (far && r === 'x' && pop < POP_FAR) { r = 's'; why.push('小雨かも'); }
    else if (r === 'x') why.push('雨');
    else if (xs.length) why.push(xs[0] === hs[0] ? `${xs[xs.length - 1].hour + 1}時ごろまで雨` : `${xs[0].hour}時ごろから雨`);
    else {
      if (pop >= 30) why.push(`降水${pop}%`);
      if (wsMax >= 7) why.push(`風${wsMax.toFixed(0)}m/s`);
    }
    const w = (wk || {})[ds] || {};
    if (w.pop != null && w.pop >= 50 && r === 'o') { r = 's'; why.push(`気象庁${w.pop}%`); }
    const ra = hs.filter(h => (h.mm ?? 0) >= 0.3).length, two = hs.every(h => h.mm2 != null), rb = hs.filter(h => (h.mm2 ?? 0) >= 0.3).length;
    const split = (two && ((ra >= 3 && rb === 0) || (rb >= 3 && ra === 0))) || (w.pop != null && w.pop <= 20 && r === 'x');
    const rhs = hs.map(h => h.rh).filter(v => v != null), rh = rhs.length ? avg(rhs) : null;
    const sws = hs.map(h => h.sw).filter(v => v != null), sw = sws.length ? avg(sws) : null;
    let d = 0;
    if (rh != null) { if (rh <= 60) d++; else if (rh >= 75) d--; }
    if (sw != null) { if (sw >= 300) d++; else if (sw < 120) d--; }
    const dry = r === 'x' ? '' : d >= 2 ? 'よく乾く' : d <= -1 ? '乾きにくい' : 'ふつう';
    const mid = hs.find(h => h.hour === 12) || hs[0];
    const futon = r === 'o' && dry === 'よく乾く' && pop <= 20 && wsMax < 5;
    const tps = all.filter(h => h.date === ds).map(h => h.temp).filter(v => v != null);
    const tmax = tps.length ? Math.round(Math.max(...tps)) : null, tmin = tps.length ? Math.round(Math.min(...tps)) : null;
    const wet = r === 'x' ? xs.reduce((a, h) => ((h.mm ?? 0) > (a.mm ?? 0) ? h : a)) : null;
    return { ds, tmax, tmin, r, why, split, unsure: far && r === 's', pop, jpop: w.pop ?? null, rel: w.rel || '', dry, rh: rh == null ? null : Math.round(rh), wc: wet && wet.wc >= 51 ? wet.wc : mark(mid), futon };
  }

  const HEAD = { go: 145, back: 325 };
  const RANK = ['A', 'B△', 'B', 'C'];
  const RANK_TXT = ['完全自転車OK', '条件付き（風・体調しだい）', '駅まで自転車＋電車', '自転車は避ける'];
  const RANK_CLS = ['ok', 'warn', 'warn', 'bad'];
  const isRain = h => (h.mm ?? 0) >= 0.3;
  const headwind = (h, dir) => h.ws * Math.cos((h.wd - dir) * Math.PI / 180);
  function windRel(h, dir) {
    const c = Math.cos((h.wd - dir) * Math.PI / 180);
    return c > 0.5 ? '向かい' : c < -0.5 ? '追い' : '横';
  }
  function judgeLeg(all, hs, dir, name) {
    let r = 0, key = ''; const why = [];
    const up = (lv, msg) => { if (lv > r) { r = lv; key = msg; } if (lv > 0 && !why.includes(msg)) why.push(msg); };
    for (const h of hs) {
      const hw = headwind(h, dir), at = h.at ?? h.temp, pop = h.pop ?? 0, g = h.gust ?? 0;
      if ((h.mm ?? 0) >= 1) up(3, `${h.hour}時 雨${h.mm.toFixed(1)}mm`);
      else if (isRain(h) || pop >= 50) up(2, `${h.hour}時 雨${(h.mm ?? 0) >= 0.1 ? h.mm.toFixed(1) + 'mm' : ''}（${pop}%）`);
      else if (pop >= 30) up(1, `${h.hour}時 降水確率${pop}%`);
      if (h.ws >= 10 || g >= 18) up(3, `${h.hour}時 強風${h.ws.toFixed(0)}m/s`);
      else if (h.ws >= 7 || hw >= 5 || g >= 15) up(2, `${h.hour}時 ${hw >= 3 ? '向かい風' : '風'}${h.ws.toFixed(0)}m/s${g >= 12 ? `（突風${g.toFixed(0)}）` : ''}`);
      else if (h.ws >= 4 || hw >= 3 || g >= 12) up(1, `${h.hour}時 ${hw >= 3 ? '向かい風' : '風'}${h.ws.toFixed(0)}m/s${g >= 12 ? `（突風${g.toFixed(0)}）` : ''}`);
      if (at != null && at <= 0) up(2, `体感${deg(at)}`);
      else if (at != null && at <= 3) up(1, `体感${deg(at)}で冷える`);
      if (h.mm2 != null) {
        const m2 = h.mm2;
        if ((m2 >= 0.3 && (h.mm ?? 0) < 0.1) || ((h.mm ?? 0) >= 0.3 && m2 < 0.1)) up(1, `${h.hour}時 予報が割れている`);
      }
    }
    const i0 = all.indexOf(hs[0]), i1 = all.indexOf(hs[hs.length - 1]);
    if (name === '行き' && all.slice(Math.max(0, i0 - 3), i0).some(isRain)) up(1, '出る前まで雨（路面ぬれ）');
    const after = name === '帰り' && !hs.some(isRain) && all.slice(i1 + 1, i1 + 3).find(isRain);
    const pb = all[Math.max(0, i1 - 6)]?.pres, pe = all[i1]?.pres;
    if (pb && pe && pb - pe >= 3) up(1, `気圧が下がっている（${Math.round(pb - pe)}hPa/6時間）`);
    const strong = hs.filter(h => h.ws >= 4);
    if (strong.length >= 2) {
      const d = Math.abs(((strong[strong.length - 1].wd - strong[0].wd) % 360 + 540) % 360 - 180);
      if (d >= 90) up(1, '風向きが急に変わる');
    }
    return { r, key, why, after: after ? `${after.hour}時ごろから雨（帰った後）` : '' };
  }
  function frontPattern(all, ds) {
    const d = all.filter(h => h.date === ds || (h.date < ds && h.hour >= 18));
    const s = d.findIndex(h => h.wd >= 135 && h.wd <= 225 && h.ws >= 3);
    if (s < 0) return false;
    const r = d.findIndex((h, i) => i > s && isRain(h));
    if (r < 0) return false;
    return d.some((h, i) => i > r && h.wd >= 270 && h.wd <= 360 && h.ws >= 5);
  }
  function dayPlan(go, back, res) {
    if (go && back) {
      if (go.r === 3) return ['朝は自転車を避ける（駅まで歩き・送ってもらう）。帰りも自転車なし', '自転車なし'];
      if (go.r === 0 && back.r === 0) return ['往復とも完全自転車OK（片道約70分）', '完全自転車'];
      if (go.r === 0 && back.r === 1) return ['完全自転車も可。帰りは風・体調しだいなので、迷ったら駅まで自転車＋電車', '完全も可'];
      if (back.r === 3) return ['駅まで自転車＋電車。帰りは駅から雨・強風→自転車は駅に置いて帰るか、雨具で短く', '駅まで＋電車'];
      if (go.r <= 1 && back.r <= 1 && go.r + back.r <= 1) return ['完全自転車も可（条件付き）。迷ったら駅まで自転車＋電車', '完全も可'];
      return ['駅まで自転車＋電車', '駅まで＋電車'];
    }
    const x = res[0];
    return [`${x.nm}：${RANK_TXT[x.r]}`, `${x.nm}${RANK[x.r]}`];
  }
  function judgeDay(all, ds, nowKey) {
    const pick = (a, b) => all.filter(h => h.date === ds && h.hour >= a && h.hour <= b && (!nowKey || h.t >= nowKey));
    const legs = [['行き', pick(6, 7), HEAD.go], ['帰り', pick(16, 20), HEAD.back]].filter(([, hs]) => hs.length);
    if (!legs.length) return null;
    const res = legs.map(([nm, hs, dir]) => ({ nm, hs, dir, ...judgeLeg(all, hs, dir, nm) }));
    if (frontPattern(all, ds)) res.forEach(x => { if (x.nm === '帰り' && x.r < 2) { x.r = 2; x.key = '南風→雨→北西の強風の崩れ方'; x.why.push(x.key); } });
    const go = res.find(x => x.nm === '行き'), back = res.find(x => x.nm === '帰り');
    const [plan, short] = dayPlan(go, back, res);
    return { ds, res, go, back, plan, short };
  }

  const YASUMI_URL = 'https://pixidixi0608.github.io/wx/data/yasumi.json';
  function offDay(ds, yasumi) {
    const d = new Date(ds + 'T12:00'), w = d.getDay();
    if (w === 0 || w === 6) return WD[w];
    return (yasumi && yasumi.days && yasumi.days[ds]) || '';
  }

  return { pad, ymd, avg, deg, dirName, dir8, WD, icon, mark, buildHours, apparent, laundry, LAU, jmaWeek, dayRating,
    HEAD, RANK, RANK_TXT, RANK_CLS, isRain, headwind, windRel, judgeLeg, frontPattern, dayPlan, judgeDay, YASUMI_URL, offDay };
})();
