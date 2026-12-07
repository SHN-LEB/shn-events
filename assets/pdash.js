/* SHN LEB Events · promoters Dashboard (v1.29)
   The server sends short rows for the whole project once (projectDashboard); every sum for a period is done here. */
(function () {
  'use strict';
  var S = function () { return window.SHN; };
  var MEASURES = [
    { id: 'units', label: 'Games sold', short: 'Units' },
    { id: 'act', label: 'People activated', short: 'Activated' },
    { id: 'sales', label: 'Sales $', short: 'Sales' },
    { id: 'conv', label: 'Conversion %', short: 'Conversion' }
  ];
  var cache = {};

  /* ---------- data */
  function load(pid, force) {
    if (!force && cache[pid] && cache[pid].data) return Promise.resolve(cache[pid].data);
    if (!force && cache[pid] && cache[pid].p) return cache[pid].p;
    var p = S().api('projectDashboard', { id: pid }).then(function (res) { cache[pid] = { data: prep(res.dash) }; return cache[pid].data; },
      function (e) { delete cache[pid]; throw e; });
    cache[pid] = { p: p };
    return p;
  }
  function drop(pid) { delete cache[pid]; }
  function prep(d) {
    d.pname = {}; d.promoters.forEach(function (x) { d.pname[x.id] = x.name; });
    d.loc = {}; d.locations.forEach(function (l) { d.loc[l.id] = l; });
    d.active = {};
    d.rows.forEach(function (r) { d.active[r[0]] = 1; });
    d.shifts.forEach(function (x) { d.active[x[0]] = 1; });
    return d;
  }
  function branchOf(d, lid) { var l = d.loc[lid] || {}; return l.branch || l.store || 'Unknown'; }
  function storeOf(d, lid) { var l = d.loc[lid] || {}; return (l.store || 'Unknown') + (l.branch ? ' · ' + l.branch : ''); }
  function blank() { return { units: 0, act: 0, sales: 0, hours: 0, days: {} }; }
  function add(o, r) {
    if (r[3] === '_act') o.act += r[4]; else { o.units += r[4]; o.sales += r[4] * r[5]; }
    o.days[r[0]] = 1;
  }
  function val(o, m) {
    if (m === 'conv') return o.act ? o.units / o.act * 100 : 0;
    return o[m] || 0;
  }
  function fmt(v, m) {
    if (m === 'sales') return v ? S().money(Math.round(v * 100) / 100) : '–';
    if (m === 'conv') return v ? (Math.round(v * 10) / 10) + '%' : '–';
    if (m === 'hours') return v ? Number(v).toFixed(1) : '–';
    return v ? S().num(v) : '–';
  }
  function inRange(date, f, t) { return date >= f && date <= t; }
  function sum(d, f, t, filter) {
    var o = blank();
    d.rows.forEach(function (r) { if (inRange(r[0], f, t) && (!filter || filter(r))) add(o, r); });
    return o;
  }
  function group(d, f, t, key, filter) {
    var out = {};
    d.rows.forEach(function (r) {
      if (!inRange(r[0], f, t) || (filter && !filter(r))) return;
      var k = key(r);
      add(out[k] = out[k] || blank(), r);
    });
    return out;
  }
  function hoursBy(d, f, t) {
    var h = {};
    d.shifts.forEach(function (x) { if (inRange(x[0], f, t)) h[x[1]] = (h[x[1]] || 0) + (Number(x[2]) || 0); });
    return h;
  }

  /* ---------- dates */
  function iso(dt) { return dt.getFullYear() + '-' + ('0' + (dt.getMonth() + 1)).slice(-2) + '-' + ('0' + dt.getDate()).slice(-2); }
  function addDays(s, n) { var x = new Date(s + 'T12:00:00'); x.setDate(x.getDate() + n); return iso(x); }
  function daysBetween(f, t) { return Math.round((new Date(t + 'T12:00:00') - new Date(f + 'T12:00:00')) / 864e5) + 1; }
  function dayList(f, t) { var out = [], x = f, n = 0; while (x <= t && n++ < 400) { out.push(x); x = addDays(x, 1); } return out; }
  function short(s) { var x = new Date(s + 'T12:00:00'); return x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); }
  function long(s) { var x = new Date(s + 'T12:00:00'); return x.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }); }

  /* ---------- small calendar with dots on days with activity (Day summary and Dashboard dates) */
  function calendar(anchor, value, active, min, max, pick) {
    var old = document.getElementById('shnCal');
    if (old) { old.remove(); if (old.dataset.for === anchor.id) return; }
    var cur = value.slice(0, 7);
    var box = document.createElement('div');
    box.id = 'shnCal'; box.className = 'cal-pop card'; box.dataset.for = anchor.id;
    function draw() {
      var y = +cur.slice(0, 4), m = +cur.slice(5, 7) - 1;
      var first = new Date(y, m, 1), lead = (first.getDay() + 6) % 7, n = new Date(y, m + 1, 0).getDate();
      var cells = '';
      for (var i = 0; i < lead; i++) cells += '<span></span>';
      for (var dd = 1; dd <= n; dd++) {
        var s = iso(new Date(y, m, dd));
        var off = (min && s < min) || (max && s > max);
        cells += '<button type="button" data-d="' + s + '" class="' + (s === value ? 'sel ' : '') + (active[s] ? 'dot ' : '') + '"' + (off ? ' disabled' : '') + '>' + dd + '</button>';
      }
      box.innerHTML = '<div class="cal-h"><button type="button" class="link-btn" data-m="-1">‹</button><b>' +
        first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) + '</b><button type="button" class="link-btn" data-m="1">›</button></div>' +
        '<div class="cal-g cal-w"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span></div><div class="cal-g">' + cells + '</div>' +
        '<div class="small muted cal-k"><i class="cal-dot"></i> days with activity</div>';
    }
    box.onclick = function (e) {
      e.stopPropagation();
      var b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.m) { var x = new Date(cur + '-15T12:00:00'); x.setMonth(x.getMonth() + Number(b.dataset.m)); cur = iso(x).slice(0, 7); draw(); return; }
      if (b.dataset.d) { box.remove(); pick(b.dataset.d); }
    };
    draw();
    document.body.appendChild(box);
    var r = anchor.getBoundingClientRect();
    var left = Math.min(window.innerWidth - box.offsetWidth - 8, Math.max(8, r.left + window.scrollX));
    box.style.left = left + 'px'; box.style.top = (r.bottom + window.scrollY + 6) + 'px';
    setTimeout(function () {
      document.addEventListener('click', function close(ev) { if (!box.contains(ev.target)) { box.remove(); document.removeEventListener('click', close); } });
    }, 0);
  }

  /* ---------- Day summary of a past day */
  function dayRows(d, date) {
    var out = {};
    d.promoters.forEach(function (x) { out[x.id] = { id: x.id, name: x.name, active: x.active, units: 0, act: 0, worked: false, since: '', until: '', open: false }; });
    d.rows.forEach(function (r) {
      if (r[0] !== date) return;
      var o = out[r[1]]; if (!o) return;
      if (r[3] === '_act') o.act += r[4]; else o.units += r[4];
    });
    d.shifts.forEach(function (x) {
      if (x[0] !== date) return;
      var o = out[x[1]]; if (!o) return;
      o.worked = true;
      if (x[3] && (!o.since || x[3] < o.since)) o.since = x[3];
      if (x[4] && x[4] > o.until) o.until = x[4];
      if (x[5]) o.open = true;
    });
    return Object.keys(out).map(function (k) { return out[k]; });
  }

  /* ---------- table pictures and CSV */
  function csv(name, head, rows) {
    var q = function (v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var text = [head].concat(rows).map(function (r) { return r.map(q).join(','); }).join('\n');
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv' }));
    a.download = name + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
  }
  function picture(title, sub, head, rows) {
    var W = 1080, pad = 50, rowH = 50, F = '-apple-system, Segoe UI, Roboto, Arial, sans-serif';
    var H = 250 + (rows.length + 1) * rowH + 60;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
    x.fillStyle = '#1d1d1f'; x.fillRect(0, 0, W, 150);
    x.fillStyle = '#fff'; x.font = '700 38px ' + F; x.fillText(title, pad, 75);
    x.font = '24px ' + F; x.fillStyle = '#c9c9cf'; x.fillText(sub, pad, 115);
    var cols = head.length, firstW = W - pad * 2 - (cols - 1) * 150;
    var colX = function (i) { return i === 0 ? pad : pad + firstW + i * 150; };
    var y = 210;
    x.font = '600 22px ' + F; x.fillStyle = '#6b6b73';
    head.forEach(function (h, i) { x.textAlign = i ? 'right' : 'left'; x.fillText(h, colX(i), y); });
    rows.forEach(function (r) {
      y += rowH;
      x.strokeStyle = '#e6e3dd'; x.beginPath(); x.moveTo(pad, y - 34); x.lineTo(W - pad, y - 34); x.stroke();
      r.forEach(function (v, i) {
        x.textAlign = i ? 'right' : 'left'; x.fillStyle = '#1d1d1f'; x.font = (i ? '600 ' : '') + '24px ' + F;
        var s = String(v);
        if (!i) { while (x.measureText(s).width > firstW - 20 && s.length > 4) s = s.slice(0, -2); if (s !== String(v)) s += '…'; }
        x.fillText(s, colX(i), y);
      });
    });
    return new Promise(function (res) { c.toBlob(res, 'image/png'); });
  }
  function sharePicture(title, sub, head, rows) {
    picture(title, sub, head, rows).then(function (blob) {
      var name = title.replace(/[^\w\- ]+/g, '') + '.png';
      if (S().isDesktop()) return S().pictureDialog({ title: title, blob: blob, name: name, text: title + '\n' + sub });
      var file = null;
      try { file = new File([blob], name, { type: 'image/png' }); } catch (e) { file = null; }
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) return navigator.share({ files: [file], text: title }).catch(function () {});
      S().pictureDialog({ title: title, blob: blob, name: name, text: title + '\n' + sub });
    });
  }

  /* ---------- the Dashboard tab */
  function tab(el, p, ctx) {
    var esc = S().esc;
    el.innerHTML = '<div class="loading"><div class="spinner"></div><div>Adding up the project…</div></div>';
    load(p.id).then(function (d) {
      if (!document.body.contains(el)) return;
      var v = ctx.state.dash = (ctx.state.dash && ctx.state.dash.pid === p.id) ? ctx.state.dash : { pid: p.id, from: d.start, to: d.today, m: 'units', open: { prom: true }, all: {}, q: {} };
      draw(el, p, d, v, ctx);
    }).catch(function (e) { el.innerHTML = '<div class="card empty"><p class="neg">' + esc(e.message) + '</p></div>'; });
  }

  function draw(el, p, d, v, ctx) {
    var s = S(), esc = s.esc;
    var phone = window.innerWidth < 700;
    var topN = phone ? 5 : 10;
    var f = v.from, t = v.to, m = v.m;
    var len = daysBetween(f, t);
    var pf = addDays(f, -len), pt = addDays(f, -1);
    var cur = sum(d, f, t), prev = sum(d, pf, pt);
    var hours = hoursBy(d, f, t);
    var totHours = Object.keys(hours).reduce(function (a, k) { return a + hours[k]; }, 0);
    var mLabel = MEASURES.filter(function (x) { return x.id === m; })[0];

    /* top cards */
    var delta = function (a, b, mm) {
      if (!b) return '<span class="small muted">no data before</span>';
      var pc = Math.round((a - b) / b * 100);
      if (mm === 'conv') pc = Math.round(a - b);
      return '<span class="dl ' + (pc > 0 ? 'up' : pc < 0 ? 'down' : '') + '">' + (pc > 0 ? '▲ ' : pc < 0 ? '▼ ' : '') + Math.abs(pc) + (mm === 'conv' ? ' pts' : '%') + '</span> <span class="small muted">vs previous ' + len + (len === 1 ? ' day' : ' days') + '</span>';
    };
    var byP = group(d, f, t, function (r) { return r[1]; });
    var byB = group(d, f, t, function (r) { return branchOf(d, r[2]); });
    var byG = group(d, f, t, function (r) { return r[3]; }, function (r) { return r[3] !== '_act'; });
    var gm = (m === 'act' || m === 'conv') ? 'units' : m;
    var best = function (o, mm, name) {
      var k = Object.keys(o).sort(function (a, b) { return val(o[b], mm) - val(o[a], mm); })[0];
      return k && val(o[k], mm) ? '<b>' + esc(name(k)) + '</b><span class="small muted">' + fmt(val(o[k], mm), mm) + '</span>' : '<b>–</b>';
    };
    var cards = [
      ['Games sold', fmt(cur.units, 'units'), delta(cur.units, prev.units, 'units')],
      ['People activated', fmt(cur.act, 'act'), delta(cur.act, prev.act, 'act')],
      ['Conversion', fmt(val(cur, 'conv'), 'conv'), delta(val(cur, 'conv'), val(prev, 'conv'), 'conv')],
      ['Sales', fmt(cur.sales, 'sales'), delta(cur.sales, prev.sales, 'sales')]
    ].map(function (c) { return '<div class="card db-kpi"><div class="small muted">' + c[0] + '</div><div class="db-big">' + c[1] + '</div><div class="db-dl">' + c[2] + '</div></div>'; }).join('') +
      '<div class="card db-kpi db-best"><div class="small muted">Best promoter · ' + esc(mLabel.short) + '</div>' + best(byP, m, function (k) { return d.pname[k] || k; }) + '</div>' +
      '<div class="card db-kpi db-best"><div class="small muted">Best branch · ' + esc(mLabel.short) + '</div>' + best(byB, m, function (k) { return k; }) + '</div>' +
      '<div class="card db-kpi db-best"><div class="small muted">Best game · ' + (gm === 'units' ? 'Units' : 'Sales') + '</div>' + best(byG, gm, function (k) { return d.games[k] || k; }) + '</div>' +
      '<div class="card db-kpi"><div class="small muted">Hours worked</div><div class="db-big">' + fmt(totHours, 'hours') + '</div><div class="db-dl small muted">' + (totHours ? S().money(Math.round(cur.sales / totHours * 100) / 100) + ' sales per hour' : '') + '</div></div>';

    /* trend */
    var days = dayList(f, t);
    var byD = group(d, f, t, function (r) { return r[0]; });
    var series = days.map(function (x) { return byD[x] ? val(byD[x], m) : 0; });
    var mx = Math.max.apply(null, series.concat([1]));
    var CW = 1000, CH = phone ? 140 : 200, bw = CW / Math.max(days.length, 1);
    var bars = days.map(function (x, i) {
      var h = Math.round(series[i] / mx * (CH - 30));
      return '<g><title>' + long(x) + ': ' + fmt(series[i], m).replace('–', '0') + '</title><rect x="' + (i * bw + bw * 0.15).toFixed(1) + '" y="' + (CH - 20 - h) + '" width="' + Math.max(1, bw * 0.7).toFixed(1) + '" height="' + Math.max(h, series[i] ? 2 : 0) + '" rx="2"></rect></g>';
    }).join('');
    var step = Math.max(1, Math.ceil(days.length / (phone ? 5 : 10)));
    var labels = days.map(function (x, i) { return i % step ? '' : '<span style="left:' + ((i + 0.5) / days.length * 100).toFixed(2) + '%">' + short(x) + '</span>'; }).join('');
    var chart = '<div class="card db-chart"><div class="db-ch-h"><b>' + esc(mLabel.label) + ' per day</b><span class="small muted">max ' + fmt(mx, m) + '</span></div>' +
      '<svg viewBox="0 0 ' + CW + ' ' + (CH - 20) + '" preserveAspectRatio="none" class="db-svg">' + bars + '</svg><div class="db-lbl">' + labels + '</div></div>';

    /* tables */
    var spark = function (pid) {
      var o = group(d, f, t, function (r) { return r[0]; }, function (r) { return r[1] === pid; });
      var vals = days.map(function (x) { return o[x] ? val(o[x], m) : 0; });
      var mm = Math.max.apply(null, vals.concat([1])), w = 80 / Math.max(vals.length, 1);
      return '<svg class="spark" viewBox="0 0 80 20" preserveAspectRatio="none">' + vals.map(function (q, i) { var h = Math.round(q / mm * 18); return '<rect x="' + (i * w).toFixed(2) + '" y="' + (20 - h) + '" width="' + Math.max(0.6, w * 0.8).toFixed(2) + '" height="' + h + '"></rect>'; }).join('') + '</svg>';
    };
    var pRows = Object.keys(byP).map(function (k) {
      var o = byP[k]; o.hours = hours[k] || 0;
      return { key: k, name: d.pname[k] || k, o: o };
    });
    Object.keys(hours).forEach(function (k) { if (!byP[k]) { var o = blank(); o.hours = hours[k]; pRows.push({ key: k, name: d.pname[k] || k, o: o }); } });
    var bRows = Object.keys(byB).map(function (k) { return { key: k, name: k, o: byB[k] }; });
    var gRows = Object.keys(byG).map(function (k) { return { key: k, name: d.games[k] || k, o: byG[k] }; });
    var sortBy = function (list, mm) { return list.sort(function (a, b) { return val(b.o, mm) - val(a.o, mm) || (a.name < b.name ? -1 : 1); }); };
    sortBy(pRows, m); sortBy(bRows, m); sortBy(gRows, gm);

    var section = function (id, title, head, list, cellsFn, exportFn, drillFn, extra) {
      var q = (v.q[id] || '').toLowerCase();
      var shown = list.filter(function (x) { return !q || x.name.toLowerCase().indexOf(q) >= 0; });
      var all = v.all[id] || q;
      var cut = all ? shown : shown.slice(0, topN);
      var open = phone ? v.open[id] : v.open[id] !== false;
      var body = '<div class="db-tools' + (v.tools === id || !phone ? ' on' : '') + '"><input class="input db-q" data-q="' + id + '" placeholder="Filter…" value="' + esc(v.q[id] || '') + '">' +
        '<button class="btn btn-ghost btn-sm" data-csv="' + id + '">CSV</button><button class="btn btn-ghost btn-sm" data-pic="' + id + '">Picture</button></div>' +
        '<div class="table-wrap"><table class="tbl db-tbl"><thead><tr>' + head.map(function (h, i) { return '<th' + (i && h.charAt(0) !== '~' ? ' class="num"' : '') + '>' + esc(h.replace(/^~/, '')) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        (cut.length ? cut.map(function (x, i) {
          var row = '<tr class="db-row" data-drill="' + id + '" data-key="' + esc(x.key) + '"><td><span class="db-rank">' + (i + 1) + '</span>' + esc(x.name) + '</td>' + cellsFn(x) + '</tr>';
          if (drillFn && v.drill === id + '|' + x.key) row += '<tr class="db-sub"><td colspan="' + head.length + '">' + drillFn(x) + '</td></tr>';
          return row;
        }).join('') : '<tr><td colspan="' + head.length + '" class="muted">Nothing in this period.</td></tr>') + '</tbody></table></div>' +
        (shown.length > topN && !q ? '<button class="link-btn db-all" data-all="' + id + '">' + (all ? 'Show top ' + topN : 'View all ' + shown.length) + '</button>' : '');
      return '<section class="card db-sec' + (open ? ' open' : '') + '" id="sec-' + id + '"><div class="db-sh" data-tog="' + id + '"><h3>' + esc(title) + '</h3><span class="small muted">' + list.length + '</span>' +
        (phone ? '<button class="link-btn db-more" data-tools="' + id + '" title="Filter and export">⋯</button><span class="db-car">' + (open ? '▾' : '▸') + '</span>' : '') + '</div>' +
        (open ? '<div class="db-sb">' + (extra || '') + body + '</div>' : '') + '</section>';
    };
    var cell = function (vv, mm, hl) { return '<td class="num' + (hl ? ' hl' : '') + '">' + fmt(vv, mm) + '</td>'; };
    var std = function (x, mm) {
      return cell(x.o.units, 'units', m === 'units') + cell(x.o.act, 'act', m === 'act') + cell(val(x.o, 'conv'), 'conv', m === 'conv') + cell(x.o.sales, 'sales', m === 'sales');
    };
    var pSec = section('prom', 'Promoters', phone ? ['Promoter', '~Trend', m === 'units' ? 'Units' : mLabel.short] : ['Promoter', '~Trend', 'Units', 'Activated', 'Conv.', 'Sales', 'Hours', '$ / hour'], pRows,
      function (x) {
        if (phone) return '<td>' + spark(x.key) + '</td>' + cell(val(x.o, m), m, true);
        return '<td>' + spark(x.key) + '</td>' + std(x) + cell(x.o.hours, 'hours') + '<td class="num">' + (x.o.hours ? S().money(Math.round(x.o.sales / x.o.hours * 100) / 100) : '–') + '</td>';
      }, null,
      function (x) {
        var o = group(d, f, t, function (r) { return r[0]; }, function (r) { return r[1] === x.key; });
        var ds = Object.keys(o).sort().reverse();
        return '<div class="db-drill">' + (ds.length ? ds.map(function (dd) { return '<button class="db-day" data-pday="' + esc(x.key) + '|' + dd + '"><span>' + long(dd) + '</span><b>' + fmt(val(o[dd], m), m) + '</b></button>'; }).join('') : '<span class="small muted">No sales or activations in this period.</span>') +
          '</div><button class="link-btn" data-pday="' + esc(x.key) + '|' + (ds[0] || t) + '">Open ' + esc(x.name) + '\'s day page ›</button>';
      });
    var matrix = '';
    if (!phone && days.length) {
      var shownDays = days.slice(-31);
      var mRows = sortBy(pRows.slice(), m).filter(function (x) { return val(x.o, m) || x.o.hours; });
      var cellM = function (pid, dd) {
        var o = blank();
        d.rows.forEach(function (r) { if (r[0] === dd && r[1] === pid) add(o, r); });
        return val(o, m);
      };
      var colT = shownDays.map(function () { return 0; });
      matrix = '<section class="card db-sec open" id="sec-mx"><div class="db-sh"><h3>' + esc(mLabel.label) + ' by promoter and day</h3>' +
        (days.length > 31 ? '<span class="small muted">last 31 days of the period</span>' : '') +
        '<span class="db-sp"></span><button class="btn btn-ghost btn-sm" data-csv="mx">CSV</button></div>' +
        '<div class="table-wrap db-mx"><table class="tbl"><thead><tr><th>Promoter</th>' + shownDays.map(function (dd) { return '<th class="num">' + short(dd) + '</th>'; }).join('') + '<th class="num">Total</th></tr></thead><tbody>' +
        (mRows.length ? mRows.map(function (x) {
          return '<tr><td>' + esc(x.name) + '</td>' + shownDays.map(function (dd, i) { var q = cellM(x.key, dd); colT[i] += q; return '<td class="num' + (q ? '' : ' muted') + '">' + fmt(q, m) + '</td>'; }).join('') +
            '<td class="num"><b>' + fmt(val(x.o, m), m) + '</b></td></tr>';
        }).join('') : '<tr><td class="muted" colspan="' + (shownDays.length + 2) + '">Nothing in this period.</td></tr>') + '</tbody>' +
        (m !== 'conv' && mRows.length ? '<tfoot><tr><td>Total</td>' + colT.map(function (q) { return '<td class="num">' + fmt(q, m) + '</td>'; }).join('') + '<td class="num">' + fmt(val(cur, m), m) + '</td></tr></tfoot>' : '') +
        '</table></div></section>';
    }
    var bSec = section('branch', 'By branch', phone ? ['Branch', m === 'units' ? 'Units' : mLabel.short] : ['Branch', 'Units', 'Activated', 'Conv.', 'Sales'], bRows,
      function (x) { return phone ? cell(val(x.o, m), m, true) : std(x); }, null,
      function (x) {
        var o = group(d, f, t, function (r) { return storeOf(d, r[2]); }, function (r) { return branchOf(d, r[2]) === x.key; });
        return '<div class="db-drill">' + Object.keys(o).sort(function (a, b) { return val(o[b], m) - val(o[a], m); }).map(function (k) {
          return '<div class="db-day"><span>' + esc(k) + '</span><b>' + fmt(val(o[k], m), m) + '</b></div>';
        }).join('') + '</div>';
      });
    var totG = gRows.reduce(function (a, x) { return a + x.o.units; }, 0);
    var gSec = section('game', 'By game', phone ? ['Game', gm === 'sales' ? 'Sales' : 'Units'] : ['Game', 'Units', 'Share', 'Sales'], gRows,
      function (x) { return phone ? cell(val(x.o, gm), gm, true) : cell(x.o.units, 'units', gm === 'units') + '<td class="num">' + (totG ? Math.round(x.o.units / totG * 100) + '%' : '–') + '</td>' + cell(x.o.sales, 'sales', gm === 'sales'); }, null,
      function (x) {
        var o = group(d, f, t, function (r) { return branchOf(d, r[2]); }, function (r) { return r[3] === x.key; });
        var o2 = group(d, f, t, function (r) { return d.pname[r[1]] || r[1]; }, function (r) { return r[3] === x.key; });
        var list = function (oo) { return Object.keys(oo).sort(function (a, b) { return oo[b].units - oo[a].units; }).map(function (k) { return '<div class="db-day"><span>' + esc(k) + '</span><b>' + fmt(oo[k].units, 'units') + '</b></div>'; }).join(''); };
        return '<div class="db-drill2"><div><div class="small muted">Where it sold</div>' + list(o) + '</div><div><div class="small muted">Who sold it</div>' + list(o2) + '</div></div>';
      });

    /* controls */
    var quick = [['today', 'Today'], ['7', '7 days'], ['month', 'This month'], ['all', 'Whole project']];
    var qOn = function (k) {
      if (k === 'today') return f === d.today && t === d.today;
      if (k === '7') return f === addDays(d.today, -6) && t === d.today;
      if (k === 'month') return f === d.today.slice(0, 8) + '01' && t === d.today;
      return f === d.start && t === d.today;
    };
    var controls = '<div class="db-bar' + (phone ? ' phone' : '') + (v.barOpen ? ' open' : '') + '">' +
      (phone ? '<button class="db-sum" id="dbSum"><b>' + short(f) + (f === t ? '' : ' – ' + short(t)) + '</b><span>' + esc(mLabel.short) + ' ▾</span></button>' : '') +
      '<div class="db-ctl"><div class="db-dates"><label>From <input type="date" class="input" id="dbFrom" value="' + f + '" min="' + d.start + '" max="' + d.today + '"></label>' +
      '<label>To <input type="date" class="input" id="dbTo" value="' + t + '" min="' + d.start + '" max="' + d.today + '"></label></div>' +
      '<div class="db-quick">' + quick.map(function (q) { return '<button class="chip' + (qOn(q[0]) ? ' active' : '') + '" data-qr="' + q[0] + '">' + q[1] + '</button>'; }).join('') + '</div>' +
      '<div class="db-meas">' + MEASURES.map(function (x) { return '<button class="dbs' + (x.id === m ? ' on' : '') + '" data-m="' + x.id + '">' + x.short + '</button>'; }).join('') + '</div>' +
      '<button class="link-btn" id="dbReload" title="Read the sheet again">↻ Refresh</button></div></div>';

    el.innerHTML = controls + '<div class="db-kpis">' + cards + '</div>' + chart + matrix +
      '<div class="db-grid">' + pSec + bSec + gSec + '</div>';

    /* wiring */
    var redraw = function () { draw(el, p, d, v, ctx); };
    var setRange = function (a, b) { if (a > b) { var x = a; a = b; b = x; } v.from = a; v.to = b; v.drill = null; redraw(); };
    if (phone) document.getElementById('dbSum').onclick = function () { v.barOpen = !v.barOpen; redraw(); };
    document.getElementById('dbFrom').onchange = function () { if (this.value) setRange(this.value, v.to); };
    document.getElementById('dbTo').onchange = function () { if (this.value) setRange(v.from, this.value); };
    document.getElementById('dbReload').onclick = function () { drop(p.id); ctx.state.dash = v; tab(el, p, ctx); };
    Array.prototype.forEach.call(el.querySelectorAll('[data-qr]'), function (b) {
      b.onclick = function () {
        var k = b.dataset.qr, T = d.today;
        if (k === 'today') setRange(T, T); else if (k === '7') setRange(addDays(T, -6), T); else if (k === 'month') setRange(T.slice(0, 8) + '01', T); else setRange(d.start, T);
      };
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-m]'), function (b) { b.onclick = function () { v.m = b.dataset.m; redraw(); }; });
    Array.prototype.forEach.call(el.querySelectorAll('[data-tog]'), function (h) {
      h.onclick = function (e) {
        if (!phone || e.target.closest('[data-tools]')) return;
        var id = h.dataset.tog; v.open[id] = !v.open[id]; redraw();
      };
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-tools]'), function (b) {
      b.onclick = function () { var id = b.dataset.tools; v.open[id] = true; v.tools = v.tools === id ? null : id; redraw(); };
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-all]'), function (b) { b.onclick = function () { v.all[b.dataset.all] = !v.all[b.dataset.all]; redraw(); }; });
    Array.prototype.forEach.call(el.querySelectorAll('[data-q]'), function (i) {
      i.oninput = function () {
        v.q[i.dataset.q] = i.value;
        var pos = i.selectionStart, id = i.dataset.q;
        redraw();
        var n = el.querySelector('[data-q="' + id + '"]'); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) { /* */ } }
      };
    });
    Array.prototype.forEach.call(el.querySelectorAll('.db-row'), function (r) {
      r.onclick = function () { var k = r.dataset.drill + '|' + r.dataset.key; v.drill = v.drill === k ? null : k; redraw(); };
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-pday]'), function (b) {
      b.onclick = function (e) { e.stopPropagation(); var x = b.dataset.pday.split('|'); ctx.openDay(x[0], x[1], pRows.map(function (q) { return q.key; })); };
    });
    var period = short(f) + (f === t ? '' : ' – ' + short(t)) + ' · ' + mLabel.label;
    var exportData = function (id) {
      if (id === 'prom') return { title: 'Promoters', head: ['Promoter', 'Units', 'Activated', 'Conversion %', 'Sales', 'Hours', 'Sales per hour'], rows: pRows.map(function (x) { return [x.name, x.o.units, x.o.act, Math.round(val(x.o, 'conv') * 10) / 10, Math.round(x.o.sales * 100) / 100, Math.round(x.o.hours * 100) / 100, x.o.hours ? Math.round(x.o.sales / x.o.hours * 100) / 100 : '']; }) };
      if (id === 'branch') return { title: 'By branch', head: ['Branch', 'Units', 'Activated', 'Conversion %', 'Sales'], rows: bRows.map(function (x) { return [x.name, x.o.units, x.o.act, Math.round(val(x.o, 'conv') * 10) / 10, Math.round(x.o.sales * 100) / 100]; }) };
      if (id === 'game') return { title: 'By game', head: ['Game', 'Units', 'Share %', 'Sales'], rows: gRows.map(function (x) { return [x.name, x.o.units, totG ? Math.round(x.o.units / totG * 100) : 0, Math.round(x.o.sales * 100) / 100]; }) };
      var dd = days.slice(-31);
      return { title: mLabel.label + ' by promoter and day', head: ['Promoter'].concat(dd).concat(['Total']), rows: pRows.map(function (x) {
        return [x.name].concat(dd.map(function (q) { var o = blank(); d.rows.forEach(function (r) { if (r[0] === q && r[1] === x.key) add(o, r); }); return Math.round(val(o, m) * 100) / 100; })).concat([Math.round(val(x.o, m) * 100) / 100]);
      }) };
    };
    var applyFilter = function (id, rows) { var q = (v.q[id] || '').toLowerCase(); return q ? rows.filter(function (r) { return String(r[0]).toLowerCase().indexOf(q) >= 0; }) : rows; };
    Array.prototype.forEach.call(el.querySelectorAll('[data-csv]'), function (b) {
      b.onclick = function () { var x = exportData(b.dataset.csv); csv(p.name + ' - ' + x.title + ' - ' + f + ' to ' + t, x.head, applyFilter(b.dataset.csv, x.rows)); };
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-pic]'), function (b) {
      b.onclick = function () {
        var id = b.dataset.pic, x = exportData(id);
        var rows = applyFilter(id, x.rows).slice(0, v.all[id] ? 40 : topN);
        var head = x.head.slice(0, 4), fm = ['', 'units', 'act', 'conv', 'sales'];
        sharePicture(p.name + ' · ' + x.title, period, head, rows.map(function (r) {
          return r.slice(0, 4).map(function (c, i) { if (!i) return c; var k = x.head[i]; return /Sales/.test(k) ? fmt(c, 'sales') : /Conversion/.test(k) ? fmt(c, 'conv') : /Share/.test(k) ? c + '%' : fmt(c, fm[i] || 'units'); });
        }));
      };
    });
  }

  window.SHN_PDASH = { load: load, drop: drop, tab: tab, dayRows: dayRows, calendar: calendar, addDays: addDays };
})();
