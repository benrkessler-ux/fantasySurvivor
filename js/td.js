/* Tribal Draft: accounts, leagues and shared scoring on Supabase.
   Loaded on every page after supabase.js and config.js. Pages work as sample screens without it. */
(function () {
  const cfg = window.TD_CONFIG || {};
  if (!window.supabase || !cfg.url || !cfg.key) return;
  const sb = window.supabase.createClient(cfg.url, cfg.key);
  const page = (location.pathname.split('/').pop() || 'index').replace('.html', '') || 'index';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };
  const msg = (el, text, bad) => { if (!el) return; el.textContent = text || ''; el.style.color = bad ? 'var(--neg)' : 'var(--pos)'; };
  const initials = (n) => (n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

  const TD = { sb, user: null, profile: null, leagues: [], league: null, ready: false };
  window.TD = TD;
  let readyResolve; TD.whenReady = new Promise((r) => { readyResolve = r; });

  async function load() {
    const { data } = await sb.auth.getSession();
    TD.user = data.session ? data.session.user : null;
    if (TD.user) {
      const p = await sb.from('profiles').select('*').eq('id', TD.user.id).maybeSingle();
      TD.profile = p.data || { id: TD.user.id };
      const m = await sb.from('league_members').select('league_id, leagues(*)').eq('user_id', TD.user.id);
      TD.leagues = (m.data || []).map((r) => r.leagues).filter(Boolean);
      const want = store.get('td-league');
      TD.league = TD.leagues.find((l) => l.id === want) || TD.leagues[0] || null;
    }
    TD.ready = true; readyResolve(TD);
  }

  // ---------- header: who's signed in ----------
  function paintHeader() {
    $$('[data-td-me]').forEach((a) => {
      if (TD.user) {
        const name = (TD.profile && TD.profile.tribe_name) || TD.user.email;
        const color = (TD.profile && TD.profile.buff_color) || '#FF6A2B';
        const face = TD.profile && TD.profile.photo_url
          ? `<img src="${esc(TD.profile.photo_url)}" alt="" width="36" height="36" style="width:36px;height:36px;border-radius:50%;object-fit:cover;border:2px solid ${esc(color)}">`
          : `<span aria-hidden="true" style="width:36px;height:36px;border-radius:50%;background:${esc(color)};color:#14110D;display:flex;align-items:center;justify-content:center;font-weight:800">${esc(initials(name))}</span>`;
        a.innerHTML = face + esc(name);
        a.href = 'account';
      } else {
        a.innerHTML = 'Log in';
        a.href = 'account?mode=login';
      }
    });
    // Logged-out visitors on game screens: say it's sample data
    if (!TD.user && !['index', 'account', 'scoring'].includes(page) && !$('#td-sample')) {
      const bar = document.createElement('div');
      bar.id = 'td-sample';
      bar.style.cssText = 'position:sticky;top:0;z-index:50;background:#E8B53A;color:#17110A;font:700 14px Inter,sans-serif;padding:10px 16px;text-align:center';
      bar.innerHTML = 'You’re looking at a sample league. <a href="account" style="color:#17110A;text-decoration:underline">Create an account</a> to play for real.';
      document.body.prepend(bar);
    }
  }

  // ---------- account page ----------
  function account() {
    const form = $('#auth-form'); if (!form) return;
    let mode = new URLSearchParams(location.search).get('mode') === 'login' ? 'login' : 'signup';
    const title = $('#auth-title'), submit = $('#auth-submit'), toggle = $('#auth-toggle'), amsg = $('#auth-msg');
    const setMode = (m) => {
      mode = m;
      if (title) title.textContent = m === 'login' ? '1 · Log in' : '1 · Create your account';
      if (submit) submit.textContent = m === 'login' ? 'Log in' : 'Create account';
      if (toggle) toggle.textContent = m === 'login' ? 'New here? Create an account' : 'Already have an account? Log in';
      msg(amsg, '');
    };
    setMode(mode);
    if (toggle) toggle.addEventListener('click', () => setMode(mode === 'login' ? 'signup' : 'login'));
    const go = async () => {
      const email = ($('#em').value || '').trim(), password = $('#pw').value || '';
      if (!/^\S+@\S+\.\S+$/.test(email)) return msg(amsg, 'Enter a valid email. It’s required for weekly reminders.', true);
      if (password.length < 6) return msg(amsg, 'Password needs at least 6 characters.', true);
      submit.disabled = true; msg(amsg, mode === 'login' ? 'Logging in…' : 'Creating your account…');
      const res = mode === 'login'
        ? await sb.auth.signInWithPassword({ email, password })
        : await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + '/account' } });
      submit.disabled = false;
      if (res.error) return msg(amsg, res.error.message, true);
      if (mode === 'signup' && !res.data.session) return msg(amsg, 'Check your email and tap the link to confirm, then log in.');
      await load(); paintHeader(); showTribe(); msg(amsg, 'You’re in. Now name your tribe.');
    };
    if (submit) submit.addEventListener('click', go);
    form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); go(); } });
    const g = $('#google-btn');
    if (g) g.addEventListener('click', async () => {
      const r = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + '/account' } });
      if (r.error) msg(amsg, 'Google sign-in isn’t switched on yet. Use email for now.', true);
    });

    // step 2: tribe
    const tribe = $('#tribe-step'), pmsg = $('#profile-msg');
    let color = (TD.profile && TD.profile.buff_color) || '#FF6A2B', file = null;
    const paintSwatches = () => $$('[data-color]').forEach((b) => { b.style.border = b.dataset.color === color ? '3px solid var(--tx)' : '2px solid transparent'; b.setAttribute('aria-pressed', String(b.dataset.color === color)); });
    function showTribe() {
      if (!tribe) return;
      tribe.style.opacity = TD.user ? '1' : '.45';
      tribe.style.pointerEvents = TD.user ? 'auto' : 'none';
      if (TD.user) {
        if (title) title.textContent = '1 · Signed in';
        if (submit) submit.style.display = 'none';
        if (toggle) toggle.style.display = 'none';
        $('#em').value = TD.user.email; $('#em').disabled = true; $('#pw').closest('label').style.display = 'none';
        if (g) g.style.display = 'none';
        if (TD.profile.tribe_name) $('#tn').value = TD.profile.tribe_name;
        color = TD.profile.buff_color || color; paintSwatches();
        if (TD.profile.photo_url) setPreview(TD.profile.photo_url);
        const r = TD.profile.reminders || {};
        $$('[data-pref]').forEach((c) => { if (r[c.dataset.pref] != null) c.checked = !!r[c.dataset.pref]; });
        if (!$('#sign-out')) {
          const out = document.createElement('button'); out.type = 'button'; out.id = 'sign-out'; out.textContent = 'Sign out';
          out.style.cssText = 'min-height:44px;padding:0 16px;border-radius:12px;border:1px solid var(--bd);background:transparent;color:var(--tx);font:700 14px Inter,sans-serif;cursor:pointer;align-self:flex-start';
          out.addEventListener('click', async () => { await sb.auth.signOut(); location.href = './'; });
          form.appendChild(out);
        }
      }
    }
    function setPreview(src) {
      const btn = $('#photo-label'); if (!btn) return;
      btn.style.backgroundImage = `url("${src}")`; btn.style.backgroundSize = 'cover'; btn.style.backgroundPosition = 'center';
      $$('#photo-label > *').forEach((c) => { c.style.visibility = 'hidden'; });
    }
    $$('[data-color]').forEach((b) => b.addEventListener('click', () => { color = b.dataset.color; paintSwatches(); }));
    const photo = $('#photo');
    if (photo) photo.addEventListener('change', () => {
      file = photo.files && photo.files[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) { file = null; return msg(pmsg, 'Pick a photo under 5 MB.', true); }
      setPreview(URL.createObjectURL(file));
    });
    const save = $('#save-profile');
    if (save) save.addEventListener('click', async () => {
      if (!TD.user) return msg(pmsg, 'Create an account first.', true);
      const name = ($('#tn').value || '').trim();
      if (!name) return msg(pmsg, 'Give your tribe a name.', true);
      save.disabled = true; msg(pmsg, 'Saving…');
      let photo_url = TD.profile.photo_url || null;
      if (file) {
        const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
        const path = `${TD.user.id}/tribe-${Date.now()}.${ext}`;
        const up = await sb.storage.from('avatars').upload(path, file, { upsert: true, contentType: file.type });
        if (up.error) { save.disabled = false; return msg(pmsg, 'Photo upload failed: ' + up.error.message, true); }
        photo_url = sb.storage.from('avatars').getPublicUrl(path).data.publicUrl;
      }
      const reminders = {}; $$('[data-pref]').forEach((c) => { reminders[c.dataset.pref] = c.checked; });
      const r = await sb.from('profiles').upsert({ id: TD.user.id, tribe_name: name, buff_color: color, photo_url, reminders });
      save.disabled = false;
      if (r.error) return msg(pmsg, r.error.message, true);
      TD.profile = Object.assign({}, TD.profile, { tribe_name: name, buff_color: color, photo_url, reminders });
      paintHeader(); msg(pmsg, 'Saved. Next: join or create a group.');
    });
    showTribe();
  }

  // ---------- groups page ----------
  function groups() {
    if (!$('#create-league')) return;
    const gmsg = $('#groups-msg');
    let vis = 'private';
    $$('[data-vis]').forEach((b) => b.addEventListener('click', () => {
      vis = b.dataset.vis;
      $$('[data-vis]').forEach((x) => { const on = x.dataset.vis === vis; x.setAttribute('aria-pressed', String(on)); x.style.borderColor = on ? 'var(--acc)' : 'var(--bd)'; x.style.background = on ? 'var(--card2)' : 'var(--bg)'; });
    }));
    const need = () => { if (!TD.user) { msg(gmsg, 'Log in first.', true); setTimeout(() => { location.href = 'account?mode=login'; }, 900); return true; } return false; };
    const link = (code) => `${location.origin}/groups?join=${code}`;
    const showInvite = (l) => { const t = $('#invite-link'); if (t && l) t.textContent = link(l.invite_code); };
    const row = (l, members, action) => `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:14px;padding:14px 0;border-top:1px solid var(--bd)">
      <div style="flex:1 1 200px;display:flex;flex-direction:column"><strong style="font-size:18px">${esc(l.name)}</strong><span style="font-size:14px;color:var(--mu)">${esc(members)}</span></div>
      <span style="font-size:12px;font-weight:800;letter-spacing:1.5px;padding:6px 10px;border-radius:8px;border:2px solid ${l.is_public ? 'var(--gold)' : 'var(--acc)'};color:${l.is_public ? 'var(--gold)' : 'var(--acc)'}">${l.is_public ? 'PUBLIC' : 'PRIVATE'}</span>${action}</div>`;
    const btnH = (label, attrs) => `<button type="button" ${attrs} style="min-height:46px;padding:0 18px;border-radius:12px;border:2px solid var(--acc);background:transparent;color:var(--acc2);font:700 15px Inter,sans-serif;cursor:pointer">${label}</button>`;

    async function paintLists() {
      const mine = $('#my-leagues'), pub = $('#public-leagues');
      if (!TD.user) return;
      const ids = TD.leagues.map((l) => l.id);
      let counts = {};
      if (ids.length) {
        const m = await sb.from('league_members').select('league_id, user_id, profiles(tribe_name)').in('league_id', ids);
        (m.data || []).forEach((r) => { (counts[r.league_id] = counts[r.league_id] || []).push(r.profiles && r.profiles.tribe_name || 'New tribe'); });
      }
      if (mine) mine.innerHTML = TD.leagues.length
        ? TD.leagues.map((l) => row(l, (counts[l.id] || []).join(' vs. ') + ((counts[l.id] || []).length < l.max_members ? ' · waiting for a rival' : ''),
            l.id === (TD.league && TD.league.id) ? '<span style="font-weight:800;color:var(--pos)">✓ Current</span>' : btnH('Make current', `data-current="${l.id}"`))).join('')
        : '<p style="color:var(--mu);margin:8px 0">No groups yet. Create one, or join a public group below.</p>';
      $$('[data-current]').forEach((b) => b.addEventListener('click', () => { store.set('td-league', b.dataset.current); TD.league = TD.leagues.find((l) => l.id === b.dataset.current); paintLists(); showInvite(TD.league); }));
      const p = await sb.from('leagues').select('id, name, is_public, max_members, league_members(count)').eq('is_public', true).order('created_at', { ascending: false }).limit(20);
      const open = (p.data || []).filter((l) => !ids.includes(l.id));
      if (pub) pub.innerHTML = open.length
        ? open.map((l) => { const n = (l.league_members && l.league_members[0] && l.league_members[0].count) || 0; const full = n >= l.max_members;
            return row(l, full ? 'Full' : `${n} of ${l.max_members} spots filled`, full ? '' : btnH('Join', `data-join="${l.id}"`)); }).join('')
        : '<p style="color:var(--mu);margin:8px 0">No open public groups right now.</p>';
      $$('[data-join]').forEach((b) => b.addEventListener('click', () => join({ p_league: b.dataset.join })));
    }
    async function join(args) {
      if (need()) return;
      const r = await sb.rpc('join_league', args);
      if (r.error) return msg(gmsg, r.error.message, true);
      store.set('td-league', r.data.id); await load(); paintLists(); showInvite(TD.league);
      msg(gmsg, `You joined ${r.data.name}.`);
    }
    $('#create-league').addEventListener('click', async () => {
      if (need()) return;
      const name = ($('#gn').value || '').trim();
      if (!name) return msg(gmsg, 'Name your group.', true);
      const r = await sb.rpc('create_league', { p_name: name, p_public: vis === 'public' });
      if (r.error) return msg(gmsg, r.error.message, true);
      store.set('td-league', r.data.id); await load(); paintLists(); showInvite(r.data);
      msg(gmsg, 'Group created. Send the invite link to your rival.');
    });
    const copy = $('#copy-invite');
    if (copy) copy.addEventListener('click', async () => {
      const t = $('#invite-link').textContent;
      try { await navigator.clipboard.writeText(t); msg(gmsg, 'Invite link copied.'); } catch (e) { msg(gmsg, 'Copy this link: ' + t); }
    });
    const jb = $('#join-btn');
    if (jb) jb.addEventListener('click', () => { const c = ($('#join-code').value || '').trim(); if (c) join({ p_code: c }); });
    const code = new URLSearchParams(location.search).get('join');
    if (code) { if ($('#join-code')) $('#join-code').value = code.toUpperCase(); if (TD.user) join({ p_code: code }); else msg(gmsg, 'Log in or create an account, then come back to this link to join.', true); }
    if (TD.user && TD.league) showInvite(TD.league);
    paintLists();
  }

  // ---------- scoring: shared league settings + proposals ----------
  TD.getScoring = async () => { await TD.whenReady; return TD.league ? (TD.league.scoring || {}) : null; };
  TD.inLeague = () => !!(TD.user && TD.league);
  TD.propose = async (changes, summary) => {
    if (!TD.inLeague()) return { error: { message: 'Join a group first' } };
    const r = await sb.from('rule_proposals').insert({ league_id: TD.league.id, proposed_by: TD.user.id, changes, summary });
    if (!r.error) await paintProposals();
    return r;
  };
  async function paintProposals() {
    if (page !== 'scoring' || !TD.inLeague()) return;
    const r = await sb.from('rule_proposals').select('*').eq('league_id', TD.league.id).eq('status', 'pending').order('created_at', { ascending: false });
    let box = $('#td-proposals');
    if (!box) { box = document.createElement('div'); box.id = 'td-proposals'; const app = $('#app'); app.parentNode.insertBefore(box, app); }
    const cnt = await sb.from('league_members').select('user_id', { count: 'exact', head: true }).eq('league_id', TD.league.id);
    const alone = (cnt.count || 1) < 2;
    box.innerHTML = (r.data || []).map((p) => {
      const mine = p.proposed_by === TD.user.id;
      const decide = (!mine || alone)
        ? `<button type="button" data-decide="${p.id}" data-accept="1" style="min-height:44px;padding:0 16px;border-radius:12px;border:none;background:var(--acc);color:var(--bg);font-weight:800;cursor:pointer">${mine ? 'Apply now (no rival yet)' : 'Accept'}</button>
           <button type="button" data-decide="${p.id}" data-accept="0" style="min-height:44px;padding:0 16px;border-radius:12px;border:1px solid var(--bd);background:transparent;color:var(--tx);font-weight:700;cursor:pointer">${mine ? 'Cancel' : 'Decline'}</button>` : '';
      return `<div style="max-width:1040px;margin:14px auto 0;padding:14px 18px;border-radius:14px;border:2px solid var(--gold);background:var(--card);color:var(--tx);display:flex;flex-wrap:wrap;gap:12px;align-items:center;font:15px Inter,sans-serif">
        <div style="flex:1 1 260px"><strong style="color:var(--gold)">${mine ? (alone ? 'Your proposed scoring' : 'Waiting for your rival') : 'Your rival wants to change scoring'}</strong><div>${esc(p.summary)}</div></div>${decide}</div>`;
    }).join('');
    $$('[data-decide]', box).forEach((b) => b.addEventListener('click', async () => {
      const x = await sb.rpc('decide_proposal', { p_id: b.dataset.decide, p_accept: b.dataset.accept === '1' });
      if (x.error) return alert(x.error.message);
      location.reload();
    }));

  }

  // ---------- results: real rule-change log ----------
  async function ruleLog() {
    const el = $('#rule-log'); if (!el || !TD.inLeague()) return;
    const r = await sb.from('rule_proposals').select('summary, status, created_at, proposed_by, profiles!rule_proposals_proposed_by_fkey(tribe_name)').eq('league_id', TD.league.id).neq('status', 'pending').order('created_at', { ascending: false }).limit(20);
    if (!r.data || !r.data.length) { el.innerHTML = '<p style="color:var(--mu);margin:10px 0">No rule changes yet. Your group uses the default scoring.</p>'; return; }
    el.innerHTML = r.data.map((x) => `<div style="display:flex;flex-wrap:wrap;gap:12px;padding:12px 0;border-top:1px solid var(--bd)"><span style="flex:0 0 110px;font-size:13px;font-weight:800;letter-spacing:1px;color:var(--acc)">${new Date(x.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }).toUpperCase()}</span>
      <div style="flex:1 1 260px;display:flex;flex-direction:column;gap:2px"><span style="font-size:16px;font-weight:600">${esc(x.summary)}</span><span style="font-size:13px;color:var(--mu)">${esc((x.profiles && x.profiles.tribe_name) || 'A player')} proposed · ${x.status}</span></div></div>`).join('');
  }

  const domReady = new Promise((r) => { if (document.readyState !== 'loading') r(); else document.addEventListener('DOMContentLoaded', r); });
  load().then(() => domReady).then(() => {
    paintHeader();
    if (page === 'account') account();
    if (page === 'groups') groups();
    if (page === 'scoring') paintProposals();
    if (page === 'results') ruleLog();
  });
  sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT') { load().then(paintHeader); } });
})();
