'use strict';

// ── Lightweight JS syntax highlighter ────────────────────────────────────────
function highlightJS(code) {
  const KW = /^(break|case|catch|class|const|continue|debugger|default|delete|do|else|export|extends|finally|for|function|if|import|in|instanceof|let|new|of|return|static|super|switch|this|throw|try|typeof|var|void|while|with|yield|null|true|false|undefined|async|await)\b/;
  let out = '', i = 0;
  function esc(s) { return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
  function span(cls, s) { return '<span class="tok-'+cls+'">'+esc(s)+'</span>'; }
  while (i < code.length) {
    // Line comment
    if (code[i]==='/' && code[i+1]==='/') {
      const end = code.indexOf('\n', i); const e = end===-1 ? code.length : end;
      out += span('cmt', code.slice(i, e)); i = e; continue;
    }
    // Block comment
    if (code[i]==='/' && code[i+1]==='*') {
      const end = code.indexOf('*/', i+2); const e = end===-1 ? code.length : end+2;
      out += span('cmt', code.slice(i, e)); i = e; continue;
    }
    // String (single, double, template)
    if (code[i]==='"' || code[i]==="'" || code[i]==='`') {
      const q=code[i]; let j=i+1, s=q;
      while(j<code.length){ const c=code[j]; s+=c; if(c==='\\'){j++;if(j<code.length)s+=code[j];}else if(c===q)break; j++; }
      out += span('str', s); i = j+1; continue;
    }
    // Number
    if (/[0-9]/.test(code[i]) || (code[i]==='.' && /[0-9]/.test(code[i+1]||''))) {
      let j=i; while(j<code.length && /[0-9a-fA-FxX_\.eEbBoO]/.test(code[j]))j++;
      out += span('num', code.slice(i,j)); i=j; continue;
    }
    // Keyword or identifier
    if (/[a-zA-Z_$]/.test(code[i])) {
      let j=i; while(j<code.length && /[\w$]/.test(code[j]))j++;
      const word = code.slice(i,j);
      if (KW.test(word)) { out += span('kw', word); }
      else if (code[j]==='(') { out += span('fn', word); }
      else if (i>0 && code[i-1]==='.') { out += span('prop', word); }
      else { out += esc(word); }
      i=j; continue;
    }
    // Punctuation
    if (/[{}()\[\];,]/.test(code[i])) { out += span('punct', code[i]); i++; continue; }
    // Anything else (operators, whitespace, newlines)
    out += esc(code[i]); i++;
  }
  return out;
}

let commands = [];
let activeId = null;

const btnNew             = document.getElementById('btnNew');
const btnTheme           = document.getElementById('btnTheme');
const btnSettings        = document.getElementById('btnSettings');
const btnPopupSupport    = document.getElementById('btnPopupSupport');
const searchInput        = document.getElementById('searchInput');
const cmdList            = document.getElementById('cmdList');
const rightPanel         = document.getElementById('rightPanel');
const cmdCount           = document.getElementById('cmdCount');
const toast              = document.getElementById('toast');
const fullscreenOverlay  = document.getElementById('fullscreenOverlay');
const fullscreenTitle    = document.getElementById('fullscreenTitle');
const fullscreenTextarea = document.getElementById('fullscreenTextarea');
const btnFullscreenX     = document.getElementById('btnFullscreenX');
const btnFullscreenClose = document.getElementById('btnFullscreenClose');
const btnFullscreenSave  = document.getElementById('btnFullscreenSave');


// ── Theme ─────────────────────────────────────────────────────────────────────
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  btnTheme.textContent = theme === 'dark' ? '☀️' : '🌙';
  btnTheme.title = theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode';
}
function loadTheme() {
  chrome.storage.local.get('snTheme', r => applyTheme(r.snTheme || 'dark'));
}
btnTheme.addEventListener('click', () => {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  chrome.storage.local.set({ snTheme: next });
  applyTheme(next);
});

// ── Open full settings page in a new tab ──────────────────────────────────────
btnSettings.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('settings.html') });
  window.close();
});
btnPopupSupport.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('settings.html') + '?openSupport=1' });
  window.close();
});

