/* SHN LEB Events — web app: admin side, router, shared helpers (POS lives in pos.js) */
(function () {
  'use strict';

  var APP_VERSION = '1.35.0';
  var API_URL = (window.SHN_CONFIG && window.SHN_CONFIG.API_URL) || '';
  var TOKEN_KEY = 'shn-events-admin';
  var DRAFT_TABS = [
    { id: 'info', label: 'Info' },
    { id: 'breakeven', label: 'Break-even' }
  ];
  var TABS = [
    { id: 'info', label: 'Info' },
    { id: 'breakeven', label: 'Break-even' },
    { id: 'settings', label: 'Settings' },
    { id: 'inventory', label: 'Inventory' },
    { id: 'pos', label: 'POS' },
    { id: 'cash', label: 'Cash' },
    { id: 'shifts', label: 'Shifts & pay' },
    { id: 'payslips', label: 'Payslips' },
    { id: 'days', label: 'Days' },
    { id: 'customers', label: 'Customers' },
    { id: 'expenses', label: 'Expenses' },
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'pnl', label: 'P&L' },
    { id: 'learnings', label: 'Learnings' }
  ];
  var TAB_HINT = {
    inventory: 'Opening stock from the SHN Catalogue, demo units, refills and returns, external products and daily counts.',
    pos: 'Product list with pictures and search, seller buttons, discounts, USD/LBP payment and change, online and split payments.',
    cash: 'Drawer balance in USD and LBP, handovers and cash counts.',
    shifts: 'Clock in and out, hours and commissions per employee.',
    expenses: 'Rent, transport, bags, marketing and other event costs.',
    dashboard: 'Sales by day, category, game, seller and payment type, against daily targets.',
    pnl: 'Sales, COGS, staff cost, expenses, external products settlement and net profit.'
  };

  var app = document.getElementById('app');
  var topbarRight = document.getElementById('topbarRight');
  var state = { events: null, filter: 'all', event: null, inv: null, invQuery: '', invCat: '' };

  /* ---------------- storage (wrapped: some browsers block it) */
  function getToken() {
    try {
      var raw = localStorage.getItem(TOKEN_KEY);
      if (!raw) return null;
      var t = JSON.parse(raw);
      if (!t || !t.token || t.expires < Date.now()) return null;
      return t.token;
    } catch (e) { return memToken; }
  }
  var memToken = null;
  function setToken(token, expires) {
    memToken = token;
    try {
      if (token) localStorage.setItem(TOKEN_KEY, JSON.stringify({ token: token, expires: expires }));
      else localStorage.removeItem(TOKEN_KEY);
    } catch (e) { /* in-memory only */ }
  }

  /* ---------------- api */
  /* opts.token: send this token instead of the admin one; opts.quiet: don't redirect on auth errors */
  /* v1.27: some iPhones (signed in to Google in Safari) get the POST redirected before it reaches the server; the browser
     then sends a plain GET without the request, and the server only answers its health check ({app, version}).
     We spot that answer, retry the POST, and as a last resort send the request in the address (the server reads it there too). */
  var redirectLogged = false;
  function bareAnswer(res) { return res && res.ok && res.app && !('error' in res) && Object.keys(res).length <= 3; }
  function post(body, viaGet) {
    var json = JSON.stringify(body);
    var req = viaGet
      ? fetch(API_URL + (API_URL.indexOf('?') < 0 ? '?' : '&') + 'p=' + encodeURIComponent(json), { method: 'GET', redirect: 'follow' })
      : fetch(API_URL, { method: 'POST', body: json, redirect: 'follow' });
    return req.then(function (r) {
      if (!r.ok) { var e = new Error('The server did not answer (' + r.status + ').'); e.offline = true; throw e; }
      return r.json();
    }, function () {
      var e = new Error('No connection. Check the internet and try again.');
      e.offline = true;
      throw e;
    });
  }
  /* v1.32: a small spinning ↻ at the top while anything is being loaded or sent; grey "offline" when the server can't be reached */
  var busy = { n: 0, t: null, offline: false };
  function busyEl() {
    var el = document.getElementById('bgSync');
    if (!el) {
      el = document.createElement('div');
      el.id = 'bgSync'; el.className = 'bg-sync'; el.setAttribute('aria-live', 'polite');
      el.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg><span></span>';
      document.body.appendChild(el);
    }
    return el;
  }
  function busyDraw() {
    var el = busyEl();
    var on = busy.n > 0;
    el.classList.toggle('on', on || busy.offline);
    el.classList.toggle('spin', on);
    el.classList.toggle('off', !on && busy.offline);
    el.querySelector('span').textContent = !on && busy.offline ? 'offline' : '';
    el.title = on ? 'Updating…' : busy.offline ? 'Offline: what you enter is kept on this device and sent later' : '';
  }
  function busyStart() { busy.n++; if (!busy.t) busy.t = setTimeout(function () { busy.t = null; busyDraw(); }, 350); }
  function busyEnd(offline) {
    busy.n = Math.max(0, busy.n - 1);
    if (offline !== undefined) busy.offline = offline;
    if (!busy.n && busy.t) { clearTimeout(busy.t); busy.t = null; }
    busyDraw();
  }
  window.addEventListener('online', function () { busy.offline = false; busyDraw(); });
  window.addEventListener('offline', function () { busy.offline = true; busyDraw(); });

  function api(action, data, opts) {
    opts = opts || {};
    busyStart();
    return apiInner(action, data, opts).then(function (res) { busyEnd(false); return res; }, function (err) { busyEnd(!!(err && err.offline)); throw err; });
  }
  function apiInner(action, data, opts) {
    var body = Object.assign({ action: action, token: opts.token || getToken() }, data || {});
    var tries = 0;
    function attempt() {
      var viaGet = tries >= 2 && JSON.stringify(body).length < 6000;
      return post(body, viaGet).then(function (res) {
        if (action !== 'ping' && bareAnswer(res)) {
          tries++;
          if (tries <= 2 || (tries === 3 && JSON.stringify(body).length < 6000)) {
            return new Promise(function (ok) { setTimeout(ok, 400 * tries); }).then(attempt);
          }
          var e = new Error('The server answered without the ' + (action === 'posData' ? 'product list' : 'result') + '. Try again.');
          e.offline = true; e.detail = action + ': request lost on the way (' + tries + ' tries)';
          throw e;
        }
        if (tries && !redirectLogged) {
          redirectLogged = true;
          reportError(new Error('Request redirected, recovered'), { where: 'api: ' + action, eventId: body.eventId || '' , detail: 'tries: ' + tries + (tries >= 3 ? ' (sent in the address)' : '') });
        }
        return res;
      });
    }
    return attempt().then(function (res) {
      if (res && res.version) noteVersion(res.version, false);
      if (!res.ok) {
        if (res.code === 'auth' && !opts.token && !opts.quiet) { setToken(null); go('#/login'); }
        var err = new Error(res.error || 'Something went wrong.');
        err.code = res.code;
        if (res.detail) err.detail = res.detail;
        throw err;
      }
      return res;
    });
  }

  /* ---------------- v1.30: new version pop-up. The page checks version.json every 5 minutes and when it comes back on screen;
     the server's own version is checked on every answer. Refreshing waits for a sale or count to finish and for the queue to be sent. */
  var upd = { avail: '', required: false, later: 0, going: false };
  function cmpVer(a, b) {
    a = String(a || '0').split('.').map(Number); b = String(b || '0').split('.').map(Number);
    for (var i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) - (b[i] || 0);
    return 0;
  }
  function noteVersion(v, required) {
    if (!v || cmpVer(v, APP_VERSION) <= 0) return;
    if (cmpVer(v, upd.avail) >= 0) upd.avail = v;
    if (required) upd.required = true;
    showUpdate();
  }
  function checkVersion() {
    if (!window.fetch || location.protocol === 'file:') return;
    fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { if (j) noteVersion(j.version, !!j.required && cmpVer(j.version, APP_VERSION) > 0); }).catch(function () {});
  }
  function busyApp() {
    if (window.SHN_POS && window.SHN_POS.busy && window.SHN_POS.busy()) return true;
    if (window.SHN_PROMO && window.SHN_PROMO.busy && window.SHN_PROMO.busy()) return true;
    var a = document.activeElement;
    return !!(a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.value);
  }
  function waitingApp() {
    return (window.SHN_POS && window.SHN_POS.waiting ? window.SHN_POS.waiting() : 0) + (window.SHN_PROMO && window.SHN_PROMO.waiting ? window.SHN_PROMO.waiting() : 0);
  }
  function flushApp() {
    return Promise.all([window.SHN_POS && window.SHN_POS.flushNow ? window.SHN_POS.flushNow() : null,
      window.SHN_PROMO && window.SHN_PROMO.flushNow ? window.SHN_PROMO.flushNow() : null]).catch(function () {});
  }
  function showUpdate(msg) {
    if (!upd.avail || upd.going && !msg) return;
    if (!upd.required && !msg && Date.now() < upd.later) return;
    var bar = document.getElementById('updBar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'updBar'; bar.className = 'upd-bar';
      document.body.appendChild(bar);
    }
    bar.innerHTML = '<div class="upd-txt"><b>' + (upd.required ? 'An important update is ready' : 'A new version is ready') + '</b>' +
      '<span>' + esc(msg || ('v' + upd.avail + (upd.required ? ' · it installs as soon as nothing is in progress' : ''))) + '</span></div>' +
      (upd.required || upd.going ? '' : '<button class="btn btn-ghost btn-sm" id="updLater">Later</button>') +
      '<button class="btn btn-accent btn-sm" id="updNow"' + (upd.going ? ' disabled' : '') + '>Refresh now</button>';
    var l = document.getElementById('updLater');
    if (l) l.onclick = function () { upd.later = Date.now() + 10 * 60000; bar.remove(); };
    document.getElementById('updNow').onclick = function () { refreshApp(); };
    if (upd.required && !upd.going && Date.now() - (upd.lastAuto || 0) > 30000) { upd.lastAuto = Date.now(); setTimeout(function () { refreshApp(true); }, 1500); }
  }
  function refreshApp(auto) {
    if (busyApp()) {
      if (!auto) toast('Finish the sale or count first: the app refreshes right after.');
      upd.going = true;
      showUpdate('Waiting for the sale or count to finish…');
      return setTimeout(function () { upd.going = false; refreshApp(true); }, 4000);
    }
    upd.going = true;
    showUpdate('Sending what is saved on this phone…');
    flushApp().then(function () {
      var n = waitingApp();
      if (n && !navigator.onLine) {
        showUpdate('Waiting for internet to send ' + n + (n === 1 ? ' item' : ' items') + ' first…');
        window.addEventListener('online', function once() { window.removeEventListener('online', once); upd.going = false; refreshApp(true); });
        return;
      }
      if (n) { upd.going = false; showUpdate(n + (n === 1 ? ' item' : ' items') + ' could not be sent yet. Try again in a moment.'); return; }
      location.reload();
    });
  }
  (function () { var v = document.getElementById('appVer'); if (v) v.textContent = 'SHN LEB Events · v' + APP_VERSION; })();
  setTimeout(checkVersion, 20000);
  setInterval(checkVersion, 5 * 60000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) checkVersion(); });

  /* ---------------- helpers */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function parseDay(iso) {
    var p = String(iso || '').split('-');
    if (p.length !== 3) return null;
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }
  function fmtDay(iso, withYear) {
    var d = parseDay(iso);
    if (!d || isNaN(d)) return '';
    return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + (withYear ? ' ' + d.getFullYear() : '');
  }
  function fmtRange(a, b) {
    if (a === b) return fmtDay(a, true);
    var da = parseDay(a), db = parseDay(b);
    var sameYear = da && db && da.getFullYear() === db.getFullYear();
    return fmtDay(a, !sameYear) + ' – ' + fmtDay(b, true);
  }
  function todayIso() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function phase(ev) {
    if (ev.status === 'Draft') return { key: 'draft', label: 'Draft' };
    if (ev.status === 'Closed') return { key: 'closed', label: 'Closed' };
    var t = todayIso();
    if (t < ev.startDate) return { key: 'upcoming', label: 'Upcoming' };
    if (t > ev.endDate) return { key: 'ended', label: 'Ended' };
    return { key: 'live', label: 'Live' };
  }
  function num(n) { return Number(n || 0).toLocaleString('en-US'); }
  /* a number for a text box: thousands commas, '' when empty */
  function numIn(v) { return v === '' || v == null || isNaN(Number(v)) ? '' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }); }
  function money(n) { n = Number(n || 0); return '$' + n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }); }

  var toastTimer;
  function toast(msg, bad) {
    var el = document.getElementById('toast');
    el.textContent = msg;
    el.className = 'toast' + (bad ? ' bad' : '');
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 3200);
  }
  function loading(text) {
    app.innerHTML = '<div class="loading"><div class="spinner"></div><div>' + esc(text || 'Loading…') + '</div></div>';
  }
  function go(hash) {
    if (location.hash === hash) render(); else location.hash = hash;
  }

  /* ---------------- manager approvals: requests from the staff links, checked every 30 s while the portal is open */
  var approvals = { pending: [], recent: [] }, apTimer = null, baseTitle = 'Events';
  /* the browser tab says what the page is: "Events", "NDU Christmas Fiesta 2026", "Christmas 2026 · Promoters", "… · Staff" */
  function setTitle(t) { baseTitle = t || 'Events'; applyTitle(); }
  function applyTitle() { var n = approvals.pending.length; document.title = (n ? '(' + n + ') ' : '') + baseTitle; }
  function pollApprovals() {
    if (!getToken() || staffEvent || promoLink) return;
    api('listApprovals', {}, { quiet: true }).then(function (res) { approvals = res.approvals || approvals; drawBell(); }).catch(function () { /* next time */ });
  }
  function drawBell() {
    var n = approvals.pending.length;
    var b = document.getElementById('topBell');
    if (b) { b.classList.toggle('has', n > 0); b.querySelector('b').textContent = n ? String(n) : ''; }
    applyTitle();
    var panel = document.getElementById('apPanel');
    if (panel) panel.innerHTML = approvalsHtml();
    if (panel) wireApprovals(panel);
  }
  function approvalsHtml() {
    var p = approvals.pending, r = approvals.recent;
    var row = function (x, live) {
      return '<div class="ap-row' + (live ? ' live' : '') + '"><div class="ap-main"><b>' + (x.kind === 'Skip closing' ? 'Skip day closing (break)' : esc(x.kind === 'Return' ? 'Return' : 'Discount') + ' · ' + money(x.amount)) + '</b> <span class="small muted">' + esc(x.event) + '</span>' +
        '<div>' + esc(x.reason) + '</div><div class="small muted">Asked by ' + esc(x.by || '–') + ' at ' + esc(String(x.at).slice(11, 16)) + (live ? '' : ' · ' + esc(x.status) + (x.decidedAt ? ' at ' + esc(String(x.decidedAt).slice(11, 16)) : '')) + '</div></div>' +
        (live ? '<div class="ap-btns"><button class="btn btn-ghost btn-sm" data-ap-no="' + esc(x.id) + '">Decline</button><button class="btn btn-accent btn-sm" data-ap-yes="' + esc(x.id) + '">Approve</button></div>' : '') + '</div>';
    };
    return (p.length ? p.map(function (x) { return row(x, true); }).join('') : '<p class="muted">No request waiting.</p>') +
      (r.length ? '<h3 class="rs-title" style="margin-top:16px">Recent</h3>' + r.map(function (x) { return row(x, false); }).join('') : '');
  }
  function wireApprovals(box) {
    Array.prototype.forEach.call(box.querySelectorAll('[data-ap-yes],[data-ap-no]'), function (b) {
      b.onclick = function () {
        var idv = b.getAttribute('data-ap-yes') || b.getAttribute('data-ap-no');
        var yes = !!b.getAttribute('data-ap-yes');
        b.disabled = true;
        api('decideApproval', { id: idv, decision: yes ? 'Approved' : 'Declined' }).then(function (res) {
          approvals = res.approvals; drawBell(); toast(yes ? 'Approved.' : 'Declined.');
        }).catch(function (e) { b.disabled = false; toast(e.message, true); pollApprovals(); });
      };
    });
  }
  function openApprovals() {
    var wrap = document.createElement('div');
    wrap.className = 'dialog-backdrop';
    wrap.innerHTML = '<div class="card dialog ap-dialog"><div class="ap-head"><h2>Manager approvals</h2><button class="link-btn" data-x>Close</button></div>' +
      '<p class="small muted" style="margin-top:0">Requests from the staff links instead of the manager PIN. A request still waiting when the day closes expires.</p>' +
      '<div id="apPanel">' + approvalsHtml() + '</div></div>';
    document.body.appendChild(wrap);
    var close = function () { wrap.remove(); };
    wrap.querySelector('[data-x]').onclick = close;
    wrap.addEventListener('click', function (e) { if (e.target === wrap) close(); });
    wireApprovals(wrap);
    pollApprovals();
  }

  /* the master sheet's address comes with the login and the events list; the header link shows as soon as it is known */
  function rememberMaster(url) {
    if (!url) return;
    var had = '';
    try { had = localStorage.getItem('shn-master-url') || ''; localStorage.setItem('shn-master-url', url); } catch (e) { /* ignore */ }
    if (had !== url && getToken() && !staffEvent && !promoLink) setTopbar();
  }

  function setTopbar() {
    var master = '';
    try { master = localStorage.getItem('shn-master-url') || ''; } catch (e) { master = ''; }
    topbarRight.innerHTML = getToken()
      ? (master ? '<a class="topbar-master" href="' + esc(master) + '" target="_blank" rel="noopener" title="Open the master Google Sheet"><span>Master</span> <span>sheet</span></a>' : '') +
        '<button class="topbar-bell" id="topBell" aria-label="Manager approvals" title="Manager approvals"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg><b></b></button>' +
        '<button class="topbar-refresh" id="topRefresh" aria-label="Refresh" title="Read the Google Sheets again">↻</button>' +
        '<button class="topbar-out" id="signOut" aria-label="Sign out" title="Sign out">' +
        '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg><span>Sign out</span></button>'
      : '';
    var bell = document.getElementById('topBell');
    if (bell) {
      bell.onclick = openApprovals;
      drawBell();
      if (!apTimer) { apTimer = setInterval(pollApprovals, 30000); pollApprovals(); }
    }
    var rf = document.getElementById('topRefresh');
    if (rf) rf.onclick = function () {
      rf.classList.add('spin');
      state.events = null; state.event = null; state.report = null; state.inv = null; state.pnl = null;
      if (window.SHN_PROMO) window.SHN_PROMO.reset();
      render();
      setTimeout(function () { rf.classList.remove('spin'); }, 900);
    };
    var b = document.getElementById('signOut');
    if (b) b.onclick = function () {
      setToken(null); state.events = null; if (window.SHN_PROMO) window.SHN_PROMO.reset();
      clearInterval(apTimer); apTimer = null; approvals = { pending: [], recent: [] }; applyTitle();
      try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf('shn-cache-') === 0) localStorage.removeItem(k); }); } catch (e) { /* ignore */ }
      go('#/login');
    };
  }

  /* ---------------- views */
  function viewNotConfigured() {
    app.innerHTML =
      '<div class="login-wrap"><div class="card login-card">' +
      '<h1>Almost there</h1>' +
      '<p class="muted">The app is not connected to the back office yet. Paste the Apps Script web app URL into <code>config.js</code>.</p>' +
      '</div></div>';
  }

  function viewLogin() {
    setTitle('Sign in');
    app.innerHTML =
      '<div class="login-wrap"><form class="card login-card" id="loginForm" autocomplete="on">' +
      '<img class="login-logo" src="assets/logo-dark.png" alt="Superheated Neurons">' +
      '<h1>Management sign in</h1>' +
      '<p class="muted">SHN LEB Events: create and manage events.</p>' +
      '<div id="loginError"></div>' +
      '<div class="field"><label for="pw">Password</label>' +
      '<input class="input" id="pw" type="password" autocomplete="current-password" required autofocus></div>' +
      '<button class="btn btn-primary btn-block" id="loginBtn" type="submit">Sign in</button>' +
      '</form></div>';
    document.getElementById('loginForm').onsubmit = function (e) {
      e.preventDefault();
      var btn = document.getElementById('loginBtn');
      btn.disabled = true; btn.textContent = 'Signing in…';
      api('adminLogin', { password: document.getElementById('pw').value })
        .then(function (res) {
          setToken(res.token, res.expires);
          rememberMaster(res.masterUrl);
          go('#/');
        })
        .catch(function (err) {
          document.getElementById('loginError').innerHTML = '<div class="form-error">' + esc(err.message) + '</div>';
          btn.disabled = false; btn.textContent = 'Sign in';
        });
    };
  }

  function viewHome() {
    setTitle('Events');
    if (!state.events) {
      state.overview = null;
      // the list saved on this device shows at once; the fresh one replaces it when it arrives
      var cached = null;
      try { cached = JSON.parse(localStorage.getItem('shn-cache-events') || 'null'); } catch (e) { cached = null; }
      var fetch = api('listEvents').then(function (res) {
        rememberMaster(res.masterUrl);
        var fresh = JSON.stringify(res.events || []);
        try { localStorage.setItem('shn-cache-events', fresh); } catch (e) { /* full */ }
        if (!cached || JSON.stringify(cached) !== fresh) {
          state.events = res.events || [];
          if ((location.hash || '#/') === '#/' && !document.querySelector('.dialog-backdrop')) viewHome();
        }
      });
      if (cached) { state.events = cached; fetch.catch(function (err) { toast('Could not refresh: ' + err.message, true); }); }
      else { loading('Loading events…'); fetch.catch(function (err) { showError(err); }); return; }
    }
    var events = state.events.slice().sort(function (a, b) {
      var order = { live: 0, draft: 1, upcoming: 2, ended: 3, closed: 4 };
      var pa = order[phase(a).key], pb = order[phase(b).key];
      if (pa !== pb) return pa - pb;
      return pa <= 2 ? (a.startDate < b.startDate ? -1 : 1) : (a.startDate > b.startDate ? -1 : 1);
    });
    var counts = { all: events.length, live: 0, draft: 0, upcoming: 0, past: 0 };
    events.forEach(function (e) {
      var k = phase(e).key;
      if (k === 'live' || k === 'draft' || k === 'upcoming') counts[k]++; else counts.past++;
    });
    var shown = events.filter(function (e) {
      var k = phase(e).key;
      if (state.filter === 'all') return true;
      if (state.filter === 'past') return k === 'ended' || k === 'closed';
      return k === state.filter;
    });
    var chips = [['all', 'All'], ['live', 'Live'], ['draft', 'Drafts'], ['upcoming', 'Upcoming'], ['past', 'Past']].map(function (c) {
      return '<button class="chip' + (state.filter === c[0] ? ' active' : '') + '" data-filter="' + c[0] + '">' +
        c[1] + '<span class="count">' + counts[c[0]] + '</span></button>';
    }).join('');

    var body;
    if (!events.length) {
      body = '<div class="card empty"><h2>No events yet</h2><p class="muted">Create your first event as a draft: fill its info and break-even, then launch it to get its Google Sheet, PIN and staff link.</p>' +
        '<button class="btn btn-accent" data-new>+ New event</button></div>';
    } else if (!shown.length) {
      body = '<div class="card empty"><p class="muted">No events here.</p></div>';
    } else {
      body = '<div class="grid">' + shown.map(cardHtml).join('') + '</div>';
    }

    app.innerHTML =
      sectionNav('events') +
      '<div class="page-head"><h1>Events</h1><div class="head-actions"><a class="btn btn-ghost" href="#/payslips">Combined payslip</a><button class="btn btn-accent" data-new>+ New event</button></div></div>' +
      '<div id="overview"></div><div id="catIssues"></div>' +
      (events.length ? '<div class="chips">' + chips + '</div>' : '') + body;
    drawOverview();
    drawCatIssues();

    Array.prototype.forEach.call(app.querySelectorAll('[data-filter]'), function (b) {
      b.onclick = function () { state.filter = b.getAttribute('data-filter'); viewHome(); };
    });
    Array.prototype.forEach.call(app.querySelectorAll('[data-new]'), function (b) {
      b.onclick = function (e) { e.stopPropagation(); events.length ? newMenu(b, events) : openNewEvent(); };
    });
  }

  /* + New event: a small menu (new / duplicate an event) */
  function newMenu(btn, events) {
    var old = document.getElementById('newMenu');
    if (old) { old.remove(); return; }
    var m = document.createElement('div');
    m.id = 'newMenu'; m.className = 'pop-menu'; m.setAttribute('role', 'menu');
    m.innerHTML = '<button role="menuitem" data-m="new"><b>New event</b><span>Start from scratch</span></button>' +
      '<button role="menuitem" data-m="dup"><b>Duplicate an event</b><span>Copy from a previous event</span></button>';
    document.body.appendChild(m);
    var r = btn.getBoundingClientRect();
    m.style.top = (window.scrollY + r.bottom + 6) + 'px';
    m.style.right = Math.max(8, document.documentElement.clientWidth - r.right) + 'px';
    var off = function (e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('click', off, true); } };
    setTimeout(function () { document.addEventListener('click', off, true); }, 0);
    m.querySelector('[data-m="new"]').onclick = function () { m.remove(); document.removeEventListener('click', off, true); openNewEvent(); };
    m.querySelector('[data-m="dup"]').onclick = function () { m.remove(); document.removeEventListener('click', off, true); openDuplicate(null, events); };
  }

  /* Events | Promoters switch at the top of the management pages */
  function sectionNav(active) {
    return '<nav class="section-nav">' + [['events', '#/', 'Events'], ['promoters', '#/promoters', 'Promoters']].map(function (x) {
      return '<a class="' + (x[0] === active ? 'active' : '') + '" href="' + x[1] + '">' + x[2] + '</a>';
    }).join('') + '</nav>';
  }

  /* v1.27: games in the SHN Catalogue missing a price, barcode, Unit / Case, Product Line or website picture */
  function drawCatIssues() {
    var el = document.getElementById('catIssues');
    if (!el) return;
    var show = function (list) {
      el = document.getElementById('catIssues');
      if (!el) return;
      if (!list || !list.length) { el.innerHTML = ''; return; }
      el.innerHTML = '<details class="card pg-warn cat-issues"><summary><b>SHN Catalogue: ' + list.length + (list.length === 1 ? ' game needs' : ' games need') + ' attention</b> ' +
        '<span class="small">new games, and games in an open event or a project</span></summary><div class="table-wrap"><table class="tbl"><thead><tr><th>Game</th><th>Ref</th><th>Missing</th><th class="num">Row</th></tr></thead><tbody>' +
        list.map(function (x) { return '<tr><td><b>' + esc(x.name) + '</b>' + (x.isNew ? ' <span class="tag">New</span>' : '') + '</td><td class="muted">' + esc(x.ref) + '</td><td>' + esc(x.missing.join(', ')) + '</td><td class="num">' + x.row + '</td></tr>'; }).join('') +
        '</tbody></table></div><p class="small muted" style="margin:8px 0 0">Fix them in the SHN Catalogue, then use <b>Refresh catalogue</b> in an event\'s Settings or a project\'s Games tab.</p></details>';
    };
    if (state.catIssues) return show(state.catIssues);
    api('catalogueIssues', {}, { quiet: true }).then(function (res) { state.catIssues = res.issues || []; show(state.catIssues); }).catch(function () {});
  }

  /* running events: today's figures, drawer and warnings */
  function drawOverview() {
    var el = document.getElementById('overview');
    if (!el) return;
    var live = (state.events || []).filter(function (e) { return phase(e).key === 'live'; });
    if (!live.length) { el.innerHTML = ''; return; }
    if (!state.overview || state.overview.at < Date.now() - 60000) {
      if (!state.overview) el.innerHTML = '<div class="card card-pad muted small">Loading today\'s figures…</div>';
      api('overview').then(function (res) {
        state.overview = { at: Date.now(), list: res.overview || [] };
        drawOverview();
      }).catch(function () { el.innerHTML = ''; });
      if (!state.overview) return;
    }
    var list = state.overview.list;
    if (!list.length) { el.innerHTML = ''; return; }
    el.innerHTML = '<h2 class="section-title" style="margin-top:0">Running now</h2><div class="ov-grid">' + list.map(function (o) {
      if (o.error) return '<div class="card ov-card"><b>' + esc(o.name) + '</b><div class="small neg">' + esc(o.error) + '</div></div>';
      var hit = o.targetSales ? (o.sales >= o.targetSales ? ' <span class="good-t">✓ target</span>' : ' <span class="muted">of ' + money(o.targetSales) + '</span>') : '';
      return '<a class="card ov-card' + (o.cashWarn ? ' warn' : '') + '" href="#/event/' + encodeURIComponent(o.id) + '/dashboard">' +
        '<div class="ov-top"><b>' + esc(o.name) + '</b><span class="pill ' + (o.dayOpen ? 'pill-live' : 'pill-closed') + '">' + (o.dayOpen ? 'Day ' + o.dayNumber + ' open' : 'Day closed') + '</span></div>' +
        '<div class="ov-nums"><div><div class="k">Today</div><div class="v">' + money(o.sales) + hit + '</div><div class="pref">' + num(o.units) + ' units · ' + num(o.tickets) + ' sales</div></div>' +
        '<div><div class="k">Drawer</div><div class="v' + (o.cashWarn ? ' neg' : '') + '">' + money(o.cash.usd) + '</div><div class="pref' + (o.cashWarn ? ' neg' : '') + '">' + num(o.cash.lbp) + ' LBP</div></div></div>' +
        (o.cashWarn ? '<div class="ov-warn">Too much cash in the drawer: ask for a handover.</div>' : '') +
        '<div class="small muted">' + (o.onShift.length ? 'On shift: ' + esc(o.onShift.join(', ')) : 'Nobody clocked in') +
        (o.refills ? ' · <span class="warn-text">' + o.refills + ' refill request' + (o.refills === 1 ? '' : 's') + '</span>' : '') + '</div></a>';
    }).join('') + '</div>';
  }

  function cardHtml(ev) {
    var p = phase(ev);
    return '<a class="card event-card" href="#/event/' + encodeURIComponent(ev.id) + '/' + (ev.status === 'Draft' ? 'info' : 'settings') + '">' +
      '<div class="event-card-top"><h3>' + esc(ev.name) + '</h3><span class="pill pill-' + p.key + '">' + p.label + '</span></div>' +
      '<div class="event-meta">' +
      '<div>' + esc(fmtRange(ev.startDate, ev.endDate)) + '</div>' +
      (ev.venue ? '<div>' + esc(ev.venue) + '</div>' : '') +
      '</div>' +
      '<div><span class="tag">' + esc(ev.type) + '</span></div>' +
      '</a>';
  }

  function openNewEvent() {
    var t = todayIso();
    var wrap = document.createElement('div');
    wrap.className = 'dialog-backdrop';
    wrap.innerHTML =
      '<form class="card dialog" id="newForm" role="dialog" aria-modal="true" aria-labelledby="newTitle">' +
      '<h2 id="newTitle">New event</h2>' +
      '<div id="newError"></div>' +
      '<div class="field"><label for="evName">Event name</label><input class="input" id="evName" required maxlength="80" placeholder="e.g. Sassine Christmas Market 2026"></div>' +
      '<div class="row-2">' +
      '<div class="field"><label for="evType">Type</label><select class="input" id="evType"><option>Sales</option><option>Awareness</option></select></div>' +
      '<div class="field"><label for="evVenue">Venue</label><input class="input" id="evVenue" maxlength="80" placeholder="e.g. Sassine Square"></div>' +
      '</div>' +
      '<div class="row-2">' +
      '<div class="field"><label for="evStart">Start date</label><input class="input" id="evStart" type="date" required value="' + t + '"></div>' +
      '<div class="field"><label for="evEnd">End date</label><input class="input" id="evEnd" type="date" required value="' + t + '"></div>' +
      '</div>' +
      '<p class="muted small">Creates a draft. Fill its info and break-even, then press Launch event: that creates its Google Sheet and PIN.</p>' +
      '<div class="dialog-actions"><button type="button" class="btn btn-ghost" id="newCancel">Cancel</button>' +
      '<button type="submit" class="btn btn-primary" id="newSubmit">Create event</button></div>' +
      '</form>';
    document.body.appendChild(wrap);
    var close = function () { wrap.remove(); };
    document.getElementById('newCancel').onclick = close;
    wrap.addEventListener('click', function (e) { if (e.target === wrap) close(); });
    document.getElementById('evStart').onchange = function () {
      var end = document.getElementById('evEnd');
      if (end.value < this.value) end.value = this.value;
    };
    setTimeout(function () { document.getElementById('evName').focus(); }, 30);

    document.getElementById('newForm').onsubmit = function (e) {
      e.preventDefault();
      var data = {
        name: document.getElementById('evName').value.trim(),
        type: document.getElementById('evType').value,
        venue: document.getElementById('evVenue').value.trim(),
        startDate: document.getElementById('evStart').value,
        endDate: document.getElementById('evEnd').value
      };
      var errBox = document.getElementById('newError');
      if (data.endDate < data.startDate) {
        errBox.innerHTML = '<div class="form-error">The end date is before the start date.</div>';
        return;
      }
      var btn = document.getElementById('newSubmit');
      btn.disabled = true; btn.textContent = 'Creating…';
      api('createEvent', data).then(function (res) {
        close();
        if (state.events) state.events.push(res.event);
        state.event = null;
        toast('Draft created.');
        go('#/event/' + encodeURIComponent(res.event.id) + '/info');
      }).catch(function (err) {
        errBox.innerHTML = '<div class="form-error">' + esc(err.message) + '</div>';
        btn.disabled = false; btn.textContent = 'Create event';
      });
    };
  }

  function viewEvent(id, tab) {
    if (!state.event || state.event.id !== id) {
      state.inv = null;
      state.report = null;
      state.pnl = null;
      loading('Opening event…');
      api('getEvent', { id: id }).then(function (res) {
        state.event = res.event;
        viewEvent(id, tab);
      }).catch(function (err) { showError(err, true); });
      return;
    }
    var ev = state.event;
    setTitle(ev.name);
    var draft = ev.status === 'Draft';
    var list = draft ? DRAFT_TABS : TABS;
    if (!list.some(function (t) { return t.id === tab; })) return go('#/event/' + encodeURIComponent(ev.id) + '/' + list[0].id);
    var p = phase(ev);
    var tabs = list.map(function (t) {
      return '<a class="tab' + (t.id === tab ? ' active' : '') + '" href="#/event/' + encodeURIComponent(ev.id) + '/' + t.id + '">' + esc(t.label) + '</a>';
    }).join('');

    app.innerHTML =
      '<a class="back" href="#/">‹ All events</a>' +
      '<div class="event-head"><div>' +
      '<h1>' + esc(ev.name) + '</h1>' +
      '<div class="event-sub"><span class="pill pill-' + p.key + '">' + p.label + '</span>' +
      '<span>' + esc(fmtRange(ev.startDate, ev.endDate)) + '</span>' +
      (ev.venue ? '<span>' + esc(ev.venue) + '</span>' : '') +
      '<span class="tag">' + esc(ev.type) + '</span></div>' +
      '</div><div class="event-actions">' +
      (draft
        ? '<button class="btn btn-accent" id="launchBtn">Launch event</button>' +
          '<button class="btn btn-ghost" id="dupBtn">Duplicate</button>' +
          '<button class="btn btn-danger" id="delBtn">Delete draft</button>'
        : '<a class="btn btn-ghost" href="' + esc(ev.sheetUrl) + '" target="_blank" rel="noopener">Open Google Sheet</a>' +
          '<button class="btn btn-ghost" id="dupBtn">Duplicate</button>' +
          (ev.status === 'Closed'
            ? '<button class="btn btn-ghost" id="statusBtn">Reopen event</button>'
            : '<button class="btn btn-danger" id="statusBtn">Close event</button>')) +
      '</div></div>' +
      (draft ? '<div class="note">This event is a <b>draft</b>: it has no Google Sheet, PIN or staff link yet. Use Info and Break-even to decide, then <b>Launch event</b>.' +
        (ev.copyFrom ? ' Products, quantities, demo units and staff will be copied from the event it was duplicated from.' : '') + '</div>' : '') +
      '<nav class="tabs" aria-label="Event sections">' + tabs + '</nav>' +
      '<section id="tabBody"></section>';

    var sb = document.getElementById('statusBtn');
    if (sb) sb.onclick = function () {
      var closing = ev.status !== 'Closed';
      if (closing && !confirmClose()) return;
      var btn = this; btn.disabled = true;
      api('setEventStatus', { id: ev.id, status: closing ? 'Closed' : 'Open' }).then(function (res) {
        ev.status = res.event.status;
        if (state.events) state.events.forEach(function (e) { if (e.id === ev.id) e.status = ev.status; });
        toast(closing ? 'Event closed. The PIN no longer works.' : 'Event reopened.');
        viewEvent(id, tab);
      }).catch(function (err) { btn.disabled = false; toast(err.message, true); });
    };
    var lb = document.getElementById('launchBtn');
    if (lb) lb.onclick = function () {
      if (!window.confirm('Launch "' + ev.name + '"? This creates its Google Sheet (' + ev.startDate.replace(/-/g, '') + ' - ' + ev.name + ') with a PIN. Takes about 10 seconds.')) return;
      lb.disabled = true; lb.textContent = 'Launching…';
      api('launchEvent', { id: ev.id }).then(function (res) {
        state.event = res.event; state.events = null;
        toast('Event launched. Its Google Sheet is ready.');
        go('#/event/' + encodeURIComponent(ev.id) + '/settings');
      }).catch(function (err) { lb.disabled = false; lb.textContent = 'Launch event'; toast(err.message, true); });
    };
    var db = document.getElementById('delBtn');
    if (db) db.onclick = function () {
      if (!window.confirm('Delete the draft "' + ev.name + '"? Its info and break-even are lost.')) return;
      db.disabled = true;
      api('deleteDraft', { id: ev.id }).then(function () {
        state.events = null; state.event = null; toast('Draft deleted.'); go('#/');
      }).catch(function (err) { db.disabled = false; toast(err.message, true); });
    };
    document.getElementById('dupBtn').onclick = function () { openDuplicate(ev); };

    // tab bar: keep where it was, then bring the open tab to the middle
    var nav = app.querySelector('.tabs'), act = nav && nav.querySelector('.tab.active');
    if (nav) {
      nav.scrollLeft = state.tabScroll || 0;
      if (act) nav.scrollTo({ left: Math.max(0, act.offsetLeft - (nav.clientWidth - act.offsetWidth) / 2), behavior: 'smooth' });
      nav.addEventListener('scroll', function () { state.tabScroll = nav.scrollLeft; });
    }
    var body = document.getElementById('tabBody');
    if (tab === 'info') viewInfo(body, ev);
    else if (tab === 'breakeven') viewBreakeven(body, ev);
    else if (tab === 'settings') viewSettings(body, ev);
    else if (tab === 'inventory') viewInventory(body, ev);
    else if (tab === 'pos') window.SHN_POS.mount(body, { eventId: ev.id, token: getToken(), admin: true });
    else if (tab === 'cash' || tab === 'shifts' || tab === 'payslips' || tab === 'days' || tab === 'customers') viewReport(body, ev, tab);
    else if (tab === 'expenses' || tab === 'dashboard' || tab === 'pnl') viewPnl(body, ev, tab);
    else if (tab === 'learnings') viewLearnings(body, ev);
  }

  function confirmClose() {
    return window.confirm('Close this event? Staff will no longer be able to use its PIN. You can reopen it later.');
  }

  var DUP_PARTS = [
    ['info', 'Info details', 'Description, stand, organizer, setup and teardown, notes'],
    ['targets', 'Targets & focus games', 'The objectives with their targets, and the focus games'],
    ['breakeven', 'Break-even', 'The break-even simulation'],
    ['products', 'Products', 'The event\'s product list'],
    ['qty', 'Opening quantities', 'Only with Products; otherwise quantities start empty'],
    ['demo', 'Demo units', 'Demo quantities (their products come along)'],
    ['materials', 'Tools & materials', 'The packing list of tools and materials'],
    ['consignment', 'Consignment products', 'The external products'],
    ['staff', 'Staff', 'Active staff: names, hourly rates, commissions'],
    ['settings', 'Event settings', 'Exchange rate, opening cash, max discount, threshold, daily targets, manager PIN']
  ];
  /* ev: the event to copy; or null with `list` (from + New event): pick it in "Copy from" */
  function openDuplicate(ev, list) {
    var wrap = document.createElement('div');
    wrap.className = 'dialog-backdrop';
    var pickList = (list || []).slice().sort(function (a, b) { return a.startDate > b.startDate ? -1 : 1; });
    ev = ev || pickList[0];
    wrap.innerHTML =
      '<form class="card dialog" id="dupForm" role="dialog" aria-modal="true">' +
      '<h2>Duplicate event</h2>' +
      (list ? '<div class="field"><label for="dFrom">Copy from</label><select class="input" id="dFrom">' + pickList.map(function (x) {
        return '<option value="' + esc(x.id) + '">' + esc(x.name) + (x.startDate ? ' · ' + esc(x.startDate.slice(0, 7)) : '') + (x.status === 'Draft' ? ' (draft)' : '') + '</option>';
      }).join('') + '</select></div>' : '') +
      '<p class="muted small" style="margin-top:0">Creates a new draft from <b id="dSrc">' + esc(ev.name) + '</b>. Tick what to bring over: the Info and Break-even parts are copied now, the rest when you launch the draft.</p>' +
      '<div id="dupError"></div>' +
      '<div class="field"><label for="dName">Event name</label><input class="input" id="dName" required maxlength="80" value="' + esc(ev.name) + '"></div>' +
      '<div class="field"><label for="dVenue">Venue</label><input class="input" id="dVenue" maxlength="80" value="' + esc(ev.venue) + '"></div>' +
      '<div class="row-2">' +
      '<div class="field"><label for="dStart">Start date</label><input class="input" id="dStart" type="date" required></div>' +
      '<div class="field"><label for="dEnd">End date</label><input class="input" id="dEnd" type="date" required></div>' +
      '</div>' +
      '<fieldset class="copy-pick"><legend>What to copy</legend>' + DUP_PARTS.map(function (o) {
        return '<label class="copy-opt"><input type="checkbox" data-copy="' + o[0] + '"> <span><b>' + o[1] + '</b><small class="muted">' + o[2] + '</small></span></label>';
      }).join('') + '<div class="small muted">Nothing ticked: a clean draft with the name, type and venue. Dates, day-by-day hours and the staff PIN are always new.</div></fieldset>' +
      '<div class="dialog-actions"><button type="button" class="btn btn-ghost" id="dupCancel">Cancel</button>' +
      '<button type="submit" class="btn btn-primary" id="dupGo">Create draft</button></div></form>';
    document.body.appendChild(wrap);
    var close = function () { wrap.remove(); };
    document.getElementById('dupCancel').onclick = close;
    wrap.addEventListener('click', function (e) { if (e.target === wrap) close(); });
    document.getElementById('dStart').onchange = function () { var e2 = document.getElementById('dEnd'); if (!e2.value || e2.value < this.value) e2.value = this.value; };
    var cb = function (k) { return wrap.querySelector('[data-copy="' + k + '"]'); };
    var from = document.getElementById('dFrom');
    if (from) from.onchange = function () {
      ev = pickList.filter(function (x) { return x.id === from.value; })[0] || ev;
      document.getElementById('dSrc').textContent = ev.name;
      document.getElementById('dName').value = ev.name;
      document.getElementById('dVenue').value = ev.venue || '';
    };
    cb('qty').onchange = function () { if (this.checked) cb('products').checked = true; };
    cb('products').onchange = function () { if (!this.checked) cb('qty').checked = false; };
    document.getElementById('dupForm').onsubmit = function (e) {
      e.preventDefault();
      var btn = document.getElementById('dupGo'); btn.disabled = true;
      api('duplicateEvent', { id: ev.id, name: document.getElementById('dName').value.trim(), venue: document.getElementById('dVenue').value.trim(),
        startDate: document.getElementById('dStart').value, endDate: document.getElementById('dEnd').value,
        copy: DUP_PARTS.reduce(function (o, p) { o[p[0]] = cb(p[0]).checked; return o; }, {}) }).then(function (res) {
        close(); state.events = null; state.event = null;
        toast('Draft created from ' + ev.name + '.');
        go('#/event/' + encodeURIComponent(res.event.id) + '/info');
      }).catch(function (err) { btn.disabled = false; document.getElementById('dupError').innerHTML = '<div class="form-error">' + esc(err.message) + '</div>'; });
    };
  }

  function staffLink(ev) {
    var base = location.origin + location.pathname.replace(/index\.html$/, '');
    return base + '?e=' + encodeURIComponent(ev.id);
  }

  function fmtStamp(ms) {
    var d = new Date(ms);
    return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ', ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function settingsHtml(ev) {
    var s = ev.settings || {};
    function item(k, v, isEmpty) {
      return '<div class="card kv-item"><div class="k">' + esc(k) + '</div><div class="v' + (isEmpty ? ' empty-v' : '') + '">' + v + '</div></div>';
    }
    return '' +
      '<div class="set-head"><div class="note">These values live in the <b>Settings</b> tab of the event\'s Google Sheet. Change them here with <b>Edit</b>, or in the sheet (then tap ↻). Name, dates, venue and opening hours are edited in <b>Info</b>.</div>' +
      '<div class="set-btns"><button class="btn btn-ghost" id="setCat" title="Adds games new in the SHN Catalogue, and reads new barcodes and pictures. Prices already in the event stay locked.">Refresh catalogue</button><button class="btn btn-primary" id="setEdit">Edit</button></div></div>' +
      '<h2 class="section-title">Event</h2>' +
      '<div class="kv">' +
      item('Dates', esc(fmtRange(ev.startDate, ev.endDate))) +
      item('Opening hours', s.openingHours ? esc(s.openingHours) : 'Not set', !s.openingHours) +
      item('Exchange rate', s.fxRate ? num(s.fxRate) + ' LBP / $' : 'Not set', !s.fxRate) +
      item('Max discount', num(s.maxDiscountPct) + '% <span class="pref">above it: manager PIN</span>') +
      '</div>' +
      '<h2 class="section-title">Opening cash</h2>' +
      '<div class="kv">' +
      item('USD', money(s.openingCashUsd)) +
      item('LBP', num(s.openingCashLbp) + ' LBP') +
      '</div>' +
      '<h2 class="section-title">Daily targets</h2>' +
      '<div class="kv">' +
      item('Units per day', s.dailyTargetQty == null ? 'Not set' : num(s.dailyTargetQty), s.dailyTargetQty == null) +
      item('Sales per day', s.dailyTargetSales == null ? 'Not set' : money(s.dailyTargetSales), s.dailyTargetSales == null) +
      '</div>' +
      '<h2 class="section-title">Staff</h2>' +
      '<div class="kv" style="margin-bottom:12px">' + item('Commission threshold', money(s.commissionThreshold) + ' <span class="pref">items paid at or above it earn the higher commission</span>') + '</div>' +
      staffHtml(ev.staff || []) +
      '<h2 class="section-title">Staff access</h2>' +
      '<div class="kv">' + item('Staff PIN', esc(s.pin || '—')) + item('Manager PIN', esc(s.managerPin || '—') + ' <span class="pref">returns above the limit, discounts above the max</span>') +
      item('Staff access ends', s.accessEnds ? esc(fmtStamp(s.accessEnds)) + ' <span class="pref">12h after closing on the last day</span>' : '—') + '</div>' +
      '<div class="card card-pad" style="margin-top:12px">' +
      '<div class="small muted" style="margin-bottom:8px">Staff link (send it with the PIN, separately)</div>' +
      '<div class="share"><code id="staffLink">' + esc(staffLink(ev)) + '</code>' +
      '<button class="btn btn-ghost" id="copyLink">Copy</button><button class="btn btn-ghost" id="shareLink">Share</button></div></div>';
  }

  function viewSettings(body, ev) {
    body.innerHTML = settingsHtml(ev);
    wireSettings(ev);
    document.getElementById('setEdit').onclick = function () { editSettings(body, ev); };
    document.getElementById('setCat').onclick = function () { refreshCatalogue(this, 'event', ev.id, null); };
  }

  /* v1.27: new games, barcodes and pictures from the SHN Catalogue, without waiting for the 6-hour cache */
  function refreshCatalogue(btn, kind, id, done) {
    var old = btn.textContent;
    btn.disabled = true; btn.textContent = 'Refreshing…';
    api('refreshCatalogue', { kind: kind, id: id }).then(function (res) {
      btn.disabled = false; btn.textContent = old;
      var n = (res.added || []).length;
      toast(n ? n + (n === 1 ? ' new game added: ' : ' new games added: ') + res.added.slice(0, 3).join(', ') + (n > 3 ? '…' : '') : 'Catalogue is up to date. Barcodes and pictures refreshed.');
      state.catIssues = null;
      if (done) done(res);
    }).catch(function (err) { btn.disabled = false; btn.textContent = old; toast(err.message, true); });
  }

  /* v1.23: edit the Settings from the portal. Save writes into the event's Settings tab. */
  function editSettings(body, ev) {
    var s = ev.settings || {};
    var staff = (ev.staff || []).map(function (p) { return { name: p.name, hourlyRate: p.hourlyRate, commissionUnder: p.commissionUnder, commissionOver: p.commissionOver, active: p.active, saved: true }; });
    var v = function (x) { return x == null ? '' : String(x); };
    var field = function (id, label, val, hint, mode) {
      return '<label class="field"><span>' + esc(label) + '</span><input class="input" id="' + id + '" inputmode="' + (mode || 'decimal') + '" value="' + esc(v(val)) + '">' +
        (hint ? '<small class="muted">' + esc(hint) + '</small>' : '') + '</label>';
    };
    body.innerHTML =
      '<div class="note">Saving writes into the <b>Settings</b> tab of the event\'s Google Sheet. People already on the list keep their name (shifts and payslips use it); switch them off instead of removing them.</div>' +
      '<h2 class="section-title">Event</h2><div class="set-grid">' +
      field('sFx', 'Exchange rate (LBP per $)', numIn(s.fxRate)) + field('sDisc', 'Max discount %', s.maxDiscountPct, 'Above it: manager PIN') + '</div>' +
      '<h2 class="section-title">Opening cash</h2><div class="set-grid">' +
      field('sCashU', 'USD', numIn(s.openingCashUsd)) + field('sCashL', 'LBP', numIn(s.openingCashLbp)) + '</div>' +
      '<h2 class="section-title">Daily targets</h2><div class="set-grid">' +
      field('sTq', 'Units per day', numIn(s.dailyTargetQty), 'Empty: no target') + field('sTs', 'Sales per day ($)', numIn(s.dailyTargetSales), 'Empty: no target') + '</div>' +
      '<h2 class="section-title">Staff</h2><div class="set-grid">' +
      field('sThr', 'Commission threshold ($)', numIn(s.commissionThreshold), 'Items paid at or above it earn the higher commission') + '</div>' +
      '<div class="card table-wrap" style="margin-top:10px"><table class="tbl set-staff"><thead><tr><th>Name</th><th class="num">Hourly rate ($)</th><th class="num">Commission under ($)</th><th class="num">Commission at/over ($)</th><th>Active</th></tr></thead><tbody id="sStaff"></tbody></table></div>' +
      '<button class="btn btn-ghost" id="sAdd" style="margin-top:8px">+ Add person</button>' +
      '<h2 class="section-title">Staff access</h2><div class="set-grid">' +
      field('sPin', 'Staff PIN', s.pin, '4 digits', 'numeric') + field('sMpin', 'Manager PIN', s.managerPin, '4 digits', 'numeric') + '</div>' +
      '<div class="set-actions"><button class="btn btn-ghost" id="sCancel">Cancel</button><button class="btn btn-primary" id="sSave">Save</button></div>';
    var tb = document.getElementById('sStaff');
    function drawStaff() {
      tb.innerHTML = staff.map(function (p, i) {
        var n = function (k) { return '<td class="num"><input class="input set-num" data-i="' + i + '" data-k="' + k + '" inputmode="decimal" value="' + esc(v(p[k])) + '"></td>'; };
        return '<tr><td>' + (p.saved ? '<b>' + esc(p.name) + '</b>' : '<input class="input" data-i="' + i + '" data-k="name" placeholder="Full name" value="' + esc(p.name || '') + '">') + '</td>' +
          n('hourlyRate') + n('commissionUnder') + n('commissionOver') +
          '<td><label class="switch-lbl"><input type="checkbox" data-i="' + i + '" data-k="active"' + (p.active ? ' checked' : '') + '> ' + (p.active ? 'Yes' : 'No') + '</label>' +
          (p.saved ? '' : ' <button class="link-btn" data-rm="' + i + '">Remove</button>') + '</td></tr>';
      }).join('') || '<tr><td colspan="5" class="muted">No staff yet.</td></tr>';
      Array.prototype.forEach.call(tb.querySelectorAll('input'), function (x) {
        var p = staff[Number(x.getAttribute('data-i'))], k = x.getAttribute('data-k');
        if (k === 'active') x.onchange = function () { p.active = x.checked; drawStaff(); };
        else x.oninput = function () { p[k] = x.value; };
      });
      Array.prototype.forEach.call(tb.querySelectorAll('[data-rm]'), function (b) { b.onclick = function () { staff.splice(Number(b.getAttribute('data-rm')), 1); drawStaff(); }; });
    }
    drawStaff();
    document.getElementById('sAdd').onclick = function () {
      var last = staff[staff.length - 1] || {};
      staff.push({ name: '', hourlyRate: last.hourlyRate == null ? '' : last.hourlyRate, commissionUnder: last.commissionUnder == null ? '' : last.commissionUnder, commissionOver: last.commissionOver == null ? '' : last.commissionOver, active: true });
      drawStaff();
      var x = tb.querySelector('tr:last-child input'); if (x) x.focus();
    };
    document.getElementById('sCancel').onclick = function () { viewSettings(body, ev); };
    document.getElementById('sSave').onclick = function () {
      var g = function (id) { return document.getElementById(id).value.replace(/,/g, '').trim(); };
      var data = { fxRate: g('sFx'), maxDiscountPct: g('sDisc'), openingCashUsd: g('sCashU'), openingCashLbp: g('sCashL'), dailyTargetQty: g('sTq'), dailyTargetSales: g('sTs'),
        commissionThreshold: g('sThr'), pin: g('sPin'), managerPin: g('sMpin') };
      var bad = '';
      if (!/^\d{4}$/.test(data.pin) || !/^\d{4}$/.test(data.managerPin)) bad = 'PINs are 4 digits.';
      else if (data.pin === data.managerPin) bad = 'The staff PIN and the manager PIN must be different.';
      else if (!(Number(data.fxRate) > 0)) bad = 'Enter the exchange rate.';
      else if (Number(data.maxDiscountPct) > 100) bad = 'Max discount: 0 to 100%.';
      else if (staff.some(function (p) { return !String(p.name || '').trim(); })) bad = 'Every staff row needs a name.';
      if (bad) return toast(bad);
      var btn = this; btn.disabled = true; btn.textContent = 'Saving…';
      api('saveSettings', { id: ev.id, settings: data, staff: staff.map(function (p) {
        return { name: String(p.name).trim(), hourlyRate: String(p.hourlyRate).replace(/,/g, ''), commissionUnder: String(p.commissionUnder).replace(/,/g, ''), commissionOver: String(p.commissionOver).replace(/,/g, ''), active: !!p.active };
      }) }).then(function (res) {
        ev.settings = res.event.settings; ev.staff = res.event.staff;
        toast('Settings saved to the sheet.');
        viewSettings(body, ev);
      }, function (e) { btn.disabled = false; btn.textContent = 'Save'; toast(e.message); });
    };
  }

  function wireSettings(ev) {
    var link = staffLink(ev);
    document.getElementById('copyLink').onclick = function () {
      (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject())
        .then(function () { toast('Staff link copied.'); }, function () { toast('Select the link and copy it.'); });
    };
    document.getElementById('shareLink').onclick = function () {
      var text = 'SHN LEB · ' + ev.name + ': staff link for the POS, clock in/out and counts. Your manager gives you the PIN.';
      shareLink('SHN LEB · ' + ev.name, text, link);
    };
  }

  function staffHtml(staff) {
    if (!staff.length) {
      return '<div class="card card-pad muted">No staff yet. Add each employee in the event\'s Google Sheet: <b>Settings</b> tab, staff columns E–I, with their hourly rate and commissions.</div>';
    }
    var old = staff.some(function (p) { return p.threshold != null; });
    return '<div class="card table-wrap"><table class="tbl"><thead><tr><th>Name</th><th class="num">Hourly rate</th>' +
      '<th class="num">Commission under threshold</th>' + (old ? '<th class="num">Own threshold</th>' : '') + '<th class="num">Commission at/over</th><th>Status</th></tr></thead><tbody>' +
      staff.map(function (p) {
        return '<tr><td><b>' + esc(p.name) + '</b></td><td class="num">' + money(p.hourlyRate) + '/h</td>' +
          '<td class="num">' + money(p.commissionUnder) + '</td>' + (old ? '<td class="num">' + (p.threshold == null ? '–' : money(p.threshold)) + '</td>' : '') +
          '<td class="num">' + money(p.commissionOver) + '</td><td>' + (p.active ? '<span class="pill pill-live">Active</span>' : '<span class="pill pill-closed">Inactive</span>') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  /* ---------------- info page (drafts and launched events) */
  var INFO_FORM = [
    ['description', 'Description', 'area', 'What the event is, who comes, anything worth knowing'],
    ['mapsLink', 'Google Maps link', 'url', 'https://maps.app.goo.gl/…'],
    ['standLocation', 'Stand location', 'text', 'e.g. Near the main entrance, next to the food court'],
    ['standSize', 'Stand size', 'text', 'e.g. 3x3 m'],
    ['organizerName', 'Organizer', 'text', 'Company or contact name'],
    ['organizerPhone', 'Organizer phone', 'tel', ''],
    ['organizerEmail', 'Organizer email', 'email', ''],
    ['setupTime', 'Setup', 'text', 'e.g. Fri 5 Dec, 10am-2pm'],
    ['teardownTime', 'Teardown', 'text', 'e.g. Wed 31 Dec after closing'],
    ['notes', 'Other notes', 'area', '']
  ];

  function viewInfo(body, ev) {
    var info = JSON.parse(JSON.stringify(ev.info || {}));
    if (!info.openingHours && ev.settings && ev.settings.openingHours) info.openingHours = ev.settings.openingHours;
    info.focusGames = info.focusGames || [];
    var f = function (k) { return esc(info[k] || ''); };
    var field = function (d) {
      var input = d[2] === 'area'
        ? '<textarea class="input" data-info="' + d[0] + '" rows="3" placeholder="' + esc(d[3]) + '">' + f(d[0]) + '</textarea>'
        : '<input class="input" data-info="' + d[0] + '" type="' + d[2] + '" placeholder="' + esc(d[3]) + '" value="' + f(d[0]) + '">';
      return '<div class="field' + (d[2] === 'area' ? ' info-wide' : d[0] === 'openingHours' || d[0] === 'mapsLink' ? ' info-half' : '') + '"><label>' + esc(d[1]) + '</label>' + input + '</div>';
    };
    body.innerHTML =
      '<form class="info-form" id="infoForm">' +
      '<section class="card card-pad"><h3>Event</h3><div class="info-grid">' +
      '<div class="field info-wide"><label for="iName">Event name</label><input class="input" id="iName" required maxlength="80" value="' + esc(ev.name) + '"></div>' +
      '<div class="field"><label for="iType">Type</label><select class="input" id="iType">' + ['Sales', 'Awareness'].map(function (t) { return '<option' + (t === ev.type ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="iVenue">Location</label><input class="input" id="iVenue" maxlength="80" value="' + esc(ev.venue) + '"></div>' +
      '<div class="field"><label for="iStart">Start date</label><input class="input" id="iStart" type="date" value="' + esc(ev.startDate) + '"></div>' +
      '<div class="field"><label for="iEnd">End date</label><input class="input" id="iEnd" type="date" value="' + esc(ev.endDate) + '"></div>' +
      INFO_FORM.slice(0, 1).map(field).join('') +
      '</div></section>' +
      '<section class="card card-pad"><h3>Opening hours</h3><div id="hoursBox"></div></section>' +
      '<section class="card card-pad"><h3>Place and stand</h3><div class="info-grid">' + INFO_FORM.slice(1, 4).map(field).join('') +
      '<div class="field"><label>&nbsp;</label><a class="btn btn-ghost" id="mapsOpen" target="_blank" rel="noopener"' + (info.mapsLink ? ' href="' + f('mapsLink') + '"' : ' hidden') + '>Open in Maps</a></div>' +
      '</div></section>' +
      '<section class="card card-pad"><h3>Organizer and timing</h3><div class="info-grid">' + INFO_FORM.slice(4, 9).map(field).join('') + '</div></section>' +
      '<section class="card card-pad"><h3>Targets</h3><div id="targetsBox"></div>' +
      (info.objectives ? '<p class="small muted">Earlier notes: ' + esc(info.objectives) + '</p>' : '') + '</section>' +
      '<section class="card card-pad"><h3>Focus games</h3>' +
      '<div class="field"><div class="focus-add"><input class="input" id="iFocus" list="catNames" placeholder="Type to search the SHN Catalogue" autocomplete="off">' +
      '<button type="button" class="btn btn-ghost" id="focusAdd">Add</button></div><datalist id="catNames"></datalist><div class="chips focus-chips" id="focusChips"></div></div>' +
      '<div class="info-grid">' + INFO_FORM.slice(9).map(field).join('') + '</div></section>' +
      '<div class="info-save"><span class="small muted">Nothing is mandatory. Changes save by themselves.</span><span class="autosave ok" id="infoState">Saved ✓</span></div>' +
      '</form>';
    var saver = autosaver(document.getElementById('infoState'), function () {
      Array.prototype.forEach.call(body.querySelectorAll('[data-info]'), function (x) { info[x.getAttribute('data-info')] = x.value.trim(); });
      var data = { name: document.getElementById('iName').value.trim(), type: document.getElementById('iType').value,
        venue: document.getElementById('iVenue').value.trim(), startDate: document.getElementById('iStart').value, endDate: document.getElementById('iEnd').value,
        info: JSON.parse(JSON.stringify(info)) };
      if (!data.name) return Promise.reject(new Error('Give the event a name.'));
      if (data.endDate < data.startDate) return Promise.reject(new Error('The end date is before the start date.'));
      // the page keeps working with what was typed; the server copy follows
      Object.assign(ev, { name: data.name, type: data.type, venue: data.venue, startDate: data.startDate, endDate: data.endDate, info: data.info });
      return api('saveInfo', { id: ev.id, event: data }).then(function (res) {
        state.events = null;
        if (res.event && res.event.settings) ev.settings = res.event.settings;
        var h = document.querySelector('.event-head h1'); if (h) h.textContent = ev.name;
      });
    });
    var markDirty = function () { saver.touch(); };
    Array.prototype.forEach.call(body.querySelectorAll('input,select,textarea'), function (x) { x.addEventListener('input', markDirty); });
    function drawFocus() {
      document.getElementById('focusChips').innerHTML = info.focusGames.length ? info.focusGames.map(function (g, i) {
        return '<span class="chip active">' + esc(g) + ' <button type="button" class="chip-x" data-rm="' + i + '" aria-label="Remove">×</button></span>';
      }).join('') : '<span class="small muted">No focus games yet.</span>';
      Array.prototype.forEach.call(body.querySelectorAll('[data-rm]'), function (b) {
        b.onclick = function () { info.focusGames.splice(Number(b.getAttribute('data-rm')), 1); markDirty(); drawFocus(); };
      });
    }
    drawFocus();
    info.targets = targetRows(info);
    var oldHoursText = !info.days && info.openingHours ? info.openingHours : '';
    info.days = eventDays(ev, info);
    var fill = null; // 'all' or 'week': the quick-fill panel that is open
    function drawHours() {
      var box = document.getElementById('hoursBox');
      var t = function (id, v) { return '<input class="input hr-in" type="time" id="' + id + '" value="' + esc(v || '') + '">'; };
      box.innerHTML = '<div class="hr-tools"><button type="button" class="btn btn-ghost btn-sm' + (fill === 'all' ? ' active' : '') + '" id="fillAll">Same for all days</button>' +
        '<button type="button" class="btn btn-ghost btn-sm' + (fill === 'week' ? ' active' : '') + '" id="fillWeek">Same for all weekdays / weekends</button></div>' +
        (fill === 'all' ? '<div class="hr-fill"><span>Every day</span>' + t('fAo', '') + '<span>to</span>' + t('fAc', '') + '<button type="button" class="btn btn-primary btn-sm" id="fApply">Apply to all days</button></div>' : '') +
        (fill === 'week' ? '<div class="hr-fill"><span>Weekdays</span>' + t('fWo', '') + '<span>to</span>' + t('fWc', '') + '</div>' +
          '<div class="hr-fill"><span>Weekends</span>' + t('fEo', '') + '<span>to</span>' + t('fEc', '') + '<button type="button" class="btn btn-primary btn-sm" id="fApply">Apply</button></div>' : '') +
        (oldHoursText ? '<p class="small muted">Earlier text: ' + esc(oldHoursText) + '</p>' : '') +
        '<table class="tbl hr-tbl"><thead><tr><th>Day</th><th>Opening</th><th>Closing</th><th class="num">Hours</th><th>Closed</th></tr></thead><tbody>' +
        info.days.map(function (d, i) {
          var we = isWeekend(d.date);
          return '<tr class="' + (d.closed ? 'hr-closed' : '') + '"><td><b>' + esc(fmtDay(d.date, false)) + '</b>' + (we ? ' <span class="pref">weekend</span>' : '') + '</td>' +
            '<td>' + (d.closed ? '–' : '<input class="input hr-in" type="time" data-ho="' + i + '" value="' + esc(d.open) + '">') + '</td>' +
            '<td>' + (d.closed ? '–' : '<input class="input hr-in" type="time" data-hc="' + i + '" value="' + esc(d.close) + '">') + '</td>' +
            '<td class="num">' + (d.closed ? '–' : spanHours(d) ? (Math.round(spanHours(d) * 10) / 10) + ' h' : '') + '</td>' +
            '<td><input type="checkbox" data-hx="' + i + '"' + (d.closed ? ' checked' : '') + ' aria-label="Closed"></td></tr>';
        }).join('') + '</tbody><tfoot><tr><td colspan="3"><b>Total</b></td><td class="num"><b>' + (Math.round(totalHours(info.days) * 10) / 10) + ' h</b></td><td></td></tr></tfoot></table>';
      var fa = document.getElementById('fillAll'), fw = document.getElementById('fillWeek');
      fa.onclick = function () { fill = fill === 'all' ? null : 'all'; drawHours(); };
      fw.onclick = function () { fill = fill === 'week' ? null : 'week'; drawHours(); };
      var ap = document.getElementById('fApply');
      if (ap) ap.onclick = function () {
        var v = function (id) { var x = document.getElementById(id); return x ? x.value : ''; };
        info.days.forEach(function (d) {
          if (d.closed) return;
          if (fill === 'all') { d.open = v('fAo') || d.open; d.close = v('fAc') || d.close; }
          else if (isWeekend(d.date)) { d.open = v('fEo') || d.open; d.close = v('fEc') || d.close; }
          else { d.open = v('fWo') || d.open; d.close = v('fWc') || d.close; }
        });
        fill = null; markDirty(); drawHours();
      };
      Array.prototype.forEach.call(box.querySelectorAll('[data-ho],[data-hc]'), function (x) {
        x.onchange = function () {
          var d = info.days[Number(x.getAttribute('data-ho') || x.getAttribute('data-hc'))];
          if (x.hasAttribute('data-ho')) d.open = x.value; else d.close = x.value;
          markDirty(); drawHours();
        };
      });
      Array.prototype.forEach.call(box.querySelectorAll('[data-hx]'), function (x) {
        x.onchange = function () { info.days[Number(x.getAttribute('data-hx'))].closed = x.checked; markDirty(); drawHours(); };
      });
    }
    drawHours();
    ['iStart', 'iEnd'].forEach(function (k) {
      document.getElementById(k).addEventListener('change', function () {
        var st = document.getElementById('iStart').value, en = document.getElementById('iEnd').value;
        if (st && en && en >= st) { info.days = eventDays({ startDate: st, endDate: en }, info); drawHours(); }
      });
    });
    function drawTargets() {
      document.getElementById('targetsBox').innerHTML = '<table class="tbl tg-tbl"><thead><tr><th>Objective</th><th class="num">Target</th><th class="tg-low">Lower is better</th><th></th></tr></thead><tbody>' +
        info.targets.map(function (t, i) {
          return '<tr><td>' + (t.key ? '<b>' + esc(t.label) + '</b>' + (TARGET_HINT[t.key] ? '<div class="pref">' + esc(TARGET_HINT[t.key]) + '</div>' : '')
            : '<input class="input" data-tl="' + i + '" placeholder="Objective" value="' + esc(t.label) + '">') + '</td>' +
            '<td class="num"><input class="input tg-num" data-tt="' + i + '" inputmode="decimal" placeholder="0" value="' + esc(numIn(t.target)) + '"></td>' +
            '<td class="tg-low"><input type="checkbox" data-tlow="' + i + '"' + (t.lower ? ' checked' : '') + ' aria-label="Lower is better"></td>' +
            '<td>' + (t.key ? '' : '<button type="button" class="link-btn neg" data-tdel="' + i + '" aria-label="Remove">×</button>') + '</td></tr>';
        }).join('') + '</tbody></table><button type="button" class="btn btn-ghost btn-sm" id="tgAdd" style="margin-top:8px">+ Add target</button>';
      Array.prototype.forEach.call(body.querySelectorAll('[data-tl]'), function (x) { x.oninput = function () { info.targets[Number(x.getAttribute('data-tl'))].label = x.value; markDirty(); }; });
      Array.prototype.forEach.call(body.querySelectorAll('[data-tt]'), function (x) {
        x.oninput = function () { x.value = x.value.replace(/[^0-9.,]/g, ''); var v = x.value.replace(/,/g, ''); info.targets[Number(x.getAttribute('data-tt'))].target = v === '' ? '' : Number(v); markDirty(); };
        x.onblur = function () { x.value = numIn(info.targets[Number(x.getAttribute('data-tt'))].target); };
      });
      Array.prototype.forEach.call(body.querySelectorAll('[data-tlow]'), function (x) { x.onchange = function () { info.targets[Number(x.getAttribute('data-tlow'))].lower = x.checked; markDirty(); }; });
      Array.prototype.forEach.call(body.querySelectorAll('[data-tdel]'), function (x) { x.onclick = function () { info.targets.splice(Number(x.getAttribute('data-tdel')), 1); markDirty(); drawTargets(); }; });
      document.getElementById('tgAdd').onclick = function () {
        info.targets.push({ id: 't' + Date.now().toString(36), key: '', label: '', target: '', lower: false });
        drawTargets();
        var ins = body.querySelectorAll('[data-tl]'); if (ins.length) ins[ins.length - 1].focus();
      };
    }
    drawTargets();
    var fi = document.getElementById('iFocus');
    function addFocus() {
      var v = fi.value.trim();
      if (!v) return;
      if (info.focusGames.indexOf(v) < 0) info.focusGames.push(v);
      fi.value = ''; markDirty(); drawFocus();
    }
    document.getElementById('focusAdd').onclick = addFocus;
    fi.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addFocus(); } });
    fi.addEventListener('change', function () { if (state.catNames && state.catNames.indexOf(fi.value) >= 0) addFocus(); });
    function fillNames() {
      document.getElementById('catNames').innerHTML = state.catNames.map(function (n) { return '<option value="' + esc(n) + '">'; }).join('');
    }
    if (state.catNames) fillNames();
    else api('catalogueNames').then(function (res) { state.catNames = res.names || []; if (document.getElementById('catNames')) fillNames(); }).catch(function () {});
    var maps = body.querySelector('[data-info="mapsLink"]');
    maps.addEventListener('input', function () {
      var a = document.getElementById('mapsOpen');
      if (/^https?:\/\//.test(maps.value.trim())) { a.href = maps.value.trim(); a.hidden = false; } else a.hidden = true;
    });
    document.getElementById('infoForm').onsubmit = function (e) { e.preventDefault(); saver.now(); };
    Array.prototype.forEach.call(body.querySelectorAll('select,input[type="date"]'), function (x) { x.addEventListener('change', markDirty); });
    leaveGuard(saver.leaving, saver.unsaved);
  }

  /* event days with opening and closing time (kept in Info) */
  function isoAdd(iso, n) { var d = parseDay(iso); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function isWeekend(iso) { var w = parseDay(iso).getDay(); return w === 0 || w === 6; }
  function eventDays(ev, info) {
    var have = {};
    ((info && info.days) || []).forEach(function (d) { have[d.date] = d; });
    var out = [], n = daysBetween(ev.startDate, ev.endDate);
    for (var i = 0; i < n && i < 120; i++) {
      var iso = isoAdd(ev.startDate, i), h = have[iso] || {};
      out.push({ date: iso, open: h.open || '', close: h.close || '', closed: !!h.closed });
    }
    return out;
  }
  function spanHours(d) {
    if (d.closed || !d.open || !d.close) return 0;
    var t = function (v) { var p = v.split(':'); return Number(p[0]) + Number(p[1]) / 60; };
    var o = t(d.open), c = t(d.close);
    if (c <= o) c += 24;
    return c - o;
  }
  function totalHours(days) { return days.reduce(function (a, d) { return a + spanHours(d); }, 0); }

  /* targets: three fixed ones, then the event's own (always numbers) */
  var FIXED_TARGETS = [
    { id: 'units', key: 'units', label: 'Total quantity sold' },
    { id: 'activated', key: 'activated', label: 'Total people activated' },
    { id: 'margin', key: 'margin', label: 'Gross profit margin %' }
  ];
  var PRESET_TARGETS = [['Vouchers distributed', ''], ['Number of stories posted', ''], ['Build relationship / secure future events', 1]];
  function yesNoTarget(t) { return /secure future events/i.test(t.label || ''); }
  var TARGET_HINT = { units: 'Units sold (all products)', activated: 'Customers activated (demo counter)', margin: 'Net profit as % of sales, after all costs' };
  function targetRows(info) {
    var have = (info && info.targets) || [];
    var rows = FIXED_TARGETS.map(function (f) {
      var t = have.filter(function (x) { return x.key === f.key; })[0] || {};
      return { id: f.id, key: f.key, label: f.label, target: t.target === undefined ? '' : t.target, lower: !!t.lower };
    });
    var own = have.filter(function (x) { return !x.key; });
    rows = rows.concat(own.map(function (t) { return { id: t.id || 't' + Math.random().toString(36).slice(2, 8), key: '', label: t.label || '', target: t.target === undefined ? '' : t.target, lower: !!t.lower }; }));
    if (!have.length) { // a new event: the usual objectives, already written (change or remove them)
      PRESET_TARGETS.forEach(function (p, i) { rows.push({ id: 'pre' + (i + 1), key: '', label: p[0], target: p[1], lower: false }); }); // fixed ids: Learnings keeps the actuals
    } else if (!own.length) rows.push({ id: 't' + Date.now().toString(36), key: '', label: '', target: '', lower: false });
    return rows;
  }
  function achievement(t, actual) {
    var target = Number(t.target);
    if (t.target === '' || t.target == null || actual === '' || actual == null || isNaN(Number(actual))) return null;
    actual = Number(actual);
    if (t.lower) return actual === 0 ? 100 : target / actual * 100;
    return target ? actual / target * 100 : null;
  }

  /* ---------------- learnings: notes by topic, targets vs actual, event score */
  function viewLearnings(body, ev) {
    if (!state.pnl || state.pnl.id !== ev.id) {
      body.innerHTML = '<div class="loading"><div class="spinner"></div><div>Loading results…</div></div>';
      api('pnl', { id: ev.id, writeSheet: false }).then(function (res) {
        state.pnl = { id: ev.id, data: res.pnl };
        if (document.getElementById('tabBody') === body) viewLearnings(body, ev);
      }).catch(function (err) { body.innerHTML = '<div class="card empty"><h2>Couldn\'t load results</h2><p class="muted">' + esc(err.message) + '</p></div>'; });
      return;
    }
    var L = JSON.parse(JSON.stringify(ev.learnings || {}));
    L.actuals = L.actuals || {};
    var d = state.pnl.data.dashboard, lines = state.pnl.data.lines;
    var auto = { units: d.units, activated: d.customersActivated || 0, margin: lines.netPct };
    var rows = targetRows(ev.info || {}).filter(function (t) { return t.key || t.label || t.target !== ''; });
    var topics = [['staffing', 'Staffing'], ['location', 'Location'], ['setup', 'Setup'], ['differently', 'Things we\'ll do differently next time']];
    body.innerHTML =
      '<form class="info-form" id="lrnForm">' +
      '<section class="card card-pad"><h3>Targets vs actual</h3><div class="table-wrap"><table class="tbl tg-tbl"><thead><tr><th>Objective</th><th class="num">Target</th><th class="num">Actual</th><th class="num">Achievement</th></tr></thead><tbody id="tgBody"></tbody>' +
      '<tfoot><tr class="tg-score"><td colspan="3">Event score <span class="pref">average of the achievements</span></td><td class="num" id="tgScore"></td></tr></tfoot></table></div>' +
      '<p class="small muted" style="margin-bottom:0">Targets are set in <a href="#/event/' + encodeURIComponent(ev.id) + '/info">Info</a>. The first three actuals come from sales, the demo counter and the P&L; type the others.</p></section>' +
      topics.map(function (t) {
        return '<section class="card card-pad"><h3>' + esc(t[1]) + '</h3><textarea class="input" data-lrn="' + t[0] + '" rows="4" placeholder="What worked, what didn\'t…">' + esc(L[t[0]] || '') + '</textarea></section>';
      }).join('') +
      '<div class="info-save"><span class="small muted">Changes save by themselves.</span><span class="autosave ok" id="lrnState">Saved ✓</span></div></form>';
    var saver = autosaver(document.getElementById('lrnState'), function () {
      Array.prototype.forEach.call(body.querySelectorAll('[data-lrn]'), function (x) { L[x.getAttribute('data-lrn')] = x.value; });
      ev.learnings = JSON.parse(JSON.stringify(L));
      return api('saveLearnings', { id: ev.id, learnings: L });
    });
    function fmt(t, v) { return v === '' || v == null ? '–' : t.key === 'margin' ? (Math.round(v * 10) / 10) + '%' : num(Math.round(v * 100) / 100); }
    function drawRows() {
      var scores = [];
      document.getElementById('tgBody').innerHTML = rows.length ? rows.map(function (t) {
        var actual = t.key ? auto[t.key] : L.actuals[t.id];
        var a = achievement(t, actual);
        if (a != null) scores.push(a);
        return '<tr><td>' + esc(t.label || '(no name)') + (t.lower ? ' <span class="pref">lower is better</span>' : '') + '</td><td class="num">' + fmt(t, t.target) + '</td>' +
          '<td class="num">' + (t.key ? '<b>' + fmt(t, actual) + '</b>' : '<input class="input tg-num" data-act="' + esc(t.id) + '" inputmode="decimal" placeholder="' + (yesNoTarget(t) ? '1 or 0' : '–') + '" value="' + esc(numIn(actual)) + '">') + '</td>' +
          '<td class="num tg-ach ' + (a == null ? '' : a >= 100 ? 'good-t' : a >= 75 ? 'warn-text' : 'neg') + '">' + (a == null ? '–' : Math.round(a) + '%') + '</td></tr>';
      }).join('') : '<tr><td colspan="4" class="muted">No targets yet. Add them in Info.</td></tr>';
      var sc = scores.length ? scores.reduce(function (x, y) { return x + y; }, 0) / scores.length : null;
      var se = document.getElementById('tgScore');
      se.textContent = sc == null ? '–' : Math.round(sc) + '%';
      se.className = 'num ' + (sc == null ? '' : sc >= 100 ? 'good-t' : sc >= 75 ? 'warn-text' : 'neg');
      Array.prototype.forEach.call(body.querySelectorAll('[data-act]'), function (x) {
        x.oninput = function () {
          x.value = x.value.replace(/[^0-9.,]/g, '');
          var id = x.getAttribute('data-act'), v = x.value.replace(/,/g, '');
          if (v === '' || isNaN(Number(v))) delete L.actuals[id]; else L.actuals[id] = Number(v);
          saver.touch();
          var fromEnd = x.value.length - (x.selectionStart == null ? x.value.length : x.selectionStart), raw = x.value;
          drawRows();
          var again = body.querySelector('[data-act="' + id + '"]');
          if (again) {
            if (/\.$/.test(raw) || /\.\d*0$/.test(raw)) again.value = raw; // still typing the decimals
            again.focus();
            var at = Math.max(0, again.value.length - fromEnd);
            try { again.setSelectionRange(at, at); } catch (e) { /* number-like */ }
          }
        };
      });
    }
    drawRows();
    Array.prototype.forEach.call(body.querySelectorAll('[data-lrn]'), function (x) { x.addEventListener('input', function () { saver.touch(); }); });
    document.getElementById('lrnForm').onsubmit = function (e) { e.preventDefault(); saver.now(); };
    leaveGuard(saver.leaving, saver.unsaved);
  }

  /* ---------------- packing list / return list PDFs for the logistics team */
  /* v1.27: when the list does not fit one A4 page, the games start on page 2 with the whole page: 2 columns if the rest fits,
     else 3, else a full page in 3 columns and the rest on the next page (same rule). Measured in the print window. */
  function pagerScript(rows, label, title) {
    return '<script>(function(){' +
      'var ROWS=' + JSON.stringify(rows).replace(/</g, '\\u003c') + ',LABEL=' + JSON.stringify(label) + ',TITLE=' + JSON.stringify(title).replace(/</g, '\\u003c') + ';' +
      'var PAGE_W=749,PAGE_H=1060;document.body.style.width=PAGE_W+"px";' +
      'if(document.body.scrollHeight<=PAGE_H||!ROWS.length)return;' +
      'var sec=document.getElementById("prodSec"),btn=document.querySelector("body>button");' +
      'function esc(t){return String(t).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;","\\"":"&quot;"}[c];});}' +
      'function html(a){return a.map(function(r){return \'<div class="ln"><span class="nm">\'+esc(r[0])+\'</span><span class="q">\'+esc(r[1])+\'</span></div>\';}).join("");}' +
      'var probe=document.createElement("div");probe.style.cssText="position:absolute;left:-99999px;top:0;width:"+PAGE_W+"px";document.body.appendChild(probe);' +
      'function fits(a,n,h){probe.innerHTML=\'<div class="cols" style="columns:\'+n+\';column-fill:auto;height:\'+h+\'px">\'+html(a)+"</div>";var c=probe.firstChild;return c.scrollWidth<=c.clientWidth+1;}' +
      'var pages=[],rest=ROWS.slice(),HEAD=58;' +
      'while(rest.length){var h=PAGE_H-HEAD,n;' +
      'if(fits(rest,2,h)){pages.push([2,rest]);break;}' +
      'if(fits(rest,3,h)){pages.push([3,rest]);break;}' +
      'var lo=1,hi=rest.length;while(lo<hi){var m=Math.ceil((lo+hi)/2);if(fits(rest.slice(0,m),3,h))lo=m;else hi=m-1;}' +
      'pages.push([3,rest.slice(0,lo)]);rest=rest.slice(lo);}' +
      'probe.remove();var tot=document.getElementById("prodTot").outerHTML;sec.remove();' +
      'var all=pages.length+1,out="";' +
      'pages.forEach(function(p,i){out+=\'<div class="pg2"><div class="hd2"><b>\'+esc(TITLE)+\'</b><span>\'+esc(LABEL+(i?" (continued)":""))+\'</span><span class="pn">Page \'+(i+2)+" of "+all+\'</span></div><div class="cols" style="columns:\'+p[0]+\'">\'+html(p[1])+"</div>"+(i===pages.length-1?tot:"")+"</div>";});' +
      'var wrap=document.createElement("div");wrap.innerHTML=out;document.body.insertBefore(wrap,btn);' +
      'var p1=document.querySelector(".hd .s");if(p1)p1.innerHTML+="<br>Page 1 of "+all;' +
      '})();<\/script>';
  }

  function stockListPdf(ev, kind) {
    var w = window.open('', '_blank');
    if (!w) { toast('Allow pop-ups for this site to make the PDF.', true); return; }
    w.document.write('<!doctype html><title>Preparing…</title><p style="font-family:sans-serif;padding:24px">Preparing the list…</p>');
    api('getInventory', { id: ev.id }).then(function (res) {
      var inv = res.inventory;
      state.inv = { id: ev.id, data: inv };
      var ret = kind === 'return';
      var own = inv.items.filter(function (i) { return !i.consignment; });
      var ext = inv.items.filter(function (i) { return i.consignment; });
      var qOf = function (i) { return ret ? i.live : i.opening; };
      var byName = function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; };
      var products = own.filter(function (i) { return qOf(i) > 0; }).sort(byName);
      var demos = inv.items.filter(function (i) { return i.demo > 0; }).sort(byName);
      var mats = (inv.materials || []).map(function (m) { return { name: m.description, qty: m.qty, notes: m.notes }; })
        .concat(ext.filter(function (i) { return qOf(i) > 0; }).sort(byName).map(function (i) { return { name: i.name, qty: qOf(i), notes: '' }; }));
      var cols = products.length <= 70 ? 2 : 3;
      var total = products.reduce(function (a, i) { return a + qOf(i); }, 0);
      var title = ret ? 'Return list' : 'Packing list';
      var logo = location.origin + location.pathname.replace(/index\.html$/, '') + 'assets/logo-dark.png';
      var list = function (arr, q) {
        return arr.map(function (i) { return '<div class="ln"><span class="nm">' + esc(i.name) + '</span><span class="q">' + num(q(i)) + '</span></div>'; }).join('');
      };
      var html = '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(ev.startDate.replace(/-/g, '') + ' - ' + ev.name + ' - ' + title) + '</title><style>' +
        '@page{size:A4;margin:6mm}*{box-sizing:border-box}body{font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#231F20;margin:0;font-size:9.5pt}' +
        '.hd{display:flex;align-items:center;gap:10px;border-bottom:2px solid #EB5C24;padding-bottom:4px;margin-bottom:6px}.hd img{height:22px}.hd b{font-size:12pt}.hd .s{color:#666;margin-left:auto;text-align:right;font-size:8.5pt}' +
        'h2{font-size:10pt;margin:16px 0 5px;color:#EB5C24;text-transform:uppercase;letter-spacing:.04em}' +
        'table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:2px 4px;text-align:left;vertical-align:top}th{font-size:8pt;color:#666;font-weight:600}.n{text-align:right;width:44px;font-weight:700}' +
        '.cols{column-gap:14px;column-rule:1px solid #e3ddd5}.ln{display:flex;gap:6px;border-bottom:1px solid #eee;padding:1.6px 0;break-inside:avoid}.nm{flex:1}.q{font-weight:700;min-width:22px;text-align:right}' +
        '.tot{color:#666;font-size:8.5pt;margin-top:4px}.pg2{break-before:page;page-break-before:always;padding-top:2px}.hd2{display:flex;gap:12px;align-items:baseline;border-bottom:2px solid #EB5C24;padding-bottom:4px;margin-bottom:8px}.hd2 span{color:#EB5C24;font-weight:700;text-transform:uppercase;font-size:9pt;letter-spacing:.04em}.hd2 .pn{margin-left:auto;color:#666;font-weight:400;text-transform:none}.top{display:grid;grid-template-columns:1fr 1fr;gap:22px;margin-bottom:8px}.top h2{margin-top:4px}.nt{display:block;color:#777;font-size:7.5pt;line-height:1.25}.sec{margin-top:18px}button{margin-top:10px;padding:8px 14px}@media print{button{display:none}}</style></head><body>' +
        '<div class="hd"><img src="' + logo + '" alt="SHN"><b>' + title + ' · ' + esc(ev.name) + '</b><span class="s">' + esc(fmtRange(ev.startDate, ev.endDate)) + (ev.venue ? ' · ' + esc(ev.venue) : '') +
        '<br>' + (ret ? 'Stock left on ' : 'Made ') + esc(new Date().toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })) + '</span></div>' +
        '<div class="top"><div><h2>Tools &amp; materials</h2>' + (mats.length ? mats.map(function (m) {
          return '<div class="ln"><span class="nm">' + esc(m.name) + (m.notes ? '<span class="nt">' + esc(m.notes) + '</span>' : '') + '</span><span class="q">' + num(m.qty) + '</span></div>';
        }).join('') : '<div class="tot">None listed.</div>') + '</div>' +
        '<div><h2>Demo units</h2>' + (demos.length ? list(demos, function (i) { return i.demo; }) : '<div class="tot">None.</div>') + '</div></div>' +
        '<div class="sec" id="prodSec"><h2>' + (ret ? 'Products' : 'Opening stock') + '</h2>' + (products.length ? '<div class="cols" style="columns:' + cols + '">' + list(products, qOf) + '</div>' : '<div class="tot">None.</div>') +
        '<div class="tot" id="prodTot">' + num(products.length) + ' products · ' + num(total) + ' units' + (ret ? ' left (sold-out products not listed)' : '') + '</div></div>' +
        '<button onclick="print()">Print / save as PDF</button>' +
        pagerScript(products.map(function (i) { return [i.name, num(qOf(i))]; }), ret ? 'Products' : 'Opening stock', title + ' · ' + ev.name) +
        '</body></html>';
      w.document.open(); w.document.write(html); w.document.close();
      w.onload = function () { setTimeout(function () { try { w.print(); } catch (e) { /* the button is there */ } }, 300); };
    }).catch(function (err) {
      w.document.body.innerHTML = '<p style="font-family:sans-serif;padding:24px">Couldn\'t make the list: ' + esc(err.message) + '</p>';
    });
  }

  /* saves a moment after the last change; "Saving…" / "Saved ✓" / "Not saved" in the status */
  function autosaver(statusEl, doSave) {
    var timer = null, busy = false, again = false, failed = false, pending = false;
    function show(cls, text) { if (statusEl && statusEl.isConnected) { statusEl.className = 'autosave ' + cls; statusEl.textContent = text; } }
    function run() {
      clearTimeout(timer); timer = null;
      if (busy) { again = true; return; }
      busy = true; pending = false; show('', 'Saving…');
      var p;
      try { p = doSave(); } catch (e) { p = Promise.reject(e); }
      p.then(function () {
        busy = false; failed = false;
        if (again || pending) { again = false; run(); return; }
        show('ok', 'Saved ✓');
      }, function (err) {
        busy = false; failed = true; again = false;
        show('bad', err.offline ? 'Not saved: no connection. Retrying…' : 'Not saved: ' + err.message);
        if (err.offline) timer = setTimeout(run, 8000);
      });
    }
    return {
      touch: function () { pending = true; show('', 'Editing…'); clearTimeout(timer); timer = setTimeout(run, 1200); },
      now: run,
      /* leaving the page: save right away; only ask if the last save failed */
      leaving: function () { if (pending || timer) run(); return failed; },
      unsaved: function () { return pending || !!timer || busy || failed; }
    };
  }

  /* asks before leaving a page with unsaved changes */
  var guardFn = null, unloadFn = null;
  function leaveGuard(fn, onUnload) { guardFn = fn; unloadFn = onUnload || fn; }
  window.addEventListener('beforeunload', function (e) { if (unloadFn && unloadFn()) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------------- break-even simulation */
  function daysBetween(a, b) {
    var da = parseDay(a), db = parseDay(b);
    if (!da || !db) return 1;
    return Math.max(1, Math.round((db - da) / 86400000) + 1);
  }
  function hoursFrom(text) {
    var m = String(text || '').match(/(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm)?\s*(?:-|–|to)\s*(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm)?/i);
    if (!m) return 8;
    var a = Number(m[1]) + Number(m[2] || 0) / 60, b = Number(m[4]) + Number(m[5] || 0) / 60;
    var ap = (m[3] || '').toLowerCase(), bp = (m[6] || ap).toLowerCase();
    if (ap === 'pm' && a < 12) a += 12;
    if (ap === 'am' && a === 12) a = 0;
    if (bp === 'pm' && b < 12) b += 12;
    if (bp === 'am' && b === 12) b = 0;
    if (b <= a) b += 24;
    return Math.round((b - a) * 2) / 2;
  }

  function beDefaults(ev) {
    var d = ev.defaults || {};
    return {
      days: daysBetween(ev.startDate, ev.endDate), hoursPerDay: 8, extraHours: 1, staffCount: 2,
      staffRate: d.staffRate || 3, avgPrice: 25, overPct: 20, commUnder: 0.5, commOver: 1, threshold: (ev.settings && ev.settings.commissionThreshold) || d.threshold || 30,
      cogsPct: (ev.settings && ev.settings.cogsPct) || d.cogsPct || 35, rentFixed: 0, rentPct: 0, others: [], otherPct: 0
    };
  }

  /* days open and opening hours: from the Info page when filled, else the two fields of the simulation */
  function beHours(ev, b) {
    var days = eventDays(ev, ev.info || {});
    var open = days.filter(function (d) { return !d.closed; });
    var hrs = totalHours(open);
    if (hrs > 0) return { fromInfo: true, days: open.length, hours: hrs };
    return { fromInfo: false, days: Math.max(1, Number(b.days) || 1), hours: Math.max(1, Number(b.days) || 1) * (Number(b.hoursPerDay) || 0) };
  }
  function targetPct(ev) {
    var t = ((ev.info && ev.info.targets) || []).filter(function (x) { return x.key === 'margin'; })[0];
    return t && t.target !== '' && t.target != null ? Number(t.target) : null;
  }

  function beCalc(b, ev) {
    var n = function (v) { var x = Number(v); return isNaN(x) ? 0 : x; };
    var h = ev ? beHours(ev, b) : { days: Math.max(1, n(b.days)), hours: Math.max(1, n(b.days)) * n(b.hoursPerDay) };
    var days = h.days, price = n(b.avgPrice);
    var staffHours = h.hours + n(b.extraHours) * days;
    var staffCost = staffHours * n(b.staffCount) * n(b.staffRate);
    var otherFixed = (b.others || []).reduce(function (a, o) { return a + n(o.amount); }, 0);
    var fixed = n(b.rentFixed) + otherFixed + staffCost;
    var over = Math.min(100, Math.max(0, n(b.overPct))) / 100;
    var comm = over * n(b.commOver) + (1 - over) * n(b.commUnder);
    var contrib = price * (1 - (n(b.cogsPct) + n(b.rentPct) + n(b.otherPct)) / 100) - comm;
    var at = function (units) {
      if (units == null) return null;
      var sales = units * price;
      var r = { units: units, perDay: units / days, sales: sales, cogs: sales * n(b.cogsPct) / 100, comm: units * comm, staffHours: staffCost,
        rentFixed: n(b.rentFixed), rentVar: sales * n(b.rentPct) / 100, otherFixed: otherFixed, otherVar: sales * n(b.otherPct) / 100 };
      r.staff = r.staffHours + r.comm; r.rent = r.rentFixed + r.rentVar; r.other = r.otherFixed + r.otherVar;
      r.total = r.cogs + r.staff + r.rent + r.other; r.profit = sales - r.total;
      return r;
    };
    var out = { days: days, hours: h.hours, staffHours: staffHours, price: price, staffCost: staffCost, fixed: fixed, comm: comm, contrib: contrib, fromInfo: h.fromInfo };
    out.beTotal = contrib > 0 ? fixed / contrib : null;
    out.bePerDay = out.beTotal == null ? null : out.beTotal / days;
    out.be = at(out.beTotal);
    out.targetPct = ev ? targetPct(ev) : null;
    if (out.targetPct != null) {
      var tc = contrib - out.targetPct / 100 * price;
      out.tTotal = tc > 0 ? fixed / tc : null;
      out.tPerDay = out.tTotal == null ? null : out.tTotal / days;
      out.t = at(out.tTotal);
    }
    // v1.32: "Your quantity", a number of games typed in by hand
    var my = Number(String(b.myQty == null ? '' : b.myQty).replace(/[^0-9.]/g, ''));
    out.myQty = my > 0 ? my : null;
    out.my = out.myQty ? at(out.myQty) : null;
    out.params = { days: days, price: price, cogsPct: n(b.cogsPct), rentPct: n(b.rentPct), otherPct: n(b.otherPct), comm: comm, staffCost: staffCost, rentFixed: n(b.rentFixed), otherFixed: otherFixed,
      fixed: fixed, contrib: contrib, targetPct: out.targetPct == null ? '' : out.targetPct };
    return out;
  }

  /* readable copy of the simulation for the Break-even tab of the event's Google Sheet: [label, at break-even, at target] */
  function beSummary(b, ev) {
    var c = beCalc(b, ev);
    var m = function (v) { return v == null || isNaN(v) ? '–' : '$' + Math.round(v).toLocaleString('en-US'); };
    var n1 = function (v) { return v == null || isNaN(v) ? '–' : String(Math.round(v * 10) / 10); };
    var tLabel = c.targetPct == null ? 'At target profit (not set)' : 'At ' + (Math.round(c.targetPct * 10) / 10) + '% profit';
    var both = function (label, f) { return [label, c.be ? f(c.be) : '–', c.t ? f(c.t) : '–', c.my ? f(c.my) : '']; };
    var rows = [['#Results', 'At break-even', tLabel, 'Your quantity'],
      ['Games per day', c.bePerDay == null ? '–' : String(Math.ceil(c.bePerDay)), c.tPerDay == null ? '–' : String(Math.ceil(c.tPerDay)), c.my ? String(Math.round(c.my.perDay * 10) / 10) : ''],
      both('Games, whole event', function (r) { return String(Math.ceil(r.units)); }),
      both('Sales', function (r) { return m(r.sales); }),
      both('COGS', function (r) { return m(r.cogs); }),
      both('Staff (hours + commissions)', function (r) { return m(r.staff); }),
      both('Rent', function (r) { return m(r.rent); }),
      both('Other expenses', function (r) { return m(r.other); }),
      both('Total expenses', function (r) { return m(r.total); }),
      both('Profit', function (r) { return m(r.profit); }),
      [], ['#Inputs', 'Value'],
      ['Days open', String(c.days) + (c.fromInfo ? ' (from Info)' : '')], ['Opening hours, whole event', n1(c.hours) + ' h'],
      ['Extra staff hours per day', n1(Number(b.extraHours) || 0) + ' h'], ['Staff on the stand', String(Number(b.staffCount) || 0)],
      ['Staff rate per hour', money(b.staffRate)], ['Staff hours cost (before commissions)', m(c.staffCost)],
      ['Average game price', money(b.avgPrice)], ['COGS', (Number(b.cogsPct) || 0) + '% of price'],
      ['Commission threshold', money(b.threshold)], ['Games at or over the threshold', (Number(b.overPct) || 0) + '%'],
      ['Commission under / at or over', money(b.commUnder) + ' / ' + money(b.commOver) + ' per game'],
      ['Fixed rent, whole event', m(Number(b.rentFixed) || 0)], ['Rent as % of sales', (Number(b.rentPct) || 0) + '%']];
    (b.others || []).forEach(function (o) { if (o.label || Number(o.amount)) rows.push(['Other: ' + (o.label || 'expense'), m(Number(o.amount) || 0)]); });
    rows.push(['Other expenses as % of sales', (Number(b.otherPct) || 0) + '%']);
    return rows;
  }

  function viewBreakeven(body, ev) {
    var b = Object.assign(beDefaults(ev), ev.breakeven || {});
    b.others = (b.others || []).map(function (o) { return { label: o.label || '', amount: o.amount }; });
    if (!state.events) api('listEvents').then(function (res) { state.events = res.events || []; if (document.getElementById('beForm')) viewBreakeven(body, ev); }).catch(function () {});
    var withData = (state.events || []).filter(function (e) { return e.id !== ev.id && e.totals && e.daysSold > 0; });
    if (!b.past) {
      b.past = withData.filter(function (e) { return e.type === 'Sales'; }).sort(function (x, y) { return x.endDate < y.endDate ? 1 : -1; }).slice(0, 5)
        .map(function (e) { return { id: e.id }; });
    }
    var launched = ev.status !== 'Draft';
    var hrs = beHours(ev, b);
    var inp = function (k, label, suffix) {
      return '<div class="field"><label>' + label + '</label><div class="in-suffix"><input class="input" data-be="' + k + '" inputmode="decimal" value="' + esc(b[k]) + '">' +
        (suffix ? '<span>' + suffix + '</span>' : '') + '</div></div>';
    };
    body.innerHTML =
      '<div class="be-wrap"><form class="be-form" id="beForm">' +
      '<section class="card card-pad"><h3>Event and staff</h3><div class="be-grid">' +
      (hrs.fromInfo
        ? '<div class="field"><label>Days and opening hours</label><div class="be-out">' + hrs.days + ' days · ' + (Math.round(hrs.hours * 10) / 10) + ' h</div>' +
          '<div class="pref">From <a href="#/event/' + encodeURIComponent(ev.id) + '/info">Info</a></div></div>'
        : inp('days', 'Number of days', 'days') + inp('hoursPerDay', 'Opening hours per day', 'h')) +
      inp('extraHours', 'Extra staff hours per day', 'h') + inp('staffCount', 'Staff on the stand', 'people') + inp('staffRate', 'Rate per hour', '$') +
      '</div>' + (hrs.fromInfo ? '' : '<div class="small muted">Set each day\'s opening and closing time in Info to use the real total.</div>') +
      '<div class="small muted" id="staffHrs"></div></section>' +
      '<section class="card card-pad"><h3>Sales and commission</h3><div class="be-grid">' +
      inp('avgPrice', 'Average game price', '$') + inp('cogsPct', 'COGS', '% of price') +
      inp('threshold', 'Commission threshold', '$') + inp('overPct', 'Games sold at/over threshold', '%') +
      inp('commUnder', 'Commission under threshold', '$ / game') + inp('commOver', 'Commission at/over threshold', '$ / game') +
      '</div><div class="small muted">Games under the threshold: <b id="underPct"></b>. No VAT is taken off the price.</div></section>' +
      '<section class="card card-pad"><h3>Rent</h3><div class="be-grid">' + inp('rentFixed', 'Fixed rent (whole event)', '$') + inp('rentPct', 'Rent as % of sales', '%') +
      '<div class="field"><label>Fixed rent per day</label><div class="be-out" id="rentDay"></div></div></div></section>' +
      '<section class="card card-pad"><h3>Other expenses</h3><div id="others"></div>' +
      '<button type="button" class="btn btn-ghost btn-sm" id="otherAdd">+ Add expense</button>' +
      '<div class="be-grid" style="margin-top:12px">' + inp('otherPct', 'Other expenses as % of sales', '%') + '</div></section>' +
      '<div class="info-save"><span class="small muted" id="beHint"></span><span class="autosave ok" id="beState">Saved ✓</span></div>' +
      '</form><aside class="be-results" id="beResults"></aside></div>' +
      '<section class="card card-pad be-past"><h3>Past events data for reference</h3><div class="table-wrap" id="pastBox"></div>' +
      '<button type="button" class="btn btn-ghost btn-sm" id="pastAdd" style="margin-top:8px">+ Add event</button></section>';

    var saver = autosaver(document.getElementById('beState'), function () {
      var save = Object.assign({}, b, { others: b.others.filter(function (o) { return o.label || Number(o.amount); }), savedAt: new Date().toISOString() });
      try { save.summary = beSummary(save, ev); save.params = beCalc(save, ev).params; } catch (e) { delete save.summary; }
      ev.breakeven = JSON.parse(JSON.stringify(save));
      return api('saveBreakeven', { id: ev.id, breakeven: save });
    });
    function markDirty() { ev.breakeven = JSON.parse(JSON.stringify(b)); saver.touch(); }
    function drawOthers() {
      document.getElementById('others').innerHTML = b.others.length ? b.others.map(function (o, i) {
        return '<div class="other-row"><input class="input" data-ol="' + i + '" placeholder="e.g. Transport, bags, decoration" value="' + esc(o.label) + '">' +
          '<div class="in-suffix"><input class="input" data-oa="' + i + '" inputmode="decimal" placeholder="0" value="' + esc(o.amount == null ? '' : o.amount) + '"><span>$</span></div>' +
          '<button type="button" class="link-btn neg" data-od="' + i + '">Remove</button></div>';
      }).join('') : '<p class="small muted" style="margin-top:0">No other expenses yet.</p>';
      Array.prototype.forEach.call(body.querySelectorAll('[data-ol]'), function (x) { x.oninput = function () { b.others[Number(x.getAttribute('data-ol'))].label = x.value; markDirty(); }; });
      Array.prototype.forEach.call(body.querySelectorAll('[data-oa]'), function (x) { x.oninput = function () { b.others[Number(x.getAttribute('data-oa'))].amount = x.value.replace(/[^0-9.]/g, ''); markDirty(); drawResults(); }; });
      Array.prototype.forEach.call(body.querySelectorAll('[data-od]'), function (x) { x.onclick = function () { b.others.splice(Number(x.getAttribute('data-od')), 1); markDirty(); drawOthers(); drawResults(); }; });
    }
    document.getElementById('otherAdd').onclick = function () { b.others.push({ label: '', amount: '' }); markDirty(); drawOthers(); };
    Array.prototype.forEach.call(body.querySelectorAll('[data-be]'), function (x) {
      x.oninput = function () { b[x.getAttribute('data-be')] = x.value.replace(/[^0-9.]/g, ''); markDirty(); drawResults(); };
    });

    /* past events: chosen from the portal's closed events, or typed in */
    function drawPast() {
      var box = document.getElementById('pastBox');
      var cell = function (i, k, v, suffix) { return '<input class="input pe-in" data-pk="' + k + '" data-pi="' + i + '" inputmode="decimal" placeholder="–" value="' + esc(v == null ? '' : v) + '">' + (suffix || ''); };
      box.innerHTML = '<table class="tbl pe-tbl"><thead><tr><th>Event</th><th class="num">Games / day</th><th class="num">Total games sold</th><th class="num">Total sales</th><th class="num">People activated</th><th class="num">Profit %</th><th></th></tr></thead><tbody>' +
        (b.past.length ? b.past.map(function (r, i) {
          var e = r.manual ? null : withData.filter(function (x) { return x.id === r.id; })[0];
          var sel = '<div class="pe-ev"><select class="input" data-pe="' + i + '"><option value="">Pick an event</option>' +
            withData.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === r.id ? ' selected' : '') + '>' + esc(x.name) + '</option>'; }).join('') +
            '<option value="__manual"' + (r.manual ? ' selected' : '') + '>Type it in…</option></select>' +
            (r.manual ? '<input class="input" data-pk="name" data-pi="' + i + '" placeholder="Event name, e.g. Sassine 2024" value="' + esc(r.name || '') + '">' : '') + '</div>';
          if (r.manual) {
            return '<tr><td>' + sel + '</td><td class="num">' + cell(i, 'perDay', r.perDay) + '</td><td class="num">' + cell(i, 'units', r.units) + '</td><td class="num">' + cell(i, 'sales', r.sales) + '</td>' +
              '<td class="num">' + cell(i, 'activated', r.activated) + '</td><td class="num">' + cell(i, 'pct', r.pct) + '</td><td><button type="button" class="link-btn neg" data-pdel="' + i + '" aria-label="Remove">×</button></td></tr>';
          }
          var t = e ? e.totals : null;
          return '<tr><td>' + sel + (e ? '<div class="pref">' + esc(fmtRange(e.startDate, e.endDate)) + ' · ' + e.daysSold + ' days</div>' : '') + '</td>' +
            '<td class="num"><b>' + (e ? e.avgUnitsPerDay : '–') + '</b></td><td class="num">' + (t ? num(t.units) : '–') + '</td><td class="num">' + (t ? money(t.sales) : '–') + '</td>' +
            '<td class="num">' + (t ? num(t.activated) : '–') + '</td><td class="num">' + (t ? t.netPct + '%' : '–') + '</td>' +
            '<td><button type="button" class="link-btn neg" data-pdel="' + i + '" aria-label="Remove">×</button></td></tr>';
        }).join('') : '<tr><td colspan="7" class="muted">No past events yet. Closed events show here by themselves; use + to type in an older one.</td></tr>') + '</tbody></table>';
      Array.prototype.forEach.call(box.querySelectorAll('[data-pe]'), function (x) {
        x.onchange = function () {
          var i = Number(x.getAttribute('data-pe'));
          b.past[i] = x.value === '__manual' ? { manual: true, name: '' } : { id: x.value };
          markDirty(); drawPast();
        };
      });
      Array.prototype.forEach.call(box.querySelectorAll('[data-pk]'), function (x) {
        x.oninput = function () {
          var k = x.getAttribute('data-pk');
          if (k !== 'name') x.value = x.value.replace(/[^0-9.]/g, '');
          b.past[Number(x.getAttribute('data-pi'))][k] = x.value;
          markDirty();
        };
      });
      Array.prototype.forEach.call(box.querySelectorAll('[data-pdel]'), function (x) {
        x.onclick = function () { b.past.splice(Number(x.getAttribute('data-pdel')), 1); markDirty(); drawPast(); };
      });
    }
    document.getElementById('pastAdd').onclick = function () { b.past.push({ id: '' }); markDirty(); drawPast(); };

    function perDay(v) { return v == null ? '<span class="neg">Not reachable</span>' : '<b>' + Math.ceil(v - 1e-9) + '</b> <span class="pref">(' + (Math.round(v * 10) / 10) + ')</span>'; }
    function m0(v) { return v == null ? '–' : (v < 0 ? '−' : '') + money(Math.round(Math.abs(v))); }
    function drawResults() {
      var c = beCalc(b, ev);
      document.getElementById('underPct').textContent = Math.max(0, 100 - (Number(b.overPct) || 0)) + '%';
      document.getElementById('rentDay').textContent = money(Math.round((Number(b.rentFixed) || 0) / c.days * 100) / 100) + (Number(b.rentPct) ? ' + ' + b.rentPct + '% of sales' : '');
      document.getElementById('staffHrs').textContent = 'Staff hours: ' + (Math.round(c.staffHours * 10) / 10) + ' h × ' + (Number(b.staffCount) || 0) + ' people = ' + money(Math.round(c.staffCost)) + ' (before commissions).';
      var tLabel = c.targetPct == null ? 'Target profit' : (Math.round(c.targetPct * 10) / 10) + '% profit';
      var html = '<div class="be-pair">' +
        '<div class="card card-pad be-card be-main"><div class="k">Break-even</div><div class="be-big">' + perDay(c.bePerDay) + '</div><div class="be-unit">games / day</div></div>' +
        '<div class="card card-pad be-card"><div class="k">For ' + esc(tLabel) + '</div>' +
        (c.targetPct == null ? '<div class="small muted" style="margin-top:6px">Set a <b>Gross profit margin %</b> target in <a href="#/event/' + encodeURIComponent(ev.id) + '/info">Info</a>.</div>'
          : '<div class="be-big">' + perDay(c.tPerDay) + '</div><div class="be-unit">games / day</div>') + '</div></div>';
      if (c.be == null) html += '<div class="card card-pad small neg">Each game costs more than it brings in. Raise the price or lower the costs.</div>';
      var row = function (label, f, sub) {
        return '<tr><td>' + label + (sub ? '<div class="pref">' + sub + '</div>' : '') + '</td><td class="num">' + (c.be ? m0(f(c.be)) : '–') + '</td><td class="num">' + (c.t ? m0(f(c.t)) : '–') + '</td>' +
          '<td class="num be-my">' + (c.my ? m0(f(c.my)) : '–') + '</td></tr>';
      };
      var rentSub = money(Number(b.rentFixed) || 0) + ' fixed' + (Number(b.rentPct) ? ' + ' + b.rentPct + '% of sales' : '');
      var otherSub = money(c.be ? Math.round(c.be.otherFixed) : 0) + ' fixed' + (Number(b.otherPct) ? ' + ' + b.otherPct + '% of sales' : '');
      html += '<div class="card table-wrap"><table class="tbl be-tbl"><thead><tr><th></th><th class="num">At break-even</th><th class="num">At ' + esc(tLabel.toLowerCase()) + '</th><th class="num be-my">Your quantity</th></tr></thead><tbody>' +
        '<tr><td>Games sold <span class="pref">whole event</span></td><td class="num">' + (c.be ? Math.ceil(c.be.units) : '–') + '</td><td class="num">' + (c.t ? Math.ceil(c.t.units) : '–') + '</td>' +
        '<td class="num be-my"><input class="input be-myq" id="beMy" inputmode="numeric" placeholder="type" value="' + esc(c.myQty || '') + '"></td></tr>' +
        '<tr><td>Games per day</td><td class="num">' + (c.bePerDay == null ? '–' : Math.ceil(c.bePerDay)) + '</td><td class="num">' + (c.tPerDay == null ? '–' : Math.ceil(c.tPerDay)) + '</td><td class="num be-my">' + (c.my ? Math.round(c.my.perDay * 10) / 10 : '–') + '</td></tr>' +
        row('<b>Sales</b>', function (r) { return r.sales; }) +
        row('COGS', function (r) { return r.cogs; }, (Number(b.cogsPct) || 0) + '% of sales') +
        row('Staff', function (r) { return r.staff; }, 'hours ' + money(Math.round(c.staffCost)) + ' + commissions') +
        row('Rent', function (r) { return r.rent; }, rentSub) +
        row('Other expenses', function (r) { return r.other; }, otherSub) +
        '<tr class="strong">' + row('Total expenses', function (r) { return r.total; }).slice(4) +
        '<tr class="strong">' + row('Profit', function (r) { return r.profit; }).slice(4) +
        '</tbody></table></div>';
      if (launched) html += '<div id="beActual"></div>';
      document.getElementById('beResults').innerHTML = html;
      var my = document.getElementById('beMy');
      my.oninput = function () {
        if (/[^0-9]/.test(my.value)) my.value = my.value.replace(/[^0-9]/g, '');
        b.myQty = my.value; markDirty();
        drawResults(); // the table is drawn again: the box being typed in is put back as it is (focus and cursor kept)
        var nw = document.getElementById('beMy');
        if (nw && nw !== my) {
          my.setAttribute('data-keepcaret', '1');
          nw.parentNode.replaceChild(my, nw); my.focus();
          try { my.setSelectionRange(my.value.length, my.value.length); } catch (e) { /* */ }
          setTimeout(function () { my.removeAttribute('data-keepcaret'); }, 50);
        }
      };
      if (launched) drawActual(c);
    }
    function drawActual(c) {
      var el = document.getElementById('beActual');
      if (!el) return;
      if (!state.pnl || state.pnl.id !== ev.id) {
        el.innerHTML = '<div class="card card-pad small muted">Loading actual sales…</div>';
        if (!state.pnlLoading) {
          state.pnlLoading = true;
          api('pnl', { id: ev.id, writeSheet: false }).then(function (res) {
            state.pnlLoading = false; state.pnl = { id: ev.id, data: res.pnl };
            drawActual(beCalc(b, ev));
          }).catch(function () { state.pnlLoading = false; el.innerHTML = ''; });
        }
        return;
      }
      var d = state.pnl.data.dashboard, L = state.pnl.data.lines;
      if (!d.days.length) { el.innerHTML = '<div class="card card-pad small muted">Actual sales show here once the first sales are in.</div>'; return; }
      var good = c.bePerDay != null && d.avgUnitsPerDay >= c.bePerDay;
      el.innerHTML = '<div class="card card-pad be-card ' + (good ? 'be-good' : 'be-bad') + '"><div class="k">Actual so far · ' + d.days.length + ' day' + (d.days.length === 1 ? '' : 's') + ' with sales</div>' +
        '<div class="be-big"><b>' + d.avgUnitsPerDay + '</b> <span class="be-unit">games / day</span></div>' +
        '<div class="small">' + (good ? '✓ Above break-even' : '✗ Below break-even') + ' · net profit so far ' + (L.net < 0 ? '−' : '') + money(Math.abs(L.net)) + ' (' + L.netPct + '%)</div></div>';
    }
    drawOthers();
    drawPast();
    drawResults();
    document.getElementById('beHint').textContent = ev.breakeven ? 'Changes save by themselves.' : 'Starting values: change any of them and the simulation is saved.';
    if (!ev.breakeven) document.getElementById('beState').textContent = '';
    document.getElementById('beForm').onsubmit = function (e) { e.preventDefault(); saver.now(); };
    leaveGuard(saver.leaving, saver.unsaved);
  }

  /* ---------------- inventory */
  function viewInventory(body, ev) {
    if (!state.inv || state.inv.id !== ev.id) {
      body.innerHTML = '<div class="loading"><div class="spinner"></div><div>Loading stock…</div></div>';
      api('getInventory', { id: ev.id }).then(function (res) {
        state.inv = { id: ev.id, data: res.inventory };
        if (document.getElementById('tabBody') === body) viewInventory(body, ev);
      }).catch(function (err) {
        body.innerHTML = '<div class="card empty"><h2>Couldn\'t load stock</h2><p class="muted">' + esc(err.message) + '</p>' +
          '<button class="btn btn-primary" id="invRetry">Try again</button></div>';
        document.getElementById('invRetry').onclick = function () { viewInventory(body, ev); };
      });
      return;
    }
    var data = state.inv.data;
    var items = data.items;
    if (!items.length) {
      body.innerHTML = warningsHtml(data.warnings) +
        '<div class="card empty"><h2>No products yet</h2>' +
        '<p class="muted">In the event\'s Google Sheet, open the <b>Listing</b> tab. Pick or paste product names in the <b>Product</b> column, ' +
        'then type the <b>Opening Qty</b> and <b>Demo Qty</b>. Ref Code, category and price fill in by themselves.</p>' +
        '<p class="muted">Tools and materials go in columns I–K of the same tab, external products in columns M–V.</p>' +
        '<a class="btn btn-primary" href="' + esc(ev.sheetUrl) + '" target="_blank" rel="noopener">Open Google Sheet</a> ' +
        '<button class="btn btn-ghost" id="invRefresh">Refresh</button></div>';
      document.getElementById('invRefresh').onclick = function () { state.inv = null; viewInventory(body, ev); };
      return;
    }
    var cats = [];
    items.forEach(function (i) { if (cats.indexOf(i.category) < 0) cats.push(i.category); });
    cats.sort();
    var sum = function (f) { return items.reduce(function (a, i) { return a + f(i); }, 0); };
    var stats = [
      ['Products', num(items.length)],
      ['Opening units', num(sum(function (i) { return i.opening; }))],
      ['Refills / returns', signed(sum(function (i) { return i.moves; }))],
      ['Sold', num(sum(function (i) { return i.sold; }))],
      ['In stock', num(sum(function (i) { return i.live; }))],
      ['Demo units', num(sum(function (i) { return i.demo; }))]
    ];
    body.innerHTML =
      '<div class="stats">' + stats.map(function (s) {
        return '<div class="card stat"><div class="k">' + s[0] + '</div><div class="v">' + s[1] + '</div></div>';
      }).join('') + '</div>' +
      warningsHtml(data.warnings) +
      '<div class="toolbar" style="margin-top:0"><span class="small muted">For the logistics team</span><div class="tb-actions">' +
      '<button class="btn btn-primary" id="invEdit">Edit stock</button><button class="btn btn-ghost" id="packPdf">Packing list (PDF)</button><button class="btn btn-ghost" id="returnPdf">Return list (PDF)</button></div></div>' +
      '<div id="refillBox"></div>' +
      '<div class="toolbar">' +
      '<input class="input search" id="invSearch" type="search" placeholder="Search product, ref code or barcode" value="' + esc(state.invQuery) + '">' +
      '<select class="input" id="invCat"><option value="">All categories</option>' +
      cats.map(function (c) { return '<option' + (c === state.invCat ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') +
      '</select>' +
      '<button class="btn btn-ghost" id="invRefresh">Refresh</button></div>' +
      '<div id="invList"></div>' +
      '<p class="small muted">Live stock = opening + refills/returns − sold. Demo units are counted separately and never sold. ' +
      'Change the opening stock or add a refill / return with <b>Edit stock</b> (or in the Listing and Stock Moves tabs of the sheet).</p>';
    document.getElementById('invEdit').onclick = function () { editStock(body, ev); };
    document.getElementById('invRefresh').onclick = function () { state.inv = null; viewInventory(body, ev); };
    var search = document.getElementById('invSearch');
    search.oninput = function () { state.invQuery = search.value; drawInvList(items); };
    document.getElementById('invCat').onchange = function () { state.invCat = this.value; drawInvList(items); };
    document.getElementById('packPdf').onclick = function () { stockListPdf(ev, 'packing'); };
    document.getElementById('returnPdf').onclick = function () { stockListPdf(ev, 'return'); };
    drawInvList(items);
    drawRefills(ev);
  }

  /* v1.30: opening stock and refills / returns, edited here instead of the Google Sheet */
  function editStock(body, ev, data) {
    if (!data) {
      body.innerHTML = '<div class="loading"><div class="spinner"></div><div>Reading the stock tabs…</div></div>';
      api('inventoryEdit', { id: ev.id }).then(function (res) { editStock(body, ev, res.edit); })
        .catch(function (err) { body.innerHTML = '<div class="card empty"><p class="neg">' + esc(err.message) + '</p></div>'; });
      return;
    }
    var rows = data.opening.map(function (o) { return { row: o.row, oldName: o.name, name: o.name, opening: o.opening, demo: o.demo, o: o }; });
    var used = function () { var u = {}; rows.forEach(function (r) { if (!r.remove) u[r.name.toLowerCase()] = 1; }); return u; };
    var tdy = todayIso();
    var draw = function () {
      var u = used();
      body.innerHTML = '<div class="toolbar" style="margin-top:0"><button class="link-btn" id="esBack">‹ Back to stock</button><span></span></div>' +
        '<section class="card card-pad es-card"><div class="es-head"><h3>Opening stock</h3><span class="small muted">what was packed for the event</span></div>' +
        '<div class="table-wrap"><table class="tbl es-tbl"><thead><tr><th>Game</th><th class="num">Opening</th><th class="num">Demo</th><th></th></tr></thead><tbody>' +
        rows.map(function (r, i) {
          if (r.remove) return '';
          return '<tr><td>' + esc(r.name) + (r.row ? '' : ' <span class="tag">New</span>') + '</td>' +
            '<td class="num"><input class="input es-q" data-i="' + i + '" data-k="opening" inputmode="numeric" value="' + r.opening + '"></td>' +
            '<td class="num"><input class="input es-q" data-i="' + i + '" data-k="demo" inputmode="numeric" value="' + r.demo + '"></td>' +
            '<td><button class="link-btn neg" data-rm="' + i + '" title="Remove from the event">Remove</button></td></tr>';
        }).join('') + '</tbody></table></div>' +
        '<div class="es-add"><input class="input" id="esNew" list="esCat" placeholder="Add a game from the catalogue…"><datalist id="esCat">' +
        data.catalogue.filter(function (n) { return !u[n.toLowerCase()]; }).map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist>' +
        '<button class="btn btn-ghost" id="esAdd">+ Add</button></div>' +
        '<div id="esErr"></div><div class="es-save"><button class="btn btn-accent" id="esSave">Save opening stock</button></div></section>' +

        '<section class="card card-pad es-card"><div class="es-head"><h3>Refills and returns</h3><span class="small muted">+ stock coming in · − stock going back</span></div>' +
        '<form class="es-move" id="esMove"><input class="input" type="date" id="mvDate" value="' + tdy + '">' +
        '<input class="input" id="mvName" list="esProd" placeholder="Game"><datalist id="esProd">' + data.products.map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist>' +
        '<input class="input" id="mvQty" inputmode="text" placeholder="+5 or -2">' +
        '<input class="input" id="mvNote" placeholder="Note (optional)">' +
        '<button class="btn btn-primary" type="submit" id="mvAdd">Add</button></form><div id="mvErr"></div>' +
        (data.moves.length ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>Date</th><th>Game</th><th class="num">Qty</th><th>Note</th><th></th></tr></thead><tbody>' +
          data.moves.map(function (m, i) {
            return '<tr><td>' + esc(fmtDay(m.date, false)) + '</td><td>' + esc(m.name) + '</td><td class="num"><b class="' + (m.qty < 0 ? 'neg' : 'pos') + '">' + (m.qty > 0 ? '+' : '') + num(m.qty) + '</b></td>' +
              '<td class="small">' + esc(m.note) + '</td><td class="es-acts"><button class="link-btn" data-mved="' + i + '">Edit</button><button class="link-btn neg" data-mvdel="' + i + '">Delete</button></td></tr>';
          }).join('') + '</tbody></table></div>' : '<p class="muted">No refills or returns yet.</p>') + '</section>';
      var $ = function (x) { return document.getElementById(x); };
      $('esBack').onclick = function () { state.inv = null; viewInventory(body, ev); };
      Array.prototype.forEach.call(body.querySelectorAll('.es-q'), function (inp) {
        inp.oninput = function () { inp.value = inp.value.replace(/[^0-9]/g, ''); rows[+inp.dataset.i][inp.dataset.k] = inp.value === '' ? 0 : Number(inp.value); rows[+inp.dataset.i].dirty = true; };
      });
      Array.prototype.forEach.call(body.querySelectorAll('[data-rm]'), function (b) {
        b.onclick = function () {
          var r = rows[+b.dataset.rm];
          if (r.row && !window.confirm('Remove ' + r.name + ' from the opening stock? Its sales stay recorded.')) return;
          if (r.row) { r.remove = true; r.dirty = true; } else rows.splice(+b.dataset.rm, 1);
          draw();
        };
      });
      $('esAdd').onclick = function () {
        var v = $('esNew').value.trim();
        var hit = data.catalogue.filter(function (n) { return n.toLowerCase() === v.toLowerCase(); })[0];
        if (!hit) { $('esErr').innerHTML = '<div class="form-error">Pick a game from the list (the event catalogue).</div>'; return; }
        if (used()[hit.toLowerCase()]) { $('esErr').innerHTML = '<div class="form-error">' + esc(hit) + ' is already in the list.</div>'; return; }
        rows.push({ name: hit, opening: 0, demo: 0, dirty: true });
        draw();
        var ins = body.querySelectorAll('.es-q[data-k="opening"]'); if (ins.length) { ins[ins.length - 1].focus(); ins[ins.length - 1].select(); }
      };
      $('esNew').onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); $('esAdd').click(); } };
      $('esSave').onclick = function () {
        var ch = rows.filter(function (r) { return r.dirty; }).map(function (r) { return { row: r.row || 0, oldName: r.oldName || '', name: r.name, opening: r.opening, demo: r.demo, remove: !!r.remove }; });
        if (!ch.length) { toast('Nothing changed.'); return; }
        var b = this; b.disabled = true;
        api('saveOpening', { id: ev.id, rows: ch }).then(function (res) { toast('Opening stock saved.'); state.inv = null; state.pnl = null; editStock(body, ev, res.edit); })
          .catch(function (err) { b.disabled = false; $('esErr').innerHTML = '<div class="form-error">' + esc(err.message) + '</div>'; });
      };
      var editing = null;
      $('esMove').onsubmit = function (e) {
        e.preventDefault();
        var q = Number(String($('mvQty').value).replace(/[^0-9\-]/g, ''));
        var mv = { row: editing ? editing.row : 0, oldName: editing ? editing.name : '', date: $('mvDate').value, name: $('mvName').value.trim(), qty: q, note: $('mvNote').value.trim() };
        var b = $('mvAdd'); b.disabled = true;
        api('saveMove', { id: ev.id, move: mv }).then(function (res) { toast(editing ? 'Updated.' : (q > 0 ? 'Refill added.' : 'Return added.')); state.inv = null; state.pnl = null; editStock(body, ev, res.edit); })
          .catch(function (err) { b.disabled = false; $('mvErr').innerHTML = '<div class="form-error">' + esc(err.message) + '</div>'; });
      };
      Array.prototype.forEach.call(body.querySelectorAll('[data-mved]'), function (b) {
        b.onclick = function () {
          var m = data.moves[+b.dataset.mved]; editing = m;
          $('mvDate').value = m.date; $('mvName').value = m.name; $('mvQty').value = (m.qty > 0 ? '+' : '') + m.qty; $('mvNote').value = m.note;
          $('mvAdd').textContent = 'Save change'; $('mvQty').focus();
        };
      });
      Array.prototype.forEach.call(body.querySelectorAll('[data-mvdel]'), function (b) {
        b.onclick = function () {
          var m = data.moves[+b.dataset.mvdel];
          if (!window.confirm('Delete this line: ' + (m.qty > 0 ? '+' : '') + m.qty + ' ' + m.name + '?')) return;
          b.disabled = true;
          api('saveMove', { id: ev.id, move: { row: m.row, name: m.name, remove: true } }).then(function (res) { toast('Deleted.'); state.inv = null; state.pnl = null; editStock(body, ev, res.edit); })
            .catch(function (err) { b.disabled = false; toast(err.message, true); });
        };
      });
    };
    draw();
  }

  /* refill requests sent from the stock count page */
  function drawRefills(ev) {
    var box = document.getElementById('refillBox');
    if (!box) return;
    if (!state.report || state.report.id !== ev.id) {
      api('eventReport', { id: ev.id }).then(function (res) { state.report = { id: ev.id, data: res.report }; drawRefills(ev); }).catch(function () {});
      return;
    }
    var list = (state.report.data.refills || []);
    var open = list.filter(function (r) { return r.status !== 'Done'; });
    if (!list.length) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="card card-pad refills"><h3 style="margin-top:0">Refill requests' + (open.length ? ' <span class="pill pill-ended">' + open.length + ' open</span>' : '') + '</h3>' +
      list.slice(0, 12).map(function (r) {
        return '<div class="refill-row' + (r.status === 'Done' ? ' done' : '') + '"><div><b>' + esc(r.at) + '</b> · ' + esc(r.by) + (r.day ? ' · day ' + esc(r.day) : '') +
          '<div>' + r.lines.map(function (l) { return num(l.qty) + '× ' + esc(l.name); }).join(', ') + '</div>' +
          (r.note ? '<div class="small muted">' + esc(r.note) + '</div>' : '') + '</div>' +
          (r.status === 'Done' ? '<span class="pill pill-closed">Done</span>'
            : '<div class="refill-actions">' + (r.lines.length ? '<button class="btn btn-primary btn-sm" data-rstock="' + esc(r.id) + '">Add to stock</button>' : '') +
              '<button class="btn btn-ghost btn-sm" data-rdone="' + esc(r.id) + '">Mark done</button></div>') + '</div>';
      }).join('') +
      '<p class="small muted" style="margin-bottom:0">Add to stock writes the quantities in the Stock Moves tab (today, +qty) and marks the request done. Edit them there if what arrived is different.</p></div>';
    Array.prototype.forEach.call(box.querySelectorAll('[data-rstock],[data-rdone]'), function (b) {
      b.onclick = function () {
        var rid = b.getAttribute('data-rstock') || b.getAttribute('data-rdone');
        b.disabled = true;
        api('setRefill', { id: ev.id, requestId: rid, status: 'Done', toStock: !!b.getAttribute('data-rstock') }).then(function () {
          toast(b.getAttribute('data-rstock') ? 'Added to stock.' : 'Marked done.');
          state.report = null; state.inv = null;
          viewInventory(document.getElementById('tabBody'), ev);
        }).catch(function (err) { b.disabled = false; toast(err.message, true); });
      };
    });
  }

  /* v1.30: one staff member's payslip across several events (matched by name), a section per event */
  function viewCombinedSlip() {
    var app = document.getElementById('app');
    var SL = window.SHN_PROMO.slip;
    app.innerHTML = '<div class="page-head"><div><a class="link-btn" href="#/">‹ Events</a><h1 style="margin:6px 0 0">Combined payslip</h1>' +
      '<p class="muted" style="margin:4px 0 0">One staff member across several events. Each event keeps its own pay in its P&L.</p></div></div><div id="csBody"><div class="loading"><div class="spinner"></div><div>Reading the staff of every event…</div></div></div>';
    var box = document.getElementById('csBody');
    var go2 = function (list) {
      var sel = state.cslip = state.cslip || { name: '', from: '', to: '' };
      var d = new Date(); var first = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-01';
      if (!sel.from && !sel.to) { sel.from = first; sel.to = todayIso(); }
      if (!sel.name || !list.staff.some(function (x) { return x.name === sel.name; })) sel.name = (list.staff.filter(function (x) { return x.events.length > 1; })[0] || list.staff[0] || {}).name || '';
      box.innerHTML = '<div class="card ps-filters"><div class="field"><label for="csWho">Staff</label><select class="input" id="csWho">' +
        list.staff.map(function (x) { return '<option value="' + esc(x.name) + '"' + (x.name === sel.name ? ' selected' : '') + '>' + esc(x.name) + (x.events.length > 1 ? ' · ' + x.events.length + ' events' : '') + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label for="csFrom">From</label><input class="input" type="date" id="csFrom" value="' + esc(sel.from) + '"></div>' +
        '<div class="field"><label for="csTo">To</label><input class="input" type="date" id="csTo" value="' + esc(sel.to) + '"></div></div>' +
        '<div id="csOut"></div><p class="small muted" style="margin-top:12px">The name must be spelled the same in each event\'s Settings to be matched.</p>';
      var load = function () {
        sel.name = box.querySelector('#csWho').value; sel.from = box.querySelector('#csFrom').value; sel.to = box.querySelector('#csTo').value;
        var out = box.querySelector('#csOut');
        if (!sel.name) { out.innerHTML = '<div class="card empty"><p class="muted">No staff in any event yet.</p></div>'; return; }
        out.innerHTML = '<div class="loading"><div class="spinner"></div><div>Adding up ' + esc(sel.name) + '\'s days…</div></div>';
        api('combinedSlip', { name: sel.name, from: sel.from, to: sel.to }).then(function (res) {
          var c = res.slip, rows = [], all = [];
          c.events.forEach(function (e) {
            var sub = e.rows.reduce(function (a, x) { return a + x.total; }, 0);
            rows.push({ section: e.name, note: SL.rateText(e.rate) + ' · ' + money(Math.round(sub * 100) / 100) });
            e.rows.forEach(function (x) { rows.push(x); all.push(x); });
          });
          var sum = function (k) { return Math.round(all.reduce(function (a, x) { return a + (Number(x[k]) || 0); }, 0) * 100) / 100; };
          var ps = { project: c.events.length === 1 ? c.events[0].name : c.events.length + ' events', footer: 'SHN LEB Events', from: sel.from, to: sel.to, rows: rows,
            promoter: { name: sel.name, rateText: c.events.length ? c.events.map(function (e) { return e.name; }).join(' · ') : 'No days worked' },
            totals: { days: all.length, hours: sum('hours'), hourCost: sum('hourCost'), units: sum('units'), commission: sum('commission'), total: sum('total') } };
          out.innerHTML = '<div class="ps-top"><div class="small muted">' + (c.events.length ? c.events.length + (c.events.length === 1 ? ' event' : ' events') + ' · ' + all.length + ' days' : 'No days worked in this period.') + '</div>' +
            '<div class="head-actions"><button class="btn btn-ghost btn-sm" id="psPdf"' + (all.length ? '' : ' disabled') + '>PDF</button>' +
            '<button class="btn btn-accent btn-sm" id="psShare"' + (all.length ? '' : ' disabled') + '>Share picture</button></div></div>' +
            '<div class="card table-wrap">' + SL.table(ps, false) + '</div>';
          out.querySelector('#psPdf').onclick = function () { SL.pdf(ps); };
          out.querySelector('#psShare').onclick = function () { SL.share(ps); };
        }).catch(function (err) { out.innerHTML = '<div class="card empty"><p class="neg">' + esc(err.message) + '</p></div>'; });
      };
      ['#csWho', '#csFrom', '#csTo'].forEach(function (q) { box.querySelector(q).onchange = load; });
      load();
    };
    if (state.staffAcross) return go2(state.staffAcross);
    api('staffAcross', {}).then(function (res) { state.staffAcross = res; go2(res); })
      .catch(function (err) { box.innerHTML = '<div class="card empty"><p class="neg">' + esc(err.message) + '</p></div>'; });
  }

  /* ---------------- payslips: one staff member, a row per day, totals; shared as a picture or PDF */
  function viewEventSlips(body, ev, r) {
    var SL = window.SHN_PROMO.slip;
    var staff = ev.staff || [];
    var names = {};
    staff.forEach(function (p) { if (p.name) names[p.name] = 1; });
    r.pay.forEach(function (d) { names[d.name] = 1; });
    var list = Object.keys(names).sort(function (a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : 1; });
    if (!list.length) { body.innerHTML = '<div class="card empty"><p class="muted">No staff yet. Add them in Settings.</p></div>'; return; }
    var sel = state.evSlip && state.evSlip.id === ev.id ? state.evSlip : { id: ev.id, name: list[0], from: '', to: '' };
    if (list.indexOf(sel.name) < 0) sel.name = list[0];
    state.evSlip = sel;
    body.innerHTML = '<div class="card ps-filters"><div class="field"><label for="psWho">Staff</label><select class="input" id="psWho">' +
      list.map(function (n) { return '<option' + (n === sel.name ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="psFrom">From</label><input class="input" type="date" id="psFrom" value="' + esc(sel.from) + '"></div>' +
      '<div class="field"><label for="psTo">To</label><input class="input" type="date" id="psTo" value="' + esc(sel.to) + '"></div></div>' +
      '<div id="psBody"></div>' +
      '<p class="small muted" style="margin-top:12px">Pay = hours × hourly rate + commission (per item, on the price actually paid; returns are taken off). To fix a forgotten clock-in or clock-out, change the time in the Shifts tab of the event\'s Google Sheet, then press ↻ at the top.</p>';
    function draw() {
      sel.name = body.querySelector('#psWho').value; sel.from = body.querySelector('#psFrom').value; sel.to = body.querySelector('#psTo').value;
      var p = staff.filter(function (x) { return x.name === sel.name; })[0] || {};
      var rows = r.pay.filter(function (d) { return d.name === sel.name && (!sel.from || d.date >= sel.from) && (!sel.to || d.date <= sel.to); })
        .sort(function (a, b) { return a.date < b.date ? -1 : 1; }).map(function (d) {
          var ins = d.shifts.map(function (x) { return x.in; }).filter(Boolean).sort();
          var outs = d.shifts.map(function (x) { return x.out; }).filter(Boolean).sort();
          return { date: d.date, timeIn: ins[0] || '', timeOut: d.open ? '' : (outs[outs.length - 1] || ''), open: d.open, auto: (d.shifts || []).some(function (x) { return x.auto; }), hours: d.hours, hourCost: d.hoursCost,
            units: d.units, commission: d.commission, total: d.pay };
        });
      var sum = function (k) { return Math.round(rows.reduce(function (a, x) { return a + (Number(x[k]) || 0); }, 0) * 100) / 100; };
      var ps = { project: ev.name, footer: 'SHN LEB Events', from: sel.from, to: sel.to, rows: rows,
        promoter: { name: sel.name, hourlyRate: p.hourlyRate || 0, commissionUnder: p.commissionUnder || 0, commissionOver: p.commissionOver || 0,
          threshold: ev.settings && ev.settings.commissionThreshold != null ? Number(ev.settings.commissionThreshold) : null },
        totals: { days: rows.length, hours: sum('hours'), hourCost: sum('hourCost'), units: sum('units'), commission: sum('commission'), total: sum('total') } };
      var el = body.querySelector('#psBody');
      el.innerHTML = '<div class="ps-top"><div class="small muted">' + esc(SL.rateText(ps.promoter)) + '</div>' +
        '<div class="head-actions"><button class="btn btn-ghost btn-sm" id="psPdf"' + (rows.length ? '' : ' disabled') + '>PDF</button>' +
        '<button class="btn btn-accent btn-sm" id="psShare"' + (rows.length ? '' : ' disabled') + '>Share picture</button></div></div>' +
        '<div class="card table-wrap">' + SL.table(ps, false) + '</div>';
      el.querySelector('#psPdf').onclick = function () { SL.pdf(ps); };
      el.querySelector('#psShare').onclick = function () { SL.share(ps); };
    }
    ['#psWho', '#psFrom', '#psTo'].forEach(function (q) { body.querySelector(q).onchange = draw; });
    draw();
  }

  /* ---------------- management reports: cash, shifts & pay, days */
  /* v1.31: what came in and where it is now, for reconciliation (top of the Cash tab) */
  function cashSummary(ev, c) {
    var el = document.getElementById('cashSum');
    if (!el) return;
    var draw = function (p) {
      el = document.getElementById('cashSum');
      if (!el) return;
      var d = p ? p.dashboard : null, fx = p && p.fxRate ? Number(p.fxRate) : 0;
      var lbp = function (n) { return num(Math.round(n)) + ' LBP'; };
      var both = function (u, l) { return '<b>' + money(Math.round(u * 100) / 100) + '</b>' + (l ? '<span class="cs-l">+ ' + lbp(l) + '</span>' : ''); };
      var colU = c.received.usd - c.given.usd, colL = c.received.lbp - c.given.lbp;
      var whish = d ? d.onlineWhish || 0 : null, card = d ? d.onlineCard || 0 : null, other = d ? d.onlineOther || 0 : 0;
      var total = colU + (fx ? colL / fx : 0) + (d ? whish + card + other : c.online);
      // the drawer should hold: opening + cash collected + cash added − handed over
      var shouldU = c.opening.usd + colU + (c.cashIn ? c.cashIn.usd : 0) - c.handedOver.usd;
      var shouldL = c.opening.lbp + colL + (c.cashIn ? c.cashIn.lbp : 0) - c.handedOver.lbp;
      var last = (c.counts || [])[0];
      var gapU = last ? Number(last.diffUsd) || 0 : 0, gapL = last ? Number(last.diffLbp) || 0 : 0;
      var row = function (label, val, sub, cls) { return '<div class="cs-row' + (cls ? ' ' + cls : '') + '"><span>' + label + (sub ? '<small>' + sub + '</small>' : '') + '</span><span class="cs-v">' + val + '</span></div>'; };
      el.innerHTML = '<div class="card card-pad cash-sum"><div class="cs-head"><h2 style="margin:0">Total collected</h2><div class="cs-total">' + money(Math.round(total * 100) / 100) +
        (fx ? '<small>LBP at ' + num(fx) + ' / $</small>' : '') + '</div></div>' +
        '<div class="cs-grid"><div>' +
        row('Cash collected', both(colU, colL), 'sales in cash, less change and refunds') +
        row('Handed over', both(c.handedOver.usd, c.handedOver.lbp), 'taken out of the drawer') +
        (c.cashIn && (c.cashIn.usd || c.cashIn.lbp) ? row('Cash added', both(c.cashIn.usd, c.cashIn.lbp), 'brought to the stand') : '') +
        row('Opening cash', both(c.opening.usd, c.opening.lbp), 'in the drawer at the start') +
        row('Left in the drawer', both(shouldU, shouldL), 'opening + collected + added − handed over', 'cs-strong') +
        '</div><div>' +
        row('Whish', d ? '<b>' + money(whish) + '</b>' : '<span class="muted">…</span>', 'never in the drawer') +
        row('Card / bank', d ? '<b>' + money(card) + '</b>' : '<span class="muted">…</span>', 'never in the drawer') +
        (other ? row('Other online', '<b>' + money(other) + '</b>') : '') +
        row('Last drawer count', last ? (gapU || gapL ? '<b class="neg">' + (gapU ? (gapU > 0 ? '+' : '−') + money(Math.abs(gapU)) : '') + (gapL ? ' ' + (gapL > 0 ? '+' : '−') + lbp(Math.abs(gapL)) : '') + '</b>' : '<b class="good-t">✓ matches</b>') : '<span class="muted">no count yet</span>',
          last ? esc(last.at) + ' · ' + esc(last.purpose) + ' by ' + esc(last.by) : 'count the cash on a staff phone to check the drawer') +
        '</div></div></div>';
    };
    if (state.pnl && state.pnl.id === ev.id) return draw(state.pnl.data);
    draw(null);
    api('pnl', { id: ev.id, writeSheet: false }).then(function (res) { state.pnl = { id: ev.id, data: res.pnl }; draw(res.pnl); }).catch(function () {});
  }

  function viewReport(body, ev, tab) {
    if (!state.report || state.report.id !== ev.id) {
      body.innerHTML = '<div class="loading"><div class="spinner"></div><div>Loading…</div></div>';
      api('eventReport', { id: ev.id }).then(function (res) {
        state.report = { id: ev.id, data: res.report };
        if (document.getElementById('tabBody') === body) viewReport(body, ev, tab);
      }).catch(function (err) {
        body.innerHTML = '<div class="card empty"><h2>Couldn\'t load</h2><p class="muted">' + esc(err.message) + '</p><button class="btn btn-primary" id="repRetry">Try again</button></div>';
        document.getElementById('repRetry').onclick = function () { viewReport(body, ev, tab); };
      });
      return;
    }
    var r = state.report.data;
    if (tab === 'payslips') return viewEventSlips(body, ev, r);
    var refresh = '<div class="toolbar"><span></span><button class="btn btn-ghost" id="repRefresh">Refresh</button></div>';
    var lbpTxt = function (n) { return num(Math.round(n)) + ' LBP'; };
    var sgn = function (n, f) { n = Number(n) || 0; return n === 0 ? '<span class="good-t">0</span>' : '<span class="neg">' + (n > 0 ? '+' : '−') + f(Math.abs(n)) + '</span>'; };
    var html = '';
    if (tab === 'cash') {
      var c = r.cash;
      html = refresh + '<div id="cashSum"></div>' +
        '<h2 class="section-title">Drawer</h2><div class="stats stats-4">' +
        stat('Expected in drawer', money(c.expected.usd) + '<div class="sub">' + lbpTxt(c.expected.lbp) + '</div>') +
        stat('Opening cash', money(c.opening.usd) + '<div class="sub">' + lbpTxt(c.opening.lbp) + '</div>') +
        stat('Cash taken − given', money(c.received.usd - c.given.usd) + '<div class="sub">' + lbpTxt(c.received.lbp - c.given.lbp) + '</div>') +
        stat('Handed over', money(c.handedOver.usd) + '<div class="sub">' + lbpTxt(c.handedOver.lbp) + '</div>') +
        (c.cashIn && (c.cashIn.usd || c.cashIn.lbp) ? stat('Cash added', money(c.cashIn.usd) + '<div class="sub">' + lbpTxt(c.cashIn.lbp) + '</div>') : '') +
        '</div><p class="small muted">Online payments so far: ' + money(c.online) + ' (never in the drawer).</p>' +
        '<h2 class="section-title">Cash counts</h2>' +
        (c.counts.length ? '<div class="card table-wrap"><table class="tbl"><thead><tr><th>When</th><th>Type</th><th>By</th><th class="num">Counted</th><th class="num">Expected</th><th class="num">Difference</th></tr></thead><tbody>' +
          c.counts.map(function (x) {
            return '<tr><td>' + esc(x.at) + '<div class="pref">Day ' + esc(x.day) + '</div></td><td>' + esc(x.purpose) + '</td><td>' + esc(x.by) + '</td>' +
              '<td class="num">' + money(x.usd) + '<div class="pref">' + lbpTxt(x.lbp) + '</div></td>' +
              '<td class="num">' + money(x.expUsd) + '<div class="pref">' + lbpTxt(x.expLbp) + '</div></td>' +
              '<td class="num">' + sgn(x.diffUsd, money) + '<div class="pref">' + sgn(x.diffLbp, function (v) { return num(v) + ' LBP'; }) + '</div></td></tr>';
          }).join('') + '</tbody></table></div>' : '<div class="card card-pad muted">No cash counts yet.</div>') +
        '<h2 class="section-title">Handovers and cash added</h2>' +
        (c.handovers.length ? '<div class="card table-wrap"><table class="tbl"><thead><tr><th>When</th><th>Type</th><th>Collected by / brought by</th><th>At the stand</th><th class="num">USD</th><th class="num">LBP</th><th>Note</th></tr></thead><tbody>' +
          c.handovers.map(function (h) {
            return '<tr><td>' + esc(h.at) + '</td><td>' + (h.cashIn ? '<span class="pill pill-live">Cash added</span>' : '<span class="pill pill-closed">Taken out</span>') + '</td>' +
              '<td><b>' + esc(h.cashIn ? h.by : h.to) + '</b></td><td>' + esc(h.cashIn ? h.to : h.by) + '</td>' +
              '<td class="num">' + (h.cashIn ? '+' : '−') + money(h.usd) + '</td><td class="num">' + (h.cashIn ? '+' : '−') + num(h.lbp) + '</td><td>' + esc(h.note) + '</td></tr>';
          }).join('') + '</tbody></table></div>' : '<div class="card card-pad muted">No handovers yet.</div>');
    }
    if (tab === 'shifts') {
      var people = {};
      r.pay.forEach(function (d) { var p = people[d.name] = people[d.name] || { hours: 0, cost: 0, comm: 0, pay: 0 }; p.hours += d.hours; p.cost += d.hoursCost; p.comm += d.commission; p.pay += d.pay; });
      html = refresh +
        '<h2 class="section-title" style="margin-top:0">Totals per person</h2>' +
        (Object.keys(people).length ? '<div class="card table-wrap"><table class="tbl"><thead><tr><th>Employee</th><th class="num">Hours</th><th class="num">Hours amount</th><th class="num">Commission amount</th><th class="num">Total pay</th></tr></thead><tbody>' +
          Object.keys(people).sort().map(function (n) {
            var p = people[n];
            return '<tr><td><b>' + esc(n) + '</b></td><td class="num">' + p.hours.toFixed(2) + '</td><td class="num">' + money(p.cost) + '</td><td class="num">' + money(p.comm) + '</td><td class="num"><b>' + money(p.pay) + '</b></td></tr>';
          }).join('') + '</tbody></table></div>' : '<div class="card card-pad muted">No shifts or sales yet.</div>') +
        '<h2 class="section-title">By day</h2>' +
        (r.pay.length ? '<div class="card table-wrap"><table class="tbl"><thead><tr><th>Date</th><th>Employee</th><th>In – out</th><th class="num">Hours</th><th class="num">Units sold</th><th class="num">Commission</th><th class="num">Pay</th></tr></thead><tbody>' +
          r.pay.map(function (d) {
            return '<tr><td>' + esc(fmtDay(d.date, false)) + '</td><td><b>' + esc(d.name) + '</b>' +
              (d.open ? '<div><span class="pill pill-ended">Not clocked out</span></div>' : '') +
              (d.notes.length ? '<div class="small warn-text">' + esc(d.notes.join(' · ')) + '</div>' : '') + '</td>' +
              '<td>' + (d.shifts.map(function (x) { return esc(x.in) + ' – ' + esc(x.out || '…'); }).join('<br>') || '–') + '</td>' +
              '<td class="num">' + d.hours.toFixed(2) + '</td><td class="num">' + num(d.units) + '</td><td class="num">' + money(d.commission) + '</td><td class="num"><b>' + money(d.pay) + '</b></td></tr>';
          }).join('') + '</tbody></table></div>' : '') +
        '<p class="small muted">Pay = hours × hourly rate + commission (per item, on the price actually paid; returns are taken off). ' +
        'To fix a clock-in or out time, edit the Shifts tab of the event\'s Google Sheet, then Refresh.</p>';
    }
    if (tab === 'days') {
      var dv = function (v, f) { return v === '' || v == null ? '<span class="muted">–</span>' : sgn(v, f); };
      html = refresh + (r.days.length ? '<div class="card table-wrap"><table class="tbl"><thead><tr><th>Day</th><th>Opened / closed</th>' +
        '<th class="num">Cash at opening</th><th class="num">Cash at closing</th><th class="num">Cash change during day</th>' +
        '<th class="num">Stock at opening</th><th class="num">Stock at closing</th><th class="num">Stock change during day</th><th class="num">Demo missing</th><th class="num">Sales</th>' +
        '<th class="num">Demo plays</th><th class="num">Customers activated</th><th></th></tr></thead><tbody>' +
        r.days.map(function (d) {
          var usd = function (v) { return money(v); }, lb = function (v) { return num(v) + ' LBP'; }, u = function (v) { return num(v) + ' units'; };
          return '<tr><td><b>Day ' + esc(d.day) + '</b><div class="pref">' + esc(fmtDay(d.date, false)) + '</div>' + (d.status === 'Open' ? '<span class="pill pill-live">Open</span>' : '') + '</td>' +
            '<td class="small">' + esc(String(d.openedAt).slice(11)) + ' ' + esc(d.openedBy) + '<br>' + esc(String(d.closedAt).slice(11)) + ' ' + esc(d.closedBy) + '</td>' +
            '<td class="num">' + dv(d.openCashUsd, usd) + '<div class="pref">' + dv(d.openCashLbp, lb) + '</div></td>' +
            '<td class="num">' + dv(d.closeCashUsd, usd) + '<div class="pref">' + dv(d.closeCashLbp, lb) + '</div></td>' +
            '<td class="num"><b>' + dv(d.varUsd, usd) + '</b><div class="pref">' + dv(d.varLbp, lb) + '</div></td>' +
            '<td class="num">' + dv(d.openStock, u) + '</td><td class="num">' + dv(d.closeStock, u) + '</td><td class="num"><b>' + dv(d.varStock, u) + '</b></td>' +
            '<td class="num">' + (d.demoMissing === '' ? '–' : num(d.demoMissing)) + '</td>' +
            '<td class="num">' + (d.sales === '' ? '–' : money(d.sales)) + '<div class="pref">' + (d.units === '' ? '' : num(d.units) + ' units') + '</div></td>' +
            '<td class="num">' + (d.demoPlays === '' ? '–' : num(d.demoPlays)) + '</td><td class="num">' + (d.customersActivated === '' ? '–' : num(d.customersActivated)) + '</td>' +
            '<td><button class="btn btn-ghost btn-sm" data-share-day="' + esc(d.day) + '">Share</button></td></tr>' +
            (d.skipped ? '<tr class="day-note day-skip"><td colspan="13"><b>⚠ Skipped at close' + (d.closedBy ? ' (closed by ' + esc(d.closedBy) + ')' : '') + ':</b> ' + esc(d.skipped) + '</td></tr>' : '') +
            (d.notes ? '<tr class="day-note"><td colspan="13"><span class="pref">Notes:</span> ' + esc(d.notes) + '</td></tr>' : '');
        }).join('') + '</tbody></table></div>' +
        '<p class="small muted">Differences compare counted with expected. "Change during day" is the difference that appeared between that day\'s opening and closing counts: a non-zero value points to the day a variance happened.</p>'
        : '<div class="card empty"><h2>No business days yet</h2><p class="muted">Staff start and close days from the home page of the staff link.</p></div>');
    }
    if (tab === 'customers') {
      var cu = r.customers || [];
      html = refresh + (cu.length ? '<div class="toolbar" style="margin-top:0"><span class="small muted">' + cu.length + ' contact' + (cu.length === 1 ? '' : 's') + ' · also in the Customers tab of the Google Sheet</span>' +
        '<button class="btn btn-ghost btn-sm" id="cuCsv">Download CSV</button></div>' +
        '<div class="card table-wrap"><table class="tbl"><thead><tr><th>When</th><th>Name</th><th>Phone</th><th>Email</th><th>Note</th><th>Added by</th></tr></thead><tbody>' +
        cu.map(function (c) {
          return '<tr><td>' + esc(c.at) + (c.saleId ? '<div class="pref">with a sale</div>' : '') + '</td><td><b>' + esc(c.name) + '</b></td><td>' + esc(c.phone) + '</td><td>' + esc(c.email) + '</td><td>' + esc(c.note) + '</td><td>' + esc(c.by) + '</td></tr>';
        }).join('') + '</tbody></table></div>'
        : '<div class="card empty"><h2>No customer contacts yet</h2><p class="muted">Staff can add a customer\'s name, phone or email at checkout or from the Customers box of the staff link. Every field is optional.</p></div>') +
        (r.demo && (r.demo.plays || r.demo.customers) ? '<p class="small muted">Demo counter: ' + num(r.demo.plays) + ' plays, ' + num(r.demo.customers) + ' customers activated.</p>' : '');
    }
    body.innerHTML = html;
    if (tab === 'cash') cashSummary(ev, r.cash);
    document.getElementById('repRefresh').onclick = function () { state.report = null; viewReport(body, ev, tab); };
    Array.prototype.forEach.call(body.querySelectorAll('[data-share-day]'), function (b) {
      b.onclick = function () { window.SHN_POS.shareSummary({ eventId: ev.id, token: getToken(), day: Number(b.getAttribute('data-share-day')) }); };
    });
    var csv = document.getElementById('cuCsv');
    if (csv) csv.onclick = function () {
      var q = function (v) { return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"'; };
      var text = ['When,Name,Phone,Email,Note,Added by'].concat((r.customers || []).map(function (c) { return [c.at, c.name, c.phone, c.email, c.note, c.by].map(q).join(','); })).join('\n');
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
      a.download = ev.startDate.replace(/-/g, '') + ' - ' + ev.name + ' - customers.csv';
      document.body.appendChild(a); a.click(); a.remove();
    };
  }
  /* ---------------- transport calculator (v1.27): km driven × tank price ÷ km per tank */
  function trRow(e) {
    var t = (e && e.transport) || {};
    var v = function (x) { return x ? Number(x).toLocaleString('en-US') : ''; };
    return '<div class="tr-row" data-xid="' + esc((e && e.id) || '') + '" data-date="' + esc((e && e.date) || '') + '">' +
      '<div class="field"><label>Fuel tank price (20 L)</label><input class="input tr-tank" inputmode="decimal" placeholder="$" value="' + v(t.tank) + '"></div>' +
      '<div class="field"><label>Km per tank</label><input class="input tr-kmt" inputmode="decimal" placeholder="km" value="' + v(t.kmTank) + '"></div>' +
      '<div class="field"><label>Km driven</label><input class="input tr-km" inputmode="decimal" placeholder="km" value="' + v(t.km) + '"></div>' +
      '<div class="tr-total"><span class="small muted">Total</span><b class="tr-sum">–</b></div>' +
      '<div class="tr-act"><button class="btn btn-primary btn-sm tr-save" type="button">' + (e ? 'Save' : 'Add') + '</button>' +
      (e ? '<button class="link-btn neg tr-del" type="button">Remove</button>' : '') + '</div></div>';
  }
  function transportCard(list) {
    var saved = list.filter(function (e) { return e.transport && e.id; });
    return '<section class="card card-pad tr-card" id="trCard"><h3 style="margin-top:0">Transportation</h3>' +
      '<div id="trRows">' + saved.map(trRow).join('') + trRow(null) + '</div>' +
      '<button class="btn btn-ghost btn-sm" id="trPlus" type="button">+ Add another</button><div id="trErr"></div></section>';
  }
  function wireTransport(body, ev, reload) {
    var box = document.getElementById('trRows');
    if (!box) return;
    function n(x) { return Number(String(x || '').replace(/[^0-9.]/g, '')) || 0; }
    function calc(r) {
      var tank = n(r.querySelector('.tr-tank').value), kmt = n(r.querySelector('.tr-kmt').value), km = n(r.querySelector('.tr-km').value);
      r.querySelector('.tr-sum').textContent = tank && kmt && km ? money(Math.round(km * tank / kmt * 100) / 100) : '–';
      return { tank: tank, kmTank: kmt, km: km };
    }
    function wire(r) {
      Array.prototype.forEach.call(r.querySelectorAll('input'), function (i) {
        i.oninput = function () {
          if (!i.classList.contains('tr-tank')) {
            // commas on the whole part, decimals kept as typed (12,345.5)
            var raw = String(i.value).replace(/[^0-9.]/g, ''), dot = raw.indexOf('.');
            var whole = dot >= 0 ? raw.slice(0, dot) : raw, dec = dot >= 0 ? '.' + raw.slice(dot + 1).replace(/\./g, '').slice(0, 2) : '';
            var fromEnd = i.value.length - (i.selectionStart == null ? i.value.length : i.selectionStart);
            i.value = (whole ? Number(whole).toLocaleString('en-US') : (dec ? '0' : '')) + dec;
            var at = Math.max(0, i.value.length - fromEnd);
            try { i.setSelectionRange(at, at); } catch (e) { /* */ }
          }
          calc(r);
        };
      });
      calc(r);
      r.querySelector('.tr-save').onclick = function () {
        var t = calc(r), xid = r.getAttribute('data-xid'), btn = this;
        if (!t.tank || !t.kmTank || !t.km) { document.getElementById('trErr').innerHTML = '<div class="form-error">Fill the tank price, km per tank and km driven.</div>'; return; }
        btn.disabled = true;
        api(xid ? 'updateExpense' : 'addExpense', { id: ev.id, expenseId: xid || undefined,
          expense: { date: r.getAttribute('data-date') || todayIso(), transport: t } })
          .then(function () { toast(xid ? 'Transport updated.' : 'Transport added.'); reload(); })
          .catch(function (err) { btn.disabled = false; document.getElementById('trErr').innerHTML = '<div class="form-error">' + esc(err.message) + '</div>'; });
      };
      var del = r.querySelector('.tr-del');
      if (del) del.onclick = function () {
        if (!window.confirm('Remove this transport entry?')) return;
        api('deleteExpense', { id: ev.id, expenseId: r.getAttribute('data-xid') }).then(function () { toast('Transport removed.'); reload(); })
          .catch(function (err) { toast(err.message, true); });
      };
    }
    Array.prototype.forEach.call(box.children, wire);
    document.getElementById('trPlus').onclick = function () {
      box.insertAdjacentHTML('beforeend', trRow(null));
      wire(box.lastElementChild);
      box.lastElementChild.querySelector('.tr-tank').focus();
    };
  }

  /* ---------------- expenses, dashboard, P&L */
  function viewPnl(body, ev, tab) {
    if (!state.pnl || state.pnl.id !== ev.id) {
      body.innerHTML = '<div class="loading"><div class="spinner"></div><div>Working out the numbers…</div></div>';
      api('pnl', { id: ev.id, writeSheet: tab === 'pnl' }).then(function (res) {
        state.pnl = { id: ev.id, data: res.pnl };
        if (document.getElementById('tabBody') === body) viewPnl(body, ev, tab);
      }).catch(function (err) {
        body.innerHTML = '<div class="card empty"><h2>Couldn\'t load</h2><p class="muted">' + esc(err.message) + '</p><button class="btn btn-primary" id="pnlRetry">Try again</button></div>';
        document.getElementById('pnlRetry').onclick = function () { viewPnl(body, ev, tab); };
      });
      return;
    }
    var p = state.pnl.data, L = p.lines, d = p.dashboard;
    // v1.30: the Dashboard opens on one day (today), with arrows, a calendar and "Whole event"
    var dsel = null;
    if (tab === 'dashboard') {
      var evStart = ev.startDate || todayIso(), evEnd = ev.endDate || todayIso(), tdy = todayIso();
      var lastDay = evEnd < tdy ? evEnd : tdy;
      if (!state.dashDay || state.dashDay.id !== ev.id) state.dashDay = { id: ev.id, day: tdy < evStart ? 'all' : lastDay };
      var dd = state.dashDay.day;
      if (dd !== 'all') {
        state.dashCache = state.dashCache || {};
        var ck = ev.id + '|' + dd;
        if (!state.dashCache[ck]) {
          body.innerHTML = '<div class="loading"><div class="spinner"></div><div>Adding up ' + esc(fmtDay(dd, false)) + '…</div></div>';
          api('pnl', { id: ev.id, writeSheet: false, day: dd }).then(function (res) {
            state.dashCache[ck] = res.pnl.dashboard;
            if (document.getElementById('tabBody') === body) viewPnl(body, ev, tab);
          }).catch(function (err) { body.innerHTML = '<div class="card empty"><p class="neg">' + esc(err.message) + '</p></div>'; });
          return;
        }
        d = state.dashCache[ck];
      }
      var addD = function (x, n) { var t = new Date(x + 'T12:00:00'); t.setDate(t.getDate() + n); return t.getFullYear() + '-' + ('0' + (t.getMonth() + 1)).slice(-2) + '-' + ('0' + t.getDate()).slice(-2); };
      var prevD = dd === 'all' ? '' : addD(dd, -1), nextD = dd === 'all' ? '' : addD(dd, 1);
      dsel = '<div class="ev-daysel"><button class="link-btn ds-arr" id="edPrev"' + (dd === 'all' || prevD < evStart ? ' disabled' : '') + ' title="Previous day">‹</button>' +
        '<button class="ds-date" id="edCal" title="Pick a day"><b>' + (dd === 'all' ? 'Whole event · ' + esc(fmtDay(evStart, false)) + ' – ' + esc(fmtDay(lastDay, false)) : esc(new Date(dd + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })) + (dd === tdy ? ' · today' : '')) + '</b>' +
        '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg></button>' +
        '<button class="link-btn ds-arr" id="edNext"' + (dd === 'all' || nextD > lastDay ? ' disabled' : '') + ' title="Next day">›</button>' +
        '<button class="chip-btn' + (dd === 'all' ? ' on' : '') + '" id="edAll">Whole event</button>' +
        (dd !== tdy && tdy >= evStart && tdy <= evEnd ? '<button class="link-btn" id="edToday">Today</button>' : '') + '</div>';
      state.dashWire = function () {
        var goDay = function (x) { state.dashDay.day = x; viewPnl(body, ev, tab); };
        var b;
        if ((b = document.getElementById('edPrev'))) b.onclick = function () { goDay(prevD); };
        if ((b = document.getElementById('edNext'))) b.onclick = function () { goDay(nextD); };
        if ((b = document.getElementById('edAll'))) b.onclick = function () { goDay('all'); };
        if ((b = document.getElementById('edToday'))) b.onclick = function () { goDay(tdy); };
        if ((b = document.getElementById('edCal'))) b.onclick = function (e) {
          e.stopPropagation();
          var act = {};
          (state.pnl.data.dashboard.days || []).forEach(function (x) { if (x.sales || x.units) act[x.date] = 1; });
          window.SHN_PDASH.calendar(b, dd === 'all' ? lastDay : dd, act, evStart, lastDay, goDay);
        };
      };
    }
    var refresh = '<div class="toolbar"><span></span><div class="tb-actions">' + (tab !== 'expenses' ? '<button class="btn btn-ghost" id="pdfBtn">PDF report</button>' : '') +
      '<button class="btn btn-ghost" id="pnlRefresh">Refresh</button></div></div>';
    var html = '';
    if (tab === 'expenses') {
      var today = todayIso();
      html = '<form class="card card-pad exp-form" id="expForm">' +
        '<div class="exp-grid">' +
        '<div class="field"><label>Date</label><input class="input" type="date" id="exDate" value="' + today + '"></div>' +
        '<div class="field"><label>Type</label><select class="input" id="exType">' + p.expenseTypes.map(function (t) { return '<option>' + esc(t) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field exp-desc"><label>Description</label><input class="input" id="exDesc" placeholder="e.g. Booth rent, taxi for stock"></div>' +
        '<div class="field"><label>Amount USD</label><input class="input" id="exUsd" inputmode="decimal" placeholder="0"></div>' +
        '<div class="field"><label>Amount LBP</label><input class="input" id="exLbp" inputmode="numeric" placeholder="0"></div>' +
        '</div><div id="exErr"></div><button class="btn btn-primary" id="exAdd" type="submit">Add expense</button>' +
        '<button class="btn btn-ghost" id="exCancel" type="button" hidden style="margin-left:8px">Cancel</button>' +
        '<span class="small muted" style="margin-left:10px">LBP is converted at ' + num(p.fxRate) + ' LBP / $. Staff pay is added to the P&L automatically, don\'t enter it here.</span></form>' +
        transportCard(p.expenses) +
        '<div class="toolbar"><h2 class="section-title" style="margin:6px 0">Expenses · ' + money(L.expenses) + '</h2><button class="btn btn-ghost" id="pnlRefresh">Refresh</button></div>' +
        (p.expenses.length ? '<div class="card table-wrap"><table class="tbl"><thead><tr><th>Date</th><th>Type</th><th>Description</th><th class="num">USD</th><th class="num">LBP</th><th class="num">Total USD</th><th></th></tr></thead><tbody>' +
          p.expenses.map(function (e) {
            return '<tr><td>' + esc(fmtDay(e.date, false)) + '</td><td>' + esc(e.type) + '</td><td>' + esc(e.description) + '</td><td class="num">' + (e.usd ? money(e.usd) : '–') + '</td>' +
              '<td class="num">' + (e.lbp ? num(e.lbp) : '–') + '</td><td class="num"><b>' + money(e.total) + '</b></td>' +
              '<td class="nowrap">' + (e.id ? '<button class="link-btn" data-edit="' + esc(e.id) + '">Edit</button> · <button class="link-btn neg" data-del="' + esc(e.id) + '">Delete</button>' : '<span class="small muted">in sheet</span>') + '</td></tr>';
          }).join('') + '</tbody></table></div>' : '<div class="card card-pad muted">No expenses yet.</div>');
    }
    if (tab === 'dashboard') {
      var maxDay = Math.max.apply(null, d.days.map(function (x) { return x.sales; }).concat([d.targetSales || 0, 1]));
      var bar = function (label, value, max, extra) {
        return '<div class="bar-row"><div class="bar-label">' + label + '</div><div class="bar-track"><div class="bar-fill" style="width:' + Math.max(0, Math.min(100, value / max * 100)) + '%"></div></div><div class="bar-val">' + extra + '</div></div>';
      };
      var maxCat = Math.max.apply(null, d.categories.map(function (x) { return x.sales; }).concat([1]));
      var maxProd = Math.max.apply(null, d.products.map(function (x) { return x.units; }).concat([1]));
      var maxSeller = Math.max.apply(null, d.sellers.map(function (x) { return x.sales; }).concat([1]));
      html = refresh + dsel + '<div class="stats">' +
        stat('Sales', money(d.sales)) + stat('Units sold', num(d.units)) + stat('Tickets', num(d.tickets) + '<div class="sub">sales made</div>') +
        stat('Average ticket', money(d.avgTicket)) + stat('Per day', money(d.avgPerDay) + '<div class="sub">' + d.avgUnitsPerDay + ' units</div>') +
        stat('Cash / online', money(d.cash) + '<div class="sub">' + money(d.online) + ' online' +
          (d.onlineWhish || d.onlineCard ? ' · Whish ' + money(d.onlineWhish || 0) + ' · Card ' + money(d.onlineCard || 0) : '') + '</div>') +
        (d.demoPlays || d.customersActivated ? stat('Demo plays', num(d.demoPlays)) + stat('Customers activated', num(d.customersActivated)) : '') + '</div>' +
        '<div class="dash-grid">' +
        '<div class="card card-pad"><h3>Sales per day' + (d.targetSales ? ' <span class="small muted">(target ' + money(d.targetSales) + ')</span>' : '') + '</h3>' +
        (d.days.length ? d.days.map(function (x) {
          var hit = d.targetSales ? (x.sales >= d.targetSales ? ' <span class="good-t">✓</span>' : ' <span class="neg">✗</span>') : '';
          return bar(esc(fmtDay(x.date, false)) + (x.weekend ? ' <span class="pref">weekend</span>' : ''), x.sales, maxDay, money(x.sales) + hit + '<div class="pref">' + num(x.units) + ' units</div>');
        }).join('') : '<p class="muted">No sales yet.</p>') +
        '<p class="small muted">Weekdays: ' + money(d.weekday.avgSales) + ' a day (' + d.weekday.days + ' days) · Weekends: ' + money(d.weekend.avgSales) + ' a day (' + d.weekend.days + ' days)</p></div>' +
        '<div class="card card-pad"><h3>By category</h3>' + (d.categories.length ? d.categories.map(function (x) { return bar(esc(x.name), x.sales, maxCat, money(x.sales) + '<div class="pref">' + num(x.units) + ' units</div>'); }).join('') : '<p class="muted">No sales yet.</p>') + '</div>' +
        (function () {
          var fam = d.families || [];
          var mx = Math.max.apply(null, fam.map(function (x) { return x.sales; }).concat([1]));
          var row = function (x) { return bar(esc(x.name), x.sales, mx, money(x.sales) + '<div class="pref">' + num(x.units) + (x.units === 1 ? ' unit' : ' units') + '</div>'); };
          return '<div class="card card-pad"><h3>Top game families</h3>' + (fam.length ? fam.slice(0, 10).map(row).join('') +
            (fam.length > 10 ? '<details class="fam-more"><summary class="small muted">Show ' + num(fam.length - 10) + ' more</summary>' + fam.slice(10).map(row).join('') + '</details>' : '') : '<p class="muted">No sales yet.</p>') + '</div>';
        })() +
        '<div class="card card-pad"><h3>Top products</h3>' + (d.products.length ? d.products.map(function (x) { return bar(esc(x.name), x.units, maxProd, num(x.units) + ' units<div class="pref">' + money(x.sales) + '</div>'); }).join('') : '<p class="muted">No sales yet.</p>') + '</div>' +
        '<div class="card card-pad"><h3>By seller</h3>' + (d.sellers.length ? d.sellers.map(function (x) { return bar(esc(x.name || '–'), x.sales, maxSeller, money(x.sales) + '<div class="pref">' + num(x.units) + ' units</div>'); }).join('') : '<p class="muted">No sales yet.</p>') + '</div>' +
        ((d.demoProducts || []).length ? '<div class="card card-pad"><h3>Demo plays</h3>' + (function () {
          var mx = Math.max.apply(null, d.demoProducts.map(function (x) { return x.plays; }).concat([1]));
          return d.demoProducts.slice(0, 12).map(function (x) { return bar(esc(x.name), x.plays, mx, num(x.plays) + ' plays'); }).join('');
        })() + '</div>' : '') +
        '</div>';
    }
    if (tab === 'pnl') {
      var line = function (k, v, cls) { return '<tr class="' + (cls || '') + '"><td>' + k + '</td><td class="num">' + (v < 0 ? '−' + money(-v) : money(v)) + '</td></tr>'; };
      html = refresh + '<div class="pnl-wrap"><div class="card table-wrap"><table class="tbl pnl"><tbody>' +
        line('Sales <span class="pref">VAT included, after discounts and returns</span>', L.sales, 'strong') +
        line('&nbsp;&nbsp;SHN products', L.shnSales, 'sub') + line('&nbsp;&nbsp;External products', L.externalSales, 'sub') +
        line('COGS <span class="pref">' + p.cogsPct + '% of SHN product sales</span>', -L.cogs) +
        line('Owed to external product partners', -L.partnersOwed) +
        line('Gross margin', L.gross, 'strong') +
        line('Staff pay <span class="pref">hours + commission</span>', -L.staffCost) +
        Object.keys(L.expensesByType).sort().map(function (k) { return line('Expenses: ' + esc(k), -L.expensesByType[k]); }).join('') +
        line('Net profit <span class="pref">' + L.netPct + '% of sales</span>', L.net, 'total' + (L.net < 0 ? ' neg' : '')) +
        '</tbody></table></div>' +
        '<div><div class="card card-pad small"><b>For reference</b><br>Returns refunded: ' + money(L.returns) + '<br>VAT included in sales: ' + money(L.vatIncluded) + '</div>' +
        (p.partners.length ? '<div class="card table-wrap" style="margin-top:12px"><table class="tbl"><thead><tr><th>External partner</th><th class="num">Units</th><th class="num">Sales</th><th class="num">Owed</th></tr></thead><tbody>' +
          p.partners.map(function (x) { return '<tr><td><b>' + esc(x.partner) + '</b></td><td class="num">' + num(x.units) + '</td><td class="num">' + money(x.sales) + '</td><td class="num"><b>' + money(x.owed) + '</b></td></tr>'; }).join('') + '</tbody></table></div>' : '') +
        '</div></div><p class="small muted">The P&L and Sales Tracker tabs of the event\'s Google Sheet were updated just now. They also update every time a business day is closed.</p>';
    }
    body.innerHTML = html;
    var rb = document.getElementById('pnlRefresh');
    if (rb) rb.onclick = function () { state.pnl = null; state.dashCache = {}; viewPnl(body, ev, tab); };
    if (tab === 'dashboard' && state.dashWire) state.dashWire();
    var pb = document.getElementById('pdfBtn');
    if (pb) pb.onclick = function () { pdfReport(ev); };
    if (tab === 'expenses') {
      wireTransport(body, ev, function () { state.pnl = null; viewPnl(body, ev, tab); });
      var lb = document.getElementById('exLbp');
      lb.oninput = function () { var n = Math.round(Number(lb.value.replace(/[^0-9]/g, ''))); lb.value = n ? n.toLocaleString('en-US') : ''; };
      var editId = '';
      var exCancel = document.getElementById('exCancel');
      var resetForm = function () {
        editId = ''; exCancel.hidden = true;
        document.getElementById('exAdd').textContent = 'Add expense';
        document.getElementById('exDate').value = todayIso(); document.getElementById('exDesc').value = '';
        document.getElementById('exUsd').value = ''; lb.value = '';
        document.getElementById('exType').selectedIndex = 0;
        document.getElementById('expForm').classList.remove('editing');
      };
      exCancel.onclick = resetForm;
      Array.prototype.forEach.call(body.querySelectorAll('[data-edit]'), function (b) {
        b.onclick = function () {
          var x = p.expenses.filter(function (e) { return e.id === b.getAttribute('data-edit'); })[0];
          if (!x) return;
          if (x.transport) { var tc = document.getElementById('trCard'); if (tc) tc.scrollIntoView({ behavior: 'smooth', block: 'start' }); toast('Edit transport entries in the Transportation card.'); return; }
          editId = x.id;
          var sel = document.getElementById('exType');
          if (!Array.prototype.some.call(sel.options, function (o) { return o.value === x.type; })) sel.insertAdjacentHTML('beforeend', '<option>' + esc(x.type) + '</option>');
          sel.value = x.type;
          document.getElementById('exDate').value = x.date || todayIso();
          document.getElementById('exDesc').value = x.description || '';
          document.getElementById('exUsd').value = x.usd ? String(x.usd) : '';
          lb.value = x.lbp ? Number(x.lbp).toLocaleString('en-US') : '';
          document.getElementById('exAdd').textContent = 'Save changes';
          exCancel.hidden = false;
          var f = document.getElementById('expForm'); f.classList.add('editing');
          f.scrollIntoView({ behavior: 'smooth', block: 'start' });
          document.getElementById('exDesc').focus();
        };
      });
      document.getElementById('expForm').onsubmit = function (e) {
        e.preventDefault();
        var btn = document.getElementById('exAdd'); btn.disabled = true;
        var was = editId;
        api(was ? 'updateExpense' : 'addExpense', { id: ev.id, expenseId: was || undefined, expense: {
          date: document.getElementById('exDate').value, type: document.getElementById('exType').value,
          description: document.getElementById('exDesc').value, usd: Number(document.getElementById('exUsd').value.replace(/[^0-9.]/g, '')) || 0,
          lbp: Number(lb.value.replace(/[^0-9]/g, '')) || 0 } }).then(function () {
          toast(was ? 'Expense updated.' : 'Expense added.'); state.pnl = null; viewPnl(body, ev, tab);
        }).catch(function (err) { btn.disabled = false; document.getElementById('exErr').innerHTML = '<div class="form-error">' + esc(err.message) + '</div>'; });
      };
      Array.prototype.forEach.call(body.querySelectorAll('[data-del]'), function (b) {
        b.onclick = function () {
          if (!window.confirm('Delete this expense?')) return;
          api('deleteExpense', { id: ev.id, expenseId: b.getAttribute('data-del') }).then(function () { toast('Expense deleted.'); state.pnl = null; viewPnl(body, ev, tab); })
            .catch(function (err) { toast(err.message, true); });
        };
      });
    }
  }

  /* ---------------- PDF report: a print-ready page, saved as PDF from the print dialog */
  function pdfReport(ev) {
    var w = window.open('', '_blank');
    if (!w) { toast('Allow pop-ups for this site to make the PDF.', true); return; }
    w.document.write('<!doctype html><title>Preparing the report…</title><p style="font-family:sans-serif;padding:24px">Preparing the report…</p>');
    Promise.all([api('pnl', { id: ev.id, writeSheet: true }), api('eventReport', { id: ev.id })]).then(function (res) {
      var p = res[0].pnl, r = res[1].report, L = p.lines, d = p.dashboard;
      state.pnl = { id: ev.id, data: p }; state.report = { id: ev.id, data: r };
      var row = function (k, v, cls) { return '<tr class="' + (cls || '') + '"><td>' + k + '</td><td class="n">' + (v < 0 ? '−' + money(-v) : money(v)) + '</td></tr>'; };
      var people = {};
      r.pay.forEach(function (x) { var q = people[x.name] = people[x.name] || { hours: 0, comm: 0, pay: 0 }; q.hours += x.hours; q.comm += x.commission; q.pay += x.pay; });
      var be = ev.breakeven ? beCalc(Object.assign(beDefaults(ev), ev.breakeven), ev) : null;
      var logo = location.origin + location.pathname.replace(/index\.html$/, '') + 'assets/logo-dark.png';
      var html = '<!doctype html><html><head><meta charset="utf-8"><title>' + esc(ev.startDate.replace(/-/g, '') + ' - ' + ev.name + ' - report') + '</title><style>' +
        'body{font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#231F20;margin:28px;font-size:12px}h1{font-size:22px;margin:4px 0}h2{font-size:14px;margin:22px 0 8px;color:#EB5C24;border-bottom:2px solid #EB5C24;padding-bottom:3px}' +
        '.head{display:flex;justify-content:space-between;align-items:center}.head img{height:42px}.sub{color:#666}table{border-collapse:collapse;width:100%}td,th{padding:5px 8px;border-bottom:1px solid #e6e1da;text-align:left}th{background:#f6f1ea}' +
        '.n{text-align:right;white-space:nowrap}.strong td{font-weight:700}.total td{font-weight:700;font-size:14px;border-top:2px solid #231F20}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}' +
        '.box{border:1px solid #e6e1da;border-radius:8px;padding:8px}.box .k{color:#666;font-size:11px}.box .v{font-size:16px;font-weight:700}.two{display:grid;grid-template-columns:1fr 1fr;gap:18px}.neg{color:#b42318}' +
        '@media print{body{margin:12mm}button{display:none}}</style></head><body>' +
        '<div class="head"><div><div class="sub">SHN LEB · Event report</div><h1>' + esc(ev.name) + '</h1><div class="sub">' + esc(fmtRange(ev.startDate, ev.endDate)) + (ev.venue ? ' · ' + esc(ev.venue) : '') + '</div></div><img src="' + logo + '" alt="SHN"></div>' +
        '<h2>Key figures</h2><div class="grid">' +
        [['Sales', money(d.sales)], ['Units sold', num(d.units)], ['Sales made', num(d.tickets)], ['Average sale', money(d.avgTicket)],
          ['Per day', money(d.avgPerDay)], ['Units per day', d.avgUnitsPerDay], ['Cash / online', money(d.cash) + ' / ' + money(d.online)], ['Net profit', money(L.net) + ' (' + L.netPct + '%)'],
          ['Demo plays', num(d.demoPlays || 0)], ['Customers activated', num(d.customersActivated || 0)], ['Contacts collected', num((r.customers || []).length)], ['Break-even', be && be.bePerDay != null ? Math.ceil(be.bePerDay) + ' games / day' : '–']]
          .map(function (x) { return '<div class="box"><div class="k">' + x[0] + '</div><div class="v">' + x[1] + '</div></div>'; }).join('') + '</div>' +
        '<div class="two"><div><h2>P&amp;L</h2><table>' + row('Sales (VAT included)', L.sales, 'strong') + row('COGS (' + p.cogsPct + '% of SHN products)', -L.cogs) + row('Owed to external partners', -L.partnersOwed) +
        row('Gross margin', L.gross, 'strong') + row('Staff pay', -L.staffCost) + Object.keys(L.expensesByType).sort().map(function (k) { return row('Expenses: ' + esc(k), -L.expensesByType[k]); }).join('') +
        row('Net profit', L.net, 'total') + '</table><p class="sub">Returns refunded: ' + money(L.returns) + ' · VAT included in sales: ' + money(L.vatIncluded) + '</p></div>' +
        '<div><h2>Top products</h2><table><tr><th>Product</th><th class="n">Units</th><th class="n">Sales</th></tr>' + d.products.slice(0, 12).map(function (x) { return '<tr><td>' + esc(x.name) + '</td><td class="n">' + num(x.units) + '</td><td class="n">' + money(x.sales) + '</td></tr>'; }).join('') + '</table></div></div>' +
        '<h2>Days</h2><table><tr><th>Day</th><th class="n">Sales</th><th class="n">Units</th><th class="n">Cash diff (closing)</th><th class="n">Stock diff</th><th class="n">Demo plays</th><th class="n">Customers</th><th>Notes</th></tr>' +
        r.days.slice().reverse().map(function (x) {
          return '<tr><td>Day ' + esc(x.day) + ' · ' + esc(fmtDay(x.date, false)) + '</td><td class="n">' + (x.sales === '' ? '–' : money(x.sales)) + '</td><td class="n">' + (x.units === '' ? '–' : num(x.units)) + '</td>' +
            '<td class="n">' + (x.closeCashUsd === '' ? '–' : money(x.closeCashUsd) + ' / ' + num(x.closeCashLbp) + ' LBP') + '</td><td class="n">' + (x.closeStock === '' ? '–' : num(x.closeStock)) + '</td>' +
            '<td class="n">' + (x.demoPlays === '' ? '–' : num(x.demoPlays)) + '</td><td class="n">' + (x.customersActivated === '' ? '–' : num(x.customersActivated)) + '</td><td>' + esc(x.notes || '') + '</td></tr>';
        }).join('') + '</table>' +
        '<div class="two"><div><h2>Staff</h2><table><tr><th>Employee</th><th class="n">Hours</th><th class="n">Commission</th><th class="n">Pay</th></tr>' +
        Object.keys(people).sort().map(function (n) { var q = people[n]; return '<tr><td>' + esc(n) + '</td><td class="n">' + q.hours.toFixed(2) + '</td><td class="n">' + money(q.comm) + '</td><td class="n">' + money(q.pay) + '</td></tr>'; }).join('') + '</table></div>' +
        '<div><h2>By category</h2><table>' + d.categories.map(function (x) { return '<tr><td>' + esc(x.name) + '</td><td class="n">' + num(x.units) + (x.units === 1 ? ' unit' : ' units') + '</td><td class="n">' + money(x.sales) + '</td></tr>'; }).join('') + '</table>' +
        (p.partners.length ? '<h2>External partners</h2><table>' + p.partners.map(function (x) { return '<tr><td>' + esc(x.partner) + '</td><td class="n">' + num(x.units) + (x.units === 1 ? ' unit' : ' units') + '</td><td class="n">owed ' + money(x.owed) + '</td></tr>'; }).join('') + '</table>' : '') + '</div></div>' +
        '<p class="sub" style="margin-top:24px">Made ' + esc(new Date().toLocaleString('en-GB')) + ' · SHN LEB Events v' + APP_VERSION + '</p>' +
        '<button onclick="print()" style="margin-top:10px;padding:10px 16px">Print / save as PDF</button></body></html>';
      w.document.open(); w.document.write(html); w.document.close();
      w.onload = function () { setTimeout(function () { try { w.print(); } catch (e) { /* the button is there */ } }, 300); };
    }).catch(function (err) {
      w.document.body.innerHTML = '<p style="font-family:sans-serif;padding:24px">Couldn\'t make the report: ' + esc(err.message) + '</p>';
    });
  }

  function stat(k, v) { return '<div class="card stat"><div class="k">' + k + '</div><div class="v">' + v + '</div></div>'; }

  function signed(n) { return n > 0 ? '+' + num(n) : num(n); }

  function warningsHtml(w) {
    if (!w || !w.length) return '';
    return '<div class="warn-box"><b>' + w.length + (w.length === 1 ? ' thing to check' : ' things to check') + ' in the Google Sheet</b><ul>' +
      w.slice(0, 12).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') +
      (w.length > 12 ? '<li>…and ' + (w.length - 12) + ' more</li>' : '') + '</ul></div>';
  }

  function drawInvList(items) {
    var q = state.invQuery.trim().toLowerCase();
    var shown = items.filter(function (i) {
      if (state.invCat && i.category !== state.invCat) return false;
      return !q || i.name.toLowerCase().indexOf(q) >= 0 || String(i.ref).toLowerCase().indexOf(q) >= 0 ||
        (i.barcodes || []).some(function (b) { return b.indexOf(q) >= 0; });
    });
    var el = document.getElementById('invList');
    if (!shown.length) { el.innerHTML = '<div class="card empty"><p class="muted">No products match.</p></div>'; return; }
    function liveCls(i) { return i.live < 0 ? 'neg' : i.live === 0 ? 'zero' : ''; }
    function nameCell(i) {
      return '<div class="pname">' + esc(i.name) + '</div><div class="pref">' + esc(i.ref) +
        ((i.barcodes || []).length ? ' · <span class="barcode">' + esc(i.barcodes.join(', ')) + '</span>' : (i.consignment ? '' : ' · <span class="muted">no barcode</span>')) + '</div>';
    }
    el.innerHTML =
      '<div class="card table-wrap inv-table"><table class="tbl"><thead><tr><th>Product</th><th>Category</th><th class="num">Price</th>' +
      '<th class="num">Opening</th><th class="num">Refills / returns</th><th class="num">Sold</th><th class="num">In stock</th><th class="num">Demo</th></tr></thead><tbody>' +
      shown.map(function (i) {
        return '<tr><td>' + nameCell(i) + '</td><td>' + esc(i.category) + '</td><td class="num">' + money(i.price) + '</td>' +
          '<td class="num">' + num(i.opening) + '</td><td class="num">' + (i.moves ? signed(i.moves) : '–') + '</td>' +
          '<td class="num">' + num(i.sold) + '</td><td class="num live ' + liveCls(i) + '">' + num(i.live) + '</td>' +
          '<td class="num">' + (i.demo ? num(i.demo) : '–') + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      '<div class="inv-cards">' + shown.map(function (i) {
        return '<div class="card inv-card"><div class="inv-main">' + nameCell(i) +
          '<div class="pmeta">' + money(i.price) + ' · ' + esc(i.category) + '</div>' +
          '<div class="pmeta">Opening ' + num(i.opening) + (i.moves ? ' · Moves ' + signed(i.moves) : '') + ' · Sold ' + num(i.sold) +
          (i.demo ? ' · Demo ' + num(i.demo) : '') + '</div></div>' +
          '<div class="inv-live ' + liveCls(i) + '"><div class="n">' + num(i.live) + '</div><div class="l">in stock</div></div></div>';
      }).join('') + '</div>';
  }

  /* every unexpected error is copied to the master sheet's Errors tab */
  var reported = 0;
  function reportError(err, ctx) {
    if (!API_URL || reported >= 20 || (err && (err.code === 'auth' || err.code === 'invalid' || err.code === 'bad_pin'))) return;
    reported++;
    ctx = ctx || {};
    var e = {
      eventId: ctx.eventId || new URLSearchParams(location.search).get('e') || '',
      where: ctx.where || location.hash || 'app',
      device: navigator.userAgent.slice(0, 200),
      version: APP_VERSION,
      message: String((err && err.message) || err).slice(0, 500),
      details: String(ctx.detail || (err && (err.detail || err.stack)) || '').slice(0, 1500)
    };
    try {
      fetch(API_URL, { method: 'POST', body: JSON.stringify({ action: 'logError', error: e }) }).catch(function () {});
    } catch (x) { /* never fail while reporting */ }
  }
  window.addEventListener('error', function (ev) { reportError(ev.error || ev.message, { where: 'page error' }); });
  window.addEventListener('unhandledrejection', function (ev) { reportError(ev.reason, { where: 'promise' }); });

  function showError(err, withBack) {
    if (err && err.code === 'auth') return;
    if (!err.offline) reportError(err, { where: 'admin ' + location.hash });
    app.innerHTML = '<div class="card empty"><h2>Couldn\'t load</h2><p class="muted">' + esc(err.message) + '</p>' +
      '<div class="err-details">Details: ' + esc(String(err.detail || err.message).slice(0, 300)) + ' · v' + APP_VERSION + ' · ' + new Date().toTimeString().slice(0, 8) + '</div>' +
      '<button class="btn btn-primary" id="retry">Try again</button>' +
      (withBack ? ' <a class="btn btn-ghost" href="#/">All events</a>' : '') + '</div>';
    document.getElementById('retry').onclick = render;
  }

  /* ---------------- router */
  var qs = new URLSearchParams(location.search);
  var staffEvent = qs.get('e');
  var promoLink = qs.get('p') ? { p: qs.get('p'), u: qs.get('u') || '' } : null;

  var lastHash = location.hash;
  var skipGuard = false;
  function onHash() {
    if (skipGuard) { skipGuard = false; return; }
    if (guardFn && guardFn() && !window.confirm('Your last change could not be saved (no connection?). Leave this page anyway?')) {
      skipGuard = true;
      location.hash = lastHash;
      return;
    }
    render();
  }

  function render() {
    guardFn = null; unloadFn = null;
    lastHash = location.hash;
    document.body.classList.remove('pin-lock'); // the staff PIN page sets it again
    if (promoLink) {
      if (!API_URL) return viewNotConfigured();
      return window.SHN_PROMO.promoter(promoLink.p, promoLink.u);
    }
    if (staffEvent) {
      if (!API_URL) return viewNotConfigured();
      return window.SHN_POS.staff(staffEvent);
    }
    if (window.SHN_POS) window.SHN_POS.unmount();
    setTopbar();
    if (!API_URL) return viewNotConfigured();
    var hash = location.hash || '#/';
    if (!getToken() && hash !== '#/login') return go('#/login');
    if (hash === '#/login') return getToken() ? go('#/') : viewLogin();
    if (hash === '#/promoters' || /^#\/project\//.test(hash)) return window.SHN_PROMO.admin(hash);
    if (hash === '#/payslips') return viewCombinedSlip();
    var m = hash.match(/^#\/event\/([^/]+)\/?([a-z]*)$/);
    if (m) return viewEvent(decodeURIComponent(m[1]), m[2] || 'info');
    return viewHome();
  }

  /* v1.27: a computer (mouse, no touch) gets Copy / Download instead of the phone share menu */
  function isDesktop() {
    try { return window.matchMedia('(pointer: fine)').matches && !('ontouchstart' in window) && !(navigator.maxTouchPoints > 0); } catch (e) { return false; }
  }
  function copyText(text, done) {
    return (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast(done || 'Copied.'); },
      function () { toast('Select the text and copy it.'); });
  }
  /* the picture on a computer: Copy picture (paste in WhatsApp Web or an email), Download picture, Copy text */
  function pictureDialog(o) {
    var url = URL.createObjectURL(o.blob);
    var wrap = document.createElement('div');
    wrap.className = 'dialog-backdrop';
    var canCopy = !!(navigator.clipboard && window.ClipboardItem);
    wrap.innerHTML = '<div class="card dialog ps-img-dlg"><h2>' + esc(o.title || 'Picture') + '</h2><img class="summary-img" src="' + url + '" alt="">' +
      (o.text ? '<p class="small muted" style="white-space:pre-line">' + esc(o.text) + '</p>' : '') +
      '<div class="dialog-actions" style="flex-wrap:wrap"><button class="btn btn-ghost" data-x>Close</button>' +
      (o.text ? '<button class="btn btn-ghost" data-text>Copy text</button>' : '') +
      '<a class="btn btn-ghost" href="' + url + '" download="' + esc(o.name) + '">Download picture</a>' +
      (canCopy ? '<button class="btn btn-accent" data-pic>Copy picture</button>' : '') + '</div></div>';
    document.body.appendChild(wrap);
    var close = function () { wrap.remove(); URL.revokeObjectURL(url); };
    wrap.querySelector('[data-x]').onclick = close;
    wrap.addEventListener('click', function (e) { if (e.target === wrap) close(); });
    var t = wrap.querySelector('[data-text]');
    if (t) t.onclick = function () { copyText(o.text, 'Text copied.'); };
    var pic = wrap.querySelector('[data-pic]');
    if (pic) pic.onclick = function () {
      navigator.clipboard.write([new ClipboardItem({ 'image/png': o.blob })]).then(function () { toast('Picture copied: paste it in WhatsApp Web or an email.'); },
        function () { toast('This browser can\'t copy pictures: use Download picture.', true); });
    };
  }
  /* a link to share: the share menu on a phone, copied with its message on a computer */
  function shareLink(title, text, link) {
    if (isDesktop()) return copyText(text + '\n' + link, 'Link and message copied: paste them in WhatsApp or an email.');
    if (navigator.share) navigator.share({ title: title, text: text, url: link }).catch(function () {});
    else window.open('https://wa.me/?text=' + encodeURIComponent(text + '\n' + link), '_blank', 'noopener');
  }

  window.SHN = {
    isDesktop: isDesktop, pictureDialog: pictureDialog, shareLink: shareLink, copyText: copyText, refreshCatalogue: refreshCatalogue,
    api: api, esc: esc, num: num, money: money, toast: toast, fmtRange: fmtRange, phase: phase,
    version: APP_VERSION, reportError: reportError, checkVersion: checkVersion,
    app: app, topbarRight: topbarRight, isAdmin: function () { return !!getToken(); },
    go: go, loading: loading, showError: showError, sectionNav: sectionNav, setTitle: setTitle
  };

  window.addEventListener('hashchange', onHash);
  window.addEventListener('DOMContentLoaded', function () { render(); });
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }
})();
