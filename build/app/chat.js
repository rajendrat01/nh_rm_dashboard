/* =====================================================================
   Chat — "Ask about the data", available on every page.
   The chat panel holds the same elements the Ask page had (#askMode, #askSug, #askOut, #askQ, #askGo), so the Ask
   engine in ask.js (saved answers, patterns, AI, live steps, built-in reader, Show me, Guide me) runs unchanged.
   This file only adds the chat around it:
     - a launcher button at the bottom right of every page, opening / closing the panel
     - the conversation reads top to bottom (newest at the bottom) and follows new answers as they grow
     - Show me and Guide me fold the chat away so the dashboard can be seen; the launcher brings it back
     - the Ask service is checked as soon as the data is loaded, so the first question already reaches the AI
   ===================================================================== */
const CHAT = { open: false, wide: false, started: false };
try { CHAT.wide = localStorage.getItem('hp.chatWide') === '1' } catch (e) { }
delete PAGES.ask;                        // there is no Ask page any more: the chat replaces it

function chatEl() { return $('#chat') }
function chatOpen(focus = true) {
  const c = chatEl(); if (!c) return;
  if (!CHAT.started) { CHAT.started = true; renderAsk() }          // suggestions, mode line, Ask service check
  c.hidden = false; requestAnimationFrame(() => c.classList.add('on'));
  CHAT.open = true; $('#chatFab').setAttribute('aria-expanded', 'true'); $('#chatFab').classList.add('open');
  $('#chatFab .chat-dot').hidden = true;
  chatScroll(true);
  if (focus) setTimeout(() => $('#askQ').focus(), 60);
}
function chatClose() {
  const c = chatEl(); if (!c || !CHAT.open) return;
  c.classList.remove('on'); CHAT.open = false;
  $('#chatFab').setAttribute('aria-expanded', 'false'); $('#chatFab').classList.remove('open');
  setTimeout(() => { if (!CHAT.open) c.hidden = true }, 220);
}
function chatToggle() { CHAT.open ? chatClose() : chatOpen() }
function chatWide(on) {
  CHAT.wide = on; chatEl().classList.toggle('wide', on);
  try { localStorage.setItem('hp.chatWide', on ? '1' : '0') } catch (e) { }
}
// keep the newest answer in sight while it is being written, unless the user has scrolled up to read:
// CHAT.stick is true while the reader is at the bottom (set by their own scrolling, not by content growing)
CHAT.stick = true;
function chatScroll(force) {
  const b = $('#chatBody'); if (!b) return;
  if (force) CHAT.stick = true;
  if (CHAT.stick && b.scrollHeight - b.scrollTop - b.clientHeight > 1) { CHAT.prog = true; b.scrollTop = b.scrollHeight }
}

(function chatInit() {
  const c = chatEl(); if (!c) return;
  chatWide(CHAT.wide);
  const body = $('#chatBody');
  // any scroll the reader makes (wheel, scrollbar, keys, touch) decides whether to keep following; our own do not
  body.addEventListener('scroll', () => { if (CHAT.prog) { CHAT.prog = false; return } CHAT.stick = body.scrollHeight - body.scrollTop - body.clientHeight < 40 }, { passive: true });
  $('#chatFab').onclick = chatToggle;
  $('#chatClose').onclick = chatClose;
  $('#chatWide').onclick = () => chatWide(!CHAT.wide);
  $('#chatHelpBtn').onclick = () => { const h = $('#chatHelp'); h.hidden = !h.hidden };
  $('#chatClear').onclick = () => { $('#askOut').innerHTML = ''; ASK.conv = []; $('#chatHello').hidden = false; $('#askQ').focus() };
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && CHAT.open && $('#guide') && !$('#guide').hidden) return;      // Esc belongs to the guide then
    if (e.key === 'Escape' && CHAT.open && !$('#fpanel').classList.contains('open') && !$('#drawer').classList.contains('open')) chatClose();
  });
  // new answers: newest at the bottom (askOut lists newest first; CSS shows it reversed), SQL folded to keep it short
  new MutationObserver(muts => {
    for (const m of muts) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.classList && n.classList.contains('ask-card')) { $('#chatHello').hidden = true; chatScroll(true) }
      if (n.matches && n.matches('details.ask-sql[open]')) n.open = false;
      n.querySelectorAll && n.querySelectorAll('details.ask-sql[open]').forEach(d => d.open = false);
    }
    chatScroll(false);
    if (!CHAT.open) $('#chatFab .chat-dot').hidden = false;          // an answer arrived while the chat was folded
  }).observe($('#askOut'), { childList: true, subtree: true, characterData: true });
  // the launcher appears once the dashboard data is loaded; the Ask service is checked straight away
  const ready = setInterval(() => {
    if (typeof PROJ === 'undefined' || !PROJ || typeof A === 'undefined' || !A) return;
    clearInterval(ready);
    $('#chatFab').hidden = false;
    if (ASK.svc === undefined) askProbe();
  }, 300);
})();

// Show me and Guide me move the dashboard: fold the chat away first (the conversation is kept)
{ const _view = askGoView; askGoView = function () { chatClose(); return _view.apply(this, arguments) } }
{ const _parsed = askGoParsed; askGoParsed = function () { chatClose(); return _parsed.apply(this, arguments) } }
// Guide me starts by showing "What I did" on the answer in the chat, then folds the chat as it starts on the dashboard
{ const _op = gOperate; gOperate = function () { chatClose(); return _op.apply(this, arguments) } }
{ const _press = gPress; gPress = function (tok, el) { if (CHAT.open && !(el && el.closest && el.closest('#chat'))) chatClose(); return _press.apply(this, arguments) } }