// ── Toast — always dark bg, readable on both themes ───────────────────────────
function showToast(msg) {
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2300);
}

// ── Small helpers ─────────────────────────────────────────────────────────────
function plural(n, word) {
  return n + ' ' + word + (n === 1 ? '' : 's');
}

// "used 3 times · created 25/08/2026 · edited 25/08/2026"
// Commands saved before usage tracking existed have no `uses`, so they read
// "used 0 times" and start counting from the next run.
function metaLine(cmd) {
  const bits = ['used ' + plural(cmd.uses || 0, 'time')];
  if (cmd.createdAt) bits.push('created ' + new Date(cmd.createdAt).toLocaleDateString());
  if (cmd.updatedAt) bits.push('edited '  + new Date(cmd.updatedAt).toLocaleDateString());
  return bits.join(' \u00b7 ');
}

// ── Storage ───────────────────────────────────────────────────────────────────
function load(cb) {
  chrome.storage.local.get('snCommands', r => { commands = r.snCommands || []; cb(); });
}
function save(cb) {
  chrome.storage.local.set({ snCommands: commands }, cb);
}

// ── Tags ────────────────────────────────────────────────────────────────────
// A command can belong to any number of tags. Tags are just a convenience for
// pinning a whole "set" of commands at once (e.g. the handful you use while
// working a particular kind of ticket) and then clearing them again, without
// having to star/unstar each one by hand.
const tagBar = document.getElementById('tagBar');

// Normalise whatever is stored into a clean, de-duplicated array of strings.
function cmdTags(cmd) {
  if (!cmd || !Array.isArray(cmd.tags)) return [];
  const seen = new Set();
  const out = [];
  cmd.tags.forEach(t => {
    const s = String(t == null ? '' : t).trim();
    if (!s) return;
    const k = s.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    out.push(s);
  });
  return out;
}

// Parse a comma-separated tag input into a clean list (preserving first-seen casing).
function parseTags(raw) {
  return cmdTags({ tags: String(raw || '').split(',') });
}

