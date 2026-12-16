/**
 * SHN LEB Events Portal — back office (Google Apps Script)
 *
 * The web app on GitHub Pages talks only to this script. The script owns:
 *   - the master sheet  "SHN LEB Events — Master"  (events list + settings)
 *   - one Google Sheet per event, created in the events Drive folder
 *
 * First-time setup: run setup() once from the Apps Script editor, then deploy
 * as a Web app (Execute as: Me, Who has access: Anyone). See README.md.
 */

const APP_VERSION = '1.35.1';

/* Drive folder that holds the master sheet and every event sheet.
   Leave empty to have setup() create a "SHN Events" folder in My Drive. */
const EVENTS_FOLDER_ID = '1JkQzc0GkBpx6OvErqHcBe2VYljxhtjxh';
const TOKEN_HOURS = 12;
const STAFF_TOKEN_HOURS = 16;
const VAT_PCT = 11;   // prices include VAT; the VAT column is for reporting only
const LBP_STEP = 5000; // LBP change is rounded to this step

const MASTER_TABS = {
  Events: ['Event ID', 'Name', 'Type', 'Venue', 'Start Date', 'End Date', 'Status', 'Sheet URL', 'Sheet ID', 'Created At',
    'Info (app)', 'Break-even (app)', 'Copy From', 'Days Sold', 'Avg Units / Day', 'Avg Sales / Day', 'Learnings (app)',
    'Units Sold', 'Sales (USD)', 'Customers Activated', 'Net Profit %'],
  Settings: ['Setting', 'Value', 'Notes'],
  Projects: ['Project ID', 'Name', 'Status', 'Sheet URL', 'Sheet ID', 'Created At'],
  Approvals: ['Request ID', 'Event ID', 'Event', 'Kind', 'Reason', 'Amount (USD)', 'Asked By', 'Asked At', 'Day', 'Status', 'Decided By', 'Decided At', 'Used For']
};

const MASTER_SETTINGS = [
  ['ADMIN_PASSWORD', 'change-me', 'Password for management. Change it now.'],
  ['CATALOG_SHEET_ID', '1BYe78W9HkYqhN19iT2iyyKyKnBdjnNSSi29zfg62aO0', 'SHN Catalogue (read only)'],
  ['COGS_PCT', 35, 'COGS as % of selling price. Copied into each new event and locked there'],
  ['DEFAULT_FX_RATE', 89500, 'LBP per USD, copied into each new event'],
  ['DEFAULT_MAX_DISCOUNT_PCT', 20, 'Highest discount % a cashier can enter, copied into each new event'],
  ['DEFAULT_OPENING_CASH_USD', 0, 'Copied into each new event'],
  ['DEFAULT_OPENING_CASH_LBP', 0, 'Copied into each new event'],
  ['PROJECTS_FOLDER_ID', '1DUsY6XkDkimaCmbLjhFCZb4d7YhHHOjR', 'Drive folder where each promoters project gets its Google Sheet'],
  ['SHEET_EDITORS', 'ops1.shn@gmail.com', 'Not used anymore (headers are a warning for everyone). To give someone access, share the events folder with them in Google Drive.'],
  ['MANAGER_PIN', '1234', 'Manager PIN for big returns and discounts above the max. Copied into each new event (changeable there). Change it now'],
  ['RETURN_APPROVAL_USD', 51, 'Returns above this amount (USD) need the manager PIN'],
  ['COMMISSION_THRESHOLD', 30, 'Price (USD) from which the higher commission applies. Copied into each new event'],
  ['CASH_WARN_USD', 250, 'Warn when the drawer holds more than this (USD)'],
  ['CASH_WARN_LBP', 3000000, 'Warn when the drawer holds more than this (LBP)'],
  ['DEFAULT_STAFF_RATE', 3, 'Hourly rate (USD) suggested in the break-even simulation'],
  ['WHISH_PAY_LINK', 'https://whish.money/app/pay/WttWZdc0D', 'Link inside the Whish QR code shown for online payments. Paste a new link to change the QR; leave empty to hide the Whish button'],
  ['SHOP_DOMAIN', 'superheatedneurons.com', 'Website the POS takes product pictures from (matched by SKU = Ref Code)'],
  ['REPORT_WHATSAPP', '70150802', 'WhatsApp number promoters send their day summary to (each project can change it in the portal)'],
  ['TRACKER_COUNTRY', 'LEB', 'Sales Tracker tab: Country'],
  ['TRACKER_CHANNEL', 'Community', 'Sales Tracker tab: Channel'],
  ['TRACKER_CHANNEL_TYPE', 'Events', 'Sales Tracker tab: Channel Type'],
  ['TRACKER_WAREHOUSE', 'Monte Verde WH', 'Sales Tracker tab: Warehouse'],
  ['EXPENSE_TYPES', 'Rent, Transport, Bags, Marketing, Ops, Other', 'Expense types offered in the app (comma separated)'],
  ['EVENT_EXCLUDED_PRODUCT_LINES', 'Accessories, (Blank), CTT, Display Stands, Events, Giant Games, Merchandizing, Ops, Rebates', 'Catalogue product lines left out of event catalogues. Comma separated; (Blank) = no product line']
];

/* Catalogue columns, matched by header name (case and spaces ignored) */
const CATALOG_COLS = {
  ref: 'Ref Code',
  name: 'Product Description',
  line: 'Product Line',
  family: 'Game Family',
  price: 'SHN Price (Leb) TTC USD',
  units: 'Unit / Case'
};
const MAX_ROWS = 1000; // rows prepared with dropdowns and formulas in event tabs

const EVENT_TYPES = ['Sales', 'Awareness'];

/* Every tab of an event sheet. '' leaves an empty separator column between blocks.
   Settings: A-C event settings, E-I staff list, K-O this event's catalogue.
   (Events created before v1.8 have a Threshold column in the staff list and the catalogue in L-P: still read.)
   Listing:  A-G products from the catalogue, I-K tools & materials (management only), M-V external products,
             X all product names (hidden helper). */
const STAFF_COL = 5;      // Settings!E
const CATALOG_COL = 11;   // Settings!K
// v1.26: Units/Box (E) before Product (F); everything after moved one column right. Events made before are moved at setup.
const LIST_UNITS_COL = 5; // Listing!E (automatic, from the catalogue)
const LIST_NAME_COL = 6;  // Listing!F Product (then G Opening Qty, H Demo Qty)
const LIVE_COL = 9;       // Listing!I-K (v1.32): Stock Moves, Sold, Live Stock (formulas)
const MAT_COL = 13;       // Listing!M
const CONS_COL = 17;      // Listing!Q
const ALL_NAMES_COL = 28; // Listing!AB
/* Colour per column group: [tab, first col, last col, header colour, body colour] */
const BLOCK_COLORS = [
  ['Settings', 1, 3, '#d9d9d9', '#f3f3f3'],                                   // event settings: grey
  ['Settings', STAFF_COL, STAFF_COL + 4, '#c9daf8', '#eef4fd'],               // staff: blue
  ['Settings', CATALOG_COL, CATALOG_COL + 5, '#d9ead3', '#f1f8ee'],           // catalogue: green
  ['Listing', 1, LIST_UNITS_COL, '#a4c2f4', '#c9daf8'],                       // products, automatic part: darker blue
  ['Listing', LIST_NAME_COL, LIST_NAME_COL + 2, '#c9daf8', '#eef4fd'],        // products: blue
  ['Listing', LIVE_COL, LIVE_COL + 2, '#a4c2f4', '#c9daf8'],                  // stock moves, sold, live stock (formulas): darker blue
  ['Listing', MAT_COL, MAT_COL + 2, '#d9d2e9', '#f4f1fa'],                    // tools & materials: purple
  ['Listing', CONS_COL, CONS_COL + 9, '#fce5cd', '#fef5ec'],                  // external products: orange
  ['Stock Moves', 1, 5, '#d9ead3', '#f1f8ee']                                 // stock moves: green
];
/* Columns filled by formulas: shown in grey italic so nobody types in them */
const AUTO_COLS = [['Listing', 1, LIST_UNITS_COL], ['Listing', LIVE_COL, LIVE_COL + 2], ['Stock Moves', 2, 2]];

const DAYS_HEADERS = ['Day', 'Date', 'Opened At', 'Opened By', 'Closed At', 'Closed By', 'Opening Cash Diff USD', 'Opening Cash Diff LBP', 'Opening Stock Diff (units)', 'Closing Cash Diff USD', 'Closing Cash Diff LBP', 'Closing Stock Diff (units)', 'Cash Variance During Day USD', 'Cash Variance During Day LBP', 'Stock Variance During Day (units)', 'Demo Units Missing (closing)', 'Sales (USD)', 'Online (USD)', 'Units Sold', 'Status', 'Day Notes', 'Demo Plays', 'Customers Activated', 'Skipped Steps'];
const CUSTOMERS_HEADERS = ['Customer ID', 'Added At', 'Name', 'Phone', 'Email', 'Note', 'Sale ID', 'Added By', 'Day'];
const REFILLS_HEADERS = ['Request ID', 'Requested At', 'Requested By', 'Ref Code', 'Product', 'Qty', 'Note', 'Day', 'Status'];
const DEMOS_HEADERS = ['Entry ID', 'Saved At', 'Day', 'Ref Code', 'Product', 'Plays', 'Saved By'];
/* tabs added after v1.7: created on first use in older event sheets */
const LATE_TABS = { Customers: CUSTOMERS_HEADERS, Refills: REFILLS_HEADERS, Demos: DEMOS_HEADERS,
  Approvals: ['Request ID', 'Asked At', 'Kind', 'Reason', 'Amount (USD)', 'Asked By', 'Decision', 'Decided By', 'Decided At', 'Day'] };

const EVENT_TABS = [
  ['Settings', ['Setting', 'Value', 'Notes', '',
    'Staff Name', 'Hourly Rate (USD)', 'Commission Under Threshold (USD/item)', 'Commission At/Over Threshold (USD/item)', 'Active (Y/N)', '',
    'Catalogue: Product', 'Ref Code', 'Price (USD)', 'Category', 'Game Family', 'Units/Box']],
  ['Listing', ['Ref Code', 'Category', 'Game Family', 'Price (USD)', 'Units/Box', 'Product', 'Opening Qty', 'Demo Qty',
    'Stock Moves (auto)', 'Sold (auto)', 'Live Stock (auto)', '',
    'Tools & Materials', 'Qty', 'Notes', '',
    'External Product', 'Ref Code', 'Category', 'Price (USD)', 'Opening Qty', 'Demo Qty', 'Partner', 'Pay Type (Fixed/%)', 'Pay Value', 'Picture URL', '',
    'All Products (auto)']],
  ['Stock Moves', ['Date', 'Ref Code', 'Product', 'Qty (+refill / -return)', 'Note']],
  ['Sales', ['Sale ID', 'Line', 'Date', 'Time', 'Seller', 'Ref Code', 'Product', 'Category', 'Qty', 'Unit Price (USD)', 'Discount %', 'Line Total (USD)', 'Payment Method', 'Online (USD)', 'Received USD', 'Received LBP', 'Change USD', 'Change LBP', 'Rounding (USD)', 'VAT (USD)', 'Void', 'Void Reason', 'Logged At', 'Note', 'Return Of', 'Game Family']],
  ['Shifts', ['Date', 'Employee', 'Clock In', 'Clock Out', 'Hours', 'Note', 'Hours Amount (USD)']],
  ['Cash', ['Entry ID', 'Date Time', 'Kind', 'USD', 'LBP', 'Counted / Handed By', 'Handed To', 'Note', 'Expected USD', 'Expected LBP', 'Diff USD', 'Diff LBP', 'Purpose', 'Day', 'Banknotes']],
  ['Counts', ['Count ID', 'Counted At', 'Ref Code', 'Product', 'Expected Sellable', 'Counted Sellable', 'Diff Sellable', 'Expected Demo', 'Counted Demo', 'Diff Demo', 'Counted By', 'Purpose', 'Day',
    'First Count Sellable', 'First Count Demo', 'Checks Before Saving', 'Note']],
  ['Days', DAYS_HEADERS],
  ['Expenses', ['Expense ID', 'Date', 'Type', 'Description', 'Amount USD', 'Amount LBP', 'Total USD', 'Added At', 'Fuel Tank USD (20 L)', 'Km per Tank', 'Km Driven']],
  ['Customers', CUSTOMERS_HEADERS],
  ['Refills', REFILLS_HEADERS],
  ['Demos', DEMOS_HEADERS],
  ['P&L', ['Line', 'USD']],
  ['Sales Tracker', ['Date', 'Product Code', 'Description', 'Qty', 'Total Sales $', 'Country', 'Channel', 'Channel Type', 'Warehouse', 'Delivered by', 'Sales Date', 'Invoice Date', 'Invoice number', 'Parent Account', 'Customer', 'Branch', 'Product Ref.', 'Description', 'Quantity', 'Unit Amount HT (Invoiced)', 'Currency', 'Total Amount HT (Invoiced)', 'Total VAT (Invoiced)']]
];

/* ------------------------------------------------------------------ setup */

function setup() {
  const props = PropertiesService.getScriptProperties();

  let folder = null;
  if (EVENTS_FOLDER_ID && props.getProperty('FOLDER_ID') !== EVENTS_FOLDER_ID) {
    folder = DriveApp.getFolderById(EVENTS_FOLDER_ID); // fails clearly if the account can't open it
    props.setProperty('FOLDER_ID', EVENTS_FOLDER_ID);
  }
  const folderId = props.getProperty('FOLDER_ID');
  if (folderId) { try { folder = DriveApp.getFolderById(folderId); } catch (e) { folder = null; } }
  if (!folder) {
    folder = DriveApp.createFolder('SHN LEB Events');
    props.setProperty('FOLDER_ID', folder.getId());
  }

  let master = null;
  const masterId = props.getProperty('MASTER_ID');
  if (masterId) { try { master = openSS_(masterId); } catch (e) { master = null; } }
  if (!master) {
    master = createSS_('SHN LEB Events — Master');
    DriveApp.getFileById(master.getId()).moveTo(folder);
    props.setProperty('MASTER_ID', master.getId());
  }
  ensureMasterTabs_(master);
  protectMaster_(master);
  Object.keys(MASTER_TABS).forEach(function (t) { const sh = master.getSheetByName(t); if (sh && t !== 'Settings') formatAmounts_(sh); });
  formatSettingValues_(master.getSheetByName('Settings'));
  try { fillProductList_(loadCatalogue_()); } catch (e) { Logger.log('Default product list: ' + e); }
  // v1.27: each project / event sheet is updated once per version, and setup stops before Google's 6-minute limit.
  // If it runs out of time it carries on by itself a minute later (or run setup again).
  const started = Date.now(), BUDGET = 3.5 * 60 * 1000;
  const doneKey = function (id) { return 'setup_' + id; };
  const isDone = function (id) { return props.getProperty(doneKey(id)) === APP_VERSION; };
  const markDone = function (id) { props.setProperty(doneKey(id), APP_VERSION); };
  let left = 0, done = 0;
  const timeUp = function () { return Date.now() - started > BUDGET; };
  listProjects_().forEach(function (p) {
    if (!p.sheetId || isDone(p.sheetId)) return;
    if (timeUp()) { left++; return; }
    try {
      const pss = openSS_(p.sheetId);
      readPromoters_(pss); ensureListingsTab_(pss); protectProject_(pss);
      try { syncProjectStores_(pss); } catch (e) { Logger.log('Store list, project ' + p.name + ': ' + e); }
      PROJECT_TABS.forEach(function (t) { const sh = pss.getSheetByName(t[0]); if (sh) formatAmounts_(sh); });
      const want = projectSheetName_(p.createdDate || nowStamp_().slice(0, 10), p.name);
      if (pss.getName() !== want) pss.rename(want);
    } catch (e) { Logger.log('Could not protect project ' + p.name + ': ' + e); }
    markDone(p.sheetId); done++;
  });
  // lock the protected ranges of every event sheet already made, and add its Info and Break-even tabs
  listEvents_().forEach(function (ev) {
    if (!ev.sheetId || isDone(ev.sheetId)) return;
    if (timeUp()) { left++; return; }
    try { const ess = openSS_(ev.sheetId); try { addUnitsColumn_(ess, setupCatalogue_()); } catch (e) { Logger.log('Units/Box, ' + ev.name + ': ' + e); }
      try { upgradeSales_(ess, setupCatalogue_()); } catch (e) { Logger.log('Sales Game Family / dates, ' + ev.name + ': ' + e); }
      try { liveAll_(ess); } catch (e) { Logger.log('Live formulas, ' + ev.name + ': ' + e); }
      try { addLiveColumns_(ess); } catch (e) { Logger.log('Live stock columns, ' + ev.name + ': ' + e); }
      try { protectEvent_(ess); } catch (e) { try { protectEvent_(ess); } catch (e2) { Logger.log('Could not lock event ' + ev.name + ': ' + e2); } }
      formatEventSheet_(ess); addFilters_(ess); } catch (e) { Logger.log('Could not set up event ' + ev.name + ': ' + e); }
    try { writeEventDocs_(ev); } catch (e) { Logger.log('Could not write Info/Break-even for ' + ev.name + ': ' + e); }
    markDone(ev.sheetId); done++;
  });
  setupContinue_(left > 0);
  // v1.31: hourly check for forgotten clock-outs
  try {
    if (!ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'autoClockOutAll'; })) ScriptApp.newTrigger('autoClockOutAll').timeBased().everyHours(1).create();
  } catch (e) { Logger.log('Could not make the hourly timer: ' + e); }
  if (left) {
    Logger.log('Updated ' + done + ' sheets. ' + left + ' left: setup carries on by itself in about a minute (or press Run again).');
    return 'Not finished: ' + left + ' sheets left';
  }
  Logger.log('All event and project sheets are up to date (' + done + ' updated in this run).');

  if (!props.getProperty('TOKEN_SECRET')) {
    props.setProperty('TOKEN_SECRET', Utilities.getUuid() + Utilities.getUuid());
  }
  Logger.log('Setup done. Master sheet: ' + master.getUrl());
  Logger.log('Events folder: ' + folder.getUrl());
  return master.getUrl();
}

/* Run this instead of setup to go over every sheet again (setup only updates each sheet once per version) */
function setupAgain() {
  const props = PropertiesService.getScriptProperties();
  Object.keys(props.getProperties()).forEach(function (k) { if (k.indexOf('setup_') === 0) props.deleteProperty(k); });
  return setup();
}

/* a one-off timer that runs setup again when a run stopped before the end; removed once everything is done */
function setupContinue_(again) {
  try {
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'setup') ScriptApp.deleteTrigger(t); });
    if (again) ScriptApp.newTrigger('setup').timeBased().after(60 * 1000).create();
  } catch (e) { Logger.log('Could not plan the next run: ' + e + '. Press Run again.'); }
}

function ensureMasterTabs_(ss) {
  Object.keys(MASTER_TABS).forEach(function (name) {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    if (sh.getLastRow() === 0) writeHeader_(sh, MASTER_TABS[name]);
    else ensureHeaders_(sh, MASTER_TABS[name]);
  });
  const settings = ss.getSheetByName('Settings');
  const have = {};
  settings.getDataRange().getValues().slice(1).forEach(function (r) { have[String(r[0]).trim()] = true; });
  MASTER_SETTINGS.forEach(function (row) {
    if (!have[row[0]]) settings.appendRow(row);
  });
  const extra = ss.getSheetByName('Sheet1');
  if (extra && ss.getSheets().length > 1) ss.deleteSheet(extra);
  ensureStoreList_(ss);
  ensureProductList_(ss);
}

/* adds header cells that a newer version expects (existing columns are never moved) */
/* v1.27: a header the app needs that is not in the sheet is added (in its usual place if free, else after the table) */
function ensureHeaders_(sh, headers) {
  sh = rawOf_(sh);
  const have = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map(function (h) { return normKey_(headText_(h)); });
  headers.forEach(function (h, i) {
    if (!h || have.indexOf(normKey_(h)) >= 0) return;
    let col = i + 1;
    if (have[i]) { col = have.length + 1; while (have[col - 1]) col++; }
    sh.getRange(1, col).setValue(h).setFontWeight('bold').setBackground('#eef1f6');
    have[col - 1] = normKey_(h);
  });
}

/* a tab added in a newer version: created the first time an older event sheet needs it */
function lateTab_(ss, name) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    writeHeader_(sh, LATE_TABS[name]);
    try { protectTable_(sh, 'Written by the app'); } catch (e) { /* protection is a nicety */ }
  }
  return sh;
}

function writeHeader_(sh, headers) {
  headers = sheetOrder_(headers);
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  headers.forEach(function (h, i) { if (h) sh.getRange(1, i + 1).setBackground('#eef1f6'); });
  sh.setFrozenRows(1);
  formatAmounts_(sh);
}

/* v1.33: where a column added later sits in a new sheet (the app finds columns by header, so the order is free) */
const SHEET_AFTER = { 'Game Family': 'Category' };
function sheetOrder_(headers) {
  const out = headers.slice();
  Object.keys(SHEET_AFTER).forEach(function (h) {
    const i = out.indexOf(h), j = out.indexOf(SHEET_AFTER[h]);
    if (i > j + 1 && j >= 0 && out.indexOf('Sale ID') === 0) { out.splice(i, 1); out.splice(j + 1, 0, h); }
  });
  return out;
}


/* ------------------------------------------------------------------ v1.35 live formulas in the event sheets
   Worked-out numbers are formulas, so a fix by hand (a clock-out time, a count) shows at once. Written row by row by the app
   (and for every row at setup); the hourly check adds them to rows typed by hand. Snapshots stay values on purpose:
   expected stock / cash at the moment of a count, the price a sale was charged, commissions (see the P&L tab). */
function colsOf_(sh) {
  const raw = rawOf_(sh);
  const w = raw ? raw.getLastColumn() : 0;
  const h = w ? raw.getRange(1, 1, 1, w).getValues()[0].map(function (x) { return normKey_(headText_(x)); }) : [];
  return function (header, def) { const i = h.indexOf(normKey_(header)); return i >= 0 ? i + 1 : (def || 0); };
}
function lettersOf_(sh) {
  const c = colsOf_(sh);
  return function (header, def) { return colLetter_(c(header, def)); };
}
/* 'Tab'!$X$2:$X */
function colRange_(tab, letter) { return "'" + tab + "'!$" + letter + '$2:$' + letter; }
function rowsOf_(sh, from, to) {
  const last = rawOf_(sh).getLastRow();
  from = Math.max(2, from || 2); to = Math.min(to || last, last);
  return to >= from ? { from: from, n: to - from + 1 } : null;
}
function putFormulas_(sh, col, r, fmt, f) {
  if (!col || !r) return;
  const list = [];
  for (let i = 0; i < r.n; i++) list.push([f(r.from + i)]);
  const rg = rawOf_(sh).getRange(r.from, col, r.n, 1);
  if (fmt) rg.setNumberFormat(fmt);
  rg.setFormulas(list);
}
function isEventShifts_(sh) { const c = colsOf_(sh); return !!(c('Employee') && c('Clock In') && !c('Shift ID')); }

/* Shifts: Hours = Clock out − Clock in (times typed alone count on the row's date; past midnight counts as the next day);
   Hours Amount = hours × the person's hourly rate (Settings) */
function shiftsLive_(ss, from, to) {
  const sh = ss.getSheetByName('Shifts');
  if (!sh || !isEventShifts_(sh)) return;
  const c = colsOf_(sh), L = lettersOf_(sh);
  if (!c('Hours Amount (USD)')) return;
  const set = lettersOf_(ss.getSheetByName('Settings')), setc = colsOf_(ss.getSheetByName('Settings'));
  const rateAt = setc('Hourly Rate (USD)', 6) - setc('Staff Name', 5) + 1;
  const A = L('Date', 1), B = L('Employee', 2), CI = L('Clock In', 3), CO = L('Clock Out', 4), H = L('Hours', 5);
  const SN = set('Staff Name', 5), SR = set('Hourly Rate (USD)', 6);
  const r = rowsOf_(sh, from, to);
  putFormulas_(sh, c('Hours'), r, '0.00', function (n) {
    return '=IF(OR(' + B + n + '="",' + CI + n + '="",' + CO + n + '=""),"",LET(dt,IFERROR(VALUE(' + A + n + '),0),i,IFERROR(VALUE(' + CI + n + '),0),o,IFERROR(VALUE(' + CO + n + '),0),' +
      'd,(o+IF(o<1,dt,0))-(i+IF(i<1,dt,0)),ROUND(IF(d<0,d+1,d)*24,2)))';
  });
  putFormulas_(sh, c('Hours Amount (USD)'), r, '$#,##0.00', function (n) {
    return '=IF(' + H + n + '="","",ROUND(' + H + n + '*IFERROR(VLOOKUP(TRIM(' + B + n + "),'Settings'!$" + SN + ':$' + SR + ',' + rateAt + ',FALSE),0),2))';
  });
}
/* rows typed by hand get their formulas at the hourly check */
function shiftsFillMissing_(ss) {
  const sh = ss.getSheetByName('Shifts');
  if (!sh || !isEventShifts_(sh)) return;
  const c = colsOf_(sh), raw = rawOf_(sh), last = raw.getLastRow();
  if (last < 2 || !c('Hours') || !c('Hours Amount (USD)')) return;
  const f = raw.getRange(2, c('Hours'), last - 1, 1).getFormulas(), b = raw.getRange(2, c('Employee'), last - 1, 1).getValues();
  let first = 0;
  for (let i = 0; i < f.length; i++) if (String(b[i][0]).trim() && !String(f[i][0])) { first = i + 2; break; }
  if (first) shiftsLive_(ss, first, last);
}
/* Counts: Diff = Counted − Expected */
function countsLive_(ss, from, to) {
  const sh = ss.getSheetByName('Counts');
  if (!sh) return;
  const c = colsOf_(sh), L = lettersOf_(sh), r = rowsOf_(sh, from, to);
  const ES = L('Expected Sellable', 5), CS = L('Counted Sellable', 6), ED = L('Expected Demo', 8), CD = L('Counted Demo', 9);
  putFormulas_(sh, c('Diff Sellable'), r, '#,##0;-#,##0;0', function (n) { return '=IF(OR(' + CS + n + '="",' + ES + n + '=""),"",' + CS + n + '-' + ES + n + ')'; });
  putFormulas_(sh, c('Diff Demo'), r, '#,##0;-#,##0;0', function (n) { return '=IF(OR(' + CD + n + '="",' + ED + n + '=""),"",' + CD + n + '-' + ED + n + ')'; });
}
/* Cash counts: Diff = Counted − Expected */
function cashLive_(ss, from, to) {
  const sh = ss.getSheetByName('Cash');
  if (!sh) return;
  const c = colsOf_(sh), L = lettersOf_(sh), r = rowsOf_(sh, from, to);
  const U = L('USD', 4), LB = L('LBP', 5), EU = L('Expected USD', 9), EL = L('Expected LBP', 10);
  putFormulas_(sh, c('Diff USD'), r, '$#,##0.00;-$#,##0.00', function (n) { return '=IF(' + EU + n + '="","",ROUND(' + U + n + '-' + EU + n + ',2))'; });
  putFormulas_(sh, c('Diff LBP'), r, '#,##0;-#,##0', function (n) { return '=IF(' + EL + n + '="","",' + LB + n + '-' + EL + n + ')'; });
}
/* Expenses: Total USD = USD + LBP ÷ exchange rate (Settings); transport: USD = km × tank price ÷ km per tank */
function expensesLive_(ss, from, to) {
  const sh = ss.getSheetByName('Expenses');
  if (!sh) return;
  const c = colsOf_(sh), L = lettersOf_(sh), r = rowsOf_(sh, from, to);
  if (!r) return;
  const U = L('Amount USD', 5), LB = L('Amount LBP', 6), TK = L('Fuel Tank USD (20 L)', 9), KT = L('Km per Tank', 10), KM = L('Km Driven', 11);
  putFormulas_(sh, c('Total USD'), r, '$#,##0.00', function (n) {
    return '=IF(AND(' + U + n + '="",' + LB + n + '=""),"",ROUND(N(' + U + n + ')+IFERROR(N(' + LB + n + ")/VLOOKUP(\"Exchange Rate (LBP per USD)\",'Settings'!$A:$B,2,FALSE),0),2))";
  });
  // transport rows only
  const raw = rawOf_(sh), tc = c('Fuel Tank USD (20 L)'), uc = c('Amount USD');
  if (!tc || !uc) return;
  const t = raw.getRange(r.from, tc, r.n, 1).getValues();
  t.forEach(function (x, i) {
    if (Number(x[0]) > 0) { const n = r.from + i; raw.getRange(n, uc).setNumberFormat('$#,##0.00').setFormula('=IFERROR(ROUND(' + KM + n + '*' + TK + n + '/' + KT + n + ',2),"")'); }
  });
}
/* Days: count differences looked up live from Cash / Counts, sales of the day from Sales, demos from Demos */
function daysLive_(ss, from, to) {
  const sh = ss.getSheetByName('Days');
  if (!sh) return;
  const c = colsOf_(sh), L = lettersOf_(sh), r = rowsOf_(sh, from, to);
  if (!r) return;
  const cash = ss.getSheetByName('Cash'), counts = ss.getSheetByName('Counts'), sales = ss.getSheetByName('Sales'), demos = ss.getSheetByName('Demos');
  const D = L('Day', 1), OA = L('Opened At', 3), CA = L('Closed At', 5);
  const money = '$#,##0.00;-$#,##0.00', lbp = '#,##0;-#,##0', units = '#,##0;-#,##0;0';
  if (cash) {
    const CL = lettersOf_(cash), K = colRange_('Cash', CL('Kind', 3)), N = colRange_('Cash', CL('Day', 14)), P = colRange_('Cash', CL('Purpose', 13));
    const cashF = function (purpose, col) {
      return function (n) { return '=IFERROR(ARRAYFORMULA(LOOKUP(2,1/((' + K + '="Count")*(' + N + '&""=$' + D + n + '&"")*(' + P + '="' + purpose + '")),' + colRange_('Cash', CL(col)) + ')),"")'; };
    };
    putFormulas_(sh, c('Opening Cash Diff USD'), r, money, cashF('Opening', 'Diff USD'));
    putFormulas_(sh, c('Opening Cash Diff LBP'), r, lbp, cashF('Opening', 'Diff LBP'));
    putFormulas_(sh, c('Closing Cash Diff USD'), r, money, cashF('Closing', 'Diff USD'));
    putFormulas_(sh, c('Closing Cash Diff LBP'), r, lbp, cashF('Closing', 'Diff LBP'));
  }
  if (counts) {
    const QL = lettersOf_(counts), ID = colRange_('Counts', QL('Count ID', 1)), N = colRange_('Counts', QL('Day', 13)), P = colRange_('Counts', QL('Purpose', 12));
    const DS = colRange_('Counts', QL('Diff Sellable', 7)), DD = colRange_('Counts', QL('Diff Demo', 10));
    const lastId = function (purpose, n) { return 'LOOKUP(2,1/((' + N + '&""=$' + D + n + '&"")*(' + P + '="' + purpose + '")),' + ID + ')'; };
    putFormulas_(sh, c('Opening Stock Diff (units)'), r, units, function (n) { return '=IFERROR(ARRAYFORMULA(SUMIFS(' + DS + ',' + ID + ',' + lastId('Opening', n) + ')),"")'; });
    putFormulas_(sh, c('Closing Stock Diff (units)'), r, units, function (n) { return '=IFERROR(ARRAYFORMULA(SUMIFS(' + DS + ',' + ID + ',' + lastId('Closing', n) + ')),"")'; });
    putFormulas_(sh, c('Demo Units Missing (closing)'), r, units, function (n) {
      return '=IFERROR(ARRAYFORMULA(LET(id,' + lastId('Closing', n) + ',SUMPRODUCT((' + ID + '=id)*(IFERROR(' + DD + '*1,0)<0)*-IFERROR(' + DD + '*1,0)))),"")';
    });
  }
  // the day's change: closing difference − the opening one (or the previous day's closing)
  const vari = function (o, cl, round) {
    return function (n) {
      const start = n > 2 ? 'IF($' + o + n + '<>"",$' + o + n + ',$' + cl + (n - 1) + ')' : '$' + o + n;
      return '=IFERROR(IF(OR($' + cl + n + '="",' + start + '=""),"",' + (round ? 'ROUND(' : '') + '$' + cl + n + '-' + start + (round ? ',2)' : '') + '),"")';
    };
  };
  putFormulas_(sh, c('Cash Variance During Day USD'), r, money, vari(L('Opening Cash Diff USD', 7), L('Closing Cash Diff USD', 10), true));
  putFormulas_(sh, c('Cash Variance During Day LBP'), r, lbp, vari(L('Opening Cash Diff LBP', 8), L('Closing Cash Diff LBP', 11), false));
  putFormulas_(sh, c('Stock Variance During Day (units)'), r, units, vari(L('Opening Stock Diff (units)', 9), L('Closing Stock Diff (units)', 12), false));
  if (sales) {
    const SL = lettersOf_(sales);
    const R = function (h, d) { return colRange_('Sales', SL(h, d)); };
    const k = function (n) {
      return 'LET(st,IFERROR(VALUE(' + R('Date', 3) + ')+VALUE(' + R('Time', 4) + '),-1),a,VALUE($' + OA + n + ')-1/86400,b,IF($' + CA + n + '="",99999,VALUE($' + CA + n + ')+1/86400),' +
        'k,(' + R('Void', 21) + '="")*(st>=a)*(st<=b),';
    };
    putFormulas_(sh, c('Sales (USD)'), r, money, function (n) { return '=IF($' + OA + n + '="","",IFERROR(ARRAYFORMULA(' + k(n) + 'ROUND(SUMPRODUCT(k*IFERROR(' + R('Line Total (USD)', 12) + '*1,0)),2))),""))'; });
    putFormulas_(sh, c('Online (USD)'), r, money, function (n) { return '=IF($' + OA + n + '="","",IFERROR(ARRAYFORMULA(' + k(n) + 'ROUND(SUMPRODUCT(k*(' + R('Line', 2) + '&""="1")*IFERROR(' + R('Online (USD)', 14) + '*1,0)),2))),""))'; });
    putFormulas_(sh, c('Units Sold'), r, units, function (n) { return '=IF($' + OA + n + '="","",IFERROR(ARRAYFORMULA(' + k(n) + 'SUMPRODUCT(k*IFERROR(' + R('Qty', 9) + '*1,0)))),""))'; });
  }
  if (demos) {
    const DL = lettersOf_(demos), DY = colRange_('Demos', DL('Day', 3)), RF = colRange_('Demos', DL('Ref Code', 4)), PL = colRange_('Demos', DL('Plays', 6));
    putFormulas_(sh, c('Demo Plays'), r, units, function (n) { return '=IFERROR(ARRAYFORMULA(SUMPRODUCT((' + DY + '&""=$' + D + n + '&"")*(' + RF + '<>"")*IFERROR(' + PL + '*1,0))),"")'; });
    putFormulas_(sh, c('Customers Activated'), r, units, function (n) { return '=IFERROR(ARRAYFORMULA(SUMPRODUCT((' + DY + '&""=$' + D + n + '&"")*(' + RF + '="")*IFERROR(' + PL + '*1,0))),"")'; });
  }
}
/* setup: every row of every tab above, and the new Hours Amount column for older events */
function liveAll_(ss) {
  const sh = ss.getSheetByName('Shifts');
  if (sh && isEventShifts_(sh) && !colsOf_(sh)('Hours Amount (USD)')) {
    const raw = rawOf_(sh), w = raw.getLastColumn();
    raw.getRange(1, w + 1).setValue('Hours Amount (USD)').setFontWeight('bold').setBackground('#eef1f6');
    raw.setColumnWidth(w + 1, 140);
  }
  shiftsLive_(ss); countsLive_(ss); cashLive_(ss); expensesLive_(ss); daysLive_(ss);
}

/* ------------------------------------------------------------------ v1.22 thousands commas */

/* number format for a column, from its header: USD with cents, LBP and quantities whole, all with thousands commas.
   Codes, PINs, IDs, Ref codes, dates and % columns get none. */
function amountFormat_(header) {
  const h = String(header || '');
  if (!h || /%|\b(id|code|codes|pin|ref|key|date|time|at|by|value|note|notes|setting)\b/i.test(h)) return '';
  if (/lbp/i.test(h)) return '#,##0';
  if (/hours/i.test(h)) return '#,##0.00';
  if (/^avg units/i.test(h)) return '#,##0.0';
  if (/usd|\$|price|amount|rate|commission|threshold|rounding|vat|sales|total/i.test(h)) return '#,##0.00';
  if (/qty|quantity|units|plays|sellable|demo|activated|checks|sold/i.test(h)) return '#,##0';
  return '';
}

/* sets the comma formats on a tab's amount columns (header in row 1). Columns the app already formats with commas are left as they are.
   fixText: numbers that older versions saved as text become real numbers (only on tabs without formulas) */
function formatAmounts_(sh, fixText) {
  sh = rawOf_(sh); // by header text, on the actual columns
  const w = sh.getLastColumn();
  if (!w) return;
  const head = sh.getRange(1, 1, 1, w).getValues()[0];
  const cur = sh.getRange(2, 1, 1, w).getNumberFormats()[0];
  const last = sh.getLastRow();
  const rows = Math.max(MAX_ROWS, last - 1);
  const data = fixText && last > 1 ? sh.getRange(2, 1, last - 1, w).getValues() : null;
  head.forEach(function (h, i) {
    const f = amountFormat_(h);
    if (!f || String(cur[i] || '').indexOf('#,##0') >= 0) return;
    sh.getRange(2, i + 1, rows, 1).setNumberFormat(f);
    if (!data) return;
    let fix = false;
    const col = data.map(function (r) {
      const v = r[i];
      if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim())) { fix = true; return [Number(v)]; }
      return [v];
    });
    if (fix) sh.getRange(2, i + 1, col.length, 1).setValues(col);
  });
}

/* the amount rows of a Settings tab (master or event): number with commas. PINs, IDs and % stay as they are */
/* a number written as text (Info and Break-even tabs) with thousands commas */
function commas_(v) {
  if (v === '' || v == null || !isFinite(Number(v))) return v == null ? '' : v;
  const n = Number(v), p = Math.abs(n).toFixed(n % 1 ? 2 : 0).split('.');
  return (n < 0 ? '-' : '') + p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (p[1] ? '.' + p[1] : '');
}

function settingFormat_(name) {
  const n = String(name || '');
  if (/pin|\bid\b|_id$|%|pct/i.test(n)) return '';
  if (/lbp|fx_rate|exchange rate/i.test(n)) return '#,##0';
  if (/target qty/i.test(n)) return '#,##0';
  if (/usd|threshold|staff_rate/i.test(n)) return '#,##0.00';
  return '';
}
function formatSettingValues_(sh) {
  const last = sh.getLastRow();
  if (last < 2) return;
  const v = sh.getRange(2, 1, last - 1, 2).getValues();
  v.forEach(function (r, i) {
    const f = settingFormat_(r[0]);
    if (!f) return;
    const cell = sh.getRange(i + 2, 2).setNumberFormat(f);
    const x = r[1];
    if (typeof x === 'string' && /^-?\d+(\.\d+)?$/.test(x.trim())) cell.setValue(Number(x));
  });
}

/* every tab of an event sheet made before v1.22 */
function formatEventSheet_(ss) {
  ss.getSheets().forEach(function (sh) {
    const n = sh.getName();
    if (n === 'Info' || n === 'Break-even' || n === 'P&L') return;
    if (n === 'Settings') formatSettingValues_(sh);
    formatAmounts_(sh, n === 'Days');
  });
}

/* ------------------------------------------------------------------ http */

function doGet(e) {
  // v1.27: a request can also arrive in the address (?p=…), when a phone's browser turned the POST into a GET
  const p = e && e.parameter && e.parameter.p;
  if (p) return doPost({ postData: { contents: p } });
  return json_({ ok: true, app: 'SHN LEB Events', version: APP_VERSION });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'Bad request.' });
  }
  try {
    return json_(Object.assign({ ok: true, version: APP_VERSION }, route_(req)));
  } catch (err) {
    if (err && err.userMessage) return json_({ ok: false, error: err.userMessage, code: err.code || 'error', version: APP_VERSION });
    const detail = String((err && err.message) || err);
    console.error(err && err.stack || err);
    try { logError_({ eventId: req.eventId || req.id || '', where: 'server: ' + req.action, message: detail, details: String(err && err.stack || '').slice(0, 1500) }); } catch (e2) { /* never fail twice */ }
    return json_({ ok: false, error: 'Something went wrong on the server.', detail: detail, code: 'server', version: APP_VERSION });
  }
}

function route_(req) {
  switch (req.action) {
    case 'ping': return { version: APP_VERSION };
    case 'adminLogin': return adminLogin_(req);
    case 'listEvents': requireAdmin_(req); return { events: listEvents_(), masterUrl: master_().getUrl() };
    case 'createEvent': requireAdmin_(req); return { event: createEvent_(req) };
    case 'duplicateEvent': requireAdmin_(req); return { event: duplicateEvent_(req) };
    case 'launchEvent': requireAdmin_(req); return { event: launchEvent_(req.id) };
    case 'deleteDraft': requireAdmin_(req); return { deleted: deleteDraft_(req.id) };
    case 'saveInfo': requireAdmin_(req); return { event: saveInfo_(req.id, req.event || {}) };
    case 'saveSettings': requireAdmin_(req); return { event: saveEventSettings_(req.id, req.settings || {}, req.staff) };
    case 'saveBreakeven': requireAdmin_(req); return { event: saveBreakeven_(req.id, req.breakeven) };
    case 'saveLearnings': requireAdmin_(req); return { learnings: saveLearnings_(req.id, req.learnings) };
    case 'promoterDay': requireAdmin_(req); return { day: promoterDay_(req.id, req.promoterId, req.date) };
    case 'refreshCatalogue': requireAdmin_(req); return refreshCatalogue_(req.kind, req.id);
    case 'catalogueIssues': requireAdmin_(req); return { issues: catalogueIssues_() };
    case 'catalogueNames': requireAdmin_(req); return { names: catalogueNames_() };
    case 'overview': requireAdmin_(req); return { overview: overview_() };
    case 'setRefill': requireAdmin_(req); return { refill: setRefill_(req.id, req.requestId, req.status, req.toStock) };
    case 'getEvent': requireAdmin_(req); return { event: getEvent_(req.id) };
    case 'getInventory': requireAdmin_(req); return { inventory: withBarcodes_(getInventory_(req.id)) };
    case 'setEventStatus': requireAdmin_(req); return { event: setEventStatus_(req.id, req.status) };
    case 'eventPublic': return { event: eventPublic_(req.eventId) };
    case 'staffLogin': return staffLogin_(req);
    case 'posCatalog': return { catalog: posCatalog_(req.eventId) };
    case 'posData': requireEventAccess_(req, req.eventId); return { pos: posData_(req.eventId, isAdmin_(req)) };
    case 'recordSale': requireEventAccess_(req, req.eventId); return { sale: recordSale_(req.eventId, req.sale) };
    case 'requestApproval': requireEventAccess_(req, req.eventId); return { approval: requestApproval_(req.eventId, req.approval || {}) };
    case 'approvalStatus': requireEventAccess_(req, req.eventId); return { approvals: approvalStatus_(req.eventId, req.ids || []) };
    case 'listApprovals': requireAdmin_(req); return { approvals: listApprovals_() };
    case 'decideApproval': requireAdmin_(req); return { approvals: decideApproval_(req.id, req.decision) };
    case 'clock': { requireEventAccess_(req, req.eventId); const r = clock_(req.eventId, req.name, req.direction, req.clientTime, req.note); return { openShifts: r.openShifts, day: r.day }; }
    case 'dayStatus': requireEventAccess_(req, req.eventId); return dayStatus_(req.eventId);
    case 'voidSale': requireAdmin_(req); return { sale: voidSale_(req.eventId, req.saleId, req.reason) };
    case 'recordReturn': requireEventAccess_(req, req.eventId); return { sale: recordReturn_(req.eventId, req.ret) };
    case 'logError': logError_(req.error || {}); return {};
    case 'recordCount': requireEventAccess_(req, req.eventId); return { count: recordCount_(req.eventId, req.count) };
    case 'recordCash': requireEventAccess_(req, req.eventId); return { cash: recordCash_(req.eventId, req.cash) };
    case 'dayAction': requireEventAccess_(req, req.eventId); return { day: dayAction_(req.eventId, req.day) };
    case 'recordCustomer': requireEventAccess_(req, req.eventId); return { customer: recordCustomer_(req.eventId, req.customer) };
    case 'recordMove': requireEventAccess_(req, req.eventId); return { move: recordMove_(req.eventId, req.move) };
    case 'recordRefill': requireEventAccess_(req, req.eventId); return { refill: recordRefill_(req.eventId, req.refill) };
    case 'recordDemo': requireEventAccess_(req, req.eventId); return { demo: recordDemo_(req.eventId, req.demo) };
    case 'daySummary': requireEventAccess_(req, req.eventId); return { summary: daySummary_(req.eventId, req.day) };
    case 'eventReport': requireAdmin_(req); return { report: eventReport_(req.id) };
    case 'addExpense': requireAdmin_(req); return { expense: addExpense_(req.id, req.expense) };
    case 'updateExpense': requireAdmin_(req); return { expense: addExpense_(req.id, req.expense, req.expenseId) };
    case 'deleteExpense': requireAdmin_(req); return { deleted: deleteExpense_(req.id, req.expenseId) };
    case 'staffAcross': requireAdmin_(req); return staffAcross_();
    case 'combinedSlip': requireAdmin_(req); return { slip: combinedSlip_(req.name, req.from, req.to) };
    case 'inventoryEdit': requireAdmin_(req); return { edit: inventoryEdit_(req.id) };
    case 'saveOpening': requireAdmin_(req); return { edit: saveOpening_(req.id, req.rows) };
    case 'saveMove': requireAdmin_(req); return { edit: saveMove_(req.id, req.move) };
    case 'pnl': requireAdmin_(req); return { pnl: isIsoDate_(String(req.day || '')) ? pnl_(req.id, false, String(req.day)) : pnl_(req.id, req.writeSheet !== false) };
    // promoters
    case 'listProjects': requireAdmin_(req); return { projects: listProjects_() };
    case 'createProject': requireAdmin_(req); return createProject_(req.name, req.copyFrom, req.copy);
    case 'getProject': requireAdmin_(req); return { project: getProject_(req.id) };
    case 'savePromoter': requireAdmin_(req); return { project: savePromoter_(req.id, req.promoter || {}) };
    case 'saveLocation': requireAdmin_(req); return { project: saveLocation_(req.id, req.location || {}) };
    case 'uploadLogo': requireAdmin_(req); return { project: uploadLogo_(req.id, req.locationId, req.image) };
    case 'setProjectWhatsapp': requireAdmin_(req); return { whatsapp: setProjectWhatsapp_(req.id, req.number) };
    case 'setProjectStatus': requireAdmin_(req); return { project: setProjectStatus_(req.id, req.status) };
    case 'projectDashboard': requireAdmin_(req); return { dash: projectDashboard_(req.id) };
    case 'projectReport': requireAdmin_(req); return { report: projectReport_(req.id) };
    case 'payslip': requireAdmin_(req); return { payslip: payslip_(req.id, req.promoterId, req.from, req.to) };
    case 'promoterPublic': return { info: promoterPublic_(req.projectId, req.promoterId) };
    case 'promoterLogin': return promoterLogin_(req);
    case 'promoterData': return { data: promoterData_(req.projectId, requirePromoter_(req, req.projectId)) };
    case 'promoterClock': return { shift: promoterClock_(req.projectId, requirePromoter_(req, req.projectId), req.clock || {}) };
    case 'promoterSync': return { sync: promoterSync_(req.projectId, requirePromoter_(req, req.projectId), req.sync || {}) };
    default: throw userError_('Unknown action.', 'bad_action');
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function userError_(message, code) {
  const err = new Error(message);
  err.userMessage = message;
  err.code = code || 'error';
  return err;
}

/* ------------------------------------------------------------------ auth */

function adminLogin_(req) {
  const given = String(req.password || '').trim();
  const real = String(masterSetting_('ADMIN_PASSWORD') || '').trim();
  // v1.27: 5 wrong passwords lock the admin login for 10 minutes (for everyone: the portal is a public page)
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('adminfails') || 0);
  if (fails >= 5) throw userError_('Too many wrong passwords. Wait 10 minutes and try again.', 'locked');
  if (!given || !real || given !== real) {
    cache.put('adminfails', String(fails + 1), 600);
    Utilities.sleep(800);
    throw userError_(fails + 1 >= 5 ? 'Wrong password. The login is now locked for 10 minutes.' : 'Wrong password.', 'bad_password');
  }
  cache.remove('adminfails');
  const exp = Date.now() + TOKEN_HOURS * 3600 * 1000;
  return { token: signToken_('admin', exp), expires: exp, masterUrl: master_().getUrl() };
}

function signToken_(role, exp) {
  const body = role + '.' + exp;
  return body + '.' + hmac_(body);
}

function hmac_(text) {
  const secret = PropertiesService.getScriptProperties().getProperty('TOKEN_SECRET');
  if (!secret) throw userError_('The back office is not set up yet. Run setup() in Apps Script.', 'not_setup');
  const bytes = Utilities.computeHmacSha256Signature(text, secret);
  return Utilities.base64EncodeWebSafe(bytes).replace(/=+$/, '');
}

function tokenRole_(req) {
  const parts = String(req.token || '').split('.');
  if (parts.length !== 3) throw userError_('Please sign in again.', 'auth');
  const exp = Number(parts[1]);
  if (!exp || exp < Date.now()) throw userError_('Your session expired. Please sign in again.', 'auth');
  if (hmac_(parts[0] + '.' + parts[1]) !== parts[2]) throw userError_('Please sign in again.', 'auth');
  return parts[0];
}

function isAdmin_(req) {
  try { return tokenRole_(req) === 'admin'; } catch (e) { return false; }
}

function requireAdmin_(req) {
  if (tokenRole_(req) !== 'admin') throw userError_('Please sign in again.', 'auth');
}

/* Admin, or staff signed in with this event's PIN. */
function requireEventAccess_(req, eventId) {
  const role = tokenRole_(req);
  if (role === 'admin') return role;
  if (role === 'staff:' + eventId) return role;
  throw userError_('Please enter the event PIN again.', 'auth');
}

/* ------------------------------------------------------------------ master sheet */

/* ------------------------------------------------------------------ v1.27 tables found by their header text
   Every spreadsheet the app opens goes through openSS_(): its known tables (event, project and master tabs) are read and
   written by header name, not by column position. The code keeps using the app's own column numbers (the header lists
   below); they are translated to wherever that header is in the sheet. So columns can be moved or inserted (Units/Box…)
   without breaking anything. A header the app needs that is missing gives a clear error naming it.
   Header rows stay locked (protectHead_). */
const SS_OPEN_ = {};
function openSS_(id) {
  id = String(id || '').trim();
  return SS_OPEN_[id] || (SS_OPEN_[id] = wrapSS_(SpreadsheetApp.openById(id)));
}
function createSS_(name) { return wrapSS_(SpreadsheetApp.create(name)); }
function rawOf_(x) { return x && x.__raw ? x.__raw : x; }

/* the app's header lists by tab name (a name used in several kinds of sheet has several lists: the best match is used) */
let CANON_ = null;
function canonLists_() {
  if (CANON_) return CANON_;
  CANON_ = {};
  const add = function (name, list) { (CANON_[name] = CANON_[name] || []).push(list); };
  EVENT_TABS.forEach(function (t) { if (t[0] !== 'P&L' && t[0] !== 'Sales Tracker') add(t[0], t[1]); });
  Object.keys(LATE_TABS).forEach(function (n) { if (!EVENT_TABS.some(function (t) { return t[0] === n; })) add(n, LATE_TABS[n]); });
  Object.keys(MASTER_TABS).forEach(function (n) {
    add(n, n === 'Projects' ? MASTER_TABS.Projects.concat(['']).concat(STORE_LIST_HEAD).concat(['']).concat(PRODUCT_LIST_HEAD) : MASTER_TABS[n]);
  });
  PROJECT_TABS.forEach(function (t) { add(t[0], t[0] === 'Locations' ? t[1].concat(['', '', 'Store list (auto)']) : t[1]); });
  return CANON_;
}
function headText_(v) {
  const s = String(v == null ? '' : v).trim();
  const m = s.match(/^=\s*\{\s*"([^"]*)"/); // a header made by a formula ("={"Ref Code";…}")
  return m ? m[1] : s;
}

/* where each of the app's columns is in the sheet: idx[k] = 0-based sheet column of app column k (-1: not there) */
function tableMap_(name, headRow) {
  const head = (headRow || []).map(function (h) { return normKey_(headText_(h)); });
  const lists = canonLists_()[name] || [];
  if (!head.some(Boolean) || !lists.length) return { identity: true, name: name };
  let best = null;
  lists.forEach(function (canon) {
    const used = {};
    let hits = 0;
    const idx = canon.map(function (h) {
      const k = normKey_(h);
      if (!k) return -1;
      for (let i = 0; i < head.length; i++) if (!used[i] && head[i] === k) { used[i] = 1; hits++; return i; }
      return -1;
    });
    if (!best || hits > best.hits) best = { canon: canon, idx: idx, hits: hits, head: head, used: used };
  });
  best.name = name;
  return best;
}
/* the sheet column (1-based) of app column k (1-based) */
function mapCol_(m, k) {
  if (m.identity || k > m.canon.length) return k;
  const i = m.idx[k - 1];
  if (i >= 0) return i + 1;
  // not in the sheet: its usual place if that column is free (a header added by a later version), else a clear error
  if (!m.head[k - 1] && !m.used[k - 1]) return k;
  throw missingCol_(m, k);
}
function missingCol_(m, k) {
  return userError_(m.name + ' tab: the column "' + (m.canon[k - 1] || '#' + k) + '" is missing. Put its header back in row 1 (the app finds columns by their header).', 'missing_column');
}
/* reading a missing column: '' if it simply is not there yet (added by a later version); an error if a header the app does not know
   took its place (renamed) */
function missingRead_(m, k) {
  if (!m.canon[k - 1]) return;
  const h = m.head[k - 1];
  if (h && !m.used[k - 1]) throw missingCol_(m, k);
}

function wrapSS_(ss) {
  if (!ss || ss.__raw) return ss;
  const tabs = {};
  const wrap = function (sh) {
    if (!sh) return sh;
    const n = sh.getName();
    if (!canonLists_()[n]) return sh;
    if (!tabs[n] || rawOf_(tabs[n]) !== sh) tabs[n] = wrapTable_(sh);
    return tabs[n];
  };
  return new Proxy(ss, { get: function (t, p) {
    if (p === '__raw') return t;
    if (p === 'getSheetByName') return function (n) { return wrap(t.getSheetByName(n)); };
    if (p === 'getSheets') return function () { return t.getSheets().map(wrap); };
    if (p === 'insertSheet') return function () { return wrap(t.insertSheet.apply(t, arguments)); };
    if (p === 'deleteSheet' || p === 'setActiveSheet') return function (sh) { delete tabs[sh.getName()]; return t[p](rawOf_(sh)); };
    const v = t[p];
    return typeof v === 'function' ? v.bind(t) : v;
  } });
}

function wrapTable_(sh) {
  let m = null;
  const name = sh.getName();
  const mapOf = function (head) {
    if (m && !head) return m;
    if (!head) { const w = sh.getLastColumn(); head = w ? sh.getRange(1, 1, 1, w).getValues()[0] : []; }
    return (m = tableMap_(name, head));
  };
  const range = function (r, c, nr, nc) {
    if (typeof r === 'string') return sh.getRange(r); // A1 notation: as written
    nr = nr || 1; nc = nc || 1;
    const map = mapOf();
    if (r === 1) m = null; // the header row may change: read again next time
    if (map.identity) return sh.getRange(r, c, nr, nc);
    const cols = [];
    for (let k = c; k < c + nc; k++) cols.push(mapCol_(map, k));
    let contiguous = true;
    for (let i = 1; i < cols.length; i++) if (cols[i] !== cols[i - 1] + 1) contiguous = false;
    if (contiguous) return sh.getRange(r, cols[0], nr, nc);
    const parts = [];
    cols.forEach(function (col, i) {
      const last = parts[parts.length - 1];
      if (last && col === last.col + last.n) last.n++; else parts.push({ col: col, from: i, n: 1 });
    });
    return multiRange_(sh, r, nr, parts);
  };
  const values = function () {
    const all = sh.getDataRange().getValues();
    const map = mapOf(all[0] || []);
    if (name === 'Sales') saleStampsText_(sh, all, map);
    if (map.identity) return all;
    const width = Math.max(map.canon.length, all[0] ? all[0].length : 0);
    return all.map(function (row) {
      const out = new Array(width);
      for (let k = 1; k <= width; k++) {
        let col = -1;
        if (k > map.canon.length) col = k;
        else if (map.idx[k - 1] >= 0) col = map.idx[k - 1] + 1;
        else if (!map.head[k - 1] && !map.used[k - 1]) col = k;
        else if (row === all[0]) missingRead_(map, k);
        out[k - 1] = col > 0 && col <= row.length ? row[col - 1] : '';
      }
      return out;
    });
  };
  const reset = function (fn) { return function () { m = null; return fn.apply(sh, arguments); }; };
  return new Proxy(sh, { get: function (t, p) {
    if (p === '__raw') return t;
    if (p === 'getRange') return range;
    if (p === 'getDataRange') return function () { return { getValues: values, getLastRow: function () { return t.getLastRow(); } }; };
    if (/^(insert|delete)Column/.test(String(p))) return reset(t[p]);
    if (p === 'colOf') return function (header) { // the sheet column of a header (1-based), or 0
      const map = mapOf();
      if (map.identity) return 0;
      const k = map.canon.indexOf(header);
      return k >= 0 && map.idx[k] >= 0 ? map.idx[k] + 1 : 0;
    };
    const v = t[p];
    return typeof v === 'function' ? v.bind(t) : v;
  } });
}

/* v1.33: Sales Date and Time are real dates in the sheet (for pivots); the app keeps reading them as "2026-12-14" and "19:46" */
function saleStampsText_(sh, all, map) {
  const dc = map.identity ? 3 : map.idx[2] + 1, tc = map.identity ? 4 : map.idx[3] + 1;
  let disp = null;
  for (let i = 1; i < all.length; i++) {
    const r = all[i];
    if (dc > 0 && r[dc - 1] instanceof Date) r[dc - 1] = dateStr_(r[dc - 1]);
    if (tc > 0 && r[tc - 1] instanceof Date) {
      if (!disp) disp = sh.getRange(1, tc, all.length, 1).getDisplayValues();
      r[tc - 1] = clockText_(disp[i] ? disp[i][0] : '') || timeStr_(r[tc - 1]);
    }
  }
}
/* "7:46 PM", "19:46:00", "19:46" -> "19:46" */
function clockText_(v) {
  const m = String(v || '').match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp][Mm])?/);
  if (!m) return '';
  let h = Number(m[1]);
  if (m[3]) { const pm = /p/i.test(m[3]); if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; }
  return ('0' + h).slice(-2) + ':' + m[2];
}
/* writes sale lines (app order). Date and Time go in as real dates; Game Family only once the tab has it */
function writeSaleRows_(sh, rows) {
  if (!sh.colOf || !sh.colOf('Game Family')) rows = rows.map(function (r) { return r.slice(0, 25); });
  const start = sh.getLastRow() + 1, n = rows.length;
  sh.getRange(start, 1, n, 2).setNumberFormat('@');
  sh.getRange(start, 3, n, 1).setNumberFormat('yyyy-mm-dd');
  sh.getRange(start, 4, n, 1).setNumberFormat('hh:mm');
  sh.getRange(start, 6, n, 1).setNumberFormat('@');
  sh.getRange(start, 25, n, 1).setNumberFormat('@');
  if (rows[0].length > 25) sh.getRange(start, 26, n, 1).setNumberFormat('@');
  sh.getRange(start, 1, n, rows[0].length).setValues(rows);
}
/* v1.33, at setup: Game Family next to Category in Sales (filled for past sales from the catalogue), and Date / Time as real dates */
function upgradeSales_(ss, catalogue) {
  const wsh = ss.getSheetByName('Sales');
  if (!wsh) return;
  const sh = rawOf_(wsh);
  const last = sh.getLastRow();
  if (!rawColOf_(sh, 'Game Family')) {
    const cc = rawColOf_(sh, 'Category');
    if (cc) {
      wsh.insertColumnsAfter(cc, 1);
      sh.getRange(1, cc + 1).setValue('Game Family').setFontWeight('bold').setBackground('#eef1f6');
      sh.setColumnWidth(cc + 1, 140);
      if (last > 1) {
        const byRef = {}, byName = {};
        (catalogue || []).forEach(function (c) { if (c[1]) byRef[String(c[1])] = c[4]; byName[normKey_(c[0])] = c[4]; });
        const rc = rawColOf_(sh, 'Ref Code'), pc = rawColOf_(sh, 'Product');
        const refs = rc ? sh.getRange(2, rc, last - 1, 1).getValues() : [], names = pc ? sh.getRange(2, pc, last - 1, 1).getValues() : [];
        const vals = [];
        for (let i = 0; i < last - 1; i++) {
          const f = byRef[String(refs[i] ? refs[i][0] : '').trim()] || byName[normKey_(names[i] ? names[i][0] : '')] || '';
          vals.push([String(f).trim()]);
        }
        sh.getRange(2, cc + 1, last - 1, 1).setNumberFormat('@').setValues(vals);
      }
    }
  }
  [['Date', 'yyyy-mm-dd'], ['Time', 'hh:mm']].forEach(function (f) {
    const c = rawColOf_(sh, f[0]);
    if (!c) return;
    if (last > 1) {
      const rg = sh.getRange(2, c, last - 1, 1);
      const vals = rg.getValues(), disp = rg.getDisplayValues();
      const out = vals.map(function (v, i) {
        const x = v[0];
        if (x === '' || x == null) return [''];
        if (f[0] === 'Date') return [x instanceof Date ? dateStr_(x) : String(x).trim()];
        return [clockText_(x instanceof Date ? disp[i][0] : x) || String(x)];
      });
      rg.setNumberFormat(f[1]).setValues(out);
    }
    sh.getRange(Math.max(2, last + 1), c, Math.max(1, sh.getMaxRows() - Math.max(1, last)), 1).setNumberFormat(f[1]);
  });
}

/* a range over columns that are not next to each other in the sheet: every call goes to each part */
function multiRange_(sh, r, nr, parts) {
  const ranges = parts.map(function (p) { return { p: p, rg: sh.getRange(r, p.col, nr, p.n) }; });
  const slice = function (values, p) { return values.map(function (row) { return row.slice(p.from, p.from + p.n); }); };
  const self = new Proxy({}, { get: function (o, p) {
    if (p === 'getValues' || p === 'getFormulas' || p === 'getNumberFormats' || p === 'getDisplayValues') return function () {
      const got = ranges.map(function (x) { return x.rg[p](); });
      const out = [];
      for (let i = 0; i < nr; i++) { let row = []; got.forEach(function (g) { row = row.concat(g[i]); }); out.push(row); }
      return out;
    };
    if (p === 'getValue') return function () { return ranges[0].rg.getValue(); };
    if (p === 'setValues' || p === 'setFormulas' || p === 'setNumberFormats') return function (v) { ranges.forEach(function (x) { x.rg[p](slice(v, x.p)); }); return self; };
    if (p === 'protect') return function () { return multiOf_(ranges.map(function (x) { return x.rg.protect(); })); };
    return function () { const a = arguments; ranges.forEach(function (x) { x.rg[p].apply(x.rg, a); }); return self; };
  } });
  return self;
}
function multiOf_(objs) {
  const self = new Proxy({}, { get: function (o, p) { return function () { const a = arguments; objs.forEach(function (x) { x[p].apply(x, a); }); return self; }; } });
  return self;
}

function master_() {
  const id = PropertiesService.getScriptProperties().getProperty('MASTER_ID');
  if (!id) throw userError_('The back office is not set up yet. Run setup() in Apps Script.', 'not_setup');
  return openSS_(id);
}

function masterSetting_(key) {
  const rows = master_().getSheetByName('Settings').getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).trim() === key) return rows[i][1];
  }
  // a setting added in a newer version and not yet in the sheet: use its default
  for (let j = 0; j < MASTER_SETTINGS.length; j++) {
    if (MASTER_SETTINGS[j][0] === key) return MASTER_SETTINGS[j][1];
  }
  return '';
}

function eventsSheet_() {
  return master_().getSheetByName('Events');
}

function rowToEvent_(r) {
  return {
    id: String(r[0]),
    name: String(r[1]),
    type: String(r[2]),
    venue: String(r[3]),
    startDate: dateStr_(r[4]),
    endDate: dateStr_(r[5]),
    status: String(r[6] || 'Open'),
    sheetUrl: String(r[7]),
    sheetId: String(r[8]),
    createdAt: r[9] instanceof Date ? r[9].toISOString() : String(r[9] || ''),
    info: parseJson_(r[10], {}),
    breakeven: parseJson_(r[11], null),
    copyFrom: String(r[12] || ''),
    daysSold: Number(r[13]) || 0,
    avgUnitsPerDay: Number(r[14]) || 0,
    avgSalesPerDay: Number(r[15]) || 0,
    learnings: parseJson_(r[16], null),
    totals: r[17] === '' || r[17] == null ? null : { units: Number(r[17]) || 0, sales: Number(r[18]) || 0, activated: Number(r[19]) || 0, netPct: Number(r[20]) || 0 }
  };
}

function parseJson_(v, fallback) {
  if (v === '' || v == null) return fallback;
  try { return JSON.parse(String(v)); } catch (e) { return fallback; }
}

function isDraft_(ev) { return ev.status === 'Draft'; }

function listEvents_() {
  const values = eventsSheet_().getDataRange().getValues();
  return values.slice(1).filter(function (r) { return String(r[0]).trim(); }).map(rowToEvent_);
}

function findEventRow_(id) {
  const sh = eventsSheet_();
  const values = sh.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]) === String(id)) return { sheet: sh, row: i + 1, values: values[i] };
  }
  throw userError_('Event not found.', 'not_found');
}

/* ------------------------------------------------------------------ events */

function eventFields_(req, base) {
  base = base || {};
  const name = String(req.name != null ? req.name : base.name || '').trim();
  const venue = String(req.venue != null ? req.venue : base.venue || '').trim();
  const type = EVENT_TYPES.indexOf(req.type) >= 0 ? req.type : (base.type || 'Sales');
  const start = String(req.startDate || base.startDate || '');
  const end = String(req.endDate || base.endDate || '');
  if (!name) throw userError_('Give the event a name.', 'invalid');
  if (!isIsoDate_(start) || !isIsoDate_(end)) throw userError_('Pick a start and an end date.', 'invalid');
  if (end < start) throw userError_('The end date is before the start date.', 'invalid');
  return { name: name.slice(0, 80), venue: venue.slice(0, 80), type: type, startDate: start, endDate: end };
}

/* A new event starts as a draft: it lives only in the master sheet (no Google Sheet, no PIN) until it is launched. */
function createEvent_(req, extra) {
  const f = eventFields_(req);
  extra = extra || {};
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const existing = listEvents_().map(function (e) { return e.id; });
    let id;
    do { id = newId_(); } while (existing.indexOf(id) >= 0);
    const createdAt = new Date();
    const info = extra.info || {};
    const sh = eventsSheet_();
    const r = sh.getLastRow() + 1;
    sh.getRange(r, 1, 1, 13).setNumberFormat('@');
    sh.getRange(r, 1, 1, 13).setValues([[id, f.name, f.type, f.venue, f.startDate, f.endDate, 'Draft', '', '', '',
      JSON.stringify(info), extra.breakeven ? JSON.stringify(extra.breakeven) : '', extra.copyFrom || '']]);
    sh.getRange(r, 10).setNumberFormat('yyyy-mm-dd hh:mm').setValue(createdAt);
    return rowToEvent_(sh.getRange(r, 1, 1, 21).getValues()[0]);
  } finally {
    lock.releaseLock();
  }
}

/* Copy of an event as a new draft: same info and break-even; products, quantities, demo units and staff are copied at launch. */
/* v1.25: the duplicate dialog ticks what to copy (none by default). The Info page parts and the break-even are copied now;
   the sheet parts (products, quantities, demo units, materials, consignment, staff, settings) at launch: they are kept with the
   draft as "sourceId#part+part". Without a list (older pages): everything, as before. */
const EVENT_SHEET_PARTS = ['products', 'qty', 'demo', 'materials', 'consignment', 'staff', 'settings'];
function duplicateEvent_(req) {
  const src = rowToEvent_(findEventRow_(req.id).values);
  const c = req.copy && typeof req.copy === 'object' ? req.copy : null;
  const all = !c;
  const want = function (k) { return all ? k !== 'settings' : !!c[k]; };
  const srcInfo = src.info || {};
  const info = {};
  if (want('info')) INFO_FIELDS.forEach(function (k) { if (k !== 'openingHours' && srcInfo[k] != null) info[k] = srcInfo[k]; });
  if (all) Object.keys(srcInfo).forEach(function (k) { info[k] = srcInfo[k]; });
  if (want('targets')) { if (srcInfo.targets) info.targets = srcInfo.targets; if (srcInfo.focusGames) info.focusGames = srcInfo.focusGames; }
  // a draft copies from what it was going to copy from
  const base = isDraft_(src) ? copySource_(src.copyFrom) : { id: src.id, parts: null };
  let parts = EVENT_SHEET_PARTS.filter(want);
  if (parts.indexOf('qty') >= 0 && parts.indexOf('products') < 0) parts = parts.filter(function (k) { return k !== 'qty'; });
  if (base.parts) parts = parts.filter(function (k) { return base.parts.indexOf(k) >= 0; });
  const copyFrom = base.id && parts.length ? base.id + (all && !base.parts ? '' : '#' + parts.join('+')) : '';
  return createEvent_({ name: req.name, type: src.type, venue: req.venue != null ? req.venue : src.venue, startDate: req.startDate, endDate: req.endDate },
    { info: info, breakeven: want('breakeven') ? src.breakeven : null, copyFrom: copyFrom });
}

/* "abc123" (older drafts: everything but the settings) or "abc123#products+staff" */
function copySource_(copyFrom) {
  const s = String(copyFrom || '');
  if (!s) return { id: '', parts: [] };
  const i = s.indexOf('#');
  if (i < 0) return { id: s, parts: null };
  return { id: s.slice(0, i), parts: s.slice(i + 1).split('+').filter(Boolean) };
}

function deleteDraft_(id) {
  const found = findEventRow_(id);
  if (!isDraft_(rowToEvent_(found.values))) throw userError_('Only a draft can be deleted. Close a launched event instead.', 'invalid');
  found.sheet.deleteRow(found.row);
  return true;
}

/* Name, dates, venue, type and the Info page. On a launched event the sheet's Settings follow. */
function saveInfo_(id, data) {
  const found = findEventRow_(id);
  const ev = rowToEvent_(found.values);
  const f = eventFields_(data, ev);
  const info = cleanInfo_(data.info || ev.info || {});
  found.sheet.getRange(found.row, 2, 1, 5).setNumberFormat('@').setValues([[f.name, f.type, f.venue, f.startDate, f.endDate]]);
  found.sheet.getRange(found.row, 11).setNumberFormat('@').setValue(JSON.stringify(info));
  if (!isDraft_(ev) && ev.sheetId) {
    setEventSettings_(openSS_(ev.sheetId), {
      'Event Name': f.name, 'Type': f.type, 'Venue': f.venue, 'Start Date': f.startDate, 'End Date': f.endDate, 'Opening Hours': info.openingHours || ''
    });
    try { writeEventDocs_(rowToEvent_(findEventRow_(id).values), 'info'); } catch (e) { logError_(e, { where: 'event Info tab' }); }
  }
  return getEvent_(id);
}

const INFO_FIELDS = ['description', 'openingHours', 'mapsLink', 'standLocation', 'standSize', 'organizerName', 'organizerPhone', 'organizerEmail',
  'setupTime', 'teardownTime', 'objectives', 'notes'];

function cleanInfo_(info) {
  const out = {};
  INFO_FIELDS.forEach(function (k) { if (info[k] != null && String(info[k]).trim()) out[k] = String(info[k]).slice(0, 3000); });
  if (Array.isArray(info.days)) {
    const hm = function (v) { v = String(v || '').trim(); return /^\d{1,2}:\d{2}$/.test(v) ? ('0' + v).slice(-5) : ''; };
    out.days = info.days.slice(0, 120).filter(function (d) { return isIsoDate_(String(d.date || '')); }).map(function (d) {
      return { date: String(d.date), open: hm(d.open), close: hm(d.close), closed: !!d.closed };
    });
    out.openingHours = hoursSummary_(out.days) || out.openingHours || '';
    if (!out.openingHours) delete out.openingHours;
  }
  if (Array.isArray(info.focusGames)) out.focusGames = info.focusGames.map(String).filter(Boolean).slice(0, 60);
  if (Array.isArray(info.targets)) {
    out.targets = info.targets.slice(0, 40).map(function (t) {
      const n = t.target === '' || t.target == null ? '' : Number(t.target);
      return { id: String(t.id || '').slice(0, 20), key: String(t.key || '').slice(0, 20), label: String(t.label || '').slice(0, 200),
        target: n === '' || isNaN(n) ? '' : n, lower: !!t.lower };
    }).filter(function (t) { return t.key || t.label || t.target !== ''; });
  }
  return out;
}

/* "16:00-23:00 every day", "Weekdays 16:00-23:00 / Weekends 12:00-23:00" or one line per day */
function hoursSummary_(days) {
  const open = days.filter(function (d) { return !d.closed && d.open && d.close; });
  if (!open.length) return '';
  const span = function (d) { return d.open + '-' + d.close; };
  const uniq = function (arr) { return arr.filter(function (v, i) { return arr.indexOf(v) === i; }); };
  const all = uniq(open.map(span));
  const closedN = days.filter(function (d) { return d.closed; }).length;
  if (all.length === 1) return all[0] + (closedN ? ' (closed ' + closedN + ' day' + (closedN === 1 ? '' : 's') + ')' : ' every day');
  const isWe = function (d) { const w = new Date(d.date + 'T12:00:00Z').getUTCDay(); return w === 0 || w === 6; };
  const wd = uniq(open.filter(function (d) { return !isWe(d); }).map(span)), we = uniq(open.filter(isWe).map(span));
  if (wd.length <= 1 && we.length <= 1) return [wd.length ? 'Weekdays ' + wd[0] : '', we.length ? 'Weekends ' + we[0] : ''].filter(Boolean).join(' / ');
  return open.map(function (d) { return d.date.slice(5) + ' ' + span(d); }).join(', ');
}

function saveBreakeven_(id, be) {
  const found = findEventRow_(id);
  const text = JSON.stringify(be || {});
  if (text.length > 20000) throw userError_('The break-even simulation is too long to save.', 'invalid');
  found.sheet.getRange(found.row, 12).setNumberFormat('@').setValue(text);
  const ev = rowToEvent_(findEventRow_(id).values);
  if (!isDraft_(ev) && ev.sheetId) {
    try { writeEventDocs_(ev, 'breakeven'); } catch (e) { logError_(e, { where: 'event Break-even tab' }); }
  }
  return getEvent_(id);
}

/* Learnings tab: notes per topic and the actual result of each target (kept in the master sheet) */
function saveLearnings_(id, l) {
  l = l || {};
  const found = findEventRow_(id);
  const out = {};
  ['staffing', 'location', 'setup', 'differently'].forEach(function (k) { if (l[k] != null) out[k] = String(l[k]).slice(0, 5000); });
  out.actuals = {};
  Object.keys(l.actuals || {}).slice(0, 60).forEach(function (k) {
    const v = l.actuals[k];
    if (v !== '' && v != null && !isNaN(Number(v))) out.actuals[String(k).slice(0, 20)] = Number(v);
  });
  found.sheet.getRange(found.row, 17).setNumberFormat('@').setValue(JSON.stringify(out));
  return out;
}

/* writes key/value rows in an event's Settings tab (adds the row if missing) */
function setEventSettings_(ss, map) {
  const sh = ss.getSheetByName('Settings');
  const rows = sh.getRange(1, 1, Math.max(1, sh.getLastRow()), 2).getValues();
  Object.keys(map).forEach(function (k) {
    let at = -1;
    for (let i = 1; i < rows.length; i++) if (String(rows[i][0]).trim() === k) { at = i; break; }
    if (at < 0) {
      // first empty row of column A
      at = rows.length;
      for (let i = 1; i < rows.length; i++) if (!String(rows[i][0]).trim()) { at = i; break; }
      sh.getRange(at + 1, 1).setValue(k).setFontWeight('bold');
      if (at >= rows.length) rows.push([k, '']); else rows[at][0] = k;
    }
    const f = settingFormat_(k), x = map[k];
    if (f && x !== '' && x != null && isFinite(Number(x))) sh.getRange(at + 1, 2).setNumberFormat(f).setValue(Number(x));
    else sh.getRange(at + 1, 2).setNumberFormat('@').setValue(String(x));
  });
}

/* v1.23: the portal's Settings tab writes into the same cells of the event's Settings tab (the sheet stays editable too) */
function saveEventSettings_(id, data, staff) {
  const ev = rowToEvent_(findEventRow_(id).values);
  if (isDraft_(ev) || !ev.sheetId) throw userError_('Launch the event first: its settings live in the event\'s Google Sheet.', 'invalid');
  const map = {};
  const amount = function (key, label, opt) {
    if (!(key in data)) return;
    const v = data[key];
    if ((v === '' || v == null) && opt) { map[label] = ''; return; }
    const n = Number(v);
    if (v === '' || v == null || !isFinite(n) || n < 0) throw userError_(label + ': enter a number, 0 or more.', 'invalid');
    map[label] = Math.round(n * 100) / 100;
  };
  amount('fxRate', 'Exchange Rate (LBP per USD)');
  if ('fxRate' in data && !(Number(data.fxRate) > 0)) throw userError_('Exchange rate: enter the LBP for one dollar.', 'invalid');
  amount('maxDiscountPct', 'Max Discount %');
  if ('maxDiscountPct' in data && Number(data.maxDiscountPct) > 100) throw userError_('Max discount: 0 to 100%.', 'invalid');
  amount('openingCashUsd', 'Opening Cash USD');
  amount('openingCashLbp', 'Opening Cash LBP');
  amount('dailyTargetQty', 'Daily Target Qty', true);
  amount('dailyTargetSales', 'Daily Target Sales (USD)', true);
  amount('commissionThreshold', 'Commission Threshold (USD)');
  [['pin', 'PIN', 'Staff PIN'], ['managerPin', 'Manager PIN', 'Manager PIN']].forEach(function (x) {
    if (!(x[0] in data)) return;
    const v = String(data[x[0]] == null ? '' : data[x[0]]).trim();
    if (!/^\d{4}$/.test(v)) throw userError_(x[2] + ': 4 digits.', 'invalid');
    map[x[1]] = v;
  });
  if ('pin' in data && 'managerPin' in data && map['PIN'] === map['Manager PIN']) throw userError_('The staff PIN and the manager PIN must be different.', 'invalid');
  const ss = openSS_(ev.sheetId);
  if (Array.isArray(staff)) writeStaff_(ss, staff); // checked first: nothing is written if a staff row is wrong
  setEventSettings_(ss, map);
  return getEvent_(id);
}

/* staff rows of the Settings tab (columns E onwards). Existing people are matched by name (their name stays: shifts and payslips use it);
   new people go in the first empty row. Nobody is deleted: switch them off (Active N). */
function writeStaff_(ss, list) {
  const sh = ss.getSheetByName('Settings');
  const K = STAFF_COL - 1;
  const values = sh.getDataRange().getValues();
  const old = /threshold/i.test(String(values[0][K + 3] || '')) && !/at\/over/i.test(String(values[0][K + 3] || ''));
  const at = {};
  let free = [];
  for (let i = 1; i < Math.max(values.length, 2); i++) {
    const name = String((values[i] || [])[K] || '').trim();
    if (name) at[catKey_(name)] = i + 1; else free.push(i + 1);
  }
  const seen = {}, writes = [];
  list.slice(0, 200).forEach(function (p) {
    const name = String(p.name || '').trim().slice(0, 80);
    if (!name) throw userError_('Every staff row needs a name.', 'invalid');
    const key = catKey_(name);
    if (seen[key]) throw userError_(name + ' is listed twice.', 'invalid');
    seen[key] = 1;
    const n = function (v, label) {
      const x = Number(v);
      if (v === '' || v == null || !isFinite(x) || x < 0) throw userError_(name + ': ' + label + ' must be a number, 0 or more.', 'invalid');
      return Math.round(x * 100) / 100;
    };
    writes.push({ key: key, name: name, rate: n(p.hourlyRate, 'hourly rate'), under: n(p.commissionUnder, 'commission'), over: n(p.commissionOver, 'commission'), active: p.active === false ? 'N' : 'Y' });
  });
  let next = values.length + 1;
  writes.forEach(function (w) {
    let row = at[w.key];
    if (!row) { row = free.length ? free.shift() : next++; sh.getRange(row, STAFF_COL).setValue(w.name); }
    if (old) {
      sh.getRange(row, STAFF_COL + 1, 1, 2).setValues([[w.rate, w.under]]);
      sh.getRange(row, STAFF_COL + 4, 1, 2).setValues([[w.over, w.active]]);
    } else sh.getRange(row, STAFF_COL + 1, 1, 4).setValues([[w.rate, w.under, w.over, w.active]]);
  });
}

function sheetName_(ev) {
  return ev.startDate.replace(/-/g, '') + ' - ' + ev.name;
}

/* Launch: creates the event's Google Sheet. Until then the event is a draft. */
function launchEvent_(id) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const found = findEventRow_(id);
    const ev = rowToEvent_(found.values);
    if (!isDraft_(ev)) return getEvent_(id);
    const catalogue = loadCatalogue_();
    const folder = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('FOLDER_ID'));
    const ss = createSS_(sheetName_(ev));
    DriveApp.getFileById(ss.getId()).moveTo(folder);
    ev.openingHours = (ev.info && ev.info.openingHours) || '';
    buildEventSheet_(ss, ev, catalogue);
    if (ev.copyFrom) {
      const cs = copySource_(ev.copyFrom);
      try { copyFromEvent_(cs.id, ss, cs.parts); } catch (e) { logError_(e, { where: 'copy from event at launch' }); }
    }
    found.sheet.getRange(found.row, 7, 1, 3).setValues([['Open', ss.getUrl(), ss.getId()]]);
    ev.sheetId = ss.getId();
    try { writeEventDocs_(ev); } catch (e) { console.error(e); }
    return getEvent_(id);
  } finally {
    lock.releaseLock();
  }
}

/* products with their opening and demo quantities, external products and the staff list of an earlier event */
function copyFromEvent_(srcId, ss, parts) {
  const src = rowToEvent_(findEventRow_(srcId).values);
  if (!src.sheetId) return;
  const has = function (k) { return parts ? parts.indexOf(k) >= 0 : k !== 'settings'; };
  const from = openSS_(src.sheetId);
  const all = from.getSheetByName('Listing').getDataRange().getValues();
  const sh1 = String(all[0][LIST_UNITS_COL - 1]) === 'Product' ? -1 : 0; // source not moved yet (older layout)
  const lst = all.slice(1), P = LIST_NAME_COL - 1 + sh1;
  // products: the list, its opening quantities (only with the list), its demo units (a product with demo units comes along for them)
  const prods = lst.filter(function (r) { return String(r[P] || '').trim() && (has('products') || (has('demo') && Number(r[P + 2]) > 0)); })
    .map(function (r) { return [r[P], has('products') && has('qty') ? r[P + 1] : '', has('demo') ? r[P + 2] : '']; });
  const K = CONS_COL - 1 + sh1;
  const ext = has('consignment') ? lst.filter(function (r) { return String(r[K] || '').trim(); }).map(function (r) {
    const x = r.slice(K, K + 10);
    if (!has('qty')) x[4] = '';
    if (!has('demo')) x[5] = '';
    return x;
  }) : [];
  const to = ss.getSheetByName('Listing');
  if (prods.length) to.getRange(2, LIST_NAME_COL, prods.length, 3).setValues(prods);
  const M = MAT_COL - 1 + sh1;
  const mats = has('materials') ? lst.filter(function (r) { return String(r[M] || '').trim(); }).map(function (r) { return r.slice(M, M + 3); }) : [];
  if (mats.length) to.getRange(2, MAT_COL, mats.length, 3).setValues(mats);
  if (ext.length) {
    to.getRange(2, CONS_COL + 1, ext.length, 1).setNumberFormat('@');
    to.getRange(2, CONS_COL, ext.length, 10).setValues(ext);
  }
  if (has('settings')) {
    const s0 = readEventSettings_(src.sheetId), map = {};
    ['Exchange Rate (LBP per USD)', 'Opening Cash USD', 'Opening Cash LBP', 'Max Discount %', 'Commission Threshold (USD)',
      'Daily Target Qty', 'Daily Target Sales (USD)', 'Manager PIN'].forEach(function (k) { if (s0[k] !== undefined && s0[k] !== '') map[k] = s0[k]; });
    setEventSettings_(ss, map);
    formatSettingValues_(ss.getSheetByName('Settings'));
  }
  const staff = has('staff') ? readStaff_(from).filter(function (p) { return p.active; }) : [];
  if (staff.length) {
    ss.getSheetByName('Settings').getRange(2, STAFF_COL, staff.length, 5).setValues(staff.map(function (p) {
      return [p.name, p.hourlyRate, p.commissionUnder, p.commissionOver, p.active ? 'Y' : 'N'];
    }));
  }
}

function buildEventSheet_(ss, ev, catalogue) {
  ss.setSpreadsheetLocale('en_US'); // formulas below use commas
  ss.setSpreadsheetTimeZone('Asia/Beirut');
  EVENT_TABS.forEach(function (tab, i) {
    const sh = i === 0 ? ss.getSheets()[0].setName(tab[0]) : ss.insertSheet(tab[0]);
    writeHeader_(sh, tab[1]);
  });
  const pin = String(Math.floor(1000 + Math.random() * 9000));
  const settings = [
    ['Event ID', ev.id, 'Do not change'],
    ['Event Name', ev.name, ''],
    ['Type', ev.type, 'Sales or Awareness'],
    ['Venue', ev.venue, ''],
    ['Start Date', ev.startDate, 'YYYY-MM-DD'],
    ['End Date', ev.endDate, 'YYYY-MM-DD'],
    ['Opening Hours', ev.openingHours || '', 'e.g. Weekdays 4pm-11pm, weekends 1pm-11pm. Staff access ends 12h after the last closing time'],
    ['Exchange Rate (LBP per USD)', Number(masterSetting_('DEFAULT_FX_RATE')) || 89500, ''],
    ['Opening Cash USD', Number(masterSetting_('DEFAULT_OPENING_CASH_USD')) || 0, 'Cash in the drawer at the start'],
    ['Opening Cash LBP', Number(masterSetting_('DEFAULT_OPENING_CASH_LBP')) || 0, 'Cash in the drawer at the start'],
    ['Max Discount %', Number(masterSetting_('DEFAULT_MAX_DISCOUNT_PCT')) || 0, 'Highest discount a cashier can enter'],
    ['COGS %', Number(masterSetting_('COGS_PCT')) || 0, 'Cost of goods as % of selling price, locked for this event'],
    ['PIN', pin, '4 digits, shared with the event staff'],
    ['Manager PIN', String(masterSetting_('MANAGER_PIN') || ''), 'For returns above $' + (Number(masterSetting_('RETURN_APPROVAL_USD')) || 0) + ' and discounts above the max'],
    ['Commission Threshold (USD)', Number(masterSetting_('COMMISSION_THRESHOLD')) || 0, 'Items paid at or above this price earn the higher commission'],
    ['Daily Target Qty', '', 'Optional'],
    ['Daily Target Sales (USD)', '', 'Optional']
  ];
  const sh = ss.getSheetByName('Settings');
  sh.getRange(2, 1, settings.length, 3).setNumberFormat('@').setValues(settings.map(function (r) {
    return [r[0], String(r[1]), r[2]];
  }));
  formatSettingValues_(sh);
  sh.getRange(2, 1, settings.length, 1).setFontWeight('bold');
  sh.setColumnWidth(1, 210);
  sh.setColumnWidth(3, 300);
  ss.getSheetByName('P&L').getRange(2, 1).setValue('Filled automatically when a business day is closed.');
  buildInventoryTabs_(ss, catalogue || []);
}

/* ------------------------------------------------------------------ catalogue + inventory tabs */

function normKey_(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLowerCase();
}

function upper_(s) { return (String(s).match(/[A-Z]/g) || []).length; }

function parseMoney_(v) {
  if (typeof v === 'number') return v;
  const n = parseFloat(String(v || '').replace(/[^0-9.\-]/g, ''));
  return isNaN(n) ? 0 : n;
}

/* Reads the SHN Catalogue, drops excluded product lines, tidies category spelling. */
function loadCatalogue_() {
  let sheet;
  try {
    sheet = openSS_(String(masterSetting_('CATALOG_SHEET_ID')).trim()).getSheets()[0];
  } catch (e) {
    throw userError_('Could not open the SHN Catalogue. Check CATALOG_SHEET_ID in the master sheet and that this account can view it.', 'catalog');
  }
  const values = sheet.getDataRange().getValues();
  const head = values[0].map(normKey_);
  const ix = {};
  Object.keys(CATALOG_COLS).forEach(function (k) { ix[k] = head.indexOf(normKey_(CATALOG_COLS[k])); });
  if (ix.name < 0 || ix.ref < 0 || ix.price < 0) {
    throw userError_('The SHN Catalogue is missing a column (Ref Code, Product Description or SHN Price (Leb) TTC USD).', 'catalog');
  }
  const excluded = {};
  String(masterSetting_('EVENT_EXCLUDED_PRODUCT_LINES') || '').split(',').forEach(function (x) {
    const k = normKey_(x);
    if (k) excluded[k === '(blank)' ? '' : k] = true;
  });
  // most common spelling of each product line wins ("Board games" -> "Board Games")
  const spell = {};
  values.slice(1).forEach(function (r) {
    const raw = ix.line >= 0 ? String(r[ix.line] || '').trim() : '';
    const k = normKey_(raw);
    spell[k] = spell[k] || {};
    spell[k][raw] = (spell[k][raw] || 0) + 1;
  });
  const canon = {};
  Object.keys(spell).forEach(function (k) {
    canon[k] = Object.keys(spell[k]).sort(function (a, b) {
      return (spell[k][b] - spell[k][a]) || (upper_(b) - upper_(a)); // tie: more capitals wins
    })[0];
  });
  const seen = {};
  const out = [];
  values.slice(1).forEach(function (r) {
    const name = String(r[ix.name] || '').replace(/\s+/g, ' ').trim();
    if (!name) return;
    const lineKey = ix.line >= 0 ? normKey_(r[ix.line]) : '';
    if (excluded[lineKey] === true) return;
    if (seen[normKey_(name)]) return;
    seen[normKey_(name)] = true;
    out.push([
      name,
      String(r[ix.ref] || '').trim(),
      parseMoney_(r[ix.price]),
      canon[lineKey] || '',
      ix.family >= 0 ? String(r[ix.family] || '').trim() : '',
      ix.units >= 0 && Number(r[ix.units]) > 0 ? Number(r[ix.units]) : ''
    ]);
  });
  out.sort(function (a, b) { return a[0].toLowerCase() < b[0].toLowerCase() ? -1 : 1; });
  return out;
}

let SETUP_CAT_ = null;
function setupCatalogue_() { return SETUP_CAT_ || (SETUP_CAT_ = loadCatalogue_()); }

/* v1.26: a filter on the long tables (Settings catalogue, Sales, Counts, Cash, Shifts, Listing products). One per tab;
   one already there is left as it is. Others should use Data > Filter views (theirs only). */
const FILTER_TABS = [['Settings', CATALOG_COL, 6], ['Sales', 1, 0], ['Counts', 1, 0], ['Cash', 1, 0], ['Shifts', 1, 0], ['Listing', 1, LIVE_COL + 2]];
function addFilters_(ss) {
  FILTER_TABS.forEach(function (f) {
    const sh = ss.getSheetByName(f[0]);
    if (!sh || sh.getFilter()) return;
    const w = f[2] || tableWidth_(sh, 1);
    if (!w) return;
    const target = f[2] ? sh : rawOf_(sh); // a block (catalogue, products) by its app columns; a whole table as it is
    try { target.getRange(1, f[1], Math.max(sh.getMaxRows(), 2), w).createFilter(); } catch (e) { Logger.log('Filter ' + f[0] + ': ' + e); }
  });
}

/* the automatic columns A-E of the Listing tab (row 1 formulas) */
function listingFormulas_(lst, catRange) {
  const NM = colLetter_(LIST_NAME_COL);
  const look = function (header, col) {
    return '={"' + header + '";ARRAYFORMULA(IF(' + NM + '2:' + NM + '="","",IFERROR(VLOOKUP(' + NM + '2:' + NM + ',' + catRange + ',' + col + ',FALSE),"")))}';
  };
  lst.getRange(1, 1).setFormula(look('Ref Code', 2));
  lst.getRange(1, 2).setFormula(look('Category', 4));
  lst.getRange(1, 3).setFormula(look('Game Family', 5));
  lst.getRange(1, 4).setFormula(look('Price (USD)', 3));
  lst.getRange(1, LIST_UNITS_COL).setFormula(look('Units/Box', 6));
  lst.getRange(2, 4, MAX_ROWS, 1).setNumberFormat('$#,##0.00');
  lst.getRange(2, LIST_UNITS_COL, MAX_ROWS, 1).setNumberFormat('#,##0');
}

/* v1.26, at setup: an event made before gets the Units/Box column in Listing (E, before Product) and in its catalogue (Settings P).
   Inserting the column moves everything after it; Google Sheets moves the formulas, dropdowns and protections with it. */
function addUnitsColumn_(ss, catalogue) {
  const lst = rawOf_(ss.getSheetByName('Listing')), set = rawOf_(ss.getSheetByName('Settings')); // moving columns: the sheet as it is
  if (!lst || !set) return false;
  if (String(set.getRange(1, CATALOG_COL).getValue()).indexOf('Catalogue') !== 0) return false; // pre-v1.8 layout: left alone
  const head5 = String(lst.getRange(1, LIST_UNITS_COL).getValue());
  if (head5 !== 'Product') { // already moved (E is Units/Box): refresh the units, and the dropdowns (v1.27 repair)
    fillCatalogueUnits_(set, catalogue);
    fixListingDropdowns_(lst, set);
    return false;
  }
  fillCatalogueUnits_(set, catalogue);
  lst.insertColumnBefore(LIST_UNITS_COL);
  fixListingDropdowns_(lst, set); // the new column copies the Product dropdown next to it: removed
  const C = colLetter_(CATALOG_COL), C2 = colLetter_(CATALOG_COL + 5);
  listingFormulas_(lst, 'Settings!' + C + '2:' + C2);
  lst.getRange(1, LIST_UNITS_COL).setBackground('#a4c2f4');
  lst.getRange(2, LIST_UNITS_COL, MAX_ROWS, 1).setBackground('#c9daf8').setFontColor('#6b6b6b').setFontStyle('italic');
  lst.setColumnWidth(LIST_UNITS_COL, 90);
  return true;
}
/* v1.32: Listing I-K, filled by formulas for every game: total stock moves (refills +, returns −), total sold (net of returns,
   voided sales left out) and live stock (opening + moves − sold). lst is the sheet as it is; columns found by header. */
function liveFormulas_(lst) {
  const L = function (h, def) { return colLetter_(rawColOf_(lst, h) || def); };
  const N = L('Product', LIST_NAME_COL), O = L('Opening Qty', LIST_NAME_COL + 1);
  const mc = rawColOf_(lst, 'Stock Moves (auto)') || LIVE_COL;
  let sal = null;
  try { sal = rawOf_(lst.getParent().getSheetByName('Sales')); } catch (e) { /* */ }
  const SL = function (h, def) { return colLetter_((sal && rawColOf_(sal, h)) || def); };
  const SP = SL('Product', 7), SV = SL('Void', 21), SQ = SL('Qty', 9);
  const M = colLetter_(mc), S = colLetter_(mc + 1);
  lst.getRange(1, mc).setFormula('={"Stock Moves (auto)";ARRAYFORMULA(IF(' + N + '2:' + N + '="","",SUMIF(\'Stock Moves\'!C2:C,' + N + '2:' + N + ',\'Stock Moves\'!D2:D)))}');
  lst.getRange(1, mc + 1).setFormula('={"Sold (auto)";ARRAYFORMULA(IF(' + N + '2:' + N + '="","",SUMIF(Sales!' + SP + '2:' + SP + '&"|"&Sales!' + SV + '2:' + SV + ',' + N + '2:' + N + '&"|",Sales!' + SQ + '2:' + SQ + ')))}');
  lst.getRange(1, mc + 2).setFormula('={"Live Stock (auto)";ARRAYFORMULA(IF(' + N + '2:' + N + '="","",' + O + '2:' + O + '+' + M + '2:' + M + '-' + S + '2:' + S + '))}');
  lst.getRange(2, mc, MAX_ROWS, 3).setDataValidation(null).setNumberFormat('#,##0').setFontColor('#6b6b6b').setFontStyle('italic');
  lst.getRange(1, mc, 1, 3).setBackground('#a4c2f4').setFontWeight('bold');
  lst.getRange(2, mc, MAX_ROWS, 3).setBackground('#c9daf8');
  lst.setColumnWidth(mc, 130); lst.setColumnWidth(mc + 1, 100); lst.setColumnWidth(mc + 2, 120);
}
/* v1.32, at setup: an event made before gets the three columns after Demo Qty (everything after them moves 3 to the right) */
function addLiveColumns_(ss) {
  const lst = rawOf_(ss.getSheetByName('Listing'));
  if (!lst) return false;
  if (rawColOf_(lst, 'Live Stock (auto)')) { liveFormulas_(lst); return false; }
  const d = rawColOf_(lst, 'Demo Qty');
  if (!d) return false;
  lst.insertColumnsAfter(d, 3);
  liveFormulas_(lst);
  return true;
}

/* Units/Box (automatic) has no dropdown; Product has the catalogue dropdown */
function rawColOf_(sh, header, row) {
  const w = sh.getLastColumn();
  if (!w) return 0;
  const h = sh.getRange(row || 1, 1, 1, w).getValues()[0].map(function (x) { return normKey_(headText_(x)); });
  return h.indexOf(normKey_(header)) + 1;
}
function fixListingDropdowns_(lst, set) {
  const uc = rawColOf_(lst, 'Units/Box') || LIST_UNITS_COL, pc = rawColOf_(lst, 'Product') || LIST_NAME_COL;
  lst.getRange(2, uc, MAX_ROWS, 1).setDataValidation(null);
  const C = colLetter_(rawColOf_(set, 'Catalogue: Product') || CATALOG_COL);
  lst.getRange(2, pc, MAX_ROWS, 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInRange(set.getRange(C + '2:' + C), true).setAllowInvalid(false).build());
}
function fillCatalogueUnits_(set, catalogue) {
  set.getRange(1, CATALOG_COL + 5).setValue('Units/Box').setFontWeight('bold').setBackground('#d9ead3');
  const last = set.getLastRow();
  if (last < 2) return;
  const byRef = {};
  (catalogue || []).forEach(function (r) { byRef[String(r[1])] = r[5]; });
  const refs = set.getRange(2, CATALOG_COL + 1, last - 1, 1).getValues();
  set.getRange(2, CATALOG_COL + 5, refs.length, 1).setValues(refs.map(function (r) { const u = byRef[String(r[0]).trim()]; return [u == null ? '' : u]; }));
}

function colLetter_(n) {
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function buildInventoryTabs_(ss, catalogue) {
  const red = '#f8d7d4';
  const strict = function (range) {
    return SpreadsheetApp.newDataValidation().requireValueInRange(range, true).setAllowInvalid(false).build();
  };
  const list = function (values) {
    return SpreadsheetApp.newDataValidation().requireValueInList(values, true).setAllowInvalid(false).build();
  };
  const C = colLetter_(CATALOG_COL), C2 = colLetter_(CATALOG_COL + 5); // K..P
  const catRange = 'Settings!' + C + '2:' + C2;

  // Settings: staff block + this event's catalogue (prices locked for the event)
  const set = ss.getSheetByName('Settings');
  if (catalogue.length) {
    set.getRange(2, CATALOG_COL + 1, catalogue.length, 1).setNumberFormat('@');
    set.getRange(2, CATALOG_COL, catalogue.length, 6).setValues(catalogue.map(function (r) { return r.slice(0, 6).concat(['', '', '', '', '', '']).slice(0, 6); }));
    set.getRange(2, CATALOG_COL + 2, catalogue.length, 1).setNumberFormat('$#,##0.00');
  }
  set.setColumnWidth(CATALOG_COL, 320);
  set.setColumnWidth(STAFF_COL, 160);
  set.getRange(2, STAFF_COL + 4, MAX_ROWS, 1).setDataValidation(list(['Y', 'N']));
  set.getRange(2, STAFF_COL + 1, MAX_ROWS, 1).setNumberFormat('$#,##0.00');

  // Listing: Ref Code, Category, Game Family, Price, Units/Box looked up from the product name
  const lst = ss.getSheetByName('Listing');
  listingFormulas_(lst, catRange);
  lst.getRange(2, LIST_NAME_COL, MAX_ROWS, 1).setDataValidation(strict(set.getRange(C + '2:' + C)));
  lst.setColumnWidth(LIST_NAME_COL, 320);
  // consignment block (I-R): typed by hand
  lst.getRange(2, CONS_COL + 3, MAX_ROWS, 1).setNumberFormat('$#,##0.00');
  lst.getRange(2, CONS_COL + 7, MAX_ROWS, 1).setDataValidation(list(['Fixed', '%']));
  lst.setColumnWidth(CONS_COL, 260);
  // hidden helper: every product name of this event, for the Stock Moves dropdown
  lst.setColumnWidth(MAT_COL, 240); lst.setColumnWidth(MAT_COL + 2, 200);
  const CL = colLetter_(CONS_COL), CL2 = colLetter_(CONS_COL + 1);
  const NM = colLetter_(LIST_NAME_COL);
  lst.getRange(1, ALL_NAMES_COL).setFormula('={"All Products (auto)";IFERROR(FILTER({' + NM + '2:' + NM + ';' + CL + '2:' + CL + '},{' + NM + '2:' + NM + ';' + CL + '2:' + CL + '}<>""),"")}');
  lst.hideColumns(ALL_NAMES_COL);
  liveFormulas_(rawOf_(lst));

  // Stock Moves: dropdown of this event's products (listing + consignment)
  const moves = ss.getSheetByName('Stock Moves');
  moves.getRange(1, 2).setFormula('={"Ref Code";ARRAYFORMULA(IF(C2:C="","",IFERROR(VLOOKUP(C2:C,{Listing!' + NM + '2:' + NM + ',Listing!A2:A},2,FALSE),IFERROR(VLOOKUP(C2:C,{Listing!' + CL + '2:' + CL + ',Listing!' + CL2 + '2:' + CL2 + '},2,FALSE),""))))}');
  moves.getRange(2, 1, MAX_ROWS, 1).setNumberFormat('yyyy-mm-dd');
  const NL = colLetter_(ALL_NAMES_COL);
  moves.getRange(2, 3, MAX_ROWS, 1).setDataValidation(strict(lst.getRange(NL + '2:' + NL)));
  moves.setColumnWidth(3, 320);

  // colour the column groups, then mark the automatic columns
  BLOCK_COLORS.forEach(function (b) {
    const sh = ss.getSheetByName(b[0]);
    const n = b[2] - b[1] + 1;
    sh.getRange(1, b[1], 1, n).setBackground(b[3]);
    sh.getRange(2, b[1], MAX_ROWS, n).setBackground(b[4]);
  });
  AUTO_COLS.forEach(function (a) {
    ss.getSheetByName(a[0]).getRange(2, a[1], MAX_ROWS, a[2] - a[1] + 1).setFontColor('#6b6b6b').setFontStyle('italic');
  });

  protectEvent_(ss); // headers locked, app-written rows warned

  // safety net: a name that no longer matches (catalogue edited) turns red
  lst.setConditionalFormatRules([SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=AND($' + NM + '2<>"",$A2="")').setBackground(red).setRanges([lst.getRange(2, LIST_NAME_COL, MAX_ROWS, 1)]).build()]);
  moves.setConditionalFormatRules([SpreadsheetApp.newConditionalFormatRule()
    .whenFormulaSatisfied('=AND($C2<>"",$B2="")').setBackground(red).setRanges([moves.getRange(2, 3, MAX_ROWS, 1)]).build()]);
  addFilters_(ss);
}

/* Live stock for the Inventory tab (and the POS later). */
function getInventory_(id, asOf) {
  const ev = rowToEvent_(findEventRow_(id).values);
  if (isDraft_(ev)) throw userError_('Launch the event first: its Google Sheet is created at launch.', 'draft');
  const ss = openSS_(ev.sheetId);
  ['Listing', 'Stock Moves', 'Sales'].forEach(function (t) {
    if (!ss.getSheetByName(t)) throw userError_('This event was created with an older version of the app. Create a new event.', 'old_event');
  });
  const warnings = [];
  const items = {};
  const byName = {};
  const order = [];
  function add(item, where) {
    if (items[item.ref]) {
      warnings.push(where + ': "' + item.name + '" is listed more than once. Quantities were added together.');
      items[item.ref].opening += item.opening;
      items[item.ref].demo += item.demo;
      return;
    }
    items[item.ref] = item;
    byName[normKey_(item.name)] = item.ref;
    order.push(item.ref);
  }
  function qty(v) { const n = Number(v); return isNaN(n) ? 0 : n; }

  const lstSheet = ss.getSheetByName('Listing');
  const prod = lstSheet.getDataRange().getValues();
  const sh1 = String(prod[0][LIST_UNITS_COL - 1]) === 'Product' ? -1 : 0; // an event not moved yet (before setup): one column left
  const P = LIST_NAME_COL - 1 + sh1, MC = MAT_COL + sh1, KC = CONS_COL + sh1;
  for (let i = 1; i < prod.length; i++) {
    const r = prod[i];
    const name = String(r[P] || '').trim();
    if (!name) continue;
    const ref = String(r[0] || '').trim();
    if (!ref) { warnings.push('Listing row ' + (i + 1) + ': "' + name + '" is not in the event catalogue, so it is ignored.'); continue; }
    add({ ref: ref, name: name, category: String(r[1] || ''), family: String(r[2] || ''), price: parseMoney_(r[3]),
      opening: qty(r[P + 1]), demo: qty(r[P + 2]), units: sh1 ? '' : (Number(r[LIST_UNITS_COL - 1]) || ''), moves: 0, sold: 0, consignment: false }, 'Listing');
  }

  // tools & materials (not sold, not on the staff link)
  const materials = [];
  for (let i = 1; i < prod.length; i++) {
    const d = String(prod[i][MC - 1] || '').trim();
    if (d) materials.push({ description: d, qty: qty(prod[i][MC]), notes: String(prod[i][MC + 1] || '') });
  }

  // consignment block: Listing N-W
  const K = KC - 1;
  const usedC = {};
  prod.slice(1).forEach(function (r) { const m = String(r[K + 1] || '').match(/^C(\d+)$/); if (m) usedC[Number(m[1])] = true; });
  let nextC = 1;
  for (let i = 1; i < prod.length; i++) {
    const r = prod[i];
    const name = String(r[K] || '').trim();
    if (!name) continue;
    let ref = String(r[K + 1] || '').trim();
    if (!ref) {
      while (usedC[nextC]) nextC++;
      usedC[nextC] = true;
      ref = 'C' + ('00' + nextC).slice(-3);
      lstSheet.getRange(i + 1, KC + 1).setValue(ref);
    }
    const price = parseMoney_(r[K + 3]);
    if (!price) warnings.push('External products row ' + (i + 1) + ': "' + name + '" has no price.');
    add({ ref: ref, name: name, category: String(r[K + 2] || '') || 'External', family: '', price: price,
      opening: qty(r[K + 4]), demo: qty(r[K + 5]), moves: 0, sold: 0, consignment: true,
      partner: String(r[K + 6] || ''), payType: String(r[K + 7] || ''), payValue: qty(r[K + 8]), picture: String(r[K + 9] || '') }, 'External products');
  }

  const moves = ss.getSheetByName('Stock Moves').getDataRange().getValues();
  for (let i = 1; i < moves.length; i++) {
    const r = moves[i];
    const name = String(r[2] || '').trim();
    const q = qty(r[3]);
    if (!name && !q) continue;
    const ref = String(r[1] || '').trim() || byName[normKey_(name)];
    if (!ref || !items[ref]) { warnings.push('Stock Moves row ' + (i + 1) + ': "' + name + '" is not a product of this event, so it is ignored.'); continue; }
    items[ref].moves += q;
  }

  const sales = ss.getSheetByName('Sales').getDataRange().getValues();
  for (let i = 1; i < sales.length; i++) {
    const r = sales[i];
    if (String(r[20] || '').trim()) continue; // voided
    if (asOf && saleStamp_(r) > asOf) continue;
    const ref = String(r[5] || '').trim();
    if (items[ref]) items[ref].sold += qty(r[8]);
  }

  const list = order.map(function (ref) {
    const it = items[ref];
    it.live = it.opening + it.moves - it.sold;
    if (it.live < 0) warnings.push('"' + it.name + '" shows ' + it.live + ' in stock. Check the opening quantity and stock moves.');
    return it;
  });
  return { items: list, warnings: warnings, materials: materials };
}

/* Staff list. Events created before v1.8 have a per-person Threshold column (read, still honoured). */
function readStaff_(ss) {
  const sh = ss.getSheetByName('Settings');
  const K = STAFF_COL - 1;
  const values = sh.getDataRange().getValues();
  const old = /threshold/i.test(String(values[0][K + 3] || '')) && !/at\/over/i.test(String(values[0][K + 3] || ''));
  return values.slice(1).filter(function (r) { return String(r[K] || '').trim(); }).map(function (r) {
    return {
      name: String(r[K]).trim(),
      hourlyRate: parseMoney_(r[K + 1]),
      commissionUnder: parseMoney_(r[K + 2]),
      threshold: old ? parseMoney_(r[K + 3]) : null,
      commissionOver: parseMoney_(old ? r[K + 4] : r[K + 3]),
      active: String((old ? r[K + 5] : r[K + 4]) || 'Y').trim().toUpperCase() !== 'N'
    };
  });
}

/* the commission threshold of an event: its Settings row, else (older events) each person's own, else the master default */
function commissionThreshold_(settings, person) {
  const v = settings['Commission Threshold (USD)'];
  if (v !== '' && v != null && !isNaN(Number(v))) return Number(v);
  if (person && person.threshold != null) return person.threshold;
  return Number(masterSetting_('COMMISSION_THRESHOLD')) || 0;
}

function managerPin_(settings) {
  const v = String(settings['Manager PIN'] == null ? '' : settings['Manager PIN']).trim();
  return v || String(masterSetting_('MANAGER_PIN') || '').trim();
}

function sha256Hex_(text) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}

/* Staff access ends 12 hours after the closing time of the last event day
   (no closing time in Opening Hours: 12 hours after midnight, i.e. noon the next day). */
function closingHour_(text) {
  const re = /(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm)?\s*(?:-|–|—|to)\s*(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm)?/gi;
  let m, best = null;
  while ((m = re.exec(String(text || ''))) !== null) {
    let sh = Number(m[1]), eh = Number(m[4]);
    const em = Number(m[5] || 0), sap = (m[3] || '').toLowerCase(), eap = (m[6] || sap).toLowerCase();
    if (eap === 'pm' && eh < 12) eh += 12;
    if (eap === 'am' && eh === 12) eh = 0;
    if (sap === 'pm' && sh < 12) sh += 12;
    let end = eh + em / 60;
    if (end <= sh || end < 6) end += 24; // closes after midnight
    if (end > 48) continue;
    if (best === null || end > best) best = end;
  }
  return best;
}

function accessEnds_(ev, settings) {
  let close = null;
  const days = ev.info && Array.isArray(ev.info.days) ? ev.info.days.filter(function (d) { return !d.closed && d.close; }) : [];
  const last = days.filter(function (d) { return d.date === ev.endDate; })[0];
  if (last) {
    const c = Number(last.close.slice(0, 2)) + Number(last.close.slice(3)) / 60, o = last.open ? Number(last.open.slice(0, 2)) + Number(last.open.slice(3)) / 60 : 0;
    close = c <= o || c < 6 ? c + 24 : c;
  }
  if (close === null) close = closingHour_(settings['Opening Hours']);
  const midnight = Utilities.parseDate(ev.endDate + ' 00:00', tz_(), 'yyyy-MM-dd HH:mm').getTime();
  return midnight + ((close === null ? 24 : close) + 12) * 3600000;
}

function readEventSettings_(sheetId) {
  const rows = openSS_(sheetId).getSheetByName('Settings').getDataRange().getValues();
  const out = {};
  rows.slice(1).forEach(function (r) { if (String(r[0]).trim()) out[String(r[0]).trim()] = r[1]; });
  return out;
}

function getEvent_(id) {
  const found = findEventRow_(id);
  const ev = rowToEvent_(found.values);
  if (isDraft_(ev)) { ev.staff = []; ev.settings = null; ev.defaults = draftDefaults_(); return ev; }
  const ss = openSS_(ev.sheetId);
  const s = readEventSettings_(ev.sheetId);
  ev.staff = readStaff_(ss);
  ev.settings = {
    openingHours: String(s['Opening Hours'] || ''),
    fxRate: Number(s['Exchange Rate (LBP per USD)']) || 0,
    openingCashUsd: Number(s['Opening Cash USD']) || 0,
    openingCashLbp: Number(s['Opening Cash LBP']) || 0,
    maxDiscountPct: Number(s['Max Discount %']) || 0,
    cogsPct: Number(s['COGS %']) || 0,
    pin: String(s['PIN'] || ''),
    dailyTargetQty: s['Daily Target Qty'] === '' ? null : Number(s['Daily Target Qty']),
    dailyTargetSales: s['Daily Target Sales (USD)'] === '' ? null : Number(s['Daily Target Sales (USD)']),
    managerPin: managerPin_(s),
    commissionThreshold: commissionThreshold_(s, null),
    accessEnds: accessEnds_(ev, s)
  };
  if (s['Opening Hours'] && !(ev.info && ev.info.openingHours)) { ev.info = ev.info || {}; ev.info.openingHours = String(s['Opening Hours']); }
  ev.defaults = draftDefaults_();
  return ev;
}

/* starting values for a new break-even simulation */
function draftDefaults_() {
  return {
    cogsPct: Number(masterSetting_('COGS_PCT')) || 0,
    staffRate: Number(masterSetting_('DEFAULT_STAFF_RATE')) || 0,
    threshold: Number(masterSetting_('COMMISSION_THRESHOLD')) || 0
  };
}

function setEventStatus_(id, status) {
  if (status !== 'Open' && status !== 'Closed') throw userError_('Status must be Open or Closed.', 'invalid');
  const found = findEventRow_(id);
  if (isDraft_(rowToEvent_(found.values))) throw userError_('Launch the event first.', 'invalid');
  found.sheet.getRange(found.row, 7).setValue(status);
  found.values[6] = status;
  return rowToEvent_(found.values);
}

/* ------------------------------------------------------------------ POS */

function eventPublic_(id) {
  const ev = rowToEvent_(findEventRow_(id).values);
  return { id: ev.id, name: ev.name, venue: ev.venue, status: ev.status, startDate: ev.startDate, endDate: ev.endDate, type: ev.type };
}

/* staff can't use a draft, a closed event, or an event whose access window is over */
function checkStaffWindow_(ev, settings) {
  if (isDraft_(ev)) throw userError_('This event is not launched yet. Ask your manager.', 'draft');
  if (ev.status === 'Closed') throw userError_('This event is closed.', 'closed');
  const ends = accessEnds_(ev, settings || readEventSettings_(ev.sheetId));
  if (Date.now() > ends) throw userError_('Access to this event ended on ' + Utilities.formatDate(new Date(ends), tz_(), 'EEE d MMM, HH:mm') + '.', 'ended');
  return ends;
}

function staffLogin_(req) {
  const id = String(req.eventId || '');
  const ev = rowToEvent_(findEventRow_(id).values);
  const settings = isDraft_(ev) ? {} : readEventSettings_(ev.sheetId);
  const ends = checkStaffWindow_(ev, settings);
  const cache = CacheService.getScriptCache();
  const key = 'pinfail_' + id;
  const fails = Number(cache.get(key) || 0);
  if (fails >= 10) throw userError_('Too many wrong PINs. Wait 10 minutes and try again.', 'locked');
  const pin = String(settings['PIN'] || '').trim();
  if (!pin || String(req.pin || '').trim() !== pin) {
    cache.put(key, String(fails + 1), 600);
    Utilities.sleep(600);
    throw userError_('Wrong PIN.', 'bad_pin');
  }
  const exp = Math.min(Date.now() + STAFF_TOKEN_HOURS * 3600 * 1000, ends);
  return { token: signToken_('staff:' + id, exp), expires: exp, event: eventPublic_(id) };
}

/* Product names, prices and pictures, shown while staff type the PIN (no stock, no sales). */
function posCatalog_(id) {
  const ev = eventPublic_(id);
  checkStaffWindow_(rowToEvent_(findEventRow_(id).values));
  let pics = {};
  try { pics = pictures_(); } catch (e) { pics = {}; }
  const products = getInventory_(id).items.map(function (it) {
    return { ref: it.ref, name: it.name, category: it.category, price: it.price, picture: it.picture || pics[it.ref] || '', barcodes: barcodesOf_(it.ref) };
  }).sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; });
  return { event: ev, products: products };
}

function openEventForWrite_(id) {
  const ev = rowToEvent_(findEventRow_(id).values);
  if (isDraft_(ev)) throw userError_('This event is not launched yet.', 'draft');
  if (ev.status === 'Closed') throw userError_('This event is closed. Reopen it to record sales.', 'closed');
  return ev;
}

function tz_() { return 'Asia/Beirut'; }

function when_(clientTime) {
  const now = new Date();
  const t = clientTime ? new Date(clientTime) : null;
  // sales recorded offline keep the time they happened (up to 7 days back)
  if (t && !isNaN(t) && t <= new Date(now.getTime() + 5 * 60000) && t >= new Date(now.getTime() - 7 * 86400000)) return t;
  return now;
}

function round2_(n) { return Math.round(n * 100) / 100; }

/* Sales column M: "Cash", "Online - Whish", "Online - Card", "Cash + Whish", "Cash + Card" (plain "Online"/"Split" when not given) */
function methodLabel_(method, channel) {
  const ch = channel === 'Whish' || channel === 'Card' ? channel : '';
  if (method === 'Online') return ch ? 'Online - ' + ch : 'Online';
  if (method === 'Split') return ch ? 'Cash + ' + ch : 'Split';
  return method;
}
function channelOf_(label) {
  const t = String(label || '');
  return /Whish/i.test(t) ? 'Whish' : /Card/i.test(t) ? 'Card' : '';
}

function activeStaffNames_(ss) {
  return readStaff_(ss).filter(function (p) { return p.active; }).map(function (p) { return p.name; });
}

function openShifts_(ss) {
  const rows = ss.getSheetByName('Shifts').getDataRange().getValues();
  const open = {};
  for (let i = 1; i < rows.length; i++) {
    const name = String(rows[i][1] || '').trim();
    if (!name) continue;
    if (String(rows[i][2] || '').trim() && !String(rows[i][3] || '').trim()) open[name] = String(rows[i][2]);
    else delete open[name];
  }
  return Object.keys(open).map(function (n) { return { name: n, since: open[n] }; });
}

/* Product pictures from the website, by SKU. Cached for 6 hours. */
function pictures_() {
  const cache = CacheService.getScriptCache();
  const head = cache.get('pics_n');
  if (head !== null) {
    const keys = [];
    for (let i = 0; i < Number(head); i++) keys.push('pics_' + i);
    const got = cache.getAll(keys);
    let json = '';
    let complete = true;
    keys.forEach(function (k) { if (got[k] == null) complete = false; else json += got[k]; });
    if (complete) { try { return JSON.parse(json || '{}'); } catch (e) { /* refetch */ } }
  }
  const map = {};
  const domain = String(masterSetting_('SHOP_DOMAIN') || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (domain) {
    for (let page = 1; page <= 40; page++) {
      let res;
      try {
        res = UrlFetchApp.fetch('https://' + domain + '/products.json?limit=250&page=' + page, { muteHttpExceptions: true });
      } catch (e) { break; }
      if (res.getResponseCode() !== 200) break;
      let data;
      try { data = JSON.parse(res.getContentText()); } catch (e) { break; }
      const products = (data && data.products) || [];
      if (!products.length) break;
      products.forEach(function (p) {
        const first = p.images && p.images[0] && p.images[0].src;
        (p.variants || []).forEach(function (v) {
          const sku = String(v.sku || '').trim();
          if (!sku || map[sku]) return;
          const img = (v.featured_image && v.featured_image.src) || first;
          if (img) map[sku] = img;
        });
      });
      if (products.length < 250) break;
    }
  }
  const json = JSON.stringify(map);
  const chunks = {};
  const size = 90000;
  let n = 0;
  for (let i = 0; i < json.length; i += size) chunks['pics_' + (n++)] = json.slice(i, i + size);
  chunks.pics_n = String(n);
  try { cache.putAll(chunks, 21600); } catch (e) { /* cache is a bonus */ }
  return map;
}

function saleSummaries_(rows, limit) {
  const by = {};
  const order = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const id = String(r[0] || '').trim();
    if (!id) continue;
    if (!by[id]) {
      by[id] = { id: id, date: dateStr_(r[2]), time: timeStr_(r[3]), seller: String(r[4] || ''), method: String(r[12] || ''),
        total: 0, units: 0, lines: [], void: !!String(r[20] || '').trim(), voidReason: String(r[21] || ''),
        returnOf: String(r[24] || ''), returned: {} };
      order.push(id);
    }
    const s = by[id];
    s.total = round2_(s.total + (Number(r[11]) || 0));
    s.units += Number(r[8]) || 0;
    s.lines.push({ ref: String(r[5]), name: String(r[6]), qty: Number(r[8]) || 0, total: Number(r[11]) || 0 });
    if (Number(r[1]) === 1) {
      s.online = Number(r[13]) || 0; s.recvUsd = Number(r[14]) || 0; s.recvLbp = Number(r[15]) || 0;
      s.changeUsd = Number(r[16]) || 0; s.changeLbp = Number(r[17]) || 0; s.discountPct = Number(r[10]) || 0;
    }
  }
  // how much of each sale has been returned
  order.forEach(function (id) {
    const ret = by[id];
    if (!ret.returnOf || ret.void || !by[ret.returnOf]) return;
    ret.lines.forEach(function (l) {
      by[ret.returnOf].returned[l.ref] = (by[ret.returnOf].returned[l.ref] || 0) - l.qty;
    });
  });
  return order.slice(-limit).reverse().map(function (id) { return by[id]; });
}

function timeStr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, tz_(), 'HH:mm');
  return String(v || '');
}

function posData_(id, admin) {
  try { autoClockOutFor_(id); } catch (e) { Logger.log('auto clock-out: ' + e); }
  const ev = rowToEvent_(findEventRow_(id).values);
  const ss = openSS_(ev.sheetId);
  const s = readEventSettings_(ev.sheetId);
  const inv = getInventory_(id);
  let pics = {};
  try { pics = pictures_(); } catch (e) { pics = {}; }
  const products = inv.items.map(function (it) {
    return { ref: it.ref, name: it.name, category: it.category, price: it.price, live: it.live, demo: it.demo,
      picture: it.picture || pics[it.ref] || '', barcodes: barcodesOf_(it.ref) };
  }).sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; });
  return {
    event: eventPublic_(id),
    fxRate: Number(s['Exchange Rate (LBP per USD)']) || 0,
    maxDiscountPct: Number(s['Max Discount %']) || 0,
    lbpStep: LBP_STEP,
    whishLink: String(masterSetting_('WHISH_PAY_LINK') || '').trim(),
    staff: activeStaffNames_(ss),
    openShifts: openShifts_(ss),
    products: products,
    recentSales: saleSummaries_(ss.getSheetByName('Sales').getDataRange().getValues(), admin ? 200 : 30),
    day: dayState_(ss),
    expectedCash: expectedCash_(ss, s, null),
    managerPinHash: sha256Hex_(id + ':' + managerPin_(s)),
    returnApprovalUsd: Number(masterSetting_('RETURN_APPROVAL_USD')) || 0,
    cashWarn: { usd: Number(masterSetting_('CASH_WARN_USD')) || 0, lbp: Number(masterSetting_('CASH_WARN_LBP')) || 0 },
    accessEnds: accessEnds_(ev, s),
    warnings: admin ? inv.warnings : [],
    serverTime: new Date().toISOString()
  };
}

/* Records one sale. Prices come from the event sheet, never from the phone. Safe to send twice. */
function recordSale_(id, sale) {
  sale = sale || {};
  const saleId = String(sale.id || '');
  if (!/^[A-Za-z0-9-]{6,40}$/.test(saleId)) throw userError_('Bad sale number.', 'invalid');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ev = openEventForWrite_(id);
    const ss = openSS_(ev.sheetId);
    const salesSheet = ss.getSheetByName('Sales');
    const existing = salesSheet.getDataRange().getValues();
    for (let i = 1; i < existing.length; i++) {
      if (String(existing[i][0]) === saleId) {
        return saleSummaries_(existing.filter(function (r, j) { return j === 0 || String(r[0]) === saleId; }), 1)[0];
      }
    }
    const s = readEventSettings_(ev.sheetId);
    const fx = Number(s['Exchange Rate (LBP per USD)']) || 0;
    if (!fx) throw userError_('Set the exchange rate in the event Settings tab first.', 'invalid');
    const maxDisc = Number(s['Max Discount %']) || 0;
    const approved = !!sale.approval && (String(sale.approval) === managerPin_(s) || approvalOk_(id, sale.approval, 'Discount', sale.id));
    if (sale.approval && !approved) throw userError_(String(sale.approval).indexOf('APPROVAL:') === 0 ? 'The manager approval was not found.' : 'The manager PIN is wrong.', 'invalid');
    let needsApproval = false;

    // v1.30: several staff can share a sale ("Maya + Rami"); each name must be on the staff list
    const sellerList = sellersOf_(sale.seller);
    const activeNames = activeStaffNames_(ss);
    if (!sellerList.length || sellerList.some(function (n) { return activeNames.indexOf(n) < 0; })) throw userError_('Pick who made the sale.', 'invalid');
    const seller = sellerList.join(' + ');

    const items = {};
    getInventory_(id).items.forEach(function (it) { items[it.ref] = it; });
    const orderDisc = Number(sale.discountPct || 0);
    if (!(orderDisc >= 0 && orderDisc <= 100)) throw userError_('Check the discount.', 'invalid');
    if (orderDisc > maxDisc) needsApproval = true;
    // lines: the same product can appear twice (e.g. 1 discounted + 1 at full price); identical lines are merged
    const lines = [];
    (sale.lines || []).forEach(function (l) {
      const ref = String(l.ref || '');
      const q = Math.round(Number(l.qty));
      if (!items[ref]) throw userError_('A product in this sale is not in the event listing anymore.', 'invalid');
      if (!(q >= 1 && q <= 999)) throw userError_('Check the quantities.', 'invalid');
      const d = orderDisc > 0 ? 0 : Number(l.discountPct || 0); // an order discount replaces item discounts
      if (!(d >= 0 && d <= 100)) throw userError_('Check the discount on "' + items[ref].name + '".', 'invalid');
      if (d > maxDisc) needsApproval = true;
      const round = d > 0 && l.roundDown !== false;
      const note = d > 0 ? String(l.note || '').slice(0, 120) : '';
      const same = lines.filter(function (x) { return x.ref === ref && x.disc === d && x.round === round && x.note === note; })[0];
      if (same) same.qty += q;
      else lines.push({ ref: ref, qty: q, disc: d, round: round, note: note });
    });
    if (!lines.length) throw userError_('The sale has no products.', 'invalid');
    if (needsApproval && !approved) throw userError_('A discount above ' + maxDisc + '% needs the manager PIN.', 'invalid');
    lines.forEach(function (l) {
      const gross = items[l.ref].price * l.qty;
      l.total = l.disc > 0 ? (l.round ? Math.floor(round2_(gross * (1 - l.disc / 100))) : round2_(gross * (1 - l.disc / 100))) : round2_(gross);
      l.pct = l.disc;
    });
    let total = round2_(lines.reduce(function (a, l) { return a + l.total; }, 0));
    if (orderDisc > 0) {
      const target = round2_(total * (1 - orderDisc / 100));
      const newTotal = sale.roundTotal !== false ? Math.floor(target) : target;
      // spread the order discount over the lines, the last line takes the cents
      let acc = 0;
      lines.forEach(function (l, i) {
        if (i < lines.length - 1) { l.total = round2_(l.total * newTotal / total); acc = round2_(acc + l.total); }
        else l.total = round2_(newTotal - acc);
        l.pct = orderDisc;
      });
      total = round2_(newTotal);
    }

    const method = sale.method;
    if (['Cash', 'Online', 'Split'].indexOf(method) < 0) throw userError_('Pick how the customer paid.', 'invalid');
    let online = 0;
    if (method === 'Online') online = total;
    if (method === 'Split') {
      online = round2_(Number(sale.onlineUsd) || 0);
      if (!(online > 0 && online < total)) throw userError_('For a split payment, the online part must be between $0 and the total.', 'invalid');
    }
    const cashDue = round2_(total - online);
    let recvUsd = 0, recvLbp = 0, changeUsd = 0, changeLbp = 0, rounding = 0;
    if (cashDue > 0) {
      recvUsd = Math.max(0, Number(sale.recvUsd) || 0);
      recvLbp = Math.max(0, Math.round(Number(sale.recvLbp) || 0));
      changeUsd = Math.max(0, Number(sale.changeUsd) || 0);
      changeLbp = Math.max(0, Math.round(Number(sale.changeLbp) || 0));
      const tolerance = LBP_STEP / fx + 0.005;
      const paid = recvUsd + recvLbp / fx;
      if (paid < cashDue - tolerance) throw userError_('The cash received is less than the amount due.', 'invalid');
      const changeDue = paid - cashDue;
      rounding = round2_(changeDue - changeUsd - changeLbp / fx);
      if (rounding < -tolerance) throw userError_('More change was given than due.', 'invalid');
      if (rounding > tolerance) throw userError_('Not enough change was given.', 'invalid');
    }

    const t = when_(sale.clientTime);
    const date = Utilities.formatDate(t, tz_(), 'yyyy-MM-dd');
    const time = Utilities.formatDate(t, tz_(), 'HH:mm');
    const loggedAt = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH:mm:ss');
    const note = [String(sale.note || '').slice(0, 200), needsApproval ? 'Discount approved with manager PIN' : ''].filter(Boolean).join(' | ');
    const rows = lines.map(function (l, i) {
      const it = items[l.ref];
      const first = i === 0;
      const lineNote = [first ? note : '', l.note].filter(Boolean).join(' | ');
      return [saleId, i + 1, date, time, seller, l.ref, it.name, it.category, l.qty, it.price, l.pct, l.total,
        methodLabel_(method, sale.channel), first ? online : '', first ? recvUsd : '', first ? recvLbp : '', first ? changeUsd : '', first ? changeLbp : '',
        first ? rounding : '', round2_(l.total * VAT_PCT / (100 + VAT_PCT)), '', '', loggedAt, lineNote, '', String(it.family || '').trim()];
    });
    writeSaleRows_(salesSheet, rows);
    return saleSummaries_([existing[0]].concat(rows), 1)[0];
  } finally {
    lock.releaseLock();
  }
}

/* A return: the customer brings items back. Stored as negative lines linked to the original sale,
   so stock goes back up and the cash handed back leaves the drawer. Safe to send twice. */
function recordReturn_(id, ret) {
  ret = ret || {};
  const retId = String(ret.id || '');
  if (!/^[A-Za-z0-9-]{6,40}$/.test(retId)) throw userError_('Bad return number.', 'invalid');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ev = openEventForWrite_(id);
    const ss = openSS_(ev.sheetId);
    const sh = ss.getSheetByName('Sales');
    const rows = sh.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][0]) === retId) {
        return saleSummaries_(rows.filter(function (r, j) { return j === 0 || String(r[0]) === retId; }), 1)[0];
      }
    }
    const saleId = String(ret.saleId || '');
    const orig = rows.filter(function (r, j) { return j > 0 && String(r[0]) === saleId; });
    if (!orig.length) throw userError_('The original sale was not found.', 'not_found');
    if (String(orig[0][24] || '').trim()) throw userError_('A return cannot be returned.', 'invalid');
    if (String(orig[0][20] || '').trim()) throw userError_('This sale was cancelled.', 'invalid');
    const summary = saleSummaries_([rows[0]].concat(rows.slice(1).filter(function (r) {
      return String(r[0]) === saleId || String(r[24]) === saleId;
    })), 1000).filter(function (x) { return x.id === saleId; })[0];

    const fx = Number(readEventSettings_(ev.sheetId)['Exchange Rate (LBP per USD)']) || 0;
    const lines = [];
    (ret.lines || []).forEach(function (l) {
      const ref = String(l.ref || '');
      const q = Math.round(Number(l.qty));
      if (!q) return;
      const o = orig.filter(function (r) { return String(r[5]) === ref; })[0];
      if (!o) throw userError_('An item in this return was not in the original sale.', 'invalid');
      const left = (Number(o[8]) || 0) - (summary.returned[ref] || 0);
      if (!(q >= 1 && q <= left)) throw userError_('You can return at most ' + left + ' of "' + o[6] + '".', 'invalid');
      lines.push({ o: o, qty: q, total: round2_((Number(o[11]) || 0) / (Number(o[8]) || 1) * q) });
    });
    if (!lines.length) throw userError_('Pick the items being returned.', 'invalid');
    const due = round2_(lines.reduce(function (a, l) { return a + l.total; }, 0));
    const rs = readEventSettings_(ev.sheetId);
    const limit = Number(masterSetting_('RETURN_APPROVAL_USD')) || 0;
    const retApproved = limit > 0 && due > limit;
    if (retApproved && String(ret.approval || '') !== managerPin_(rs) && !approvalOk_(id, ret.approval, 'Return', ret.id)) {
      throw userError_(ret.approval ? 'The manager PIN is wrong.' : 'Returns above $' + limit + ' need the manager PIN.', 'invalid');
    }

    const method = ret.method === 'Online' ? 'Online' : 'Cash';
    let refundUsd = 0, refundLbp = 0, rounding = 0;
    if (method === 'Cash') {
      if (!fx) throw userError_('Set the exchange rate in the event Settings tab first.', 'invalid');
      refundUsd = Math.max(0, Number(ret.refundUsd) || 0);
      refundLbp = Math.max(0, Math.round(Number(ret.refundLbp) || 0));
      rounding = round2_(due - refundUsd - refundLbp / fx);
      if (Math.abs(rounding) > LBP_STEP / fx + 0.005) throw userError_('The refund given does not match the amount due.', 'invalid');
    }
    const t = when_(ret.clientTime);
    const date = Utilities.formatDate(t, tz_(), 'yyyy-MM-dd');
    const time = Utilities.formatDate(t, tz_(), 'HH:mm');
    const loggedAt = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH:mm:ss');
    const out = lines.map(function (l, i) {
      const o = l.o, first = i === 0;
      return [retId, i + 1, date, time, String(o[4]), String(o[5]), String(o[6]), String(o[7]), -l.qty, Number(o[9]) || 0, Number(o[10]) || 0, -l.total,
        method === 'Online' ? methodLabel_('Online', channelOf_(lines[0].o[12])) : method, first ? (method === 'Online' ? -due : 0) : '', first ? 0 : '', first ? 0 : '', first ? refundUsd : '', first ? refundLbp : '',
        first ? rounding : '', round2_(-l.total * VAT_PCT / (100 + VAT_PCT)), '', '', loggedAt,
        first ? [String(ret.note || '').slice(0, 200), retApproved ? 'Approved with manager PIN' : ''].filter(Boolean).join(' | ') : '', saleId, String(o[25] || '').trim()];
    });
    writeSaleRows_(sh, out);
    return saleSummaries_([rows[0]].concat(out), 1)[0];
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------------ business days, counts, cash */

function nowStamp_(t) { return Utilities.formatDate(t || new Date(), tz_(), 'yyyy-MM-dd HH:mm'); }

function saleStamp_(r) { return dateStr_(r[2]) + ' ' + timeStr_(r[3]); }

function needTab_(ss, name) {
  const sh = ss.getSheetByName(name);
  if (!sh) throw userError_('This event was created with an older version of the app. Create a new event.', 'old_event');
  return sh;
}

function dayState_(ss) {
  const sh = ss.getSheetByName('Days');
  if (!sh) return { open: false, number: 0, next: 1, counts: {} };
  const rows = sh.getDataRange().getValues().slice(1).filter(function (r) { return String(r[0]).trim(); });
  const last = rows[rows.length - 1];
  const open = !!last && String(last[19]) === 'Open';
  const number = open ? Number(last[0]) : 0;
  const tag = open ? number : rows.length + 1; // counts before "Start day" belong to the coming day
  const purposeWanted = open ? 'Closing' : 'Opening';
  // the day's opening counts (made before or after it was opened) and, once open, its closing counts
  const opening = { cash: false, stock: false }, closing = { cash: false, stock: false };
  needTab_(ss, 'Cash').getDataRange().getValues().slice(1).forEach(function (r) {
    if (String(r[2]) !== 'Count' || Number(r[13]) !== tag) return;
    if (String(r[12]) === 'Opening') opening.cash = true;
    if (open && String(r[12]) === 'Closing') closing.cash = true;
  });
  needTab_(ss, 'Counts').getDataRange().getValues().slice(1).forEach(function (r) {
    if (Number(r[12]) !== tag) return;
    if (String(r[11]) === 'Opening') opening.stock = true;
    if (open && String(r[11]) === 'Closing') closing.stock = true;
  });
  return { open: open, number: number, next: rows.length + 1, tag: tag, openedAt: open ? String(last[2]) : '', openedBy: open ? String(last[3]) : '',
    counts: open ? closing : opening, countsFor: purposeWanted, opening: opening, closing: closing, lastClosedAt: !open && last ? String(last[4]) : '' };
}

/* What should be in the drawer: opening cash + cash taken − change and refunds given − handovers + cash added. */
function expectedCash_(ss, settings, asOf) {
  let usd = Number(settings['Opening Cash USD']) || 0;
  let lbp = Number(settings['Opening Cash LBP']) || 0;
  ss.getSheetByName('Sales').getDataRange().getValues().slice(1).forEach(function (r) {
    if (Number(r[1]) !== 1 || String(r[20] || '').trim()) return;
    if (asOf && saleStamp_(r) > asOf) return;
    usd += (Number(r[14]) || 0) - (Number(r[16]) || 0);
    lbp += (Number(r[15]) || 0) - (Number(r[17]) || 0);
  });
  const cash = ss.getSheetByName('Cash');
  if (cash) cash.getDataRange().getValues().slice(1).forEach(function (r) {
    const k = String(r[2]);
    if (k !== 'Handover' && k !== 'Cash In') return;
    if (asOf && String(r[1]) > asOf) return;
    const sign = k === 'Cash In' ? 1 : -1;
    usd += sign * (Number(r[3]) || 0);
    lbp += sign * (Number(r[4]) || 0);
  });
  return { usd: round2_(usd), lbp: Math.round(lbp) };
}

function idCheck_(id, what) {
  id = String(id || '');
  if (!/^[A-Za-z0-9-]{6,40}$/.test(id)) throw userError_('Bad ' + what + ' number.', 'invalid');
  return id;
}

function alreadyIn_(sh, id) {
  return sh.getDataRange().getValues().slice(1).some(function (r) { return String(r[0]) === id; });
}

function purpose_(p) { return ['Opening', 'Closing', 'Spot'].indexOf(p) >= 0 ? p : 'Spot'; }

/* Stock count: one row per product, expected worked out at the moment of the count. */
function recordCount_(id, c) {
  c = c || {};
  const cid = idCheck_(c.id, 'count');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ev = openEventForWrite_(id);
    const ss = openSS_(ev.sheetId);
    const sh = needTab_(ss, 'Counts');
    // one or more people counted together: "Rami, Maya"
    const staffNames = activeStaffNames_(ss);
    const people = String(c.countedBy || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
    if (!people.length || people.some(function (n) { return staffNames.indexOf(n) < 0; })) throw userError_('Pick who counted.', 'invalid');
    const by = people.join(', ').slice(0, 200);
    if (String(sh.getRange(1, 14).getValue()) === '') { // events made before v1.21
      sh.getRange(1, 14, 1, 4).setValues([['First Count Sellable', 'First Count Demo', 'Checks Before Saving', 'Note']]).setFontWeight('bold');
    }
    const checks = Math.max(0, Math.min(9, Math.round(Number(c.checks) || 0)));
    const t = when_(c.clientTime);
    const stamp = nowStamp_(t);
    const items = {};
    getInventory_(id, stamp).items.forEach(function (it) { items[it.ref] = it; });
    const state = dayState_(ss);
    const purpose = purpose_(c.purpose);
    let rows = [];
    const result = [];
    (c.lines || []).forEach(function (l) {
      const it = items[String(l.ref)];
      if (!it) return;
      const hasS = l.sellable !== '' && l.sellable != null, hasD = l.demo !== '' && l.demo != null;
      if (!hasS && !hasD) return;
      const cs = hasS ? Math.round(Number(l.sellable)) : '', cd = hasD ? Math.round(Number(l.demo)) : '';
      // v1.30: games sold after this one was counted (the phone tells us) are added back to what was expected then
      const sold = Math.max(0, Math.round(Number(l.soldSince) || 0));
      const exp = it.live + sold;
      const ds = hasS ? cs - exp : '', dd = hasD ? cd - it.demo : '';
      const fs = l.firstSellable === '' || l.firstSellable == null ? '' : Math.round(Number(l.firstSellable));
      const fd = l.firstDemo === '' || l.firstDemo == null ? '' : Math.round(Number(l.firstDemo));
      rows.push([cid, stamp, it.ref, it.name, exp, cs, ds, it.demo, cd, dd, by, purpose, state.tag, fs, fd, checks, String(l.note || '').slice(0, 200)]);
      result.push({ ref: it.ref, diffSellable: ds, diffDemo: dd });
    });
    if (!rows.length) throw userError_('Enter at least one quantity.', 'invalid');
    if (!alreadyIn_(sh, cid)) {
      const start = sh.getLastRow() + 1;
      sh.getRange(start, 1, rows.length, 4).setNumberFormat('@');
      sh.getRange(start, 1, rows.length, rows[0].length).setValues(rows);
      countsLive_(ss, start, start + rows.length - 1);
    }
    const off = result.filter(function (x) { return (x.diffSellable || 0) !== 0 || (x.diffDemo || 0) !== 0; }).length;
    if (purpose === 'Opening' && state.open) refreshOpeningOnDay_(ss);
    return { id: cid, purpose: purpose, day: state.tag, lines: result, productsOff: off };
  } finally {
    lock.releaseLock();
  }
}

/* Cash count (by banknotes) or handover. A count reports only whether it matches, never the expected amount. */
function recordCash_(id, c) {
  c = c || {};
  const eid = idCheck_(c.id, 'cash entry');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ev = openEventForWrite_(id);
    const ss = openSS_(ev.sheetId);
    const sh = needTab_(ss, 'Cash');
    const t = when_(c.clientTime);
    const stamp = nowStamp_(t);
    const by = String(c.by || '').trim().slice(0, 80);
    const usd = round2_(Math.max(0, Number(c.usd) || 0));
    const lbp = Math.max(0, Math.round(Number(c.lbp) || 0));
    const state = dayState_(ss);
    if (c.kind === 'cashin') {
      const from = String(c.from || '').trim().slice(0, 80);
      if (!from) throw userError_('Who brought the cash?', 'invalid');
      if (activeStaffNames_(ss).indexOf(by) < 0) throw userError_('Pick who received it.', 'invalid');
      if (!usd && !lbp) throw userError_('Enter the amount added.', 'invalid');
      if (!alreadyIn_(sh, eid)) {
        sh.appendRow([eid, stamp, 'Cash In', usd, lbp, from, by, String(c.note || '').slice(0, 200), '', '', '', '', '', state.tag, JSON.stringify(c.banknotes || {}).slice(0, 500)]);
      }
      return { id: eid, kind: 'cashin' };
    }
    if (c.kind === 'handover') {
      const to = String(c.to || '').trim().slice(0, 80);
      if (!to) throw userError_('Who collected the cash?', 'invalid');
      if (!usd && !lbp) throw userError_('Enter the amount handed over.', 'invalid');
      if (!alreadyIn_(sh, eid)) {
        const exp = expectedCash_(ss, readEventSettings_(ev.sheetId), stamp);
        if (usd > Math.max(0, exp.usd) + 0.009 || lbp > Math.max(0, exp.lbp)) {
          throw userError_('That is more cash than there is in the drawer. Count the cash and check the amount.', 'invalid');
        }
        sh.appendRow([eid, stamp, 'Handover', usd, lbp, by, to, String(c.note || '').slice(0, 200), '', '', '', '', '', state.tag, '']);
      }
      return { id: eid, kind: 'handover' };
    }
    if (activeStaffNames_(ss).indexOf(by) < 0) throw userError_('Pick who counted.', 'invalid');
    const exp = expectedCash_(ss, readEventSettings_(ev.sheetId), stamp);
    const diffUsd = round2_(usd - exp.usd), diffLbp = lbp - exp.lbp;
    const purpose = purpose_(c.purpose);
    if (!alreadyIn_(sh, eid)) {
      sh.appendRow([eid, stamp, 'Count', usd, lbp, by, '', String(c.note || '').slice(0, 200), exp.usd, exp.lbp, diffUsd, diffLbp, purpose, state.tag,
        JSON.stringify(c.banknotes || {}).slice(0, 500)]);
      const cr = rawOf_(sh).getLastRow();
      cashLive_(ss, cr, cr);
    } else {
      const row = sh.getDataRange().getValues().filter(function (r) { return String(r[0]) === eid; })[0];
      return { id: eid, kind: 'count', diffUsd: Number(row[10]), diffLbp: Number(row[11]), purpose: String(row[12]) };
    }
    if (purpose === 'Opening' && state.open) refreshOpeningOnDay_(ss);
    return { id: eid, kind: 'count', diffUsd: diffUsd, diffLbp: diffLbp, purpose: purpose };
  } finally {
    lock.releaseLock();
  }
}

function latestCash_(rows, day, purpose) {
  const m = rows.filter(function (r) { return String(r[2]) === 'Count' && Number(r[13]) === day && String(r[12]) === purpose; });
  return m.length ? m[m.length - 1] : null;
}

function latestStock_(rows, day, purpose) {
  const m = rows.filter(function (r) { return Number(r[12]) === day && String(r[11]) === purpose; });
  if (!m.length) return null;
  const lastId = String(m[m.length - 1][0]);
  const lines = m.filter(function (r) { return String(r[0]) === lastId; });
  return {
    net: lines.reduce(function (a, r) { return a + (Number(r[6]) || 0); }, 0),
    demoMissing: lines.reduce(function (a, r) { return a + Math.max(0, -(Number(r[9]) || 0)); }, 0)
  };
}

/* Start day / Close day. Closing writes the day's report row in the Days tab. */
function dayAction_(id, d) {
  d = d || {};
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ev = openEventForWrite_(id);
    const ss = openSS_(ev.sheetId);
    const sh = needTab_(ss, 'Days');
    const state = dayState_(ss);
    const by = String(d.by || '').trim().slice(0, 80);
    const t = when_(d.clientTime);
    const stamp = nowStamp_(t);
    // v1.25: only a clock-in opens a day (an "open" still waiting on an older phone does nothing)
    if (d.action === 'open') return dayState_(ss);
    if (d.action === 'close') {
      if (!state.open) return Object.assign(dayState_(ss), { stale: true });
      // a phone that is behind cannot close a day another phone started
      if (d.day != null && d.day !== '' && Number(d.day) !== state.number) return Object.assign(dayState_(ss), { stale: true });
      const skipped = (Array.isArray(d.skipped) ? d.skipped : []).map(function (x) { return String(x).slice(0, 60); }).slice(0, 6);
      closeDay_(id, ss, state, stamp, by, String(d.notes || '').slice(0, 1000), skipped);
      return dayState_(ss);
    }
    if (d.action === 'skip') { // everyone clocked out (a break): the day stays open, with the manager's approval
      if (!state.open || (d.day != null && Number(d.day) !== state.number)) return dayState_(ss);
      const s0 = readEventSettings_(ev.sheetId);
      const code = String(d.approval || '');
      const how = code === managerPin_(s0) ? 'manager PIN' : approvalOk_(id, code, 'Skip closing', 'day ' + state.number + ' ' + stamp) ? 'approved in the portal' : '';
      if (!how) throw userError_('Skipping the day closing needs the manager\'s approval.', 'approval');
      const r = sh.getLastRow();
      const prev = String(sh.getRange(r, 21).getValue() || '');
      sh.getRange(r, 21).setValue([prev, 'Closing skipped at ' + stamp.slice(11) + ' by ' + (by || '?') + ' (' + how + ')'].filter(Boolean).join(' | '));
      return dayState_(ss);
    }
    throw userError_('Start or close the day?', 'invalid');
  } finally {
    lock.releaseLock();
  }
}

const AUTO_CLOSE_HOURS = 6;

function parseStamp_(st) {
  try { return Utilities.parseDate(String(st).slice(0, 16), tz_(), 'yyyy-MM-dd HH:mm'); } catch (e) { return new Date(0); }
}
/* the latest clock-out since the day opened ('' if none) */
function lastClockOut_(shiftRows, since) {
  let last = '';
  shiftRows.slice(1).forEach(function (r) {
    const out = r[3] instanceof Date ? nowStamp_(r[3]) : String(r[3] || '').trim();
    if (out && out >= String(since || '') && out > last) last = out;
  });
  return last;
}
function openDay_(ss, state, stamp, by) {
  const sh = needTab_(ss, 'Days');
  const cashRows = needTab_(ss, 'Cash').getDataRange().getValues().slice(1);
  const countRows = needTab_(ss, 'Counts').getDataRange().getValues().slice(1);
  const oc = latestCash_(cashRows, state.next, 'Opening');
  const os = latestStock_(countRows, state.next, 'Opening');
  const r = sh.getLastRow() + 1;
  sh.getRange(r, 1, 1, 6).setNumberFormat('@');
  sh.getRange(r, 20).setNumberFormat('@');
  sh.getRange(r, 1, 1, 20).setValues([[String(state.next), stamp.slice(0, 10), stamp, String(by || '').slice(0, 80), '', '',
    oc ? oc[10] : '', oc ? oc[11] : '', os ? os.net : '', '', '', '', '', '', '', '', '', '', '', 'Open']]);
  daysLive_(ss, r, r);
}
function closeDay_(id, ss, state, stamp, by, notes, skipped) {
  const sh = needTab_(ss, 'Days');
  const cashRows = needTab_(ss, 'Cash').getDataRange().getValues().slice(1);
  const countRows = needTab_(ss, 'Counts').getDataRange().getValues().slice(1);
  const rows = sh.getDataRange().getValues();
  const rowIdx = rows.length; // last row is the open day
  const day = state.number;
  const cc = latestCash_(cashRows, day, 'Closing');
  const cs = latestStock_(countRows, day, 'Closing');
  // start of the day: its opening count, else the previous day's closing count
  const prev = rows[rowIdx - 2] && Number(rows[rowIdx - 2][0]) ? rows[rowIdx - 2] : null;
  const openRow = rows[rowIdx - 1];
  const startUsd = openRow[6] !== '' ? Number(openRow[6]) : (prev && prev[9] !== '' ? Number(prev[9]) : null);
  const startLbp = openRow[7] !== '' ? Number(openRow[7]) : (prev && prev[10] !== '' ? Number(prev[10]) : null);
  const startStock = openRow[8] !== '' ? Number(openRow[8]) : (prev && prev[11] !== '' ? Number(prev[11]) : null);
  let sales = 0, online = 0, units = 0;
  ss.getSheetByName('Sales').getDataRange().getValues().slice(1).forEach(function (r) {
    if (String(r[20] || '').trim()) return;
    const st = saleStamp_(r);
    if (st < state.openedAt || st > stamp) return;
    sales += Number(r[11]) || 0;
    units += Number(r[8]) || 0;
    if (Number(r[1]) === 1) online += Number(r[13]) || 0;
  });
  const v = function (a, b) { return a === null || b === null || b === '' ? '' : round2_(Number(b) - a); };
  const demo = demoTotals_(ss, day);
  ensureHeaders_(sh, DAYS_HEADERS);
  const before = String(openRow[20] || '');
  sh.getRange(rowIdx, 5, 1, 19).setValues([[stamp, by,
    openRow[6], openRow[7], openRow[8],
    cc ? cc[10] : '', cc ? cc[11] : '', cs ? cs.net : '',
    cc ? v(startUsd, cc[10]) : '', cc ? v(startLbp, cc[11]) : '', cs ? v(startStock, cs.net) : '',
    cs ? cs.demoMissing : '', round2_(sales), round2_(online), units, 'Closed',
    [before, notes].filter(Boolean).join(' | '), demo.plays, demo.customers]]);
  sh.getRange(rowIdx, 24).setValue((skipped || []).join(', '));
  daysLive_(ss, rowIdx, rowIdx);
  try { pnl_(id, true); } catch (e) { console.error(e); } // refresh the P&L and Sales Tracker tabs
}

/* what every phone needs to show the day: the day (opening / closing counts done) and who is clocked in */
function dayStatus_(id) {
  const ev = rowToEvent_(findEventRow_(id).values);
  if (isDraft_(ev)) throw userError_('This event is not launched yet.', 'draft');
  try { autoClockOutFor_(id); } catch (e) { Logger.log('auto clock-out: ' + e); }
  const ss = openSS_(ev.sheetId);
  return { day: dayState_(ss), openShifts: openShifts_(ss) };
}

/* ------------------------------------------------------------------ customers, refill requests, demo counter */

function clientStamp_(c) { return nowStamp_(when_(c && c.clientTime)); }

/* Optional customer contact, from checkout or from the Customers box. */
function recordCustomer_(id, c) {
  c = c || {};
  const cid = idCheck_(c.id, 'customer');
  const name = String(c.name || '').trim().slice(0, 80), phone = String(c.phone || '').trim().slice(0, 40), email = String(c.email || '').trim().slice(0, 120);
  if (!name && !phone && !email) throw userError_('Enter a name, phone or email.', 'invalid');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ev = openEventForWrite_(id);
    const ss = openSS_(ev.sheetId);
    const sh = lateTab_(ss, 'Customers');
    if (!alreadyIn_(sh, cid)) {
      const r = sh.getLastRow() + 1;
      sh.getRange(r, 1, 1, 9).setNumberFormat('@').setValues([[cid, clientStamp_(c), name, phone, email, String(c.note || '').slice(0, 200),
        String(c.saleId || '').slice(0, 40), String(c.by || '').slice(0, 80), String(dayState_(ss).tag)]]);
    }
    return { id: cid };
  } finally {
    lock.releaseLock();
  }
}

/* Refill request from the stock count page: one row per product. */
function recordRefill_(id, r) {
  r = r || {};
  const rid = idCheck_(r.id, 'refill request');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ev = openEventForWrite_(id);
    const ss = openSS_(ev.sheetId);
    const sh = lateTab_(ss, 'Refills');
    const items = {};
    getInventory_(id).items.forEach(function (it) { items[it.ref] = it; });
    const by = String(r.by || '').trim().slice(0, 80);
    const stamp = clientStamp_(r), day = String(dayState_(ss).tag), note = String(r.note || '').slice(0, 300);
    const rows = (r.lines || []).filter(function (l) { return items[String(l.ref)] && Math.round(Number(l.qty)) > 0; }).map(function (l) {
      const it = items[String(l.ref)];
      return [rid, stamp, by, it.ref, it.name, Math.round(Number(l.qty)), note, day, 'Requested'];
    });
    if (!rows.length && !note) throw userError_('Enter the quantities to refill.', 'invalid');
    if (!rows.length) rows.push([rid, stamp, by, '', '', '', note, day, 'Requested']);
    if (!alreadyIn_(sh, rid)) {
      const start = sh.getLastRow() + 1;
      sh.getRange(start, 1, rows.length, 9).setNumberFormat('@');
      sh.getRange(start, 1, rows.length, 9).setValues(rows);
    }
    return { id: rid, lines: rows.length };
  } finally {
    lock.releaseLock();
  }
}

function readRefills_(ss) {
  const sh = ss.getSheetByName('Refills');
  if (!sh) return [];
  const by = {}, order = [];
  sh.getDataRange().getValues().slice(1).forEach(function (r, i) {
    const id = String(r[0] || '').trim();
    if (!id) return;
    if (!by[id]) { by[id] = { id: id, at: String(r[1]), by: String(r[2]), note: String(r[6] || ''), day: String(r[7] || ''), status: String(r[8] || 'Requested'), lines: [] }; order.push(id); }
    if (String(r[3] || '').trim()) by[id].lines.push({ ref: String(r[3]), name: String(r[4]), qty: Number(r[5]) || 0, row: i + 2 });
  });
  return order.reverse().map(function (k) { return by[k]; });
}

/* Management: mark a refill request done, optionally adding its quantities to Stock Moves. */
function setRefill_(id, requestId, status, toStock) {
  const ev = rowToEvent_(findEventRow_(id).values);
  const ss = openSS_(ev.sheetId);
  const sh = lateTab_(ss, 'Refills');
  const req = readRefills_(ss).filter(function (x) { return x.id === String(requestId); })[0];
  if (!req) throw userError_('Refill request not found.', 'not_found');
  const st = status === 'Requested' ? 'Requested' : 'Done';
  const rows = sh.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) if (String(rows[i][0]) === req.id) sh.getRange(i + 1, 9).setValue(st);
  if (toStock && st === 'Done' && req.status !== 'Done' && req.lines.length) {
    const moves = ss.getSheetByName('Stock Moves');
    const today = nowStamp_().slice(0, 10);
    const start = Math.max(lastFilled_(moves, 1), lastFilled_(moves, 3)) + 1;
    moves.getRange(start, 1, req.lines.length, 1).setNumberFormat('@');
    moves.getRange(start, 1, req.lines.length, 1).setValues(req.lines.map(function () { return [today]; }));
    moves.getRange(start, 3, req.lines.length, 3).setValues(req.lines.map(function (l) { return [l.name, l.qty, 'Refill request ' + req.id]; }));
  }
  req.status = st;
  return req;
}

/* ------------------------------------------------------------------ v1.30 combined payslip: one staff member across events,
   matched by name (spelled the same in each event's Settings). Each event's own rates and its own P&L stay as they are. */
function staffAcross_() {
  const names = {};
  const events = [];
  listEvents_().forEach(function (ev) {
    if (isDraft_(ev) || !ev.sheetId) return;
    try {
      const st = readStaff_(openSS_(ev.sheetId));
      st.forEach(function (p) { if (p.name) (names[p.name] = names[p.name] || []).push(ev.name); });
      events.push({ id: ev.id, name: ev.name, start: ev.startDate, end: ev.endDate });
    } catch (e) { Logger.log('staff of ' + ev.name + ': ' + e); }
  });
  return { staff: Object.keys(names).sort(function (a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : 1; }).map(function (n) { return { name: n, events: names[n] }; }), events: events };
}

function combinedSlip_(name, from, to) {
  name = String(name || '').trim();
  if (!name) throw userError_('Pick the staff member.', 'invalid');
  from = isIsoDate_(String(from || '')) ? String(from) : '';
  to = isIsoDate_(String(to || '')) ? String(to) : '';
  const out = [];
  listEvents_().forEach(function (ev) {
    if (isDraft_(ev) || !ev.sheetId) return;
    if (from && ev.endDate && ev.endDate < from) return;
    if (to && ev.startDate && ev.startDate > to) return;
    const ss = openSS_(ev.sheetId);
    const person = readStaff_(ss).filter(function (p) { return p.name === name; })[0];
    if (!person) return;
    const settings = readEventSettings_(ev.sheetId);
    const rows = eventReport_(ev.id).pay.filter(function (d) { return d.name === name && (!from || d.date >= from) && (!to || d.date <= to); })
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; }).map(function (d) {
        const ins = d.shifts.map(function (x) { return x.in; }).filter(Boolean).sort();
        const outs = d.shifts.map(function (x) { return x.out; }).filter(Boolean).sort();
        return { date: d.date, timeIn: ins[0] || '', timeOut: d.open ? '' : (outs[outs.length - 1] || ''), open: d.open, auto: d.shifts.some(function (x) { return x.auto; }), hours: d.hours, hourCost: d.hoursCost,
          units: d.units, commission: d.commission, total: d.pay };
      });
    if (!rows.length) return;
    out.push({ id: ev.id, name: ev.name, rows: rows,
      rate: { hourlyRate: person.hourlyRate, commissionUnder: person.commissionUnder, commissionOver: person.commissionOver, threshold: commissionThreshold_(settings, person) } });
  });
  return { name: name, from: from, to: to, events: out };
}

/* ------------------------------------------------------------------ v1.30 edit the opening stock (Listing) and the
   refills / returns (Stock Moves) from the portal. Rows are found by their position, checked against the product name. */
function inventoryEdit_(id) {
  const ev = rowToEvent_(findEventRow_(id).values);
  if (isDraft_(ev)) throw userError_('Launch the event first: its Google Sheet is created at launch.', 'draft');
  const ss = openSS_(ev.sheetId);
  const lst = ss.getSheetByName('Listing'), mv = ss.getSheetByName('Stock Moves');
  const n = Math.max(1, lst.getLastRow());
  const opening = [];
  lst.getRange(2, LIST_NAME_COL, Math.max(1, n - 1), 3).getValues().forEach(function (r, i) {
    const name = String(r[0] || '').trim();
    if (name) opening.push({ row: i + 2, name: name, opening: Number(r[1]) || 0, demo: Number(r[2]) || 0 });
  });
  const moves = [];
  mv.getDataRange().getValues().slice(1).forEach(function (r, i) {
    const name = String(r[2] || '').trim(), q = Number(r[3]) || 0;
    if (!name && !q) return;
    moves.push({ row: i + 2, date: dateStr_(r[0]) || String(r[0] || ''), name: name, qty: q, note: String(r[4] || '').replace(/\s#M[A-Za-z0-9-]+$/, '') });
  });
  const set = ss.getSheetByName('Settings');
  const cat = set.getRange(2, CATALOG_COL, Math.max(1, set.getLastRow() - 1), 1).getValues().map(function (r) { return String(r[0] || '').trim(); }).filter(Boolean);
  const ext = [];
  lst.getRange(2, CONS_COL, Math.max(1, n - 1), 1).getValues().forEach(function (r) { const x = String(r[0] || '').trim(); if (x) ext.push(x); });
  return { opening: opening, moves: moves.reverse(), catalogue: cat, products: opening.map(function (o) { return o.name; }).concat(ext) };
}

function saveOpening_(id, rows) {
  const ev = openEventForWrite_(id);
  const ss = openSS_(ev.sheetId);
  const lst = ss.getSheetByName('Listing');
  const set = ss.getSheetByName('Settings');
  const cat = {};
  set.getRange(2, CATALOG_COL, Math.max(1, set.getLastRow() - 1), 1).getValues().forEach(function (r) { const x = String(r[0] || '').trim(); if (x) cat[catKey_(x)] = x; });
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const n = Math.max(2, lst.getLastRow() + 1);
    const cur = lst.getRange(2, LIST_NAME_COL, n - 1, 3).getValues();
    const qty = function (v) { const x = Math.round(Number(v)); if (isNaN(x) || x < 0) throw userError_('Quantities must be 0 or more.', 'invalid'); return x; };
    let free = cur.length;
    for (let i = cur.length - 1; i >= 0; i--) { if (String(cur[i][0]).trim()) break; free = i; }
    const seen = {};
    (rows || []).forEach(function (r) {
      const name = cat[catKey_(r.name)];
      if (!name) throw userError_('"' + r.name + '" is not in the event catalogue.', 'invalid');
      if (seen[catKey_(name)] && !r.remove) throw userError_('"' + name + '" is listed twice.', 'invalid');
      seen[catKey_(name)] = 1;
      let idx = -1;
      if (r.row) {
        idx = Number(r.row) - 2;
        if (!cur[idx] || catKey_(cur[idx][0]) !== catKey_(r.oldName || name)) throw userError_('The sheet changed while you were editing. Refresh and try again.', 'conflict');
      }
      if (r.remove) { if (idx >= 0) cur[idx] = ['', '', '']; return; }
      if (idx < 0) { idx = free++; if (!cur[idx]) cur.push(['', '', '']); }
      cur[idx] = [name, qty(r.opening), qty(r.demo)];
    });
    lst.getRange(2, LIST_NAME_COL, cur.length, 3).setValues(cur);
  } finally {
    lock.releaseLock();
  }
  return inventoryEdit_(id);
}

function saveMove_(id, m) {
  const ev = openEventForWrite_(id);
  const ss = openSS_(ev.sheetId);
  const mv = ss.getSheetByName('Stock Moves');
  const ed = inventoryEdit_(id);
  const names = {};
  ed.products.forEach(function (x) { names[catKey_(x)] = x; });
  m = m || {};
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (m.remove) {
      const r = Number(m.row);
      if (!(r > 1) || catKey_(mv.getRange(r, 3).getValue()) !== catKey_(m.name)) throw userError_('The sheet changed while you were editing. Refresh and try again.', 'conflict');
      mv.getRange(r, 1).setValue('');
      mv.getRange(r, 3, 1, 3).setValues([['', '', '']]);
      return inventoryEdit_(id);
    }
    const name = names[catKey_(m.name)];
    if (!name) throw userError_('Pick a game of this event.', 'invalid');
    const q = Math.round(Number(m.qty));
    if (!q) throw userError_('Enter the quantity: + for stock coming in, − for stock going back.', 'invalid');
    const date = isIsoDate_(String(m.date || '')) ? String(m.date) : nowStamp_().slice(0, 10);
    let r = Number(m.row) || 0;
    if (r) {
      if (catKey_(mv.getRange(r, 3).getValue()) !== catKey_(m.oldName || name)) throw userError_('The sheet changed while you were editing. Refresh and try again.', 'conflict');
    } else {
      r = Math.max(lastFilled_(mv, 1), lastFilled_(mv, 3)) + 1;
    }
    mv.getRange(r, 1).setNumberFormat('@').setValue(date);
    mv.getRange(r, 3, 1, 3).setValues([[name, q, String(m.note || '').slice(0, 200)]]);
  } finally {
    lock.releaseLock();
  }
  return inventoryEdit_(id);
}

/* v1.31: stock received at the stand or taken away, logged from a staff phone into Stock Moves (+ in, − out).
   The move id is kept at the end of the note, so a phone sending it twice writes it once. */
function recordMove_(id, m) {
  m = m || {};
  const mid = idCheck_(m.id, 'stock move');
  const ev = openEventForWrite_(id);
  const ss = openSS_(ev.sheetId);
  const mv = ss.getSheetByName('Stock Moves');
  const out = m.kind === 'out';
  const items = getInventory_(id).items;
  const byRef = {};
  items.forEach(function (it) { byRef[String(it.ref)] = it.name; });
  const lines = (m.lines || []).map(function (l) {
    const name = byRef[String(l.ref)];
    const q = Math.round(Math.abs(Number(l.qty) || 0));
    if (!name) throw userError_('A game is not in this event anymore. Refresh and try again.', 'invalid');
    return q ? [name, out ? -q : q] : null;
  }).filter(Boolean);
  if (!lines.length) throw userError_('Add at least one game with its quantity.', 'invalid');
  const by = String(m.by || '').trim().slice(0, 100);
  if (!by) throw userError_('Tap who handled the stock.', 'invalid');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const tag = '#' + mid;
    const notes = mv.getRange(1, 5, Math.max(1, mv.getLastRow()), 1).getValues();
    if (notes.some(function (r) { return String(r[0]).indexOf(tag) >= 0; })) return { id: mid, lines: lines.length, duplicate: true };
    const date = Utilities.formatDate(when_(m.clientTime), tz_(), 'yyyy-MM-dd');
    const note = (out ? 'Taken by ' : 'Received by ') + by + (m.note ? ' · ' + String(m.note).slice(0, 150) : '') + ' ' + tag;
    let r = Math.max(lastFilled_(mv, 1), lastFilled_(mv, 3)) + 1;
    mv.getRange(r, 1, lines.length, 1).setNumberFormat('@').setValues(lines.map(function () { return [date]; }));
    mv.getRange(r, 3, lines.length, 3).setValues(lines.map(function (l) { return [l[0], l[1], note]; }));
  } finally {
    lock.releaseLock();
  }
  return { id: mid, lines: lines.length };
}

/* last row with a value in one column (Stock Moves has a header formula in B that fills the column) */
function lastFilled_(sh, col) {
  const v = sh.getRange(1, col, Math.max(1, sh.getLastRow()), 1).getValues();
  for (let i = v.length - 1; i >= 0; i--) if (String(v[i][0]).trim()) return i + 1;
  return 1;
}

/* Demo counter: plays per demo product and customers activated, saved from a phone (at Close day or with Save). */
function recordDemo_(id, d) {
  d = d || {};
  const did = idCheck_(d.id, 'demo entry');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ev = openEventForWrite_(id);
    const ss = openSS_(ev.sheetId);
    const sh = lateTab_(ss, 'Demos');
    if (alreadyIn_(sh, did)) return { id: did };
    const names = {};
    getInventory_(id).items.forEach(function (it) { names[it.ref] = it.name; });
    const stamp = clientStamp_(d);
    const state = dayState_(ss);
    const day = d.day ? String(d.day) : String(state.tag);
    const by = String(d.by || '').slice(0, 80);
    const rows = [];
    Object.keys(d.plays || {}).forEach(function (ref) {
      const n = Math.round(Number(d.plays[ref]));
      if (n && names[ref]) rows.push([did, stamp, day, ref, names[ref], n, by]); // a negative line corrects taps sent earlier

    });
    const cust = Math.round(Number(d.customers) || 0);
    if (cust) rows.push([did, stamp, day, '', 'Customers activated', cust, by]);
    if (!rows.length) return { id: did, empty: true };
    const start = sh.getLastRow() + 1;
    sh.getRange(start, 1, rows.length, 7).setNumberFormat('@');
    sh.getRange(start, 1, rows.length, 7).setValues(rows);
    return { id: did, lines: rows.length };
  } finally {
    lock.releaseLock();
  }
}

/* plays and customers activated for one business day (or the whole event when day is null) */
function demoTotals_(ss, day) {
  const sh = ss.getSheetByName('Demos');
  const out = { plays: 0, customers: 0, byProduct: {} };
  if (!sh) return out;
  sh.getDataRange().getValues().slice(1).forEach(function (r) {
    if (!String(r[0]).trim()) return;
    if (day != null && Number(r[2]) !== Number(day)) return;
    const n = Number(r[5]) || 0;
    if (!String(r[3]).trim()) { out.customers += n; return; }
    out.plays += n;
    const k = String(r[3]);
    out.byProduct[k] = out.byProduct[k] || { ref: k, name: String(r[4]), plays: 0 };
    out.byProduct[k].plays += n;
  });
  return out;
}

/* Figures for the WhatsApp summary of a business day (the open day, or the given / last closed one). */
function daySummary_(id, dayNumber) {
  const ev = rowToEvent_(findEventRow_(id).values);
  const ss = openSS_(ev.sheetId);
  const settings = readEventSettings_(ev.sheetId);
  const days = needTab_(ss, 'Days').getDataRange().getValues().slice(1).filter(function (r) { return String(r[0]).trim(); });
  let row = dayNumber ? days.filter(function (r) { return Number(r[0]) === Number(dayNumber); })[0] : days[days.length - 1];
  const from = row ? String(row[2]) : '0000';
  const to = row && String(row[19]) === 'Closed' ? String(row[4]) : nowStamp_();
  let sales = 0, online = 0, units = 0, returns = 0;
  const tickets = {}, prods = {}, sellers = {};
  ss.getSheetByName('Sales').getDataRange().getValues().slice(1).forEach(function (r) {
    if (!String(r[0]).trim() || String(r[20] || '').trim()) return;
    const st = saleStamp_(r);
    if (st < from || st > to) return;
    const t = Number(r[11]) || 0, q = Number(r[8]) || 0;
    sales += t; units += q;
    if (t < 0) returns += -t;
    if (Number(r[1]) === 1) online += Number(r[13]) || 0;
    if (q > 0 && !String(r[24] || '').trim()) tickets[String(r[0])] = true;
    const k = String(r[5]);
    prods[k] = prods[k] || { name: String(r[6]), units: 0, sales: 0 };
    prods[k].units += q; prods[k].sales = round2_(prods[k].sales + t);
    const sels = sellersOf_(r[4]);
    (sels.length ? sels : ['']).forEach(function (se) {
      sellers[se] = sellers[se] || { name: se, units: 0, sales: 0 };
      sellers[se].units = Math.round((sellers[se].units + q / Math.max(1, sels.length)) * 100) / 100;
      sellers[se].sales = round2_(sellers[se].sales + t / Math.max(1, sels.length));
    });
  });
  const dayNo = row ? Number(row[0]) : null;
  const demo = dayNo ? demoTotals_(ss, dayNo) : { plays: 0, customers: 0, byProduct: {} };
  const refills = readRefills_(ss).filter(function (x) { return dayNo && Number(x.day) === dayNo; });
  const custSh = ss.getSheetByName('Customers');
  const contacts = custSh ? custSh.getDataRange().getValues().slice(1).filter(function (r) { return String(r[0]).trim() && dayNo && Number(r[8]) === dayNo; }).length : 0;
  const n = Object.keys(tickets).length;
  return {
    event: ev.name, venue: ev.venue, day: dayNo, date: row ? String(row[1]) : nowStamp_().slice(0, 10),
    status: row ? String(row[19]) : 'Not started', openedAt: row ? String(row[2]) : '', closedAt: row ? String(row[4]) : '',
    sales: round2_(sales), online: round2_(online), cash: round2_(sales - online), units: units, tickets: n, avgTicket: n ? round2_(sales / n) : 0,
    returns: round2_(returns),
    targetQty: Number(settings['Daily Target Qty']) || null, targetSales: Number(settings['Daily Target Sales (USD)']) || null,
    products: Object.keys(prods).map(function (k) { return prods[k]; }).filter(function (p) { return p.units > 0; })
      .sort(function (a, b) { return b.units - a.units || b.sales - a.sales; }).slice(0, 6),
    sellers: Object.keys(sellers).map(function (k) { return sellers[k]; }).filter(function (p) { return p.name; }).sort(function (a, b) { return b.sales - a.sales; }),
    demoPlays: demo.plays, customersActivated: demo.customers, contacts: contacts,
    demoTop: Object.keys(demo.byProduct).map(function (k) { return demo.byProduct[k]; }).sort(function (a, b) { return b.plays - a.plays; }).slice(0, 5),
    refills: refills.map(function (x) { return { by: x.by, note: x.note, lines: x.lines.map(function (l) { return { name: l.name, qty: l.qty }; }) }; }),
    cashDiffUsd: row && row[12] !== '' ? Number(row[12]) : null, cashDiffLbp: row && row[13] !== '' ? Number(row[13]) : null,
    stockDiff: row && row[14] !== '' ? Number(row[14]) : null, notes: row ? String(row[20] || '') : ''
  };
}

/* Events home: one line per running event (today's sales, drawer, people on shift, warnings). */
function overview_() {
  const today = nowStamp_().slice(0, 10);
  const warnUsd = Number(masterSetting_('CASH_WARN_USD')) || 0, warnLbp = Number(masterSetting_('CASH_WARN_LBP')) || 0;
  return listEvents_().filter(function (ev) {
    return ev.status === 'Open' && ev.sheetId && ev.startDate <= today && today <= ev.endDate;
  }).map(function (ev) {
    try {
      const ss = openSS_(ev.sheetId);
      const s = readEventSettings_(ev.sheetId);
      let sales = 0, units = 0;
      const tickets = {};
      ss.getSheetByName('Sales').getDataRange().getValues().slice(1).forEach(function (r) {
        if (!String(r[0]).trim() || String(r[20] || '').trim() || dateStr_(r[2]) !== today) return;
        sales += Number(r[11]) || 0; units += Number(r[8]) || 0;
        if ((Number(r[8]) || 0) > 0 && !String(r[24] || '').trim()) tickets[String(r[0])] = true;
      });
      const cash = expectedCash_(ss, s, null);
      const day = dayState_(ss);
      const refills = readRefills_(ss).filter(function (x) { return x.status !== 'Done'; }).length;
      return { id: ev.id, name: ev.name, sales: round2_(sales), units: units, tickets: Object.keys(tickets).length,
        cash: cash, cashWarn: (warnUsd && cash.usd > warnUsd) || (warnLbp && cash.lbp > warnLbp),
        dayOpen: day.open, dayNumber: day.open ? day.number : day.next - 1, onShift: openShifts_(ss).map(function (x) { return x.name; }),
        refills: refills, targetSales: Number(s['Daily Target Sales (USD)']) || null, targetQty: Number(s['Daily Target Qty']) || null };
    } catch (e) {
      return { id: ev.id, name: ev.name, error: String(e && e.message || e) };
    }
  });
}

/* ------------------------------------------------------------------ catalogue extras: barcodes, names (cached 6 h) */

function cachedJson_(key, seconds, build) {
  const cache = CacheService.getScriptCache();
  const head = cache.get(key + '_n');
  if (head !== null) {
    const keys = [];
    for (let i = 0; i < Number(head); i++) keys.push(key + '_' + i);
    const got = cache.getAll(keys);
    let json = '', complete = true;
    keys.forEach(function (k) { if (got[k] == null) complete = false; else json += got[k]; });
    if (complete) { try { return JSON.parse(json); } catch (e) { /* rebuild */ } }
  }
  const value = build();
  const json = JSON.stringify(value);
  const chunks = {};
  let n = 0;
  for (let i = 0; i < json.length; i += 90000) chunks[key + '_' + (n++)] = json.slice(i, i + 90000);
  chunks[key + '_n'] = String(n);
  try { cache.putAll(chunks, seconds); } catch (e) { /* cache is a bonus */ }
  return value;
}

/* every barcode of the SHN Catalogue (Barcode (Latest), Barcode 2, 3, 4), by Ref Code */
function catalogueBarcodes_() {
  return cachedJson_('barcodes', 21600, function () {
    const sheet = openSS_(String(masterSetting_('CATALOG_SHEET_ID')).trim()).getSheets()[0];
    const values = sheet.getDataRange().getValues();
    const head = values[0].map(normKey_);
    const refIx = head.indexOf(normKey_(CATALOG_COLS.ref));
    const cols = [];
    head.forEach(function (h, i) { if (/^barcode/.test(h)) cols.push(i); });
    const map = {};
    values.slice(1).forEach(function (r) {
      const ref = String(r[refIx] || '').trim();
      if (!ref) return;
      cols.forEach(function (c) {
        const raw = r[c];
        const code = typeof raw === 'number' ? raw.toFixed(0) : String(raw || '').replace(/\s+/g, '').trim();
        if (!code || code === '0') return;
        map[ref] = map[ref] || [];
        if (map[ref].indexOf(code) < 0) map[ref].push(code);
      });
    });
    return map;
  });
}

let BARCODES_ = null;
function barcodesOf_(ref) {
  if (BARCODES_ === null) { try { BARCODES_ = catalogueBarcodes_(); } catch (e) { BARCODES_ = {}; } }
  return BARCODES_[ref] || [];
}

function withBarcodes_(inv) {
  inv.items.forEach(function (it) { it.barcodes = barcodesOf_(it.ref); });
  return inv;
}

function catalogueNames_() {
  return cachedJson_('catnames', 21600, function () { return loadCatalogue_().map(function (r) { return r[0]; }); });
}

/* v1.30: the names in a Seller cell ("Maya + Rami" when a sale was shared) */
function sellersOf_(v) {
  const out = [];
  String(v || '').split(/\s*\+\s*/).forEach(function (n) { n = n.trim(); if (n && out.indexOf(n) < 0) out.push(n); });
  return out;
}

/* For the management tabs: cash, shifts and pay, counts, days. */
function eventReport_(id) {
  const ev = rowToEvent_(findEventRow_(id).values);
  const ss = openSS_(ev.sheetId);
  const settings = readEventSettings_(ev.sheetId);
  const staff = readStaff_(ss);
  const byName = {};
  staff.forEach(function (p) { byName[p.name] = p; });
  const sales = ss.getSheetByName('Sales').getDataRange().getValues().slice(1);

  // cash
  let recvUsd = 0, recvLbp = 0, chUsd = 0, chLbp = 0, online = 0;
  sales.forEach(function (r) {
    if (Number(r[1]) !== 1 || String(r[20] || '').trim()) return;
    recvUsd += Number(r[14]) || 0; recvLbp += Number(r[15]) || 0;
    chUsd += Number(r[16]) || 0; chLbp += Number(r[17]) || 0; online += Number(r[13]) || 0;
  });
  const cashRows = (ss.getSheetByName('Cash') ? ss.getSheetByName('Cash').getDataRange().getValues().slice(1) : []).filter(function (r) { return String(r[0]).trim(); });
  const handovers = cashRows.filter(function (r) { return String(r[2]) === 'Handover' || String(r[2]) === 'Cash In'; }).map(function (r) {
    return { at: String(r[1]), usd: Number(r[3]) || 0, lbp: Number(r[4]) || 0, by: String(r[5]), to: String(r[6]), note: String(r[7]), day: r[13],
      cashIn: String(r[2]) === 'Cash In' };
  });
  const counts = cashRows.filter(function (r) { return String(r[2]) === 'Count'; }).map(function (r) {
    return { at: String(r[1]), usd: Number(r[3]) || 0, lbp: Number(r[4]) || 0, by: String(r[5]), expUsd: Number(r[8]) || 0, expLbp: Number(r[9]) || 0,
      diffUsd: Number(r[10]) || 0, diffLbp: Number(r[11]) || 0, purpose: String(r[12]), day: r[13] };
  });

  // commission per seller per day, on the price actually paid; a shared sale gives each seller a share of their own rate
  const comm = {}, unitsBy = {};
  sales.forEach(function (r) {
    if (String(r[20] || '').trim()) return;
    const q = Number(r[8]) || 0;
    if (!q) return;
    const names = sellersOf_(r[4]);
    const unitPaid = Math.abs(Number(r[11]) || 0) / Math.abs(q);
    names.forEach(function (n) {
      const p = byName[n];
      if (!p) return;
      const rate = unitPaid >= commissionThreshold_(settings, p) ? p.commissionOver : p.commissionUnder;
      const k = dateStr_(r[2]) + '|' + p.name;
      comm[k] = (comm[k] || 0) + rate * q / names.length;
      unitsBy[k] = (unitsBy[k] || 0) + q / names.length;
    });
  });
  Object.keys(comm).forEach(function (k) { comm[k] = round2_(comm[k]); unitsBy[k] = Math.round(unitsBy[k] * 100) / 100; });

  // shifts → hours per person per day
  const shiftRows = ss.getSheetByName('Shifts').getDataRange().getValues().slice(1).filter(function (r) { return String(r[1]).trim(); });
  const days = {};
  shiftRows.forEach(function (r, i) {
    const k = dateStr_(r[0]) + '|' + String(r[1]).trim();
    const d = days[k] = days[k] || { date: dateStr_(r[0]), name: String(r[1]).trim(), shifts: [], hours: 0, notes: [], open: false };
    // times may have been fixed by hand in the sheet: work the hours out again from them
    const cin = shiftStamp_(r[2], d.date), cout = shiftStamp_(r[3], d.date);
    let hours = Number(r[4]) || 0;
    if (cin && cout) {
      let ms = parseStamp_(cout) - parseStamp_(cin);
      if (ms < 0 && cout.slice(0, 10) === cin.slice(0, 10)) ms += 86400000;
      hours = Math.max(0, Math.round(ms / 36000) / 100);
    }
    const auto = stillAuto_(ev, r, cin, cout);
    d.shifts.push({ in: cin ? cin.slice(11) : String(r[2]).slice(11), out: cout ? cout.slice(11) : String(r[3]).slice(11), hours: hours, row: i + 2, auto: auto });
    d.hours = round2_(d.hours + hours);
    const note = auto ? String(r[5] || '') : noAutoNote_(r[5]);
    if (note.trim()) d.notes.push(note);
    if (String(r[2]).trim() && !String(r[3]).trim()) d.open = true;
  });
  Object.keys(comm).forEach(function (k) {
    if (!days[k]) { const parts = k.split('|'); days[k] = { date: parts[0], name: parts[1], shifts: [], hours: 0, notes: [], open: false }; }
  });
  const pay = Object.keys(days).map(function (k) {
    const d = days[k];
    const p = byName[d.name] || { hourlyRate: 0 };
    d.rate = p.hourlyRate;
    d.hoursCost = round2_(d.hours * p.hourlyRate);
    d.commission = comm[k] || 0;
    d.units = unitsBy[k] || 0;
    d.pay = round2_(d.hoursCost + d.commission);
    return d;
  }).sort(function (a, b) { return a.date === b.date ? (a.name < b.name ? -1 : 1) : (a.date < b.date ? 1 : -1); });

  // latest stock count per product
  const countRows = ss.getSheetByName('Counts') ? ss.getSheetByName('Counts').getDataRange().getValues().slice(1).filter(function (r) { return String(r[0]).trim(); }) : [];
  const lastCount = {};
  countRows.forEach(function (r) {
    lastCount[String(r[2])] = { at: String(r[1]), by: String(r[10]), purpose: String(r[11]), diffSellable: r[6] === '' ? null : Number(r[6]), diffDemo: r[9] === '' ? null : Number(r[9]) };
  });
  const dayRows = ss.getSheetByName('Days') ? ss.getSheetByName('Days').getDataRange().getValues().slice(1).filter(function (r) { return String(r[0]).trim(); }) : [];

  return {
    cash: {
      opening: { usd: Number(settings['Opening Cash USD']) || 0, lbp: Number(settings['Opening Cash LBP']) || 0 },
      received: { usd: round2_(recvUsd), lbp: Math.round(recvLbp) }, given: { usd: round2_(chUsd), lbp: Math.round(chLbp) },
      handedOver: { usd: round2_(handovers.reduce(function (a, h) { return a + (h.cashIn ? 0 : h.usd); }, 0)), lbp: handovers.reduce(function (a, h) { return a + (h.cashIn ? 0 : h.lbp); }, 0) },
      cashIn: { usd: round2_(handovers.reduce(function (a, h) { return a + (h.cashIn ? h.usd : 0); }, 0)), lbp: handovers.reduce(function (a, h) { return a + (h.cashIn ? h.lbp : 0); }, 0) },
      expected: expectedCash_(ss, settings, null), online: round2_(online), handovers: handovers.reverse(), counts: counts.reverse()
    },
    pay: pay,
    lastCount: lastCount,
    days: dayRows.map(function (r) {
      return { day: r[0], date: String(r[1]), openedAt: String(r[2]), openedBy: String(r[3]), closedAt: String(r[4]), closedBy: String(r[5]),
        openCashUsd: r[6], openCashLbp: r[7], openStock: r[8], closeCashUsd: r[9], closeCashLbp: r[10], closeStock: r[11],
        varUsd: r[12], varLbp: r[13], varStock: r[14], demoMissing: r[15], sales: r[16], online: r[17], units: r[18], status: String(r[19]),
        notes: String(r[20] || ''), demoPlays: r[21] === undefined ? '' : r[21], customersActivated: r[22] === undefined ? '' : r[22],
        skipped: r[23] === undefined ? '' : String(r[23] || '') };
    }).reverse(),
    refills: readRefills_(ss),
    customers: (ss.getSheetByName('Customers') ? ss.getSheetByName('Customers').getDataRange().getValues().slice(1) : [])
      .filter(function (r) { return String(r[0]).trim(); }).map(function (r) {
        return { at: String(r[1]), name: String(r[2]), phone: String(r[3]), email: String(r[4]), note: String(r[5]), saleId: String(r[6]), by: String(r[7]) };
      }).reverse(),
    demo: demoTotals_(ss, null),
    fxRate: Number(settings['Exchange Rate (LBP per USD)']) || 0
  };
}

/* ------------------------------------------------------------------ expenses, P&L, dashboard, Sales Tracker */

function readExpenses_(ss, fx) {
  const sh = ss.getSheetByName('Expenses');
  if (!sh) return [];
  return sh.getDataRange().getValues().slice(1).filter(function (r) { return String(r[2] || r[3]).trim(); }).map(function (r, i) {
    const usd = Number(r[4]) || 0, lbp = Number(r[5]) || 0;
    const tank = Number(r[8]) || 0, kmTank = Number(r[9]) || 0, km = Number(r[10]) || 0;
    return { id: String(r[0] || ''), row: i + 2, date: dateStr_(r[1]), type: String(r[2] || 'Other'), description: String(r[3] || ''),
      usd: usd, lbp: lbp, total: round2_(usd + (fx ? lbp / fx : 0)),
      transport: tank && kmTank && km ? { tank: tank, kmTank: kmTank, km: km } : null };
  });
}

/* v1.27: a transport entry carries its inputs (tank price, km per tank, km driven); the amount is worked out here */
function addExpense_(id, e, editId) {
  e = e || {};
  const ev = rowToEvent_(findEventRow_(id).values);
  const ss = openSS_(ev.sheetId);
  const sh = needTab_(ss, 'Expenses');
  ensureHeaders_(sh, EVENT_TABS.filter(function (t) { return t[0] === 'Expenses'; })[0][1]);
  const fx = Number(readEventSettings_(ev.sheetId)['Exchange Rate (LBP per USD)']) || 0;
  let usd = round2_(Math.max(0, Number(e.usd) || 0)), lbp = Math.max(0, Math.round(Number(e.lbp) || 0));
  let type = String(e.type || 'Other').trim().slice(0, 40) || 'Other';
  let desc = String(e.description || '').slice(0, 200);
  let tr = ['', '', ''];
  if (e.transport) {
    const tank = round2_(Number(e.transport.tank) || 0), kmTank = Number(e.transport.kmTank) || 0, km = Number(e.transport.km) || 0;
    if (!(tank > 0) || !(kmTank > 0) || !(km > 0)) throw userError_('Fill the tank price, km per tank and km driven.', 'invalid');
    usd = round2_(km * tank / kmTank); lbp = 0; type = 'Transport';
    desc = fmtNum_(km) + ' km · $' + fmtNum_(tank) + '/tank · ' + fmtNum_(kmTank) + ' km/tank';
    tr = [tank, kmTank, km];
  }
  if (!usd && !lbp) throw userError_('Enter an amount.', 'invalid');
  const date = isIsoDate_(String(e.date || '')) ? String(e.date) : nowStamp_().slice(0, 10);
  let r = 0, xid = '';
  if (editId) {
    const rows = sh.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) if (String(rows[i][0]) === String(editId)) { r = i + 1; xid = String(editId); break; }
    if (!r) throw userError_('Expense not found.', 'not_found');
  } else {
    xid = 'X' + Date.now().toString(36).toUpperCase() + Math.random().toString(36).slice(2, 5).toUpperCase();
    r = sh.getLastRow() + 1;
  }
  sh.getRange(r, 1, 1, 2).setNumberFormat('@');
  sh.getRange(r, 1, 1, 11).setValues([[xid, date, type, desc, usd, lbp, round2_(usd + (fx ? lbp / fx : 0)), nowStamp_()].concat(tr)]);
  expensesLive_(ss, r, r);
  return { id: xid, date: date, type: type, usd: usd, lbp: lbp };
}

function fmtNum_(n) {
  const x = Math.round(Number(n) * 100) / 100;
  const p = String(x).split('.');
  return p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (p[1] ? '.' + p[1] : '');
}

function deleteExpense_(id, xid) {
  const ev = rowToEvent_(findEventRow_(id).values);
  const sh = needTab_(openSS_(ev.sheetId), 'Expenses');
  const rows = sh.getDataRange().getValues();
  for (let i = rows.length - 1; i >= 1; i--) {
    if (String(rows[i][0]) === String(xid)) { sh.deleteRow(i + 1); return true; }
  }
  throw userError_('Expense not found.', 'not_found');
}

function fmtTrackerDate_(iso) {
  const m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p = String(iso).split('-');
  return p.length === 3 ? Number(p[2]) + '-' + m[Number(p[1]) - 1] + '-' + p[0].slice(2) : String(iso);
}

/* The P&L (and dashboard figures). With writeSheet, also rewrites the P&L and Sales Tracker tabs. */
/* v1.30: day = one date only (the Dashboard's day selector); the sheet is not written then */
function pnl_(id, writeSheet, day) {
  const ev = rowToEvent_(findEventRow_(id).values);
  const ss = openSS_(ev.sheetId);
  const settings = readEventSettings_(ev.sheetId);
  const fx = Number(settings['Exchange Rate (LBP per USD)']) || 0;
  const cogsPct = Number(settings['COGS %']) || 0;
  const inv = getInventory_(id);
  const items = {};
  inv.items.forEach(function (it) { items[it.ref] = it; });
  const sales = ss.getSheetByName('Sales').getDataRange().getValues().slice(1).filter(function (r) { return String(r[0]).trim() && !String(r[20] || '').trim() && (!day || dateStr_(r[2]) === day); });

  let total = 0, shn = 0, ext = 0, vat = 0, online = 0, units = 0, returns = 0, discounts = 0;
  const byChannel = { Whish: 0, Card: 0, other: 0 };
  const byDay = {}, byCat = {}, byProduct = {}, bySeller = {}, byPartner = {}, byFam = {}, tickets = {};
  sales.forEach(function (r) {
    const ref = String(r[5]), q = Number(r[8]) || 0, t = Number(r[11]) || 0, it = items[ref];
    const isExt = it ? it.consignment : /^C\d+$/.test(ref);
    total += t; units += q; vat += Number(r[19]) || 0;
    if (Number(r[1]) === 1) {
      online += Number(r[13]) || 0;
      byChannel[channelOf_(r[12]) || 'other'] += Number(r[13]) || 0;
    }
    if (t < 0) returns += -t;
    discounts += Math.max(0, (Number(r[9]) || 0) * q - t) * (q > 0 ? 1 : 0);
    if (isExt) {
      ext += t;
      const partner = (it && it.partner) || 'External';
      const pp = byPartner[partner] = byPartner[partner] || { partner: partner, units: 0, sales: 0, owed: 0 };
      pp.units += q; pp.sales = round2_(pp.sales + t);
      if (it && it.payType === 'Fixed') pp.owed = round2_(pp.owed + it.payValue * q);
      else if (it && it.payType === '%') pp.owed = round2_(pp.owed + t * it.payValue / 100);
    } else shn += t;
    const d = dateStr_(r[2]);
    const day = byDay[d] = byDay[d] || { date: d, sales: 0, units: 0, tickets: {} };
    day.sales = round2_(day.sales + t); day.units += q;
    if (q > 0 && !String(r[24] || '').trim()) day.tickets[String(r[0])] = true;
    const cat = String(r[7] || 'Other');
    const c = byCat[cat] = byCat[cat] || { name: cat, sales: 0, units: 0 };
    c.sales = round2_(c.sales + t); c.units += q;
    const fam = String(r[25] || (it && it.family) || '').trim();
    if (fam) { const fm = byFam[fam] = byFam[fam] || { name: fam, sales: 0, units: 0 }; fm.sales = round2_(fm.sales + t); fm.units += q; }
    const pr = byProduct[ref] = byProduct[ref] || { ref: ref, name: String(r[6]), sales: 0, units: 0 };
    pr.sales = round2_(pr.sales + t); pr.units += q;
    const sels = sellersOf_(r[4]);
    (sels.length ? sels : ['']).forEach(function (sel) {
      const se = bySeller[sel] = bySeller[sel] || { name: sel, sales: 0, units: 0 };
      se.sales = round2_(se.sales + t / Math.max(1, sels.length)); se.units = Math.round((se.units + q / Math.max(1, sels.length)) * 100) / 100;
    });
    if (q > 0 && !String(r[24] || '').trim()) tickets[String(r[0])] = true;
  });
  const report = eventReport_(id);
  const staffCost = round2_(report.pay.reduce(function (a, p) { return a + p.pay; }, 0));
  const expenses = readExpenses_(ss, fx);
  const byType = {};
  expenses.forEach(function (e) { byType[e.type] = round2_((byType[e.type] || 0) + e.total); });
  const expTotal = round2_(expenses.reduce(function (a, e) { return a + e.total; }, 0));
  const cogs = round2_(shn * cogsPct / 100);
  const partnersOwed = round2_(Object.keys(byPartner).reduce(function (a, k) { return a + byPartner[k].owed; }, 0));
  total = round2_(total);
  const gross = round2_(total - cogs - partnersOwed);
  const net = round2_(gross - staffCost - expTotal);

  // weekday / weekend and targets
  const days = Object.keys(byDay).sort().map(function (k) {
    const d = byDay[k];
    const wd = new Date(k + 'T12:00:00Z').getUTCDay();
    return { date: k, sales: d.sales, units: d.units, tickets: Object.keys(d.tickets).length, weekend: wd === 0 || wd === 6 };
  });
  const avg = function (list, f) { return list.length ? round2_(list.reduce(function (a, x) { return a + f(x); }, 0) / list.length) : 0; };
  const nTickets = Object.keys(tickets).length;
  const out = {
    cogsPct: cogsPct, fxRate: fx,
    lines: { sales: total, shnSales: round2_(shn), externalSales: round2_(ext), vatIncluded: round2_(vat), returns: round2_(returns),
      cogs: cogs, partnersOwed: partnersOwed, gross: gross, staffCost: staffCost,
      staffCommission: round2_(report.pay.reduce(function (a, x) { return a + (x.commission || 0); }, 0)), expenses: expTotal, expensesByType: byType,
      net: net, netPct: total ? round2_(net / total * 100) : 0 },
    partners: Object.keys(byPartner).map(function (k) { return byPartner[k]; }),
    expenses: expenses.reverse(),
    expenseTypes: String(masterSetting_('EXPENSE_TYPES') || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean),
    dashboard: {
      sales: total, units: units, tickets: nTickets, avgTicket: nTickets ? round2_(total / nTickets) : 0,
      online: round2_(online), cash: round2_(total - online), discounts: round2_(discounts),
      onlineWhish: round2_(byChannel.Whish), onlineCard: round2_(byChannel.Card), onlineOther: round2_(byChannel.other),
      days: days, avgPerDay: avg(days, function (d) { return d.sales; }), avgUnitsPerDay: avg(days, function (d) { return d.units; }),
      weekday: { days: days.filter(function (d) { return !d.weekend; }).length, avgSales: avg(days.filter(function (d) { return !d.weekend; }), function (d) { return d.sales; }) },
      weekend: { days: days.filter(function (d) { return d.weekend; }).length, avgSales: avg(days.filter(function (d) { return d.weekend; }), function (d) { return d.sales; }) },
      families: Object.keys(byFam).map(function (k) { return byFam[k]; }).sort(function (a, b) { return b.sales - a.sales || b.units - a.units; }),
      categories: Object.keys(byCat).map(function (k) { return byCat[k]; }).sort(function (a, b) { return b.sales - a.sales; }),
      products: Object.keys(byProduct).map(function (k) { return byProduct[k]; }).sort(function (a, b) { return b.units - a.units || b.sales - a.sales; }).slice(0, 15),
      sellers: Object.keys(bySeller).map(function (k) { return bySeller[k]; }).sort(function (a, b) { return b.sales - a.sales; }),
      targetQty: settings['Daily Target Qty'] === '' ? null : Number(settings['Daily Target Qty']) || null,
      targetSales: settings['Daily Target Sales (USD)'] === '' ? null : Number(settings['Daily Target Sales (USD)']) || null
    }
  };
  let demoDay = null;
  if (day) {
    const dr = ss.getSheetByName('Days') ? ss.getSheetByName('Days').getDataRange().getValues().slice(1).filter(function (r) { return String(r[1]) === day || dateStr_(r[1]) === day; })[0] : null;
    demoDay = dr ? Number(dr[0]) : -1;
  }
  const demo = demoDay === -1 ? { plays: 0, customers: 0, byProduct: {} } : demoTotals_(ss, demoDay);
  out.dashboard.day = day || '';
  out.dashboard.demoPlays = demo.plays;
  out.dashboard.customersActivated = demo.customers;
  out.dashboard.demoProducts = Object.keys(demo.byProduct).map(function (k) { return demo.byProduct[k]; }).sort(function (a, b) { return b.plays - a.plays; });
  if (writeSheet) {
    writeReportTabs_(ss, ev, out, sales, items);
    // per-day averages kept in the master sheet, for break-even forecasts of later events
    try {
      const f = findEventRow_(id);
      f.sheet.getRange(f.row, 14, 1, 3).setValues([[days.length, out.dashboard.avgUnitsPerDay, out.dashboard.avgPerDay]]);
      f.sheet.getRange(f.row, 18, 1, 4).setValues([[out.dashboard.units, out.dashboard.sales, demo.customers, out.lines.netPct]]);
    } catch (e) { console.error(e); }
  }
  return out;
}

function writeReportTabs_(ss, ev, p, sales, items) {
  const L = p.lines;
  const sh = ss.getSheetByName('P&L');
  if (sh) {
    // v1.35: live formulas over Sales, Expenses and Shifts; only the labels (expense types, partners) and the commissions
    // are refreshed by the app (at each day close and Refresh in the portal)
    const S = lettersOf_(ss.getSheetByName('Sales'));
    const SR = function (h, d) { return colRange_('Sales', S(h, d)); };
    const TOT = SR('Line Total (USD)', 12), VOID = SR('Void', 21), REF = SR('Ref Code', 6), QTY = SR('Qty', 9), VAT = SR('VAT (USD)', 20);
    const lst = ss.getSheetByName('Listing');
    const lc = lst ? colsOf_(lst) : null;
    const ext = lc && lc('External Product') ? lc('External Product') + 1 : 0; // the external products' Ref Code
    const XR = ext ? colRange_('Listing', colLetter_(ext)) : '';
    const XT = ext ? "'Listing'!$" + colLetter_(ext) + '$2:$' + colLetter_(ext + 7) : '';
    const exS = ss.getSheetByName('Expenses') ? lettersOf_(ss.getSheetByName('Expenses')) : null;
    const shS = ss.getSheetByName('Shifts') && isEventShifts_(ss.getSheetByName('Shifts')) ? lettersOf_(ss.getSheetByName('Shifts')) : null;
    const rows = [], at = {};
    const add = function (key, label, f, fmt) { rows.push([label, f == null ? '' : f, fmt || '']); if (key) at[key] = rows.length + 1; };
    const B = function (key) { return 'B' + at[key]; };
    const isExt = ext ? '((IFERROR(MATCH(' + REF + ',' + XR + ',0),0)>0)+REGEXMATCH(' + REF + '&"","^C\\d+$")>0)' : 'REGEXMATCH(' + REF + '&"","^C\\d+$")';
    add('sales', 'Sales (VAT included)', '=SUMIFS(' + TOT + ',' + VOID + ',"")');
    add('shn', '  of which SHN products', '=' + 'B2-B4');
    add('ext', '  of which external products', '=IFERROR(ARRAYFORMULA(SUMPRODUCT((' + VOID + '="")*' + isExt + '*IFERROR(' + TOT + '*1,0))),0)');
    add('ret', '  returns refunded (already deducted)', '=-SUMIFS(' + TOT + ',' + VOID + ',"",' + TOT + ',"<0")');
    add('vat', '  VAT included in sales (reporting only)', '=SUMIFS(' + VAT + ',' + VOID + ',"")');
    add('', '', '');
    add('cogs', 'COGS (' + p.cogsPct + '% of SHN product sales)', '=-ROUND(' + 'B3' + "*IFERROR(VLOOKUP(\"COGS %\",'Settings'!$A:$B,2,FALSE),0)/100,2)");
    add('owed', 'Owed to external product partners', p.partners.length ? 'PARTNERS' : 0);
    add('gross', 'Gross margin', '=B2+B' + at.cogs + '+B' + at.owed);
    add('', '', '');
    const hoursF = shS ? 'SUM(' + colRange_('Shifts', shS('Hours Amount (USD)', 7)) + ')' : '0';
    const comm = round2_(Number(L.staffCommission) || 0);
    add('staff', 'Staff pay (hours + commission)', '=-(' + hoursF + '+' + comm + ')');
    add('', '  commissions in it: $' + fmtNum_(comm) + ' (updated at each day close)', '');
    const expRows = [];
    Object.keys(L.expensesByType).sort().forEach(function (k) {
      const f = exS ? '=-SUMIFS(' + colRange_('Expenses', exS('Total USD', 7)) + ',' + colRange_('Expenses', exS('Type', 3)) + ',"' + String(k).replace(/"/g, '""') + '")' : -L.expensesByType[k];
      add('', 'Expenses: ' + k, f); expRows.push(rows.length + 1);
    });
    add('', '', '');
    const netParts = ['B' + at.gross, 'B' + at.staff].concat(expRows.map(function (r) { return 'B' + r; }));
    add('net', 'Net profit', '=' + netParts.join('+'));
    add('netPct', 'Net profit %', '=IF(B2=0,0,B' + at.net + '/B2)', '0.0%');
    add('', '', '');
    const partnerRows = [];
    if (p.partners.length) {
      rows.push(['External products settlement', 'Owed', '', 'Units', 'Sales']);
      p.partners.forEach(function (x) {
        const isP = '(IFERROR(VLOOKUP(' + REF + ',' + XT + ',6,FALSE),"")="' + String(x.partner).replace(/"/g, '""') + '")';
        const type = 'IFERROR(VLOOKUP(' + REF + ',' + XT + ',7,FALSE),"")', val = 'IFERROR(VLOOKUP(' + REF + ',' + XT + ',8,FALSE)*1,0)';
        const k = '(' + VOID + '="")*' + isP;
        rows.push(['  ' + x.partner,
          ext ? '=IFERROR(ARRAYFORMULA(ROUND(SUMPRODUCT(' + k + '*IF(' + type + '="Fixed",' + val + '*IFERROR(' + QTY + '*1,0),IF(' + type + '="%",IFERROR(' + TOT + '*1,0)*' + val + '/100,0))),2)),0)' : x.owed,
          '',
          ext ? '=IFERROR(ARRAYFORMULA(SUMPRODUCT(' + k + '*IFERROR(' + QTY + '*1,0))),0)' : x.units,
          ext ? '=IFERROR(ARRAYFORMULA(SUMPRODUCT(' + k + '*IFERROR(' + TOT + '*1,0))),0)' : x.sales]);
        partnerRows.push(rows.length + 1);
      });
    }
    rows.push(['', ''], ['Live: the figures update as the other tabs change. Labels and commissions refreshed ' + nowStamp_(), '']);
    rows.forEach(function (r) { if (r[1] === 'PARTNERS') r[1] = '=-(' + partnerRows.map(function (x) { return 'B' + x; }).join('+') + ')'; });
    const w = 5;
    const raw = rawOf_(sh);
    raw.getRange(2, 1, Math.max(raw.getLastRow(), rows.length + 1), w).clearContent();
    const vals = rows.map(function (r) { return [r[0], r[1], '', r[3] == null ? '' : r[3], r[4] == null ? '' : r[4]]; });
    raw.getRange(2, 1, vals.length, w).setValues(vals);
    raw.getRange(2, 2, vals.length, 1).setNumberFormat('$#,##0.00;-$#,##0.00');
    raw.getRange(2, 4, vals.length, 1).setNumberFormat('#,##0');
    raw.getRange(2, 5, vals.length, 1).setNumberFormat('$#,##0.00;-$#,##0.00');
    rows.forEach(function (r, i) { if (r[2]) raw.getRange(i + 2, 2).setNumberFormat(r[2]); });
  }
  // Sales Tracker: one line per day and product (SHN products only), in the offline tracker's columns
  const tr = ss.getSheetByName('Sales Tracker');
  if (!tr) return;
  const country = String(masterSetting_('TRACKER_COUNTRY')), channel = String(masterSetting_('TRACKER_CHANNEL')),
    ctype = String(masterSetting_('TRACKER_CHANNEL_TYPE')), wh = String(masterSetting_('TRACKER_WAREHOUSE'));
  const agg = {}, order = [];
  sales.forEach(function (r) {
    const ref = String(r[5]), it = items[ref];
    if ((it && it.consignment) || /^C\d+$/.test(ref)) return;
    const d = dateStr_(r[2]);
    const k = d + '|' + ref;
    if (!agg[k]) { agg[k] = { date: d, ref: ref, name: String(r[6]), qty: 0, total: 0 }; order.push(k); }
    agg[k].qty += Number(r[8]) || 0;
    agg[k].total = round2_(agg[k].total + (Number(r[11]) || 0));
  });
  const out = order.filter(function (k) { return agg[k].qty !== 0 || agg[k].total !== 0; }).sort().map(function (k) {
    const a = agg[k], sd = fmtTrackerDate_(a.date), dl = typeof a.date === 'string' ? a.date : '';
    const unit = a.qty ? round2_(a.total / a.qty) : 0;
    const dt = new Date(dl + 'T12:00:00Z');
    const dayLabel = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()] + ', ' + ('0' + dt.getUTCDate()).slice(-2) + '-' +
      ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][dt.getUTCMonth()];
    return [dayLabel, a.ref, a.name, a.qty, a.total, country, channel, ctype, wh, '', sd, sd, '',
      ev.name, ev.name, '', a.ref, a.name, a.qty, unit, 'USD', a.total, 0];
  });
  tr.getRange(2, 1, Math.max(tr.getLastRow(), out.length + 1), 23).clearContent();
  if (out.length) {
    tr.getRange(2, 1, out.length, 23).setNumberFormat('@');
    tr.getRange(2, 4, out.length, 1).setNumberFormat('#,##0');
    tr.getRange(2, 5, out.length, 1).setNumberFormat('#,##0.00');
    tr.getRange(2, 19, out.length, 1).setNumberFormat('#,##0');
    tr.getRange(2, 20, out.length, 1).setNumberFormat('#,##0.00');
    tr.getRange(2, 22, out.length, 2).setNumberFormat('#,##0.00');
    tr.getRange(2, 1, out.length, 23).setValues(out);
  }
}

/* Errors from phones, laptops and the server land in the master sheet's Errors tab. */
function logError_(e) {
  const cache = CacheService.getScriptCache();
  const key = 'errlog_' + Utilities.formatDate(new Date(), tz_(), 'yyyyMMddHH');
  const n = Number(cache.get(key) || 0);
  if (n >= 200) return; // flood guard
  cache.put(key, String(n + 1), 3600);
  const ss = master_();
  let sh = ss.getSheetByName('Errors');
  if (!sh) {
    sh = ss.insertSheet('Errors');
    writeHeader_(sh, ['Time', 'Event ID', 'Where', 'Device', 'App Version', 'Message', 'Details']);
  }
  const clip = function (v, n2) { return String(v == null ? '' : v).slice(0, n2); };
  sh.appendRow([Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd HH:mm:ss'), clip(e.eventId, 40), clip(e.where, 120),
    clip(e.device, 200), clip(e.version || APP_VERSION, 20), clip(e.message, 500), clip(e.details, 2000)]);
}

/* ------------------------------------------------------------------ v1.31 forgotten clock-outs: a shift still open
   AUTO_CLOSE_HOURS after that day's closing time (event Info) ends at that time, flagged for the manager to fix;
   then, with nobody left in, the day closes automatically. Runs on clock-ins, phone loads and an hourly timer. */
function shiftCutoff_(ev, startStamp) {
  const date = String(startStamp).slice(0, 10);
  const days = (ev.info && ev.info.days) || [];
  const d = days.filter(function (x) { return x.date === date; })[0];
  let base;
  if (d && d.close) {
    base = new Date(Number(parseStamp_(date + ' ' + d.close)));
    if (d.open && d.close <= d.open) base = new Date(base.getTime() + 24 * 3600000); // closes after midnight (00:00, 01:00…)
  } else {
    base = new Date(Number(parseStamp_(String(startStamp).slice(0, 16))) + 12 * 3600000); // no hours in Info: 12 hours after clock-in
  }
  return new Date(base.getTime() + AUTO_CLOSE_HOURS * 3600000);
}
/* v1.34: a shift is still "auto, please check" only while its clock-out is the automatic time; once someone fixes it, the flag goes */
const AUTO_NOTE = 'Auto clock-out, please check';
function stillAuto_(ev, r, cin, cout) {
  if (!/Auto clock-out/.test(String(r[5] || ''))) return false;
  if (!cin || !cout) return !!cout;
  try { return Utilities.formatDate(shiftCutoff_(ev, cin), tz_(), 'yyyy-MM-dd HH:mm') === cout; } catch (e) { return true; }
}
function noAutoNote_(v) {
  return String(v || '').split(' | ').filter(function (x) { return !/^Auto clock-out/.test(x.trim()); }).join(' | ');
}
function autoClockOut_(id, ev, ss, now) {
  const sh = ss.getSheetByName('Shifts');
  if (!sh) return 0;
  try { shiftsFillMissing_(ss); } catch (e) { Logger.log('hours formulas: ' + e); }
  const rows = sh.getDataRange().getValues();
  // fixed by hand since: take the note off
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!/Auto clock-out/.test(String(r[5] || ''))) continue;
    const dt = dateStr_(r[0]), cin = shiftStamp_(r[2], dt), cout = shiftStamp_(r[3], dt);
    if (cout && !stillAuto_(ev, r, cin, cout)) { sh.getRange(i + 1, 6).setValue(noAutoNote_(r[5])); r[5] = noAutoNote_(r[5]); }
  }
  const last = {};
  for (let i = 1; i < rows.length; i++) { const n = String(rows[i][1] || '').trim(); if (n) last[n] = i; }
  let n = 0, latest = null;
  Object.keys(last).forEach(function (name) {
    const i = last[name], r = rows[i];
    if (!String(r[2] || '').trim() || String(r[3] || '').trim()) return;
    const cut = shiftCutoff_(ev, String(r[2]));
    if (now < cut) return;
    const stamp = Utilities.formatDate(cut, tz_(), 'yyyy-MM-dd HH:mm');
    const start = Number(parseStamp_(String(r[2]).slice(0, 16)));
    const hours = round2_(Math.max(0, (cut.getTime() - start) / 3600000));
    sh.getRange(i + 1, 4, 1, 3).setValues([[stamp, hours, [String(r[5] || ''), AUTO_NOTE].filter(Boolean).join(' | ')]]);
    shiftsLive_(ss, i + 1, i + 1);
    n++;
    if (!latest || cut > latest) latest = cut;
  });
  const day = dayState_(ss);
  if (n) {
    if (day.open && !openShifts_(ss).length) {
      closeDay_(id, ss, day, Utilities.formatDate(latest, tz_(), 'yyyy-MM-dd HH:mm'), 'Closed automatically',
        'Someone did not clock out: clocked out and closed automatically ' + AUTO_CLOSE_HOURS + ' hours after closing time. Please check.', ['closed automatically']);
    }
  } else if (day.open && day.openedAt && !openShifts_(ss).length) {
    // v1.34: everyone clocked out but nobody closed the day: close it 6 hours after closing time
    const opened = shiftStamp_(day.openedAt, '');
    const cut = opened ? shiftCutoff_(ev, opened) : null;
    if (cut && now >= cut) {
      closeDay_(id, ss, day, Utilities.formatDate(cut, tz_(), 'yyyy-MM-dd HH:mm'), 'Closed automatically',
        'Nobody closed the day: closed automatically ' + AUTO_CLOSE_HOURS + ' hours after closing time. Please check.', ['closed automatically']);
    }
  }
  return n;
}
function autoClockOutFor_(id) {
  const ev = rowToEvent_(findEventRow_(id).values);
  if (isDraft_(ev) || !ev.sheetId) return 0;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return 0;
  try { return autoClockOut_(id, ev, openSS_(ev.sheetId), new Date()); } finally { lock.releaseLock(); }
}
/* hourly timer (made by setup) */
function autoClockOutAll() {
  listEvents_().forEach(function (ev) {
    if (isDraft_(ev) || !ev.sheetId || ev.status === 'Closed') return;
    const today = nowStamp_().slice(0, 10);
    if (ev.endDate && ev.endDate < addDaysIso_(today, -2)) return;
    try { autoClockOutFor_(ev.id); } catch (e) { Logger.log('auto clock-out, ' + ev.name + ': ' + e); }
  });
}
function addDaysIso_(d, n) { const t = Number(parseStamp_(d + ' 12:00')); return Utilities.formatDate(new Date(t + n * 864e5), tz_(), 'yyyy-MM-dd'); }

function clock_(id, name, direction, clientTime, note) {
  note = String(note || '').trim().slice(0, 200);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ev = openEventForWrite_(id);
    const ss = openSS_(ev.sheetId);
    name = String(name || '').trim();
    if (activeStaffNames_(ss).indexOf(name) < 0) throw userError_('This name is not in the staff list.', 'invalid');
    const sh = ss.getSheetByName('Shifts');
    const t = when_(clientTime);
    const stamp = Utilities.formatDate(t, tz_(), 'yyyy-MM-dd HH:mm');
    autoClockOut_(id, ev, ss, new Date(Math.max(t.getTime(), Date.now() - 60000)));
    const rows = sh.getDataRange().getValues();
    let openRow = -1;
    for (let i = rows.length - 1; i >= 1; i--) {
      if (String(rows[i][1]).trim() === name) {
        if (String(rows[i][2] || '').trim() && !String(rows[i][3] || '').trim()) openRow = i;
        break;
      }
    }
    if (direction === 'in') {
      // v1.25: the server runs the day. The first clock-in with no day open starts one; a day left open while nobody was in
      // for AUTO_CLOSE_HOURS is closed first (flagged "closed automatically").
      let day = dayState_(ss);
      if (day.open && !openShifts_(ss).length) {
        const lastOut = lastClockOut_(rows, day.openedAt);
        const gapH = (t - parseStamp_(lastOut || day.openedAt)) / 3600000;
        if (gapH >= AUTO_CLOSE_HOURS) {
          closeDay_(id, ss, day, lastOut || day.openedAt, 'Closed automatically', 'Nobody was clocked in for ' + AUTO_CLOSE_HOURS + ' hours: closed automatically.', ['closed automatically']);
          day = dayState_(ss);
        }
      }
      if (openRow < 0) {
        const r = sh.getLastRow() + 1;
        sh.getRange(r, 1, 1, 6).setNumberFormat('@').setValues([[Utilities.formatDate(t, tz_(), 'yyyy-MM-dd'), name, stamp, '', '', note ? 'In: ' + note : '']]);
        shiftsLive_(ss, r, r);
      }
      if (!day.open) openDay_(ss, day, stamp, name);
    } else if (direction === 'out') {
      if (openRow >= 0) {
        let start = null;
        try { start = Utilities.parseDate(String(rows[openRow][2]), tz_(), 'yyyy-MM-dd HH:mm'); } catch (e) { start = null; }
        const end = Utilities.parseDate(stamp, tz_(), 'yyyy-MM-dd HH:mm');
        const hours = start ? round2_(Math.max(0, (end - start) / 3600000)) : '';
        const prev = String(rows[openRow][5] || '');
        sh.getRange(openRow + 1, 4, 1, 3).setValues([[stamp, hours, note ? [prev, 'Out: ' + note].filter(Boolean).join(' | ') : prev]]);
        shiftsLive_(ss, openRow + 1, openRow + 1);
      }
    } else {
      throw userError_('Clock in or out?', 'invalid');
    }
    return { openShifts: openShifts_(ss), day: dayState_(ss) };
  } finally {
    lock.releaseLock();
  }
}

function voidSale_(id, saleId, reason) {
  reason = String(reason || '').trim();
  if (!reason) throw userError_('Give a reason for the void.', 'invalid');
  const ev = rowToEvent_(findEventRow_(id).values);
  const sh = openSS_(ev.sheetId).getSheetByName('Sales');
  const rows = sh.getDataRange().getValues();
  let found = false;
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) === String(saleId)) {
      sh.getRange(i + 1, 21, 1, 2).setValues([['Y', reason]]);
      rows[i][20] = 'Y'; rows[i][21] = reason;
      found = true;
    }
  }
  if (!found) throw userError_('Sale not found.', 'not_found');
  return saleSummaries_(rows.filter(function (r, j) { return j === 0 || String(r[0]) === String(saleId); }), 1)[0];
}

/* v1.27: games in the SHN Catalogue that still miss something the portal needs.
   Lines excluded on purpose (EVENT_EXCLUDED_PRODUCT_LINES) are skipped, except a blank line: that game is hidden, so it is listed. */
function catalogueIssues_() {
  return cachedJson_('catissues', 1800, function () {
    const values = openSS_(String(masterSetting_('CATALOG_SHEET_ID')).trim()).getSheets()[0].getDataRange().getValues();
    const head = values[0].map(normKey_);
    const ix = {};
    Object.keys(CATALOG_COLS).forEach(function (k) { ix[k] = head.indexOf(normKey_(CATALOG_COLS[k])); });
    const bcCols = [];
    head.forEach(function (h, i) { if (/^barcode/.test(h)) bcCols.push(i); });
    const excluded = {};
    String(masterSetting_('EVENT_EXCLUDED_PRODUCT_LINES') || '').split(',').forEach(function (x) { const k = normKey_(x); if (k && k !== '(blank)') excluded[k] = true; });
    // v1.28: only games new since the first check, or in use (an event not closed, or a project's Products)
    const known = knownRefs_(values.slice(1).map(function (r) { return String(r[ix.ref] || '').trim(); }).filter(Boolean));
    const inUse = gamesInUse_();
    const out = [];
    values.slice(1).forEach(function (r, i) {
      const name = String(r[ix.name] || '').replace(/\s+/g, ' ').trim();
      const ref = String(r[ix.ref] || '').trim();
      if (!name && !ref) return;
      const isNew = !ref || !known[ref];
      if (!isNew && !inUse.refs[ref] && !inUse.names[catKey_(name)]) return;
      const line = ix.line >= 0 ? String(r[ix.line] || '').trim() : '';
      if (line && excluded[normKey_(line)]) return;
      const miss = [];
      if (!name) miss.push('name');
      if (!ref) miss.push('Ref Code');
      if (!(parseMoney_(r[ix.price]) > 0)) miss.push('price');
      if (!bcCols.some(function (c) { const v = String(r[c] || '').replace(/\s+/g, ''); return v && v !== '0'; })) miss.push('barcode');
      if (ix.units >= 0 && !(Number(r[ix.units]) > 0)) miss.push('Unit / Case');
      if (!line) miss.push('Product Line (hidden until filled)');
      if (miss.length) out.push({ name: name || '(no name)', ref: ref, row: i + 2, missing: miss, isNew: isNew });
    });
    return out;
  });
}

/* the Ref Codes in the SHN Catalogue at the first check (saved in script properties, in parts); later ones count as new */
function knownRefs_(current) {
  const props = PropertiesService.getScriptProperties();
  let n = Number(props.getProperty('catknown_n') || 0);
  const out = {};
  if (!n) {
    const parts = [];
    let cur = '';
    current.forEach(function (r) { if ((cur + ',' + r).length > 8000) { parts.push(cur); cur = ''; } cur += (cur ? ',' : '') + r; });
    if (cur) parts.push(cur);
    parts.forEach(function (x, i) { props.setProperty('catknown_' + i, x); });
    props.setProperty('catknown_n', String(parts.length || 1));
    current.forEach(function (r) { out[r] = true; });
    return out;
  }
  for (let i = 0; i < n; i++) String(props.getProperty('catknown_' + i) || '').split(',').forEach(function (r) { if (r) out[r] = true; });
  return out;
}

/* games in an event that isn't closed (its Listing) or in a promoters project that isn't closed (its Products) */
function gamesInUse_() {
  const refs = {}, names = {};
  listEvents_().forEach(function (ev) {
    if (ev.status === 'Closed' || !ev.sheetId) return;
    try {
      const sh = openSS_(ev.sheetId).getSheetByName('Listing');
      if (!sh || sh.getLastRow() < 2) return;
      sh.getRange(2, LIST_NAME_COL, sh.getLastRow() - 1, 1).getValues().forEach(function (r) { const k = catKey_(r[0]); if (k) names[k] = true; });
    } catch (e) { Logger.log('Games in use, ' + ev.name + ': ' + e); }
  });
  listProjects_().forEach(function (p) {
    if (p.status === 'Closed' || !p.sheetId) return;
    try {
      const sh = openSS_(p.sheetId).getSheetByName('Products');
      if (!sh || sh.getLastRow() < 2) return;
      sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(function (r) {
        const k = catKey_(r[0]); if (k) names[k] = true;
        const ref = String(r[1] || '').trim(); if (ref) refs[ref] = true;
      });
    } catch (e) { Logger.log('Games in use, ' + p.name + ': ' + e); }
  });
  return { refs: refs, names: names };
}

/* v1.27: pull games added to the SHN Catalogue into an event (Settings K-P) or a promoters project (Catalogue tab).
   Games already there keep their locked price; barcodes and pictures are read fresh. */
function refreshCatalogue_(kind, id) {
  const cache = CacheService.getScriptCache();
  ['barcodes_n', 'catnames_n', 'pics_n', 'catissues_n', 'pstatic_' + id + '_n', 'projrow_' + id + '_n'].forEach(function (k) { cache.remove(k); });
  const catalogue = loadCatalogue_();
  let sh, col, width, last;
  if (kind === 'project') {
    const p = rowToProject_(findProjectRow_(id).values);
    sh = openSS_(p.sheetId).getSheetByName('Catalogue'); col = 1; width = 5;
  } else {
    const ev = rowToEvent_(findEventRow_(id).values);
    sh = openSS_(ev.sheetId).getSheetByName('Settings'); col = CATALOG_COL; width = 6;
  }
  if (!sh) throw userError_('This sheet has no catalogue tab. Run setup from the Apps Script editor once.', 'old_event');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    last = Math.max(1, sh.getLastRow());
    const have = last > 1 ? sh.getRange(2, col, last - 1, width).getValues() : [];
    const refs = {}, names = {};
    let end = 1;
    have.forEach(function (r, i) {
      if (String(r[0]).trim() || String(r[1]).trim()) end = i + 2;
      if (String(r[1]).trim()) refs[String(r[1]).trim()] = true;
      if (String(r[0]).trim()) names[catKey_(r[0])] = true;
    });
    // blanks filled (Units/Box, category, family) on games already there; prices left as they are
    const byRef = {};
    catalogue.forEach(function (r) { byRef[String(r[1]).trim()] = r; });
    let filled = 0;
    const fixed = have.slice(0, end - 1).map(function (r) {
      const c = byRef[String(r[1]).trim()];
      if (!c) return r;
      return r.map(function (x, j) { if (j >= 3 && (x === '' || x == null) && c[j] !== '' && c[j] != null) { filled++; return c[j]; } return x; });
    });
    if (filled) sh.getRange(2, col, fixed.length, width).setValues(fixed);
    const add = catalogue.filter(function (r) { return !refs[String(r[1]).trim()] && !names[catKey_(r[0])]; })
      .map(function (r) { return r.slice(0, width).concat(['', '', '', '', '', '']).slice(0, width); });
    if (add.length) {
      sh.getRange(end + 1, col + 1, add.length, 1).setNumberFormat('@');
      sh.getRange(end + 1, col, add.length, width).setValues(add);
      sh.getRange(end + 1, col + 2, add.length, 1).setNumberFormat('$#,##0.00');
    }
    return { added: add.map(function (r) { return r[0]; }), filled: filled };
  } finally {
    lock.releaseLock();
  }
}

/* Run once from the editor after updating, so Google asks for the new "connect to the website" permission. */
function authorize() {
  CacheService.getScriptCache().remove('pics_n');
  const n = Object.keys(pictures_()).length;
  Logger.log('Pictures found on the website: ' + n);
  return n;
}

/* ------------------------------------------------------------------ helpers */

function newId_() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s;
}

function isIsoDate_(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function dateStr_(v) {
  if (v instanceof Date) {
    return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return String(v || '');
}

/* ================================================================== PROMOTERS
   Promoters placed in retail stores. One Google Sheet per project (in PROJECTS_FOLDER_ID), listed in the master Projects tab.
   Promoters sign in on their own link with a 4-digit code, clock in, pick their store(s) and log units sold per game
   and people activated. No cash, no stock: the store's cashier takes the payment. */

const PROJECT_TABS = [
  ['Promoters', ['Promoter ID', 'Code', 'Name', 'Hourly Rate (USD)', 'Commission Under Threshold (USD/unit)', 'Threshold (USD)', 'Commission At/Over Threshold (USD/unit)', 'Active (Y/N)']],
  ['Locations', ['Location ID', 'Store', 'Location / Branch', 'Logo URL', 'Notes']],
  ['Products', ['Product', 'Ref Code (auto)', 'Price (USD, auto)', 'Category (auto)']],
  ['Results', ['Date', 'Promoter ID', 'Promoter', 'Location ID', 'Store', 'Ref Code', 'Product', 'Units', 'Price (USD)', 'Updated At', 'Key']],
  ['Shifts', ['Shift ID', 'Promoter ID', 'Promoter', 'Date', 'Clock In', 'Clock Out', 'Hours', 'Stores', 'Note Out']],
  ['Store Time', ['Shift ID', 'Promoter', 'Date', 'Store', 'From', 'To', 'Hours']],
  ['Catalogue', ['Product', 'Ref Code', 'Price (USD)', 'Category', 'Game Family']]
];
const PROMO_TOKEN_DAYS = 14;
const ACTIVATED_REF = '_act';

function projectsSheet_() { return master_().getSheetByName('Projects'); }

/* v1.30: the WhatsApp number a project's promoters send their day summary to (master default, changeable per project) */
function projectWhatsapp_(id) {
  const v = PropertiesService.getScriptProperties().getProperty('projwa_' + id);
  return String(v != null ? v : masterSetting_('REPORT_WHATSAPP') || '').replace(/[^0-9+]/g, '');
}
function setProjectWhatsapp_(id, number) {
  openProject_(id, false);
  const n = String(number || '').replace(/[^0-9+]/g, '').slice(0, 20);
  PropertiesService.getScriptProperties().setProperty('projwa_' + id, n);
  return n;
}

/* ------------------------------------------------------------------ v1.23 store list for every project
   Master Projects tab, columns H-J (Store, Location / Branch, Logo URL), apart from the project rows.
   Each project's Locations tab gets a dropdown in Store: "Store" or "Store · Branch" (the pick is split into the two columns
   when the app next reads the stores). Stores typed in a project join the list; logos are shared by store name. */
const STORE_LIST_COL = 8;
const STORE_LIST_HEAD = ['Store', 'Location / Branch', 'Logo URL'];
const PICK_SEP = ' · ';
const PICK_COL = 8; // hidden column H of a project's Locations tab: the dropdown's list

function ensureStoreList_(ss) {
  const sh = ss.getSheetByName('Projects');
  if (!sh) return;
  if (String(sh.getRange(1, STORE_LIST_COL).getValue()).trim() === 'Store') return;
  sh.getRange(1, STORE_LIST_COL, 1, 3).setValues([STORE_LIST_HEAD]).setFontWeight('bold').setBackground('#d9ead3');
  sh.getRange(1, STORE_LIST_COL).setNote('Stores for every promoters project: one row per store and branch (branch can be empty). ' +
    'They show in the Store dropdown of each project\'s Locations tab. Stores typed in a project are added here by the app; logos uploaded in the portal are kept here too.');
  sh.setColumnWidth(STORE_LIST_COL, 170); sh.setColumnWidth(STORE_LIST_COL + 1, 170); sh.setColumnWidth(STORE_LIST_COL + 2, 220);
}

function readStoreList_() {
  return cachedJson_('stores_', 300, function () {
    const sh = projectsSheet_();
    if (!sh || sh.getLastRow() < 2) return [];
    return sh.getRange(2, STORE_LIST_COL, sh.getLastRow() - 1, 3).getValues().filter(function (r) { return String(r[0]).trim(); }).map(function (r) {
      return { store: String(r[0]).trim(), branch: String(r[1] || '').trim(), logo: String(r[2] || '').trim() };
    });
  });
}

function storeKey_(store, branch) { return catKey_(store) + '|' + catKey_(branch || ''); }

/* rows for the master list: added under the last store row */
function addStores_(rows) {
  if (!rows.length) return;
  const sh = projectsSheet_();
  const col = sh.getRange(1, STORE_LIST_COL, Math.max(1, sh.getLastRow()), 1).getValues();
  let r = 2;
  for (let i = col.length - 1; i >= 1; i--) if (String(col[i][0]).trim()) { r = i + 2; break; }
  sh.getRange(r, STORE_LIST_COL, rows.length, 3).setNumberFormat('@').setValues(rows);
  cacheDrop_('stores_');
}

/* a logo uploaded in the portal: every row of that store in the master list (and a row for the store if it isn't there yet) */
function setStoreLogo_(store, branch, url) {
  ensureStoreList_(master_());
  const sh = projectsSheet_();
  const last = sh.getLastRow();
  const v = last > 1 ? sh.getRange(2, STORE_LIST_COL, last - 1, 1).getValues() : [];
  let hit = false;
  v.forEach(function (r, i) { if (String(r[0]).trim() && catKey_(r[0]) === catKey_(store)) { sh.getRange(i + 2, STORE_LIST_COL + 2).setValue(url); hit = true; } });
  if (!hit) addStores_([[store, branch || '', url]]);
  cacheDrop_('stores_');
}

/* ------------------------------------------------------------------ v1.24 default product list (master Projects tab, columns L-N)
   Game names typed or pasted in L; Ref Code and Price filled from the SHN Catalogue (setup, new project). A new project made from
   scratch starts with these games; a duplicated project keeps the games of the project it copies. Existing projects don't change. */
const PRODUCT_LIST_COL = 12;
const PRODUCT_LIST_HEAD = ['Product', 'Ref Code (auto)', 'Price (USD, auto)'];

function ensureProductList_(ss) {
  const sh = ss.getSheetByName('Projects');
  if (!sh) return;
  if (String(sh.getRange(1, PRODUCT_LIST_COL).getValue()).trim() === 'Product') return;
  sh.getRange(1, PRODUCT_LIST_COL, 1, 3).setValues([PRODUCT_LIST_HEAD]).setFontWeight('bold').setBackground('#fce5cd');
  sh.getRange(1, PRODUCT_LIST_COL).setNote('Games every new promoters project starts with (a duplicated project keeps the games of the one it copies). ' +
    'Type or paste the names; Ref Code and Price fill in from the SHN Catalogue at setup and when a project is made. A red row: the name is not in the Catalogue.');
  sh.getRange(2, PRODUCT_LIST_COL + 1, MAX_ROWS, 2).setBackground('#f3f3f3').setFontColor('#6b6b6b').setFontStyle('italic');
  sh.getRange(2, PRODUCT_LIST_COL + 2, MAX_ROWS, 1).setNumberFormat('#,##0.00');
  sh.setColumnWidth(PRODUCT_LIST_COL, 260); sh.setColumnWidth(PRODUCT_LIST_COL + 1, 110); sh.setColumnWidth(PRODUCT_LIST_COL + 2, 110);
  const L = columnLetter_(PRODUCT_LIST_COL), M = columnLetter_(PRODUCT_LIST_COL + 1);
  const rules = sh.getConditionalFormatRules();
  rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND(' + L + '2<>"",' + M + '2="")')
    .setBackground('#f8d7d4').setRanges([sh.getRange(2, PRODUCT_LIST_COL, MAX_ROWS, 1)]).build());
  sh.setConditionalFormatRules(rules);
}

function readProductList_() {
  const sh = projectsSheet_();
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, PRODUCT_LIST_COL, sh.getLastRow() - 1, 1).getValues().map(function (r) { return String(r[0] || '').trim(); });
}

/* Ref Code and Price of each name (capitals and punctuation ignored); unknown names left empty (red) */
function fillProductList_(catalogue) {
  const names = readProductList_();
  if (!names.some(Boolean)) return;
  const by = {};
  (catalogue || []).forEach(function (r) { const k = catKey_(r[0]); if (k && !by[k]) by[k] = r; });
  const out = names.map(function (n) { const hit = n && by[catKey_(n)]; return hit ? [String(hit[1]), hit[2]] : ['', '']; });
  const sh = projectsSheet_();
  sh.getRange(2, PRODUCT_LIST_COL + 1, out.length, 1).setNumberFormat('@');
  sh.getRange(2, PRODUCT_LIST_COL + 1, out.length, 2).setValues(out);
}

/* the games for a new project: catalogue spelling, no duplicates; names not in the Catalogue are skipped (the portal lists them) */
function defaultProducts_(catalogue) {
  try { fillProductList_(catalogue); } catch (e) { /* the list still works without the Ref/price columns */ }
  const inCat = {};
  (catalogue || []).forEach(function (r) { const k = catKey_(r[0]); if (k && !inCat[k]) inCat[k] = String(r[0]).trim(); });
  const products = [], skipped = [], seen = {};
  readProductList_().forEach(function (n) {
    if (!n) return;
    const hit = inCat[catKey_(n)];
    if (!hit) { if (skipped.indexOf(n) < 0) skipped.push(n); return; }
    if (!seen[hit]) { seen[hit] = 1; products.push(hit); }
  });
  return { products: products, skipped: skipped };
}

/* the dropdown entries: each store, then "Store · Branch" for its branches */
function storePicks_(list) {
  const by = {}, names = {};
  list.forEach(function (x) {
    const k = catKey_(x.store);
    if (!by[k]) { by[k] = []; names[k] = x.store; }
    if (x.branch && by[k].indexOf(x.branch) < 0) by[k].push(x.branch);
  });
  const out = [];
  Object.keys(by).sort().forEach(function (k) {
    out.push(names[k]);
    by[k].sort(function (a, b) { return a.toLowerCase() < b.toLowerCase() ? -1 : 1; }).forEach(function (b) { out.push(names[k] + PICK_SEP + b); });
  });
  return out;
}

/* project <-> master list: new stores of the project join the list, its logos too; the project's dropdown gets the current list */
function syncProjectStores_(ss) {
  ensureStoreList_(master_());
  let list = readStoreList_();
  const have = {}, logoOf = {};
  list.forEach(function (x) { have[storeKey_(x.store, x.branch)] = 1; if (x.logo) logoOf[catKey_(x.store)] = 1; });
  const add = [];
  readLocations_(ss).forEach(function (l) {
    const k = storeKey_(l.store, l.branch);
    if (have[k]) return;
    have[k] = 1;
    add.push([l.store, l.branch, logoOf[catKey_(l.store)] ? '' : l.logo]);
    if (l.logo) logoOf[catKey_(l.store)] = 1;
  });
  if (add.length) { addStores_(add); list = readStoreList_(); }
  const sh = ss.getSheetByName('Locations');
  const picks = storePicks_(list);
  const old = sh.getRange(2, PICK_COL, Math.max(picks.length, MAX_ROWS), 1).getValues().map(function (r) { return String(r[0]); }).filter(Boolean);
  if (old.join('\n') !== picks.join('\n') || String(sh.getRange(1, PICK_COL).getValue()) !== 'Store list (auto)') {
    sh.getRange(1, PICK_COL).setValue('Store list (auto)');
    sh.getRange(2, PICK_COL, Math.max(picks.length, old.length, 1), 1).clearContent();
    if (picks.length) sh.getRange(2, PICK_COL, picks.length, 1).setNumberFormat('@').setValues(picks.map(function (x) { return [x]; }));
    sh.hideColumns(PICK_COL);
  }
  const cell = sh.getRange(2, 2);
  if (!cell.getDataValidation()) {
    sh.getRange(2, 2, MAX_ROWS, 1).setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInRange(sh.getRange(2, PICK_COL, MAX_ROWS, 1), true).setAllowInvalid(true)
      .setHelpText('Pick a store, or "Store · Branch" to fill both columns. A new store can be typed: it joins the list for every project.').build());
    sh.getRange(1, 2).setNote('Pick from the list: "Store · Branch" fills the branch too (when the portal or the promoter link next loads). ' +
      'A store typed here joins the master list (master sheet, Projects tab, columns H-J).');
  }
  return list;
}

function rowToProject_(r) {
  return { id: String(r[0]), name: String(r[1]), status: String(r[2] || 'Open'), sheetUrl: String(r[3] || ''), sheetId: String(r[4] || ''),
    createdAt: r[5] instanceof Date ? r[5].toISOString() : String(r[5] || ''),
    createdDate: r[5] instanceof Date ? dateStr_(r[5]) : String(r[5] || '').slice(0, 10) };
}

function listProjects_() {
  const sh = projectsSheet_();
  if (!sh) return [];
  return sh.getDataRange().getValues().slice(1).filter(function (r) { return String(r[0]).trim(); }).map(rowToProject_);
}

function findProjectRow_(id) {
  const sh = projectsSheet_();
  if (!sh) throw userError_('Run setup in Apps Script first (it adds the Projects tab).', 'not_setup');
  const values = sh.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]) === String(id)) return { sheet: sh, row: i + 1, values: values[i] };
  }
  throw userError_('Project not found.', 'not_found');
}

/* v1.25: what a duplicate copies (each ticked in the portal; none by default). Without a list (older pages) everything but promoters. */
function projectCopyChoice_(copyFrom, copy) {
  if (!copyFrom) return null;
  if (!copy || typeof copy !== 'object') return { games: true, stores: true, storeExtras: true, listings: true, promoters: false };
  const c = { games: !!copy.games, stores: !!copy.stores, storeExtras: !!copy.storeExtras, listings: !!copy.listings, promoters: !!copy.promoters };
  if (c.listings) c.games = true;       // the listings are lists of the project's games
  if (!c.stores) c.storeExtras = false; // notes and logos go with the stores
  return c;
}

function createProject_(name, copyFrom, copy) {
  name = String(name || '').trim().slice(0, 80);
  if (!name) throw userError_('Give the project a name.', 'invalid');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const have = listProjects_().map(function (p) { return p.id; });
    let id;
    do { id = newId_(); } while (have.indexOf(id) >= 0);
    const folderId = String(masterSetting_('PROJECTS_FOLDER_ID') || '').trim();
    let folder;
    try { folder = DriveApp.getFolderById(folderId); } catch (e) { throw userError_('Could not open the promoters folder. Check PROJECTS_FOLDER_ID in the master Settings.', 'folder'); }
    const catalogue = loadCatalogue_();
    const ss = createSS_(projectSheetName_(nowStamp_().slice(0, 10), name));
    DriveApp.getFileById(ss.getId()).moveTo(folder);
    let skipped = [];
    try {
      buildProjectSheet_(ss, catalogue);
      const what = projectCopyChoice_(copyFrom, copy);
      if (what) skipped = copyProjectSetup_(copyFrom, ss, catalogue, what);
      if (!what || !what.games) {
        let def = { products: [], skipped: [] };
        try { def = defaultProducts_(catalogue); } catch (e) { logError_(e, { where: 'default product list' }); }
        if (def.products.length) ss.getSheetByName('Products').getRange(2, 1, def.products.length, 1).setValues(def.products.map(function (x) { return [x]; }));
        skipped = def.skipped;
      }
      SpreadsheetApp.flush(); // any refused write shows up here, before the project is listed
    } catch (e) {
      try { DriveApp.getFileById(ss.getId()).setTrashed(true); } catch (e2) { /* leave it */ }
      throw e;
    }
    const sh = projectsSheet_();
    const colA = sh.getRange(1, 1, Math.max(1, sh.getLastRow()), 1).getValues();
    let r = colA.length + 1;
    for (let i = colA.length - 1; i >= 0; i--) if (String(colA[i][0]).trim()) { r = i + 2; break; }
    try { syncProjectStores_(ss); } catch (e) { logError_(e, { where: 'store list, new project' }); }
    sh.getRange(r, 1, 1, 5).setNumberFormat('@').setValues([[id, name, 'Open', ss.getUrl(), ss.getId()]]);
    sh.getRange(r, 6).setNumberFormat('yyyy-mm-dd hh:mm').setValue(new Date());
    return { project: getProject_(id), skipped: skipped };
  } finally {
    lock.releaseLock();
  }
}

function buildProjectSheet_(ss, catalogue) {
  ss.setSpreadsheetLocale('en_US');
  ss.setSpreadsheetTimeZone(tz_());
  const first = ss.getSheets()[0];
  PROJECT_TABS.forEach(function (t, i) {
    const sh = i === 0 ? first.setName(t[0]) : ss.insertSheet(t[0]);
    writeHeader_(sh, t[1]);
    sh.setFrozenRows(1);
  });
  const cat = ss.getSheetByName('Catalogue');
  if (catalogue.length) {
    cat.getRange(2, 2, catalogue.length, 1).setNumberFormat('@');
    cat.getRange(2, 1, catalogue.length, 5).setValues(catalogue.map(function (r) { return r.slice(0, 5); }));
  }
  cat.hideSheet();
  const strict = function (range) { return SpreadsheetApp.newDataValidation().requireValueInRange(range, true).setAllowInvalid(false).build(); };
  const list = function (vals) { return SpreadsheetApp.newDataValidation().requireValueInList(vals, true).setAllowInvalid(false).build(); };
  const prod = ss.getSheetByName('Products');
  prod.getRange(2, 1, MAX_ROWS, 1).setDataValidation(strict(cat.getRange('A2:A')));
  prod.getRange(1, 2).setFormula('={"Ref Code (auto)";ARRAYFORMULA(IF(A2:A="","",IFERROR(VLOOKUP(A2:A,Catalogue!A2:E,2,FALSE),"")))}');
  prod.getRange(1, 3).setFormula('={"Price (USD, auto)";ARRAYFORMULA(IF(A2:A="","",IFERROR(VLOOKUP(A2:A,Catalogue!A2:E,3,FALSE),"")))}');
  prod.getRange(1, 4).setFormula('={"Category (auto)";ARRAYFORMULA(IF(A2:A="","",IFERROR(VLOOKUP(A2:A,Catalogue!A2:E,4,FALSE),"")))}');
  prod.getRange(2, 2, MAX_ROWS, 3).setFontStyle('italic').setFontColor('#666666');
  prod.setColumnWidth(1, 320);
  const pr = ss.getSheetByName('Promoters');
  pr.getRange(2, 8, MAX_ROWS, 1).setDataValidation(list(['Y', 'N']));
  pr.getRange(2, 2, MAX_ROWS, 1).setNumberFormat('@');
  pr.setColumnWidth(3, 200);
  const loc = ss.getSheetByName('Locations');
  loc.setColumnWidth(2, 220); loc.setColumnWidth(3, 220);
  ss.getSheetByName('Results').hideColumns(11);
  ensureListingsTab_(ss);
  protectProject_(ss);
  ss.setActiveSheet(pr);
}

/* the project's row (cached 10 min) and its sheet, opened only when something reads it */
function openProject_(id, forWrite) {
  const p = cachedJson_('projrow_' + id, 600, function () { return rowToProject_(findProjectRow_(id).values); });
  if (forWrite && p.status === 'Closed') throw userError_('This project is closed.', 'closed');
  let ss = null;
  return { project: p, get ss() { return ss || (ss = openSS_(p.sheetId)); } };
}

function cacheDrop_(key) { CacheService.getScriptCache().remove(key + '_n'); }

/* promoters, stores and games change rarely: cached for the promoter phones; the portal clears them when it opens a project */
function promotersCached_(o) {
  return cachedJson_('promos_' + o.project.id, 120, function () { return readPromoters_(o.ss).map(function (p) { delete p.row; return p; }); });
}
function projectStatic_(o) {
  return cachedJson_('pstatic_' + o.project.id, 300, function () {
    let pics = {};
    try { pics = pictures_(); } catch (e) { pics = {}; }
    const products = readProducts_(o.ss).map(function (x) { return Object.assign(x, { picture: pics[x.ref] || '' }); });
    const listings = readListings_(o.ss, products);
    // a store whose account has a listing shows only those games on the promoter's phone
    const locations = readLocations_(o.ss).map(function (l) { const g = listings[catKey_(l.store)]; if (g && g.length) l.games = g; return l; });
    return { locations: locations, products: products };
  });
}
function dropProjectCache_(id) { cacheDrop_('promos_' + id); cacheDrop_('pstatic_' + id); cacheDrop_('projrow_' + id); }

/* promoters list; rows typed in the sheet without an ID or code get one */
function readPromoters_(ss) {
  const sh = ss.getSheetByName('Promoters');
  let values = sh.getDataRange().getValues();
  const h3 = rawOf_(sh).getRange(1, 1, 1, 3).getValues()[0];
  if (String(h3[1]).trim() === 'Name' && String(h3[2]).trim() === 'Code') { // v1.12-v1.15 layout: Name before Code (put back in order)
    migratePromoterCols_(ss);
    values = sh.getDataRange().getValues();
  }
  const ids = {}, codes = {};
  values.slice(1).forEach(function (r) { if (String(r[0]).trim()) ids[String(r[0]).trim()] = 1; if (String(r[1]).trim()) codes[String(r[1]).trim()] = 1; });
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    const name = String(r[2] || '').trim();
    if (!name) continue;
    let id = String(r[0] || '').trim(), code = String(r[1] || '').trim();
    if (!id) { let n = Object.keys(ids).length + 1; do { id = 'P' + ('00' + n++).slice(-3); } while (ids[id]); ids[id] = 1; sh.getRange(i + 1, 1).setValue(id); }
    if (!code) { code = newCode_(codes); codes[code] = 1; sh.getRange(i + 1, 2).setNumberFormat('@').setValue(code); }
    const th = r[5] === '' || r[5] == null ? null : parseMoney_(r[5]);
    out.push({ id: id, name: name, code: code, hourlyRate: parseMoney_(r[3]), commissionUnder: parseMoney_(r[4]), threshold: th,
      commissionOver: parseMoney_(r[6]), active: String(r[7] || 'Y').trim().toUpperCase() !== 'N', row: i + 1 });
  }
  return out;
}

function newCode_(taken) {
  let c;
  do { c = String(Math.floor(1000 + Math.random() * 9000)); } while (taken[c]);
  return c;
}

function readLocations_(ss) {
  const sh = ss.getSheetByName('Locations');
  const values = sh.getDataRange().getValues();
  const ids = {};
  values.slice(1).forEach(function (r) { if (String(r[0]).trim()) ids[String(r[0]).trim()] = 1; });
  const out = [];
  let master = null;
  const logos = function () {
    if (master) return master;
    master = {};
    try { readStoreList_().forEach(function (x) { if (x.logo && !master[catKey_(x.store)]) master[catKey_(x.store)] = x.logo; }); } catch (e) { /* no list yet */ }
    return master;
  };
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    let store = String(r[1] || '').trim();
    if (!store) continue;
    let branch = String(r[2] || '').trim(), logo = String(r[3] || '').trim();
    if (store.indexOf(PICK_SEP) > 0) { // picked "Store · Branch" from the dropdown: fill both columns
      const parts = store.split(PICK_SEP);
      store = parts[0].trim();
      branch = branch || parts.slice(1).join(PICK_SEP).trim();
      sh.getRange(i + 1, 2, 1, 2).setValues([[store, branch]]);
    }
    if (!logo && logos()[catKey_(store)]) { logo = logos()[catKey_(store)]; sh.getRange(i + 1, 4).setValue(logo); }
    let id = String(r[0] || '').trim();
    if (!id) { let n = Object.keys(ids).length + 1; do { id = 'L' + ('00' + n++).slice(-3); } while (ids[id]); ids[id] = 1; sh.getRange(i + 1, 1).setValue(id); }
    out.push({ id: id, store: store, branch: branch, logo: logo, notes: String(r[4] || '').trim() });
  }
  return out;
}

function readProducts_(ss) {
  const seen = {};
  return ss.getSheetByName('Products').getDataRange().getValues().slice(1).filter(function (r) {
    const k = String(r[0] || '').trim();
    if (!k || !String(r[1] || '').trim() || seen[k]) return false;
    seen[k] = 1;
    return true;
  }).map(function (r) { return { name: String(r[0]).trim(), ref: String(r[1]).trim(), price: parseMoney_(r[2]), category: String(r[3] || '') }; })
    .sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; });
}

/* Shifts tab. Clock In / Clock Out can be edited by hand in the sheet (text "2026-12-01 14:00", a date-time, or just a time like 14:00),
   and rows can be added by hand for a forgotten clock-in (Promoter ID or name + clock in + clock out). Hours are worked out again from the times. */
function readShifts_(ss) {
  const sh = ss.getSheetByName('Shifts');
  const values = sh.getDataRange().getValues();
  let promoters = null;
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const r = values[i];
    let id = String(r[0] || '').trim(), pid = String(r[1] || '').trim(), pname = String(r[2] || '').trim();
    if (!id && !pid && !pname) continue;
    let date = r[3] instanceof Date ? dateStr_(r[3]) : String(r[3] || '').trim().slice(0, 10);
    const cin = shiftStamp_(r[4], date);
    if (!date && cin) date = cin.slice(0, 10);
    const cout = shiftStamp_(r[5], date);
    if (!id) { id = 'manual-' + (i + 1); sh.getRange(i + 1, 1).setValue(id); }
    if (!pid || !pname) {
      promoters = promoters || readPromoters_(ss);
      const m = promoters.filter(function (p) { return pid ? p.id === pid : p.name.toLowerCase() === pname.toLowerCase(); })[0];
      if (m) {
        if (!pid) { pid = m.id; sh.getRange(i + 1, 2).setValue(pid); }
        if (!pname) { pname = m.name; sh.getRange(i + 1, 3).setValue(pname); }
      }
    }
    let hours = null;
    if (cin && cout) {
      let ms = parseStamp_(cout) - parseStamp_(cin);
      if (ms < 0 && cout.slice(0, 10) === cin.slice(0, 10)) ms += 86400000; // out after midnight typed as a time only
      hours = Math.max(0, Math.round(ms / 36000) / 100);
      const stored = r[6] === '' || r[6] == null ? null : Number(r[6]);
      if (stored == null || Math.abs(stored - hours) > 0.005) sh.getRange(i + 1, 7).setNumberFormat('#,##0.00').setValue(hours);
    }
    out.push({ id: id, promoterId: pid, promoter: pname, date: date, clockIn: cin, clockOut: cout, hours: hours,
      stores: String(r[7] || ''), note: String(r[8] || ''), row: i + 1 });
  }
  return out;
}

/* a clock-in/out cell as "yyyy-MM-dd HH:mm" ('' if empty or unreadable) */
function shiftStamp_(v, date) {
  if (v === '' || v == null) return '';
  if (v instanceof Date) {
    const d = v.getFullYear() < 1950 ? date : Utilities.formatDate(v, tz_(), 'yyyy-MM-dd'); // a time typed alone is a 1899 date
    return d ? d + ' ' + Utilities.formatDate(v, tz_(), 'HH:mm') : '';
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})/);
  if (m) return m[1] + ' ' + ('0' + m[2]).slice(-2) + ':' + m[3];
  m = s.match(/^(\d{1,2}):(\d{2})/);
  if (m && date) return date + ' ' + ('0' + m[1]).slice(-2) + ':' + m[2];
  return '';
}

function getProject_(id) {
  dropProjectCache_(id);
  const o = openProject_(id, false);
  const ss = o.ss;
  let productIssues = { fixed: [], unmatched: [] };
  try { productIssues = checkProductNames_(ss); } catch (e) { logError_({ where: 'checkProductNames', message: String(e && e.message || e) }); }
  const promoters = readPromoters_(ss).map(function (p) { delete p.row; return p; });
  const shifts = readShifts_(ss);
  const open = {};
  shifts.forEach(function (x) { if (!x.clockOut) open[x.promoterId] = x; });
  promoters.forEach(function (p) { const x = open[p.id]; p.onShift = x ? { since: x.clockIn, stores: x.stores } : null; });
  const today = nowStamp_().slice(0, 10);
  const todayUnits = {}, todayAct = {}, todayIn = {};
  ss.getSheetByName('Results').getDataRange().getValues().slice(1).forEach(function (r) {
    if (dateStr_(r[0]) !== today) return;
    const m = String(r[5]) === ACTIVATED_REF ? todayAct : todayUnits;
    m[String(r[1])] = (m[String(r[1])] || 0) + (Number(r[7]) || 0);
  });
  shifts.forEach(function (x) { if (x.date === today) todayIn[x.promoterId] = 1; });
  promoters.forEach(function (p) { p.unitsToday = todayUnits[p.id] || 0; p.activatedToday = todayAct[p.id] || 0; p.workedToday = !!todayIn[p.id]; });
  const products = readProducts_(ss);
  const listings = readListings_(ss, products);
  try { productIssues.listing = listingIssues_(ss); } catch (e) { productIssues.listing = []; }
  let storeList = [];
  try { storeList = syncProjectStores_(ss); } catch (e) { logError_(e, { where: 'store list' }); }
  const locations = readLocations_(ss).map(function (l) { const g = listings[catKey_(l.store)]; l.listed = g ? g.length : 0; return l; });
  return Object.assign(o.project, { promoters: promoters, locations: locations, products: products, productIssues: productIssues, whatsapp: projectWhatsapp_(id),
    storeList: storeList.map(function (x) { return { store: x.store, branch: x.branch }; }) });
}

/* add a promoter (name), or change one: rates, active, new code */
function savePromoter_(id, p) {
  const o = openProject_(id, false);
  const sh = o.ss.getSheetByName('Promoters');
  const list = readPromoters_(o.ss);
  const num = function (v) { return v === '' || v == null ? '' : Number(v); };
  if (!p.id) {
    const name = String(p.name || '').trim().slice(0, 80);
    if (!name) throw userError_('Enter the promoter\'s name.', 'invalid');
    const ids = {}, codes = {};
    list.forEach(function (x) { ids[x.id] = 1; codes[x.code] = 1; });
    let n = list.length + 1, pid;
    do { pid = 'P' + ('00' + n++).slice(-3); } while (ids[pid]);
    let r = 2;
    const col = sh.getRange(1, 3, Math.max(1, sh.getLastRow()), 1).getValues();
    for (let i = col.length - 1; i >= 0; i--) if (String(col[i][0]).trim()) { r = i + 2; break; }
    sh.getRange(r, 2).setNumberFormat('@');
    sh.getRange(r, 1, 1, 8).setValues([[pid, newCode_(codes), name, num(p.hourlyRate), num(p.commissionUnder), num(p.threshold), num(p.commissionOver), 'Y']]);
    return getProject_(id);
  }
  const cur = list.filter(function (x) { return x.id === String(p.id); })[0];
  if (!cur) throw userError_('Promoter not found.', 'not_found');
  if (p.name != null && String(p.name).trim()) sh.getRange(cur.row, 3).setValue(String(p.name).trim().slice(0, 80));
  ['hourlyRate', 'commissionUnder', 'threshold', 'commissionOver'].forEach(function (k, i) {
    if (p[k] !== undefined) sh.getRange(cur.row, 4 + i).setValue(num(p[k]));
  });
  if (p.active !== undefined) sh.getRange(cur.row, 8).setValue(p.active ? 'Y' : 'N');
  if (p.newCode) {
    const codes = {};
    list.forEach(function (x) { codes[x.code] = 1; });
    sh.getRange(cur.row, 2).setNumberFormat('@').setValue(newCode_(codes));
  }
  return getProject_(id);
}

/* add a store, or change one (store name, branch, logo URL, notes) */
function saveLocation_(id, l) {
  const o = openProject_(id, false);
  const sh = o.ss.getSheetByName('Locations');
  const list = readLocations_(o.ss);
  const store = String(l.store || '').trim().slice(0, 80);
  const vals = [store, String(l.branch || '').trim().slice(0, 80), String(l.logo || '').trim().slice(0, 500), String(l.notes || '').trim().slice(0, 300)];
  if (!l.id) {
    if (!store) throw userError_('Enter the store name.', 'invalid');
    const ids = {};
    list.forEach(function (x) { ids[x.id] = 1; });
    let n = list.length + 1, lid;
    do { lid = 'L' + ('00' + n++).slice(-3); } while (ids[lid]);
    let r = 2;
    const col = sh.getRange(1, 2, Math.max(1, sh.getLastRow()), 1).getValues();
    for (let i = col.length - 1; i >= 0; i--) if (String(col[i][0]).trim()) { r = i + 2; break; }
    sh.getRange(r, 1, 1, 5).setValues([[lid].concat(vals)]);
    return getProject_(id);
  }
  const values = sh.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][0]).trim() === String(l.id)) {
      if (!store) throw userError_('Enter the store name.', 'invalid');
      sh.getRange(i + 1, 2, 1, 4).setValues([vals]);
      return getProject_(id);
    }
  }
  throw userError_('Store not found.', 'not_found');
}

function setProjectStatus_(id, status) {
  if (status !== 'Open' && status !== 'Closed') throw userError_('Status must be Open or Closed.', 'invalid');
  const f = findProjectRow_(id);
  f.sheet.getRange(f.row, 3).setValue(status);
  dropProjectCache_(id);
  return getProject_(id);
}

/* ------------------------------------------------------------------ promoter link */

function promoterPublic_(projectId, promoterId) {
  const o = openProject_(projectId, false);
  if (o.project.status === 'Closed') throw userError_('This project is closed.', 'closed');
  if (!promoterId) return { project: o.project.name, name: '' };
  const p = promotersCached_(o).filter(function (x) { return x.id === String(promoterId); })[0];
  if (!p || !p.active) throw userError_('This link is not active. Ask your manager.', 'not_found');
  return { project: o.project.name, name: p.name };
}

function promoterLogin_(req) {
  const o = openProject_(req.projectId, true);
  const pid = String(req.promoterId || '');
  const code = String(req.code || '').trim();
  const cache = CacheService.getScriptCache();
  // one shared link per project: after 5 wrong codes in a row the link rests for 5 minutes
  const key = 'pcodefail_' + o.project.id;
  const fails = Number(cache.get(key) || 0);
  if (fails >= 5) throw userError_('Too many wrong codes. Wait 5 minutes and try again.', 'locked');
  let list = promotersCached_(o);
  if (!list.some(function (x) { return x.active && x.code === code; })) { cacheDrop_('promos_' + o.project.id); list = promotersCached_(o); } // just typed in the sheet?
  let p;
  if (pid) { // older personal links (?p=&u=)
    p = list.filter(function (x) { return x.id === pid; })[0];
    if (!p || !p.active) throw userError_('This link is not active. Ask your manager.', 'not_found');
    if (code !== p.code) p = null;
  } else {
    p = list.filter(function (x) { return x.active && x.code === code; })[0];
  }
  if (!p) {
    cache.put(key, String(fails + 1), 300);
    Utilities.sleep(600);
    throw userError_(fails + 1 >= 5 ? 'Too many wrong codes. Wait 5 minutes and try again.' : 'Wrong code.', fails + 1 >= 5 ? 'locked' : 'bad_pin');
  }
  cache.remove(key);
  const exp = Date.now() + PROMO_TOKEN_DAYS * 86400000;
  // the token carries the code: changing the code in the portal signs the promoter out
  const token = signToken_('promo:' + o.project.id + ':' + p.id + ':' + sha256Hex_(p.code).slice(0, 8), exp);
  // the phone gets its data in the same answer: one round trip less
  const ctx = { promoter: p, project: o.project };
  Object.defineProperty(ctx, 'ss', { get: function () { return o.ss; } });
  ctx.o = o;
  return { token: token, expires: exp, name: p.name, promoterId: p.id, project: o.project.name, data: promoterData_(o.project.id, ctx) };
}

/* returns the promoter (checked against the sheet: still active, code unchanged, project open) */
function requirePromoter_(req, projectId) {
  const role = tokenRole_(req);
  const parts = role.split(':');
  if (parts[0] !== 'promo' || parts[1] !== String(projectId)) throw userError_('Please sign in again.', 'auth');
  const o = openProject_(projectId, true);
  let p = promotersCached_(o).filter(function (x) { return x.id === parts[2]; })[0];
  if (!p || !p.active || sha256Hex_(p.code).slice(0, 8) !== parts[3]) {
    cacheDrop_('promos_' + o.project.id); // check against the sheet itself before signing out
    p = promotersCached_(o).filter(function (x) { return x.id === parts[2]; })[0];
    if (!p || !p.active || sha256Hex_(p.code).slice(0, 8) !== parts[3]) throw userError_('Please sign in again.', 'auth');
  }
  const ctx = { promoter: p, project: o.project, o: o };
  Object.defineProperty(ctx, 'ss', { get: function () { return o.ss; } });
  return ctx;
}

function promoterData_(projectId, ctx) {
  const ss = ctx.ss, p = ctx.promoter;
  const st = projectStatic_(ctx.o);
  const open = readShifts_(ss).filter(function (x) { return x.promoterId === p.id && !x.clockOut; }).pop() || null;
  const counts = {};
  if (open) {
    ss.getSheetByName('Results').getDataRange().getValues().slice(1).forEach(function (r) {
      if (String(r[1]) !== p.id || dateStr_(r[0]) !== open.date) return;
      const l = String(r[3]);
      counts[l] = counts[l] || {};
      counts[l][String(r[5])] = Number(r[7]) || 0;
    });
  }
  return {
    project: { id: ctx.project.id, name: ctx.project.name }, promoter: { id: p.id, name: p.name },
    whatsapp: projectWhatsapp_(ctx.project.id),
    locations: st.locations,
    products: st.products,
    openShift: open ? { id: open.id, date: open.date, clockIn: open.clockIn, stores: open.stores } : null,
    lastStores: open ? null : lastStores_(ss, p.id, st.locations),
    counts: counts
  };
}

function promoterClock_(projectId, ctx, c) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = ctx.ss, p = ctx.promoter;
    const sh = ss.getSheetByName('Shifts');
    const shifts = readShifts_(ss);
    const stamp = clientStamp_(c);
    const locs = projectStatic_(ctx.o).locations;
    const storeNames = function (ids) {
      return (ids || []).map(function (id) { const l = locs.filter(function (x) { return x.id === id; })[0]; return l ? l.store + (l.branch ? ' (' + l.branch + ')' : '') : ''; }).filter(Boolean).join(', ');
    };
    if (c.action === 'in') {
      const sid = idCheck_(c.id, 'shift');
      const same = shifts.filter(function (x) { return x.id === sid; })[0];
      if (same) return { id: same.id, date: same.date, clockIn: same.clockIn };
      const open = shifts.filter(function (x) { return x.promoterId === p.id && !x.clockOut; })[0];
      if (open) return { id: open.id, date: open.date, clockIn: open.clockIn, already: true };
      const r = sh.getLastRow() + 1;
      sh.getRange(r, 1, 1, 9).setNumberFormat('@').setValues([[sid, p.id, p.name, stamp.slice(0, 10), stamp, '', '', storeNames(c.locations), '']]);
      return { id: sid, date: stamp.slice(0, 10), clockIn: stamp };
    }
    if (c.action === 'out') {
      const x = shifts.filter(function (s2) { return s2.id === String(c.shiftId) && s2.promoterId === p.id; })[0];
      if (!x) throw userError_('Shift not found.', 'not_found');
      if (x.clockOut) return { id: x.id, clockOut: x.clockOut };
      const hours = Math.max(0, Math.round((parseStamp_(stamp) - parseStamp_(x.clockIn)) / 36000) / 100);
      sh.getRange(x.row, 6, 1, 4).setNumberFormat('@').setValues([[stamp, String(hours), c.locations ? storeNames(c.locations) : x.stores, String(c.note || '').slice(0, 500)]]);
      sh.getRange(x.row, 7).setNumberFormat('#,##0.00').setValue(hours);
      // optional: time per store, from the "Working here now" taps
      const segs = (c.segments || []).filter(function (g) { return g && g.loc && g.from; }).slice(0, 50);
      if (segs.length) {
        const ts = ss.getSheetByName('Store Time');
        const rows = segs.map(function (g, i) {
          const from = clientStamp_({ clientTime: g.from });
          const to = clientStamp_({ clientTime: i + 1 < segs.length ? segs[i + 1].from : c.clientTime });
          return [x.id, p.name, x.date, storeNames([g.loc]), from, to, Math.max(0, Math.round((parseStamp_(to) - parseStamp_(from)) / 36000) / 100)];
        });
        ts.getRange(ts.getLastRow() + 1, 1, rows.length, 7).setValues(rows);
      }
      return { id: x.id, clockOut: stamp, hours: hours };
    }
    throw userError_('Unknown clock action.', 'invalid');
  } finally {
    lock.releaseLock();
  }
}

function parseStamp_(s) {
  return Utilities.parseDate(String(s).slice(0, 16), tz_(), 'yyyy-MM-dd HH:mm').getTime();
}

/* the running totals of a shift (units per game per store, people activated): written into Results, one row per date+promoter+store+game */
function promoterSync_(projectId, ctx, s) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = ctx.ss, p = ctx.promoter;
    const x = readShifts_(ss).filter(function (z) { return z.id === String(s.shiftId) && z.promoterId === p.id; })[0];
    if (!x) throw userError_('Shift not found.', 'not_found');
    const locs = {}, prods = {};
    const st = projectStatic_(ctx.o);
    st.locations.forEach(function (l) { locs[l.id] = l; });
    st.products.forEach(function (q) { prods[q.ref] = q; });
    const sh = ss.getSheetByName('Results');
    const values = sh.getDataRange().getValues();
    const at = {};
    for (let i = 1; i < values.length; i++) if (String(values[i][10])) at[String(values[i][10])] = i + 1;
    const stamp = nowStamp_();
    const add = [];
    let changed = 0;
    Object.keys(s.counts || {}).forEach(function (lid) {
      const l = locs[lid];
      if (!l) return;
      const m = s.counts[lid] || {};
      Object.keys(m).forEach(function (ref) {
        const n = Math.max(0, Math.round(Number(m[ref]) || 0));
        const q = prods[ref];
        if (ref !== ACTIVATED_REF && !q) return;
        const key = x.date + '|' + p.id + '|' + lid + '|' + ref;
        const row = [x.date, p.id, p.name, lid, l.store + (l.branch ? ' (' + l.branch + ')' : ''), ref, ref === ACTIVATED_REF ? 'People activated' : q.name, n, ref === ACTIVATED_REF ? '' : q.price, stamp, key];
        if (at[key]) {
          if (Number(values[at[key] - 1][7]) !== n) { sh.getRange(at[key], 8).setValue(n); sh.getRange(at[key], 10).setValue(stamp); changed++; }
        } else if (n > 0) { add.push(row); }
      });
    });
    if (add.length) {
      const start = sh.getLastRow() + 1;
      sh.getRange(start, 1, add.length, 11).setNumberFormat('@');
      sh.getRange(start, 1, add.length, 11).setValues(add);
      sh.getRange(start, 8, add.length, 1).setNumberFormat('#,##0');
      sh.getRange(start, 9, add.length, 1).setNumberFormat('#,##0.00');
      add.forEach(function (r, i) { sh.getRange(start + i, 8).setValue(r[7]); if (r[8] !== '') sh.getRange(start + i, 9).setValue(r[8]); });
    }
    if (s.locations && !x.clockOut) {
      const names = s.locations.map(function (id) { const l = locs[id]; return l ? l.store + (l.branch ? ' (' + l.branch + ')' : '') : ''; }).filter(Boolean).join(', ');
      if (names) ss.getSheetByName('Shifts').getRange(x.row, 8).setValue(names);
    }
    return { added: add.length, changed: changed, at: stamp };
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------------ project results for the portal */
/* v1.29: everything the Dashboard and the Day summary of past days add up, in short rows; the page does the sums for any period */
function projectDashboard_(id) {
  const o = openProject_(id, false);
  const ss = o.ss;
  const promoters = readPromoters_(ss).map(function (p) { return { id: p.id, name: p.name, active: p.active }; });
  const known = {};
  promoters.forEach(function (p) { known[p.id] = 1; });
  const locations = readLocations_(ss).map(function (l) { return { id: l.id, store: l.store, branch: l.branch || '' }; });
  const games = {}, rows = [];
  let first = '';
  ss.getSheetByName('Results').getDataRange().getValues().slice(1).forEach(function (r) {
    const n = Number(r[7]) || 0, date = dateStr_(r[0]);
    if (!n || !date) return;
    const pid = String(r[1]), ref = String(r[5]);
    if (!known[pid]) { known[pid] = 1; promoters.push({ id: pid, name: String(r[2]) || pid, active: false }); }
    if (ref !== ACTIVATED_REF && !games[ref]) games[ref] = String(r[6]);
    if (!locations.some(function (l) { return l.id === String(r[3]); })) locations.push({ id: String(r[3]), store: String(r[4]), branch: '' });
    rows.push([date, pid, String(r[3]), ref === ACTIVATED_REF ? '_act' : ref, n, Number(r[8]) || 0]);
    if (!first || date < first) first = date;
  });
  const shifts = readShifts_(ss).filter(function (x) { return x.date; }).map(function (x) {
    if (!first || x.date < first) first = x.date;
    return [x.date, x.promoterId, x.hours == null ? 0 : x.hours, x.clockIn.slice(11), x.clockOut.slice(11), x.clockOut ? 0 : 1, x.stores];
  });
  const today = nowStamp_().slice(0, 10);
  const created = String(o.project.createdDate || '').slice(0, 10);
  return { start: first || (isIsoDate_(created) ? created : today), today: today, promoters: promoters, locations: locations, games: games, rows: rows, shifts: shifts };
}

function projectReport_(id) {
  const o = openProject_(id, false);
  const ss = o.ss;
  const promoters = readPromoters_(ss);
  const byId = {};
  promoters.forEach(function (p) { byId[p.id] = p; });
  const shifts = readShifts_(ss);
  const days = {}, people = {}, stores = {}, games = {};
  const person = function (pid, name) { return people[pid] = people[pid] || { id: pid, name: name, hours: 0, units: 0, activated: 0, commission: 0, days: {} }; };
  ss.getSheetByName('Results').getDataRange().getValues().slice(1).forEach(function (r) {
    if (!String(r[10] || r[0]).trim()) return;
    const date = dateStr_(r[0]), pid = String(r[1]), n = Number(r[7]) || 0, act = String(r[5]) === ACTIVATED_REF;
    const pr = person(pid, String(r[2]));
    pr.days[date] = 1;
    const st = stores[String(r[3])] = stores[String(r[3])] || { id: String(r[3]), store: String(r[4]), units: 0, activated: 0 };
    const d = days[date] = days[date] || { date: date, units: 0, activated: 0, promoters: {} };
    if (act) { pr.activated += n; st.activated += n; d.activated += n; return; }
    pr.units += n; st.units += n; d.units += n; d.promoters[pr.name] = 1;
    const g = games[String(r[5])] = games[String(r[5])] || { ref: String(r[5]), name: String(r[6]), units: 0 };
    g.units += n;
    const p = byId[pid];
    if (p) {
      const price = Number(r[8]) || 0;
      const rate = p.threshold == null ? p.commissionUnder : (price >= p.threshold ? p.commissionOver : p.commissionUnder);
      pr.commission += n * (rate || 0);
    }
  });
  shifts.forEach(function (x) {
    const pr = person(x.promoterId, x.promoter);
    pr.days[x.date] = 1;
    if (x.hours != null) pr.hours += x.hours;
  });
  const list = Object.keys(people).map(function (k) {
    const pr = people[k], p = byId[k] || {};
    pr.hours = round2_(pr.hours); pr.commission = round2_(pr.commission);
    pr.hourlyPay = round2_(pr.hours * (p.hourlyRate || 0));
    pr.pay = round2_(pr.hourlyPay + pr.commission);
    pr.dayCount = Object.keys(pr.days).length; delete pr.days;
    return pr;
  }).sort(function (a, b) { return b.units - a.units; });
  return {
    promoters: list,
    stores: Object.keys(stores).map(function (k) { return stores[k]; }).sort(function (a, b) { return b.units - a.units; }),
    games: Object.keys(games).map(function (k) { return games[k]; }).sort(function (a, b) { return b.units - a.units; }),
    days: Object.keys(days).sort().reverse().map(function (k) { const d = days[k]; d.promoters = Object.keys(d.promoters).length; return d; }),
    shifts: shifts.slice(-60).reverse().map(function (x) { delete x.row; return x; }),
    totals: { units: list.reduce(function (a, x) { return a + x.units; }, 0), activated: list.reduce(function (a, x) { return a + x.activated; }, 0),
      hours: round2_(list.reduce(function (a, x) { return a + x.hours; }, 0)), pay: round2_(list.reduce(function (a, x) { return a + x.pay; }, 0)) }
  };
}

/* v1.28: one promoter's day: shifts (stores, in, out), time per store, what they sold and where, last activity */
function promoterDay_(id, promoterId, date) {
  const o = openProject_(id, false);
  const ss = o.ss;
  const p = readPromoters_(ss).filter(function (x) { return x.id === String(promoterId); })[0];
  if (!p) throw userError_('Promoter not found.', 'not_found');
  date = isIsoDate_(String(date || '')) ? String(date) : nowStamp_().slice(0, 10);
  const days = {}, games = {}, stores = {};
  let last = '', units = 0, activated = 0, amount = 0, commission = 0;
  const seen = function (t) { t = String(t || '').slice(0, 16); if (t && t.slice(0, 10) === date && t > last) last = t; };
  const shifts = readShifts_(ss).filter(function (x) {
    if (x.promoterId !== p.id) return false;
    if (x.date) days[x.date] = 1;
    return x.date === date;
  }).map(function (x) {
    seen(x.clockIn); seen(x.clockOut);
    return { clockIn: x.clockIn.slice(11), clockOut: x.clockOut.slice(11), open: !x.clockOut, hours: x.hours, stores: x.stores, note: x.note };
  });
  const segs = [];
  const ts = ss.getSheetByName('Store Time');
  if (ts) ts.getDataRange().getValues().slice(1).forEach(function (r) {
    if (String(r[1]).trim().toLowerCase() !== p.name.toLowerCase() || dateStr_(r[2]) !== date) return;
    const from = shiftStamp_(r[4], date), to = shiftStamp_(r[5], date);
    seen(to);
    segs.push({ store: String(r[3]), from: from.slice(11), to: to.slice(11), hours: Number(r[6]) || 0 });
  });
  ss.getSheetByName('Results').getDataRange().getValues().slice(1).forEach(function (r) {
    if (String(r[1]) !== p.id) return;
    const d = dateStr_(r[0]);
    const n = Number(r[7]) || 0;
    if (d && n) days[d] = 1;
    if (d !== date || !n) return;
    seen(r[9] instanceof Date ? Utilities.formatDate(r[9], tz_(), 'yyyy-MM-dd HH:mm') : r[9]);
    const st = stores[String(r[3])] = stores[String(r[3])] || { store: String(r[4]), units: 0, activated: 0 };
    if (String(r[5]) === ACTIVATED_REF) { activated += n; st.activated += n; return; }
    const price = Number(r[8]) || 0;
    units += n; st.units += n; amount += n * price;
    commission += n * ((p.threshold == null ? p.commissionUnder : (price >= p.threshold ? p.commissionOver : p.commissionUnder)) || 0);
    const g = games[String(r[5])] = games[String(r[5])] || { name: String(r[6]), units: 0, amount: 0 };
    g.units += n; g.amount = round2_(g.amount + n * price);
  });
  const hours = round2_(shifts.reduce(function (a, x) { return a + (x.hours || 0); }, 0));
  return {
    project: o.project.name, date: date, today: nowStamp_().slice(0, 10),
    promoter: { id: p.id, name: p.name, active: p.active },
    onShift: shifts.some(function (x) { return x.open; }),
    lastActivity: last ? last.slice(11) : '',
    shifts: shifts, storeTime: segs,
    stores: Object.keys(stores).map(function (k) { return stores[k]; }).sort(function (a, b) { return b.units - a.units; }),
    games: Object.keys(games).map(function (k) { return games[k]; }).sort(function (a, b) { return b.units - a.units || (a.name < b.name ? -1 : 1); }),
    totals: { units: units, activated: activated, amount: round2_(amount), hours: hours, commission: round2_(commission) },
    days: Object.keys(days).sort()
  };
}

/* payslip of one promoter: a row per day worked (first in, last out, hours, hourly cost, games sold, commission, total) */
function payslip_(id, promoterId, from, to) {
  const o = openProject_(id, false);
  const ss = o.ss;
  const p = readPromoters_(ss).filter(function (x) { return x.id === String(promoterId); })[0];
  if (!p) throw userError_('Promoter not found.', 'not_found');
  from = isIsoDate_(from) ? from : ''; to = isIsoDate_(to) ? to : '';
  const inRange = function (d) { return d && (!from || d >= from) && (!to || d <= to); };
  const days = {};
  const day = function (d) { return days[d] = days[d] || { date: d, timeIn: '', timeOut: '', open: false, hours: 0, units: 0, commission: 0 }; };
  readShifts_(ss).forEach(function (x) {
    if (x.promoterId !== p.id || !inRange(x.date)) return;
    const d = day(x.date);
    if (x.clockIn && (!d.timeIn || x.clockIn < d.timeIn)) d.timeIn = x.clockIn;
    if (!x.clockOut) d.open = true;
    else if (!d.timeOut || x.clockOut > d.timeOut) d.timeOut = x.clockOut;
    d.hours += x.hours || 0;
  });
  ss.getSheetByName('Results').getDataRange().getValues().slice(1).forEach(function (r) {
    const date = dateStr_(r[0]);
    if (String(r[1]) !== p.id || String(r[5]) === ACTIVATED_REF || !inRange(date)) return;
    const n = Number(r[7]) || 0, price = Number(r[8]) || 0;
    if (!n) return;
    const d = day(date);
    d.units += n;
    d.commission += n * ((p.threshold == null ? p.commissionUnder : (price >= p.threshold ? p.commissionOver : p.commissionUnder)) || 0);
  });
  const rows = Object.keys(days).sort().map(function (k) {
    const d = days[k];
    d.hours = round2_(d.hours);
    d.hourCost = round2_(d.hours * (p.hourlyRate || 0));
    d.commission = round2_(d.commission);
    d.total = round2_(d.hourCost + d.commission);
    d.timeIn = d.timeIn.slice(11); d.timeOut = d.open ? '' : d.timeOut.slice(11);
    return d;
  });
  const sum = function (k) { return round2_(rows.reduce(function (a, d) { return a + d[k]; }, 0)); };
  return {
    project: o.project.name, promoter: { id: p.id, name: p.name, hourlyRate: p.hourlyRate, commissionUnder: p.commissionUnder, threshold: p.threshold, commissionOver: p.commissionOver },
    from: from, to: to, rows: rows,
    totals: { days: rows.length, hours: sum('hours'), hourCost: sum('hourCost'), units: sum('units'), commission: sum('commission'), total: sum('total') }
  };
}

/* ------------------------------------------------------------------ protected ranges
   Warning-only: anyone editing these cells first gets "You are trying to edit a protected cell" and must confirm.
   The app (which runs as the sheet owner) is never blocked. Re-running setup refreshes them. */
const PROTECT_TAG = 'SHN LEB · ';

/* v1.25: only the header rows of the app's tables are locked (SHEET_EDITORS + the app); the rows under them warn before an edit
   (anyone can still change them); columns outside the tables are free. */
const HEAD_TAG = PROTECT_TAG + 'Locked · ';
function protectWarn_(range, why) {
  range.protect().setDescription(PROTECT_TAG + why).setWarningOnly(true);
}
function protectHead_(range, why) {
  // v1.32: a warning for everyone (editors included), so people can resize, filter and sort; the app finds columns by header
  range.protect().setDescription(HEAD_TAG + (why || 'Column headers used by the app')).setWarningOnly(true);
}
/* columns of a table: up to its last header in row `row` */
function tableWidth_(sh, row) {
  sh = rawOf_(sh); // the sheet as it is (actual columns)
  const w = sh.getLastColumn();
  if (!w) return 0;
  const h = sh.getRange(row || 1, 1, 1, w).getValues()[0];
  for (let i = h.length - 1; i >= 0; i--) if (String(h[i]).trim()) return i + 1;
  return 0;
}
/* the header row locked, the rows below warned (optional) */
function protectTable_(sh, rowsWhy) {
  sh = rawOf_(sh);
  const w = tableWidth_(sh, 1);
  if (!w) return;
  protectHead_(sh.getRange(1, 1, 1, w));
  if (rowsWhy) protectWarn_(sh.getRange(2, 1, MAX_ROWS, w), rowsWhy);
}

/* event sheets (new at build, existing at setup): every app table's header locked, app-written rows warned */
const OLD_EVENT_PROTECTIONS = ['Filled automatically from the product name', 'Automatic list for the Stock Moves dropdown',
  'Column headers used by the app', 'Event ID: do not change', 'Written by the app'];
function protectEvent_(ss) {
  ss.getProtections(SpreadsheetApp.ProtectionType.RANGE).forEach(function (p) {
    // v1.35.1: one that was removed meanwhile (another save at the same moment) is skipped, not a stop
    try {
      const d = String(p.getDescription());
      if (d.indexOf(PROTECT_TAG) === 0 || OLD_EVENT_PROTECTIONS.indexOf(d) >= 0) p.remove();
    } catch (e) { /* already gone */ }
  });
  const written = ['Sales', 'Shifts', 'Cash', 'Counts', 'Days', 'Customers', 'Refills', 'Demos', 'Approvals', 'Sales Tracker'];
  ss.getSheets().forEach(function (sh) {
    const n = sh.getName();
    if (n === 'Info' || n === 'Break-even' || n === 'P&L') { // whole page written by the portal / the app
      const w = n === 'Break-even' ? 3 : Math.max(1, sh.getLastColumn()); // Break-even D: "Your quantity" (protected by beSheetFormulas_)
      protectWarn_(sh.getRange(1, 1, MAX_ROWS, w), n === 'P&L' ? 'Written by the app: refreshed at each day close' : 'Written by the portal: change it in the portal');
      return;
    }
    const known = EVENT_TABS.some(function (t) { return t[0] === n; }) || !!LATE_TABS[n];
    if (!known) return;
    protectTable_(sh, written.indexOf(n) >= 0 ? (n === 'Shifts' ? 'Written by the staff phones (rows you add by hand are fine)' : 'Written by the app') : '');
  });
  const set = ss.getSheetByName('Settings');
  if (set) {
    protectHead_(set.getRange(2, 1, 1, 3), 'Event ID: do not change');
    protectWarn_(set.getRange(3, 1, MAX_ROWS - 1, 1), 'Setting names used by the app: change only the Value column');
    protectWarn_(set.getRange(2, CATALOG_COL, MAX_ROWS, 6), 'Copy of the SHN Catalogue used by the Listing dropdown');
  }
  AUTO_COLS.forEach(function (a) {
    const sh = ss.getSheetByName(a[0]);
    if (sh) protectWarn_(sh.getRange(2, a[1], MAX_ROWS, a[2] - a[1] + 1), 'Filled automatically from the product name');
  });
  const lst = ss.getSheetByName('Listing');
  if (lst) protectWarn_(lst.getRange(2, ALL_NAMES_COL, MAX_ROWS, 1), 'Automatic list for the Stock Moves dropdown');
}

/* who may edit locked cells: SHEET_EDITORS plus the account the app runs as (so the app can keep writing) */
let lockEditors_ = null;
function lockEditors() {
  if (lockEditors_) return lockEditors_;
  let list = [];
  try { list = String(masterSetting_('SHEET_EDITORS') || ''); } catch (e) { list = ''; }
  list = String(list).split(/[,;\s]+/).map(function (x) { return x.trim().toLowerCase(); }).filter(function (x) { return /@/.test(x); });
  let me = '';
  try { me = String(Session.getEffectiveUser().getEmail() || '').toLowerCase(); } catch (e) { me = ''; }
  lockEditors_ = { list: list, all: list.concat(me && list.indexOf(me) < 0 ? [me] : []) };
  return lockEditors_;
}

/* full lock (only the editors above) when SHEET_EDITORS is set, otherwise a warning */
function lockProtection_(p) {
  const ed = lockEditors();
  if (!ed.list.length) { p.setWarningOnly(true); return p; }
  p.setWarningOnly(false);
  try { if (p.canDomainEdit()) p.setDomainEdit(false); } catch (e) { /* not a Workspace domain */ }
  const keep = {};
  ed.all.forEach(function (x) { keep[x] = 1; });
  const out = p.getEditors().filter(function (u) { return !keep[String(u.getEmail()).toLowerCase()]; });
  if (out.length) p.removeEditors(out);
  p.addEditors(ed.all);
  return p;
}

/* apply the lock to every protected range already in a sheet */
function relockSheet_(ss) {
  ss.getProtections(SpreadsheetApp.ProtectionType.RANGE).forEach(function (p) {
    try {
      const d = String(p.getDescription());
      if (d.indexOf(HEAD_TAG) === 0 || d.indexOf(PROTECT_TAG) === 0) p.setWarningOnly(true);
    } catch (e) { /* already gone */ }
  });
}

function clearAppProtections_(ss) {
  ss.getProtections(SpreadsheetApp.ProtectionType.RANGE).forEach(function (p) {
    try { if (String(p.getDescription()).indexOf(PROTECT_TAG) === 0) p.remove(); } catch (e) { /* already gone */ }
  });
}

function protectMaster_(ss) {
  clearAppProtections_(ss);
  Object.keys(MASTER_TABS).forEach(function (t) {
    const sh = ss.getSheetByName(t);
    if (!sh) return;
    const w = MASTER_TABS[t].length;
    protectHead_(sh.getRange(1, 1, 1, w));
    if (t === 'Events' || t === 'Projects') protectWarn_(sh.getRange(2, 1, MAX_ROWS, w), 'Written by the portal: change events and projects from the portal');
    if (t === 'Approvals') protectWarn_(sh.getRange(2, 1, MAX_ROWS, w), 'Written by the app: decide requests from the portal bell');
  });
  const pj = ss.getSheetByName('Projects');
  protectHead_(pj.getRange(1, STORE_LIST_COL, 1, 3));
  protectHead_(pj.getRange(1, PRODUCT_LIST_COL, 1, 3));
  protectWarn_(pj.getRange(2, PRODUCT_LIST_COL + 1, MAX_ROWS, 2), 'Ref Code and Price: filled from the SHN Catalogue by the app');
  const set = ss.getSheetByName('Settings');
  protectWarn_(set.getRange(2, 1, MAX_ROWS, 1), 'Setting names used by the app: change only the Value column');
  const er = ss.getSheetByName('Errors');
  if (er) protectTable_(er, 'Written by the app');
}

function protectProject_(ss) {
  colourProject_(ss);
  clearAppProtections_(ss);
  // also drop the header-only protections of v1.12
  ss.getProtections(SpreadsheetApp.ProtectionType.RANGE).forEach(function (p) { try { if (p.getDescription() === 'Written by the app') p.remove(); } catch (e) { /* already gone */ } });
  PROJECT_TABS.forEach(function (t) {
    const sh = ss.getSheetByName(t[0]);
    if (sh) protectHead_(sh.getRange(1, 1, 1, t[1].length));
  });
  const res = ss.getSheetByName('Results');
  if (res && !res.getFilter()) { try { res.getRange(1, 1, Math.max(res.getMaxRows(), 2), 11).createFilter(); } catch (e) { Logger.log('Results filter: ' + e); } }
  const loc = ss.getSheetByName('Locations');
  if (loc && String(loc.getRange(1, PICK_COL).getValue()) === 'Store list (auto)') {
    protectHead_(loc.getRange(1, PICK_COL));
    protectWarn_(loc.getRange(2, PICK_COL, MAX_ROWS, 1), 'Store list from the master sheet: made by the app');
  }
  const tab = function (n) { return ss.getSheetByName(n); };
  protectWarn_(tab('Promoters').getRange(2, 1, MAX_ROWS, 1), 'Promoter ID: made by the app');
  protectWarn_(tab('Promoters').getRange(2, 2, MAX_ROWS, 1), 'Code: made by the app, change it from the portal (New code)');
  protectWarn_(tab('Locations').getRange(2, 1, MAX_ROWS, 1), 'Location ID: made by the app');
  protectWarn_(tab('Products').getRange(2, 2, MAX_ROWS, 3), 'Filled automatically from the product name');
  protectWarn_(tab('Results').getRange(2, 1, MAX_ROWS, 11), 'Written by the promoters\' phones');
  protectWarn_(tab('Shifts').getRange(2, 1, MAX_ROWS, 1), 'Shift ID: made by the app (leave empty on rows you add)');
  protectWarn_(tab('Shifts').getRange(2, 7, MAX_ROWS, 1), 'Hours: worked out from Clock In and Clock Out');
  protectWarn_(tab('Store Time').getRange(2, 1, MAX_ROWS, 7), 'Written by the app at clock out');
  protectWarn_(tab('Catalogue').getRange(2, 1, MAX_ROWS, 5), 'Copy of the SHN Catalogue used by the Products dropdown');
  const al = tab('Accounts Listings');
  if (al) {
    protectHead_(al.getRange(2, 1, 1, Math.max(LISTING_PAIRS * 2, tableWidth_(al, 2))));
    for (let k = 0; k < LISTING_PAIRS; k++) protectWarn_(al.getRange(3, 2 * k + 2, MAX_ROWS, 1), 'Ref Code: filled automatically from the game');
  }
}

/* ------------------------------------------------------------------ v1.16 */

/* v1.12 sheets had Name in B and Code in C: swap them so the app-made columns come first */
function migratePromoterCols_(ss) {
  const sh = rawOf_(ss.getSheetByName('Promoters')); // swapping columns: the sheet as it is
  const n = Math.max(1, sh.getLastRow());
  const b = sh.getRange(1, 2, n, 1).getValues(), c = sh.getRange(1, 3, n, 1).getValues();
  sh.getRange(1, 2, n, 1).setNumberFormat('@').setValues(c.map(function (r) { return [String(r[0])]; }));
  sh.getRange(1, 3, n, 1).setNumberFormat('General').setValues(b);
  colourProject_(ss);
}

/* app-made columns in a darker shade with grey italic text, columns to fill in a lighter one (like the event sheets) */
const PROJECT_COLORS = [
  ['Promoters', 1, 2, '#a4c2f4', '#c9daf8', true], ['Promoters', 3, 8, '#c9daf8', '#eef4fd', false],
  ['Locations', 1, 1, '#a4c2f4', '#c9daf8', true], ['Locations', 2, 5, '#c9daf8', '#eef4fd', false],
  ['Products', 1, 1, '#d9ead3', '#f1f8ee', false], ['Products', 2, 4, '#b6d7a8', '#d9ead3', true]
];
function colourProject_(ss) {
  const prod = ss.getSheetByName('Products');
  if (prod) {
    prod.setConditionalFormatRules([SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=AND($A2<>"",$B2="")').setBackground('#f8d7d4').setRanges([prod.getRange(2, 1, MAX_ROWS, 4)]).build()]);
  }
  PROJECT_COLORS.forEach(function (b) {
    const sh = ss.getSheetByName(b[0]);
    if (!sh) return;
    const n = b[2] - b[1] + 1;
    sh.getRange(1, b[1], 1, n).setBackground(b[3]);
    const body = sh.getRange(2, b[1], MAX_ROWS, n).setBackground(b[4]);
    if (b[5]) body.setFontColor('#6b6b6b').setFontStyle('italic');
    else body.setFontColor('#000000').setFontStyle('normal');
  });
  const pr = ss.getSheetByName('Promoters');
  if (pr) pr.getRange(1, 1).setNote('Promoter ID and Code (shaded) are filled by the app. To add a promoter, type from Name onwards.');
  if (pr) pr.getRange(1, 8).setNote(ACTIVE_NOTE_PROMOTER);
  const loc = ss.getSheetByName('Locations');
  if (loc) loc.getRange(1, 1).setNote('Location ID (shaded) is filled by the app. Type from Store onwards.');
}

/* v1.28: the logos folder is remembered by its ID, so it can be renamed or moved; found by name (or made) only the first time */
function logosFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('LOGOS_FOLDER_ID');
  if (id) {
    try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { /* deleted or no access: find or make it again */ }
  }
  const parent = DriveApp.getFolderById(String(masterSetting_('PROJECTS_FOLDER_ID') || '').trim());
  const it = parent.getFoldersByName('Logos');
  const folder = it.hasNext() ? it.next() : parent.createFolder('Logos');
  props.setProperty('LOGOS_FOLDER_ID', folder.getId());
  return folder;
}

/* store logo: saved in a Logos folder inside the promoters folder, viewable by link, set on every branch of the same store */
function uploadLogo_(id, locationId, image) {
  const o = openProject_(id, false);
  const m = String(image || '').match(/^data:(image\/(png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw userError_('Pick a PNG or JPG picture.', 'invalid');
  if (m[3].length > 1400000) throw userError_('The picture is too big.', 'invalid');
  const locs = readLocations_(o.ss);
  const l = locs.filter(function (x) { return x.id === String(locationId); })[0];
  if (!l) throw userError_('Store not found.', 'not_found');
  const folder = logosFolder_();
  const ext = m[2] === 'jpeg' ? 'jpg' : m[2];
  const file = folder.createFile(Utilities.newBlob(Utilities.base64Decode(m[3]), m[1], l.store.replace(/[^\w .-]/g, '').trim() + '.' + ext));
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  const url = 'https://lh3.googleusercontent.com/d/' + file.getId();
  const norm = function (v) { return String(v).toLowerCase().replace(/\s+/g, ' ').trim(); };
  const sh = o.ss.getSheetByName('Locations');
  const values = sh.getDataRange().getValues();
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][1]).trim() && norm(values[i][1]) === norm(l.store)) sh.getRange(i + 1, 4).setValue(url);
  }
  try { setStoreLogo_(l.store, l.branch, url); } catch (e) { logError_(e, { where: 'store list logo' }); }
  return getProject_(id);
}

/* Info and Break-even tabs in the event's sheet: a readable copy of what was typed in the portal (written by the app, locked) */
const ACTIVE_NOTE_PROMOTER = 'Active: empty or Y = active. N switches the promoter off: their code stops working, they are signed out ' +
  'of the link and drop off the Day summary. Their shifts, results and payslips stay. Put Y back to switch them on again.';
const ACTIVE_NOTE_STAFF = 'Active: empty or Y = active. N switches the person off: they disappear from the name lists on the staff link ' +
  '(clock in, sold by, counted by). Their shifts, sales and payslips stay. Put Y back to switch them on again.';

function writeEventDocs_(ev, only) {
  if (!ev.sheetId) return;
  const ss = openSS_(ev.sheetId);
  if (!only) { const st = ss.getSheetByName('Settings'); if (st) st.getRange(1, STAFF_COL + 4).setNote(ACTIVE_NOTE_STAFF); }
  if (only !== 'breakeven') writeDocTab_(ss, 'Info', 0, infoRows_(ev));
  if (only !== 'info') {
    const keep = beSheetQty_(ss);
    writeDocTab_(ss, 'Break-even', 1, breakevenRows_(ev));
    try { beSheetFormulas_(ss, ev, keep); } catch (e) { Logger.log('Break-even formulas: ' + e); }
  }
}

function writeDocTab_(ss, name, index, rows) {
  let sh = ss.getSheetByName(name);
  const fresh = !sh;
  if (fresh) sh = ss.insertSheet(name, index);
  const w = 4;
  rows = rows.map(function (r) { r = r.slice(0, w); while (r.length < w) r.push(''); return r.map(function (v) { return v == null ? '' : String(v); }); });
  // v1.34: only the portal's block (A–D); anything people keep to the right stays
  sh.getRange(1, 1, Math.max(sh.getMaxRows(), rows.length), w).clear({ contentsOnly: true, formatOnly: true });
  sh.getRange(1, 1, rows.length, w).setNumberFormat('@').setValues(rows).setVerticalAlignment('top').setWrap(true);
  rows.forEach(function (r, i) {
    if (r[0] && r[0].charAt(0) === '#') {
      sh.getRange(i + 1, 1).setValue(r[0].slice(1));
      sh.getRange(i + 1, 1, 1, w).setFontWeight('bold').setBackground('#eef1f6');
    }
  });
  sh.getRange(1, 1).setFontSize(14).setFontWeight('bold');
  if (fresh) {
    sh.setColumnWidth(1, 230); sh.setColumnWidth(2, 260); sh.setColumnWidth(3, 200); sh.setColumnWidth(4, 160);
    protectWarn_(sh.getRange(1, 1, MAX_ROWS, w), 'Written by the portal: change it in the portal');
  }
}

function infoRows_(ev) {
  const i = ev.info || {};
  const rows = [[ev.name + ' · Info'], ['Copied from the portal (Info). Change it there: this tab is rewritten each time.'], []];
  rows.push(['#Event']);
  [['Type', ev.type], ['Venue', ev.venue], ['Dates', ev.startDate + (ev.endDate && ev.endDate !== ev.startDate ? ' to ' + ev.endDate : '')],
    ['Opening hours', i.openingHours], ['Description', i.description], ['Google Maps', i.mapsLink], ['Stand location', i.standLocation], ['Stand size', i.standSize],
    ['Setup time', i.setupTime], ['Teardown time', i.teardownTime]].forEach(function (x) { if (x[1]) rows.push(x); });
  if (i.organizerName || i.organizerPhone || i.organizerEmail) {
    rows.push([], ['#Organizer']);
    [['Name', i.organizerName], ['Phone', i.organizerPhone], ['Email', i.organizerEmail]].forEach(function (x) { if (x[1]) rows.push(x); });
  }
  if (i.days && i.days.length) {
    rows.push([], ['#Opening hours per day', 'Opens', 'Closes', 'Hours']);
    i.days.forEach(function (d) {
      if (d.closed) return rows.push([d.date, 'Closed', '', '']);
      let h = '';
      if (d.open && d.close) {
        const a = d.open.split(':'), b = d.close.split(':');
        let m = (Number(b[0]) * 60 + Number(b[1])) - (Number(a[0]) * 60 + Number(a[1]));
        if (m <= 0) m += 1440;
        h = String(Math.round(m / 6) / 10);
      }
      rows.push([d.date, d.open, d.close, h]);
    });
  }
  const tg = (i.targets || []).filter(function (t) { return t.label || t.target !== ''; });
  const fixed = { units: 'Total quantity sold', activated: 'Total people activated', margin: 'Gross profit margin %' };
  if (tg.length) {
    rows.push([], ['#Targets', 'Target', 'Better when']);
    tg.forEach(function (t) { rows.push([t.label || fixed[t.key] || t.key, commas_(t.target), t.lower ? 'Lower' : 'Higher']); });
  }
  if (i.objectives) rows.push([], ['#Objectives'], [i.objectives]);
  if (i.focusGames && i.focusGames.length) { rows.push([], ['#Focus games']); i.focusGames.forEach(function (g) { rows.push([g]); }); }
  if (i.notes) rows.push([], ['#Notes'], [i.notes]);
  return rows;
}

/* v1.32: the "Your quantity" column of the Break-even tab: type a number of games (yellow cell), the rows under it are formulas
   using the simulation's numbers (kept on the right, in hidden columns G-H). The typed number survives each rewrite. */
const BE_PARAMS = [['days', 'Days open'], ['price', 'Average game price'], ['cogsPct', 'COGS %'], ['rentPct', 'Rent %'], ['otherPct', 'Other %'],
  ['comm', 'Commission per game (average)'], ['staffCost', 'Staff hours cost'], ['rentFixed', 'Fixed rent'], ['otherFixed', 'Other fixed'],
  ['fixed', 'Fixed costs (staff hours + rent + other)'], ['contrib', 'Margin per game after variable costs'], ['targetPct', 'Target profit %']];
function beSheetQty_(ss) {
  const sh = ss.getSheetByName('Break-even');
  if (!sh || sh.getLastRow() < 2) return '';
  const v = sh.getRange(1, 1, sh.getLastRow(), 4).getValues();
  for (let i = 0; i < v.length; i++) if (String(v[i][0]) === 'Games, whole event') return Number(v[i][3]) > 0 ? Number(v[i][3]) : '';
  return '';
}
function beSheetFormulas_(ss, ev, keep) {
  const b = ev.breakeven, prm = b && b.params;
  const sh = rawOf_(ss.getSheetByName('Break-even'));
  if (!sh || !prm) return;
  const v = sh.getRange(1, 1, sh.getLastRow(), 1).getValues().map(function (r) { return String(r[0]); });
  const at = function (label) { return v.indexOf(label) + 1; };
  const q = at('Games, whole event');
  if (!q) return;
  // the numbers the formulas use: G = label, H = value (v1.35: also the break-even and target columns B and C)
  const num = function (k) { return Number(prm[k]) || 0; };
  const pv = {};
  BE_PARAMS.forEach(function (x) { pv[x[0]] = num(x[0]); });
  if (prm.fixed == null) pv.fixed = pv.staffCost + pv.rentFixed + pv.otherFixed;
  if (prm.contrib == null) pv.contrib = pv.price * (1 - (pv.cogsPct + pv.rentPct + pv.otherPct) / 100) - pv.comm;
  const hasTarget = prm.targetPct !== '' && prm.targetPct != null && !isNaN(Number(prm.targetPct));
  sh.getRange(1, 7, BE_PARAMS.length + 1, 2).setValues([['Used by the formulas', '']].concat(BE_PARAMS.map(function (x) { return [x[1], x[0] === 'targetPct' && !hasTarget ? '' : pv[x[0]]]; })));
  const P = {};
  BE_PARAMS.forEach(function (x, i) { P[x[0]] = '$H$' + (i + 2); });
  const cols = [
    { c: 'D', q: '$D$' + q, ok: '$D$' + q + '<>""', ceil: false },
    { c: 'B', q: '(' + P.fixed + '/' + P.contrib + ')', ok: P.contrib + '>0', ceil: true },
    { c: 'C', q: '(' + P.fixed + '/(' + P.contrib + '-' + P.targetPct + '/100*' + P.price + '))', ok: 'AND(' + P.targetPct + '<>"",(' + P.contrib + '-' + P.targetPct + '/100*' + P.price + ')>0)', ceil: true }
  ];
  cols.forEach(function (o) {
    const Q = o.q, S = o.c + at('Sales'), blank = o.c === 'D' ? '""' : '"–"';
    const w = function (x) { return '=IF(' + o.ok + ',' + x + ',' + blank + ')'; };
    const f = {
      'Games per day': w(o.ceil ? 'ROUNDUP(' + Q + '/' + P.days + ',0)' : 'ROUND(' + Q + '/' + P.days + ',1)'),
      'Sales': w(Q + '*' + P.price),
      'COGS': w(S + '*' + P.cogsPct + '/100'),
      'Staff (hours + commissions)': w(P.staffCost + '+' + Q + '*' + P.comm),
      'Rent': w(P.rentFixed + '+' + S + '*' + P.rentPct + '/100'),
      'Other expenses': w(P.otherFixed + '+' + S + '*' + P.otherPct + '/100')
    };
    if (o.ceil) f['Games, whole event'] = w('ROUNDUP(' + Q + ',0)');
    Object.keys(f).forEach(function (k) {
      const r = at(k);
      if (r) sh.getRange(r, o.c.charCodeAt(0) - 64).setNumberFormat(k === 'Games per day' && !o.ceil ? '#,##0.0' : (k === 'Games per day' || k === 'Games, whole event') ? '#,##0' : '$#,##0').setFormula(f[k]);
    });
    const tr = at('Total expenses'), pr = at('Profit');
    if (tr) sh.getRange(tr, o.c.charCodeAt(0) - 64).setNumberFormat('$#,##0').setFormula(w('SUM(' + o.c + at('COGS') + ',' + o.c + at('Staff (hours + commissions)') + ',' + o.c + at('Rent') + ',' + o.c + at('Other expenses') + ')'));
    if (pr) sh.getRange(pr, o.c.charCodeAt(0) - 64).setNumberFormat('$#,##0').setFormula(w(S + '-' + o.c + tr));
  });
  const typed = keep !== '' && keep != null ? keep : (Number(b.myQty) > 0 ? Number(b.myQty) : '');
  sh.getRange(q, 4).setNumberFormat('#,##0').setValue(typed).setBackground('#fff2cc').setFontWeight('bold')
    .setNote('Type a number of games: the rows below fill in.');
  sh.hideColumns(7, 2);
  // the yellow cell is free to type in; the rest of the tab warns
  sh.getProtections(SpreadsheetApp.ProtectionType.RANGE).forEach(function (p) { try { p.remove(); } catch (e) { /* already gone */ } });
  protectWarn_(sh.getRange(1, 1, MAX_ROWS, 3), 'Written by the portal: change it in the portal');
  if (q > 1) protectWarn_(sh.getRange(1, 4, q - 1, 1), 'Written by the portal: change it in the portal');
  protectWarn_(sh.getRange(q + 1, 4, MAX_ROWS - q, 1), 'Formulas of "Your quantity": type the games in the yellow cell');
}

function breakevenRows_(ev) {
  const b = ev.breakeven;
  const rows = [[ev.name + ' · Break-even'], ['Copied from the portal (Break-even). Change it there: this tab is rewritten each time.'], []];
  if (!b || !Array.isArray(b.summary) || !b.summary.length) {
    rows.push(['Open the Break-even tab of this event in the portal once (and change any number) to fill this in.']);
    return rows;
  }
  b.summary.slice(0, 120).forEach(function (r) { rows.push(Array.isArray(r) ? r.slice(0, 4).map(function (v) { return String(v == null ? '' : v).slice(0, 300); }) : []); });
  if (b.savedAt) rows.push([], ['Saved ' + String(b.savedAt).slice(0, 16).replace('T', ' ')]);
  return rows;
}

/* new project from an earlier one: same games (Products) and stores (Locations, with logos). No promoters, no results. */
function copyProjectSetup_(srcId, ss, catalogue, what) {
  what = what || { games: true, stores: true, storeExtras: true, listings: true, promoters: false };
  const src = openSS_(rowToProject_(findProjectRow_(srcId).values).sheetId);
  // matched to the SHN Catalogue ignoring capitals and punctuation ("EXIT: ..." = "Exit: ...", "Spy Labs - X" = "Spy Labs: X"),
  // and written with the catalogue's own spelling; a game that matches nothing is listed instead
  const key = catKey_;
  const inCat = {};
  (catalogue || []).forEach(function (r) { const k = key(r[0]); if (k && !inCat[k]) inCat[k] = String(r[0]).trim(); });
  const skipped = [], seen = {};
  const prods = [];
  src.getSheetByName('Products').getDataRange().getValues().slice(1).forEach(function (r) {
    const name = String(r[0] || '').trim();
    if (!name) return;
    const hit = inCat[key(name)];
    if (!hit) { skipped.push(name); return; }
    if (!seen[hit]) { seen[hit] = 1; prods.push([hit]); }
  });
  if (!what.games) { skipped.length = 0; prods.length = 0; }
  if (prods.length) ss.getSheetByName('Products').getRange(2, 1, prods.length, 1).setValues(prods);
  if (what.stores) {
    const locs = readLocations_(src).map(function (l) { return [l.id, l.store, l.branch, what.storeExtras ? l.logo : '', what.storeExtras ? l.notes : '']; });
    if (locs.length) ss.getSheetByName('Locations').getRange(2, 1, locs.length, 5).setValues(locs);
  }
  if (what.promoters) { // active promoters, same IDs and codes (they log in with the code they know)
    const pr = readPromoters_(src).filter(function (x) { return x.active; }).map(function (x) {
      return [x.id, x.code, x.name, x.hourlyRate, x.commissionUnder, x.threshold == null ? '' : x.threshold, x.commissionOver, 'Y'];
    });
    if (pr.length) {
      const sh = ss.getSheetByName('Promoters');
      sh.getRange(2, 1, pr.length, 2).setNumberFormat('@');
      sh.getRange(2, 1, pr.length, 8).setValues(pr);
    }
  }
  // the accounts' game lists (names only: the Ref codes fill in by themselves)
  const sl = src.getSheetByName('Accounts Listings'), dl = ss.getSheetByName('Accounts Listings');
  if (what.listings && sl && dl) {
    const v = sl.getDataRange().getValues();
    const dest = listingPairs_(dl.getDataRange().getValues());
    listingPairs_(v).filter(function (pr) { return pr.account; }).forEach(function (pr, k) {
      const to = dest[k];
      if (!to) return; // more accounts than the new tab has pairs: copy pairs in the sheet
      dl.getRange(1, to.game + 1).setValue(pr.account);
      const games = [];
      v.slice(2).forEach(function (r) { const c = pr.game; const hit = inCat[key(r[c])]; if (String(r[c] || '').trim() && hit && seen[hit]) games.push([hit]); });
      if (games.length) dl.getRange(3, to.game + 1, games.length, 1).setValues(games);
    });
  }
  return skipped;
}

/* the stores of the promoter's last shift, for "Same as yesterday" on the clock-in page */
function lastStores_(ss, pid, locations) {
  const last = readShifts_(ss).filter(function (x) { return x.promoterId === pid && x.stores; })
    .sort(function (a, b) { return a.clockIn < b.clockIn ? -1 : 1; }).pop();
  if (!last) return null;
  const hay = ', ' + last.stores + ', ';
  const ids = (locations || readLocations_(ss)).filter(function (l) {
    return hay.indexOf(', ' + l.store + (l.branch ? ' (' + l.branch + ')' : '') + ', ') >= 0;
  }).map(function (l) { return l.id; });
  return ids.length ? { date: last.date, locations: ids } : null;
}

/* "20261126 - Spinneys Christmas", like the event sheets (date the project was created) */
function projectSheetName_(isoDate, name) {
  return String(isoDate).replace(/-/g, '').slice(0, 8) + ' - ' + name;
}

/* game names compared the way a person reads them: capitals, punctuation and spaces don't count */
function catKey_(v) { return String(v).toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, ' ').trim(); }

/* Products rows with no Ref code (a name that is not in the SHN Catalogue, usually pasted):
   - same game apart from capitals/punctuation ("Spy Labs - X" for "Spy Labs: X"): replaced with the catalogue spelling
   - anything else: listed for the portal, with the closest catalogue name */
function checkProductNames_(ss) {
  const prod = ss.getSheetByName('Products'), cat = ss.getSheetByName('Catalogue');
  const out = { fixed: [], unmatched: [] };
  if (!prod || !cat) return out;
  const rows = prod.getDataRange().getValues();
  const bad = [];
  for (let i = 1; i < rows.length; i++) {
    const name = String(rows[i][0] || '').trim();
    if (name && !String(rows[i][1] || '').trim()) bad.push({ row: i + 1, name: name });
  }
  if (!bad.length) return out;
  const names = cat.getDataRange().getValues().slice(1).map(function (r) { return String(r[0] || '').trim(); }).filter(Boolean);
  const byKey = {};
  names.forEach(function (n) { const k = catKey_(n); if (k && !byKey[k]) byKey[k] = n; });
  const words = function (v) { return catKey_(v).split(' ').filter(Boolean); };
  const closest = function (name) {
    const a = words(name);
    let best = '', score = 0;
    names.forEach(function (n) {
      const b = words(n);
      const common = a.filter(function (w) { return b.indexOf(w) >= 0; }).length;
      const sc = common / Math.max(a.length, b.length);
      if (sc > score) { score = sc; best = n; }
    });
    return score >= 0.5 ? best : '';
  };
  bad.forEach(function (b) {
    const hit = byKey[catKey_(b.name)];
    if (hit) {
      prod.getRange(b.row, 1).setValue(hit);
      out.fixed.push({ from: b.name, to: hit });
    } else {
      out.unmatched.push({ name: b.name, row: b.row, suggestion: closest(b.name) });
    }
  });
  if (out.fixed.length) SpreadsheetApp.flush(); // so the Ref codes fill in before the games are read
  return out;
}

/* an opening count made after the day was opened (the day now opens at the first clock-in): put its result on the day's row */
function refreshOpeningOnDay_(ss) {
  const state = dayState_(ss);
  if (!state.open) return;
  const sh = ss.getSheetByName('Days');
  const oc = latestCash_(needTab_(ss, 'Cash').getDataRange().getValues().slice(1), state.number, 'Opening');
  const os = latestStock_(needTab_(ss, 'Counts').getDataRange().getValues().slice(1), state.number, 'Opening');
  const row = sh.getLastRow();
  if (oc) sh.getRange(row, 7, 1, 2).setValues([[oc[10], oc[11]]]);
  if (os) sh.getRange(row, 9).setValue(os.net);
  daysLive_(ss, row, row);
}

/* ------------------------------------------------------------------ manager approval from the portal (instead of the PIN)
   The staff phone asks; the request waits in the master Approvals tab; the portal approves or declines it.
   A request still waiting when the event's day closes expires. The phone sends "APPROVAL:<id>" with the sale or return. */

function approvalsSheet_() { const ss = master_(); return ss.getSheetByName('Approvals') || (ensureMasterTabs_(ss), ss.getSheetByName('Approvals')); }

function requestApproval_(eventId, a) {
  const rid = idCheck_(a.id, 'approval request');
  const kind = a.kind === 'Return' ? 'Return' : a.kind === 'Skip closing' ? 'Skip closing' : 'Discount';
  const ev = rowToEvent_(findEventRow_(eventId).values);
  const day = dayState_(openSS_(ev.sheetId));
  const sh = approvalsSheet_();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (!alreadyIn_(sh, rid)) {
      sh.appendRow([rid, ev.id, ev.name, kind, String(a.reason || '').slice(0, 300), round2_(Number(a.amount) || 0), String(a.by || '').slice(0, 80),
        nowStamp_(), String(day.open ? day.number : day.next), 'Pending', '', '', '']);
      sh.getRange(sh.getLastRow(), 1, 1, 3).setNumberFormat('@');
    }
  } finally {
    lock.releaseLock();
  }
  return approvalStatus_(eventId, [rid])[0];
}

function readApprovals_() {
  const sh = approvalsSheet_();
  return sh.getDataRange().getValues().slice(1).map(function (r, i) {
    return { id: String(r[0]), eventId: String(r[1]), event: String(r[2]), kind: String(r[3]), reason: String(r[4]), amount: Number(r[5]) || 0,
      by: String(r[6]), at: r[7] instanceof Date ? nowStamp_(r[7]) : String(r[7]), day: String(r[8]), status: String(r[9] || 'Pending'),
      decidedBy: String(r[10] || ''), decidedAt: r[11] instanceof Date ? nowStamp_(r[11]) : String(r[11] || ''), usedFor: String(r[12] || ''), row: i + 2 };
  }).filter(function (x) { return x.id; });
}

/* pending requests whose day has been closed become Expired */
function expireApprovals_(list) {
  const sh = approvalsSheet_();
  const dayOf = {};
  list.forEach(function (x) {
    if (x.status !== 'Pending') return;
    if (!(x.eventId in dayOf)) {
      try { const ev = rowToEvent_(findEventRow_(x.eventId).values); const st = dayState_(openSS_(ev.sheetId)); dayOf[x.eventId] = st.open ? String(st.number) : 'closed'; }
      catch (e) { dayOf[x.eventId] = 'closed'; }
    }
    if (dayOf[x.eventId] !== x.day) { x.status = 'Expired'; sh.getRange(x.row, 10).setValue('Expired'); }
  });
  return list;
}

function approvalStatus_(eventId, ids) {
  const want = {};
  (ids || []).slice(0, 30).forEach(function (i) { want[String(i)] = 1; });
  const list = readApprovals_().filter(function (x) { return want[x.id] && x.eventId === String(eventId); });
  return expireApprovals_(list).map(function (x) { return { id: x.id, status: x.status, decidedAt: x.decidedAt }; });
}

function listApprovals_() {
  const all = expireApprovals_(readApprovals_());
  const pending = all.filter(function (x) { return x.status === 'Pending'; });
  const recent = all.filter(function (x) { return x.status !== 'Pending'; }).slice(-15).reverse();
  return { pending: pending.map(clean), recent: recent.map(clean) };
  function clean(x) { const y = Object.assign({}, x); delete y.row; return y; }
}

function decideApproval_(id, decision) {
  if (decision !== 'Approved' && decision !== 'Declined') throw userError_('Approve or decline?', 'invalid');
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const x = expireApprovals_(readApprovals_()).filter(function (y) { return y.id === String(id); })[0];
    if (!x) throw userError_('Request not found.', 'not_found');
    if (x.status !== 'Pending') throw userError_('This request is already ' + x.status.toLowerCase() + '.', 'invalid');
    const sh = approvalsSheet_();
    const stamp = nowStamp_();
    sh.getRange(x.row, 10, 1, 3).setValues([[decision, 'Manager (portal)', stamp]]);
    // a copy in the event's own sheet
    try {
      const ev = rowToEvent_(findEventRow_(x.eventId).values);
      const es = openSS_(ev.sheetId);
      const t = lateTab_(es, 'Approvals');
      t.appendRow([x.id, x.at, x.kind, x.reason, x.amount, x.by, decision, 'Manager (portal)', stamp, x.day]);
    } catch (e) { console.error(e); }
  } finally {
    lock.releaseLock();
  }
  return listApprovals_();
}

/* "APPROVAL:<id>" sent with a sale or return: an approved request of this event and kind; it is marked as used by that sale */
function approvalOk_(eventId, code, kind, usedFor) {
  const m = String(code || '').match(/^APPROVAL:([A-Za-z0-9_-]{6,40})$/);
  if (!m) return false;
  const x = readApprovals_().filter(function (y) { return y.id === m[1]; })[0];
  if (!x || x.eventId !== String(eventId) || x.kind !== kind || x.status !== 'Approved') return false;
  if (x.usedFor && x.usedFor !== String(usedFor || '')) return false;
  if (!x.usedFor) approvalsSheet_().getRange(x.row, 13).setValue(String(usedFor || 'used'));
  return true;
}

/* ------------------------------------------------------------------ Accounts Listings: which games each account (store) carries
   Two columns per account: row 1 = account name (dropdown from Locations), row 2 = "Game" | "Ref (auto)", games from row 3.
   The same list applies to every branch of the account. An account without a list shows all the project's games. */
const LISTING_PAIRS = 10;

function ensureListingsTab_(ss) {
  if (ss.getSheetByName('Accounts Listings')) return;
  const prodIdx = ss.getSheets().map(function (x) { return x.getName(); }).indexOf('Products');
  const sh = ss.insertSheet('Accounts Listings', prodIdx >= 0 ? prodIdx + 1 : ss.getSheets().length);
  const loc = ss.getSheetByName('Locations'), prod = ss.getSheetByName('Products');
  const accRule = SpreadsheetApp.newDataValidation().requireValueInRange(loc.getRange('B2:B'), true).setAllowInvalid(true).build();
  const gameRule = SpreadsheetApp.newDataValidation().requireValueInRange(prod.getRange('A2:A'), true).setAllowInvalid(false).build();
  const rules = [];
  for (let k = 0; k < LISTING_PAIRS; k++) {
    const c = 2 * k + 1;
    sh.getRange(1, c, 1, 2).merge();
    sh.getRange(1, c).setDataValidation(accRule);
    sh.getRange(2, c, 1, 2).setValues([['Game', 'Ref (auto)']]);
    sh.getRange(3, c, MAX_ROWS, 1).setDataValidation(gameRule);
    const L = columnLetter_(c);
    sh.getRange(3, c + 1).setFormula('=ARRAYFORMULA(IF(' + L + '3:' + L + '="","",IFERROR(VLOOKUP(' + L + '3:' + L + ',Products!A2:B,2,FALSE),"")))');
    sh.getRange(1, c, 2, 2).setBackground(k % 2 ? '#d9ead3' : '#c9daf8').setFontWeight('bold');
    sh.getRange(3, c + 1, MAX_ROWS, 1).setBackground('#f3f3f3').setFontColor('#6b6b6b').setFontStyle('italic');
    sh.setColumnWidth(c, 240); sh.setColumnWidth(c + 1, 90);
    rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND(' + L + '3<>"",' + columnLetter_(c + 1) + '3="")')
      .setBackground('#f8d7d4').setRanges([sh.getRange(3, c, MAX_ROWS, 1)]).build());
  }
  sh.setConditionalFormatRules(rules);
  sh.setFrozenRows(2);
  sh.getRange(1, 1).setNote('Pick an account (store name) in row 1, then its games under "Game". Every branch of that account shows only these games ' +
    'on the promoter link. An account with no list here shows all the project\'s games. Ref fills in by itself.');
}

function columnLetter_(n) {
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

/* { accountKey: [ref, ...] } */
/* v1.27: the account pairs found by their headers (row 2 "Game", then "Ref (auto)"): pairs copied anywhere still count */
function listingPairs_(v) {
  const head = (v[1] || []).map(function (h) { return normKey_(h); });
  const out = [];
  head.forEach(function (h, c) {
    if (h !== 'game') return;
    let ref = -1;
    for (let j = c + 1; j < Math.min(head.length, c + 3); j++) if (head[j] === 'ref (auto)') { ref = j; break; }
    out.push({ game: c, ref: ref, account: String((v[0] || [])[c] || '').trim() });
  });
  return out;
}

function readListings_(ss, products) {
  const sh = ss.getSheetByName('Accounts Listings');
  const out = {};
  if (!sh) return out;
  const v = sh.getDataRange().getValues();
  if (!v.length) return out;
  const byName = {};
  (products || []).forEach(function (p) { byName[catKey_(p.name)] = p.ref; });
  listingPairs_(v).forEach(function (pr) {
    const acc = pr.account, c = pr.game;
    if (!acc) return;
    const refs = [];
    v.slice(2).forEach(function (r) {
      const name = String(r[c] || '').trim();
      if (!name) return;
      const ref = (pr.ref >= 0 ? String(r[pr.ref] || '').trim() : '') || byName[catKey_(name)] || '';
      if (ref && refs.indexOf(ref) < 0) refs.push(ref);
    });
    const k = catKey_(acc);
    out[k] = (out[k] || []).concat(refs.filter(function (x) { return (out[k] || []).indexOf(x) < 0; }));
  });
  return out;
}

/* games in the Accounts Listings that are not in the project's Products (they can't show on the phones) */
function listingIssues_(ss) {
  const sh = ss.getSheetByName('Accounts Listings');
  if (!sh) return [];
  const prods = {};
  readProducts_(ss).forEach(function (p) { prods[catKey_(p.name)] = 1; });
  const v = sh.getDataRange().getValues(), out = [];
  if (!v.length) return out;
  listingPairs_(v).forEach(function (pr) {
    v.slice(2).forEach(function (r, i) {
      const name = String(r[pr.game] || '').trim();
      if (name && !prods[catKey_(name)]) out.push({ account: pr.account || '(no account)', name: name, row: i + 3 });
    });
  });
  return out;
}