// Every distinct tag across all commands, case-insensitively de-duplicated,
// sorted alphabetically, each with how many commands carry it and how many of
// those are currently pinned (so a tag is "active" when all of its commands are).
function allTags() {
  const map = new Map();   // lowerKey -> { name, total, pinned }
  commands.forEach(cmd => {
    cmdTags(cmd).forEach(name => {
      const key = name.toLowerCase();
      let entry = map.get(key);
      if (!entry) { entry = { name, total: 0, pinned: 0 }; map.set(key, entry); }
      entry.total += 1;
      if (cmd.pinned) entry.pinned += 1;
    });
  });
  return Array.from(map.values())
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

function commandsWithTag(tagName) {
  const key = String(tagName).toLowerCase();
  return commands.filter(cmd => cmdTags(cmd).some(t => t.toLowerCase() === key));
}

// A tag is "active" when every command it contains is pinned (and it has at
// least one). That's what the clean-switch below produces.
function isTagActive(entry) {
  return entry.total > 0 && entry.pinned === entry.total;
}

// Clean switch: unpin everything, then pin only the commands in this tag. This
// is the "I'm about to work this batch of tickets" button — it leaves the dock
// showing exactly that set and nothing else.
function activateTag(tagName) {
  const key = String(tagName).toLowerCase();
  let changed = false;
  commands.forEach(cmd => {
    const want = cmdTags(cmd).some(t => t.toLowerCase() === key);
    if (!!cmd.pinned !== want) { cmd.pinned = want; changed = true; }
  });
  save(() => {
    renderTagBar();
    renderList();
    showToast(changed ? ('📌 Pinned tag: ' + tagName) : ('Tag already active: ' + tagName));
  });
}

// Toggle a tag off on its own: if it's fully active, unpin its commands;
// otherwise do the clean switch to it. Shift-click triggers the pure "unpin
// this tag" path (see renderTagBar).
function unpinTag(tagName) {
  const key = String(tagName).toLowerCase();
  let changed = false;
  commands.forEach(cmd => {
    if (cmd.pinned && cmdTags(cmd).some(t => t.toLowerCase() === key)) {
      cmd.pinned = false; changed = true;
    }
  });
  save(() => {
    renderTagBar();
    renderList();
    if (changed) showToast('📌 Unpinned tag: ' + tagName);
  });
}

function unpinAll() {
  let changed = false;
  commands.forEach(cmd => { if (cmd.pinned) { cmd.pinned = false; changed = true; } });
  save(() => {
    renderTagBar();
    renderList();
    showToast(changed ? '📌 Unpinned all commands' : 'Nothing was pinned');
  });
}

function pinnedCount() {
  return commands.reduce((n, c) => n + (c.pinned ? 1 : 0), 0);
}

function renderTagBar() {
  if (!tagBar) return;
  tagBar.innerHTML = '';
  const tags = allTags();

  const row = document.createElement('div');
  row.className = 'tag-bar-row';

  const label = document.createElement('span');
  label.className = 'tag-bar-label';
  label.textContent = 'Tags';
  row.appendChild(label);

  if (tags.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'tag-bar-empty';
    empty.textContent = 'Add tags to a command to group your pins.';
    row.appendChild(empty);
    tagBar.appendChild(row);
    return;
  }

  tags.forEach(entry => {
    const chip = document.createElement('button');
    chip.type = 'button';
    const active = isTagActive(entry);
    chip.className = 'tag-chip' + (active ? ' active' : '');
    chip.title = active
      ? 'All ' + entry.total + ' command' + (entry.total === 1 ? '' : 's') +
        ' pinned — click to unpin this tag'
      : 'Pin this tag only (clears other pins) — Shift+click to add without clearing';

    const name = document.createElement('span');
    name.textContent = '#' + entry.name;
    chip.appendChild(name);

    const count = document.createElement('span');
    count.className = 'tag-chip-count';
    count.textContent = entry.pinned + '/' + entry.total;
    chip.appendChild(count);

    chip.addEventListener('click', e => {
      if (active) { unpinTag(entry.name); return; }
      if (e.shiftKey) { addTagPins(entry.name); return; }
      activateTag(entry.name);
    });
    row.appendChild(chip);
  });

  const unpin = document.createElement('button');
  unpin.type = 'button';
  unpin.className = 'tag-unpin';
  const pc = pinnedCount();
  unpin.textContent = 'Unpin all' + (pc ? ' (' + pc + ')' : '');
  unpin.title = 'Unpin every command — a clean ServiceNow page';
  unpin.disabled = pc === 0;
  unpin.style.opacity = pc === 0 ? '0.5' : '1';
  unpin.addEventListener('click', () => { if (pc) unpinAll(); });
  row.appendChild(unpin);

  tagBar.appendChild(row);
}

// Shift+click a tag: pin its commands on top of the current set (additive),
// without disturbing what's already pinned.
function addTagPins(tagName) {
  const key = String(tagName).toLowerCase();
  let changed = false;
  commands.forEach(cmd => {
    if (!cmd.pinned && cmdTags(cmd).some(t => t.toLowerCase() === key)) {
      cmd.pinned = true; changed = true;
    }
  });
  save(() => {
    renderTagBar();
    renderList();
    showToast(changed ? ('📌 Added tag: ' + tagName) : ('Tag already pinned: ' + tagName));
  });
}

// ── Render list ───────────────────────────────────────────────────────────────
function renderList() {
  const filter   = searchInput.value.toLowerCase();
  const filtered = commands.filter(c =>
    c.name.toLowerCase().includes(filter) ||
    (c.hint || '').toLowerCase().includes(filter) ||
    cmdTags(c).some(t => t.toLowerCase().includes(filter))
  );
  cmdCount.textContent = commands.length + ' command' + (commands.length !== 1 ? 's' : '');
  cmdList.innerHTML = '';

  if (filtered.length === 0) {
    const el = document.createElement('div');
    el.className = 'empty-list';
    if (commands.length === 0) {
      el.innerHTML = 'No commands yet.<br>Click <strong>+ New</strong>';
    } else {
      el.textContent = '';
      el.append('No results for "', filter, '"');
    }
    cmdList.appendChild(el);
    return;
  }

  filtered.forEach(cmd => {
    const item = document.createElement('div');
    item.className = 'cmd-item' + (cmd.id === activeId ? ' active' : '') + (cmd.pinned ? ' pinned' : '');
    item.dataset.id = cmd.id;

    const body = document.createElement('div');
    body.className = 'cmd-item-body';

    const nameEl = document.createElement('div');
    nameEl.className = 'cmd-item-name';
    nameEl.textContent = '\\' + cmd.name;

    const hintEl = document.createElement('div');
    hintEl.className = 'cmd-item-hint';
    hintEl.textContent = cmd.hint || '—';

    body.appendChild(nameEl);
    body.appendChild(hintEl);

    const tags = cmdTags(cmd);
    if (tags.length) {
      const tagsEl = document.createElement('div');
      tagsEl.className = 'cmd-item-tags';
      tags.forEach(t => {
        const tEl = document.createElement('span');
        tEl.className = 'cmd-item-tag';
        tEl.textContent = '#' + t;
        tagsEl.appendChild(tEl);
      });
      body.appendChild(tagsEl);
    }

    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = 'cmd-pin';
    pinBtn.textContent = cmd.pinned ? '★' : '☆';
    pinBtn.title = cmd.pinned ? 'Unpin from ServiceNow page' : 'Pin to ServiceNow page';
    pinBtn.setAttribute('aria-pressed', cmd.pinned ? 'true' : 'false');
    pinBtn.setAttribute('aria-label', (cmd.pinned ? 'Unpin ' : 'Pin ') + '\\' + cmd.name);
    pinBtn.addEventListener('click', e => {
      e.stopPropagation();
      cmd.pinned = !cmd.pinned;
      save(() => { renderTagBar(); renderList(); });
    });

    item.appendChild(body);
    item.appendChild(pinBtn);
    item.addEventListener('click', () => selectCommand(cmd.id));
    cmdList.appendChild(item);
  });
}

// ── Editor ────────────────────────────────────────────────────────────────────
function buildEditor(cmd) {
  rightPanel.className = 'right-panel';
  rightPanel.innerHTML = '';

  const fieldRow = document.createElement('div');
  fieldRow.className = 'field-row';

  const nameGroup = document.createElement('div');
  nameGroup.className = 'field-group';
  nameGroup.style.maxWidth = '160px';
  const nameLbl = document.createElement('div');
  nameLbl.className = 'field-label';
  nameLbl.textContent = 'Command Name';
  const nameInput = document.createElement('input');
  nameInput.className = 'field-input mono';
  nameInput.id = 'fieldName';
  nameInput.value = cmd ? cmd.name : '';
  nameInput.placeholder = 'e.g. email';
  nameGroup.appendChild(nameLbl);
  nameGroup.appendChild(nameInput);

  const hintGroup = document.createElement('div');
  hintGroup.className = 'field-group';
  const hintLbl = document.createElement('div');
  hintLbl.className = 'field-label';
  hintLbl.textContent = 'Hint';
  const hintInput = document.createElement('input');
  hintInput.className = 'field-input';
  hintInput.id = 'fieldHint';
  hintInput.value = cmd ? (cmd.hint || '') : '';
  hintInput.placeholder = 'Short description';
  hintGroup.appendChild(hintLbl);
  hintGroup.appendChild(hintInput);

  fieldRow.appendChild(nameGroup);
  fieldRow.appendChild(hintGroup);

  // Tags row — comma-separated groups this command belongs to. Used by the tag
  // bar to pin/unpin a whole set of commands at once.
  const tagsGroup = document.createElement('div');
  tagsGroup.className = 'field-group';
  const tagsLbl = document.createElement('div');
  tagsLbl.className = 'field-label';
  tagsLbl.textContent = 'Tags (comma-separated)';
  const tagsInput = document.createElement('input');
  tagsInput.className = 'field-input';
  tagsInput.id = 'fieldTags';
  tagsInput.value = cmd ? cmdTags(cmd).join(', ') : '';
  tagsInput.placeholder = 'e.g. tickets, triage';
  tagsInput.title = 'Group commands so you can pin/unpin a whole set from the tag bar';
  tagsGroup.appendChild(tagsLbl);
  tagsGroup.appendChild(tagsInput);

  const tagsRow = document.createElement('div');
  tagsRow.className = 'field-row';
  tagsRow.appendChild(tagsGroup);

  const scriptSection = document.createElement('div');
  scriptSection.className = 'script-section';

  const scriptLabelRow = document.createElement('div');
  scriptLabelRow.className = 'script-label-row';
  const scriptLbl = document.createElement('div');
  scriptLbl.className = 'field-label';
  scriptLbl.textContent = 'Script';
  const maxBtn = document.createElement('button');
  maxBtn.className = 'btn-maximize';
  maxBtn.innerHTML = '&#x2922; Maximize';
  scriptLabelRow.appendChild(scriptLbl);
  scriptLabelRow.appendChild(maxBtn);

  const scriptSrc = cmd ? (cmd.script || '') : '(function() {\n    // your code here\n    \n})();';
  const scriptArea = document.createElement('textarea');
  scriptArea.className = 'script-area';
  scriptArea.id = 'fieldScript';
  scriptArea.value = scriptSrc;
  scriptArea.spellcheck = false;
  scriptArea.placeholder = '// your code here';

  scriptSection.appendChild(scriptLabelRow);
  scriptSection.appendChild(scriptArea);

  const actionBar = document.createElement('div');
  actionBar.className = 'action-bar';

  const actionLeft = document.createElement('div');
  actionLeft.className = 'action-left';
  const runBtn = document.createElement('button');
  runBtn.className = 'btn btn-secondary';
  runBtn.textContent = '▶ Run';
  runBtn.title = 'Run on current ServiceNow tab';
  const delBtn = document.createElement('button');
  delBtn.className = 'btn btn-danger';
  delBtn.textContent = '🗑 Delete';
  actionLeft.appendChild(runBtn);
  if (cmd) actionLeft.appendChild(delBtn);

  if (cmd) {
    const meta = document.createElement('span');
    meta.className = 'meta-note';
    meta.textContent = metaLine(cmd);
    meta.title = 'Usage count updates each time the command runs';
    actionLeft.appendChild(meta);
  }

  const actionRight = document.createElement('div');
  actionRight.className = 'action-right';
  const saveBtn = document.createElement('button');
  saveBtn.className = 'btn btn-primary';
  saveBtn.textContent = '💾 Save';
  actionRight.appendChild(saveBtn);

  actionBar.appendChild(actionLeft);
  actionBar.appendChild(actionRight);

  rightPanel.appendChild(fieldRow);
  rightPanel.appendChild(tagsRow);
  rightPanel.appendChild(scriptSection);
  rightPanel.appendChild(actionBar);

  if (!cmd) setTimeout(() => nameInput.focus(), 50);

  maxBtn.addEventListener('click', () => {
    fullscreenTitle.textContent = '\\' + (nameInput.value || 'command');
    fullscreenTextarea.value    = scriptArea.value;
    fullscreenOverlay.classList.add('visible');
    setTimeout(() => fullscreenTextarea.focus(), 50);
  });

  saveBtn.addEventListener('click', () => {
    const name   = nameInput.value.trim().replace(/^\\/, '');
    const hint   = hintInput.value.trim();
    const script = scriptArea.value.trim();
    const tags   = parseTags(tagsInput.value);

    if (!name)   { nameInput.classList.add('error'); nameInput.focus(); return; }
    nameInput.classList.remove('error');
    if (!script) { showToast('⚠️ Script is empty!'); return; }

    const dupe = commands.find(c => c.name.toLowerCase() === name.toLowerCase() && c.id !== activeId);
    if (dupe) { nameInput.classList.add('error'); showToast('⚠️ Name already exists!'); return; }

    if (activeId) {
      const idx = commands.findIndex(c => c.id === activeId);
      if (idx !== -1) commands[idx] = { ...commands[idx], name, hint, script, tags, updatedAt: Date.now() };
    } else {
      const newId = Date.now().toString();
      commands.push({ id: newId, name, hint, script, tags, createdAt: Date.now(), uses: 0, pinned: false });
      activeId = newId;
    }
    save(() => {
      showToast('✅ Saved!');
      renderTagBar();
      renderList();
      // Rebuild so the meta line appears (or refreshes its "edited" date).
      const fresh = commands.find(c => c.id === activeId);
      if (fresh) buildEditor(fresh);
    });
  });

  runBtn.addEventListener('click', async () => {
    const script = scriptArea.value.trim();
    if (!script) { showToast('⚠️ Script is empty!'); return; }
    // Only count the run when it's a saved command — an unsaved draft has no id.
    await runScript(script, nameInput.value, cmd ? cmd.id : null);
  });

  if (cmd) {
    delBtn.addEventListener('click', () => {
      if (!confirm('Delete "\\' + cmd.name + '"?')) return;
      commands = commands.filter(c => c.id !== cmd.id);
      activeId = null;
      save(() => { showToast('🗑 Deleted'); showEmptyState(); renderTagBar(); renderList(); });
    });
  }
}

function showEmptyState() {
  activeId = null;
  rightPanel.className = 'right-panel empty-state';
  rightPanel.innerHTML = '<div class="empty-icon">⚡</div><div class="empty-text">Select a command to edit<br>or click <strong>+ New</strong></div>';
}

function selectCommand(id) {
  activeId = id;
  const cmd = commands.find(c => c.id === id);
  if (cmd) buildEditor(cmd);
  renderList();
}

// ── Fullscreen script editor ──────────────────────────────────────────────────
function closeFullscreen() {
  fullscreenOverlay.classList.remove('visible');
}

// ✕ in the header corner — just closes, no save
btnFullscreenX.addEventListener('click', closeFullscreen);

// "Discard" button in footer
btnFullscreenClose.addEventListener('click', closeFullscreen);

// "Apply & Close" — copies content back to the normal script area
btnFullscreenSave.addEventListener('click', () => {
  const scriptPre = rightPanel.querySelector('#fieldScript');
  if (scriptPre) {
    scriptPre.value = fullscreenTextarea.value;
  }
  closeFullscreen();
  showToast('📋 Script updated — click Save to persist');
});

// Esc key closes fullscreen
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && fullscreenOverlay.classList.contains('visible')) {
    closeFullscreen();
  }
});

// ── New / Search ──────────────────────────────────────────────────────────────
btnNew.addEventListener('click', () => { activeId = null; buildEditor(null); renderList(); });
searchInput.addEventListener('input', renderList);

// ── Run script on SN tab ──────────────────────────────────────────────────────
// A tab counts as a "ServiceNow tab" if it's on the built-in domains, one of
// the user's configured custom/on-prem domains (see Settings → Instances), or
// "all sites" has been enabled there.
async function isKnownSNTab(tab) {
  if (!tab || !tab.url) return false;
  if (tab.url.includes('service-now.com')) return true;
  try {
    const { snAllUrls, snCustomDomains } = await chrome.storage.local.get(['snAllUrls', 'snCustomDomains']);
    if (snAllUrls) return true;
    const host = new URL(tab.url).hostname;
    return (snCustomDomains || []).some(pattern => {
      const domain = pattern.replace(/^\*:\/\//, '').replace(/\/\*$/, '').replace(/^\*\./, '');
      return host === domain || host.endsWith('.' + domain);
    });
  } catch (err) { return false; }
}

// MV3: send to background service worker which uses chrome.scripting.executeScript
// (MAIN world) instead of DOM <script> injection.
async function runScript(script, name, id) {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    let tab = tabs[0];
    if (!(await isKnownSNTab(tab))) {
      const allTabs = await chrome.tabs.query({});
      tab = null;
      for (const t of allTabs) { if (await isKnownSNTab(t)) { tab = t; break; } }
    }
    if (!tab) { showToast('❌ No ServiceNow tab found!'); return; }
    const resp = await chrome.runtime.sendMessage({
      source: 'SN_COMMANDS_EXEC_TAB',
      tabId:  tab.id,
      frameId: 0,
      resolveFrame: true,
      script,
      name,
      id
    });
    if (resp && resp.ok === false) throw new Error(resp.error || 'Unknown error');
    showToast('▶ Running: \\' + (name || 'command'));
  } catch (err) {
    showToast('❌ ' + err.message);
  }
}

// ── Init ──────────────────────────────────────────────────────────────────────
loadTheme();
load(() => { renderTagBar(); renderList(); });
