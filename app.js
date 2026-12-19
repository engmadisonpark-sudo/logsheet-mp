/* Logsheet Utilitas Madison Park - PWA (offline-first) */
(function () {
  'use strict';

  var API = (window.LOGSHEET_API_URL || '').trim();
  var DEMO = !API;
  var SHIFT_ORDER = ['Pagi', 'Siang', 'Malam'];

  // ---------- storage ----------
  function load(k, d) { try { var v = localStorage.getItem('ls_' + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function save(k, v) { localStorage.setItem('ls_' + k, JSON.stringify(v)); }

  var S = {
    auth: load('auth', null),
    master: load('master', null),
    drafts: load('drafts', {}),
    outbox: load('outbox', { logsheets: {}, handovers: {} }),
    ctx: load('ctx', null),
    deviceId: load('device', null),
    srv: load('srvstatus', {})
  };
  if (!S.deviceId) { S.deviceId = 'D' + Math.random().toString(36).slice(2, 10); save('device', S.deviceId); }

  var $app = document.getElementById('app');
  var $title = document.getElementById('title');
  var $back = document.getElementById('backBtn');
  var $badge = document.getElementById('syncBadge');
  var $banner = document.getElementById('banner');
  var $toast = document.getElementById('toast');
  var backFn = null;
  $back.addEventListener('click', function () { if (backFn) backFn(); });

  // ---------- utils ----------
  function esc(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function toMin(hhmm) { var p = String(hhmm).split(':'); return (+p[0]) * 60 + (+p[1] || 0); }
  function toast(msg) {
    $toast.textContent = msg; $toast.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(function () { $toast.hidden = true; }, 2500);
  }
  function setHeader(title, back) {
    $title.textContent = title; backFn = back || null; $back.hidden = !back;
    window.scrollTo(0, 0);
  }
  function num(v) { return v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v); }

  // ---------- shift & tanggal operasional ----------
  function shifts() { return (S.master && S.master.shifts) || []; }
  function shiftOf(minutes) {
    var list = shifts();
    for (var i = 0; i < list.length; i++) {
      var a = toMin(list[i].MULAI), b = toMin(list[i].SELESAI);
      if (a < b ? (minutes >= a && minutes < b) : (minutes >= a || minutes < b)) return list[i].SHIFT;
    }
    return 'Pagi';
  }
  function dayStart() { var p = shifts().filter(function (s) { return s.SHIFT === 'Pagi'; })[0]; return p ? toMin(p.MULAI) : 420; }
  function currentCtx() {
    var now = new Date(), m = now.getHours() * 60 + now.getMinutes();
    var d = new Date(now);
    if (m < dayStart()) d.setDate(d.getDate() - 1); // dini hari masih ikut tanggal kemarin
    return { tanggal: ymd(d), shift: shiftOf(m) };
  }
  function ctx() { if (!S.ctx) S.ctx = currentCtx(); return S.ctx; }
  function nextShift(sh) { return SHIFT_ORDER[(SHIFT_ORDER.indexOf(sh) + 1) % 3]; }

  // ---------- master helpers ----------
  function forms() { return S.master.forms.slice().sort(function (a, b) { return a.URUTAN - b.URUTAN; }); }
  function formById(id) { return S.master.forms.filter(function (f) { return f.FORM_ID === id; })[0]; }
  function paramsOf(fid) {
    return S.master.params.filter(function (p) { return p.FORM_ID === fid; })
      .sort(function (a, b) { return a.URUTAN - b.URUTAN; });
  }
  function jamList(p) { return String(p.JAM_PENCATATAN || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean); }
  function isWeekly(f) { return String(f.FREKUENSI).toLowerCase() === 'mingguan'; }
  function slotsFor(fid, shift) {
    var set = {};
    paramsOf(fid).forEach(function (p) { jamList(p).forEach(function (j) { set[j] = 1; }); });
    var all = Object.keys(set);
    if (all.indexOf('-') >= 0) return ['-'];
    var ds = dayStart();
    return all.filter(function (j) { return shiftOf(toMin(j)) === shift; })
      .sort(function (a, b) { return ((toMin(a) - ds + 1440) % 1440) - ((toMin(b) - ds + 1440) % 1440); });
  }
  function paramsAt(fid, jam) { return paramsOf(fid).filter(function (p) { return jamList(p).indexOf(jam) >= 0; }); }

  function isAbnormal(p, v) {
    if (v === '' || v === undefined || v === null) return false;
    if (p.TIPE_INPUT === 'ANGKA') {
      var n = num(v); if (n === null) return true;
      if (p.MIN !== '' && p.MIN !== null && n < Number(p.MIN)) return true;
      if (p.MAKS !== '' && p.MAKS !== null && n > Number(p.MAKS)) return true;
      return false;
    }
    if (p.TIPE_INPUT === 'PILIHAN') return p.NILAI_NORMAL !== '' && String(v) !== String(p.NILAI_NORMAL);
    return false;
  }
  function limitText(p) {
    var t = [];
    if (p.TIPE_INPUT === 'ANGKA') {
      if (p.MIN !== '' && p.MAKS !== '') t.push(p.MIN + '–' + p.MAKS);
      else if (p.MIN !== '') t.push('min ' + p.MIN);
      else if (p.MAKS !== '') t.push('maks ' + p.MAKS);
      else if (p.NILAI_NORMAL !== '') t.push('normal ' + p.NILAI_NORMAL);
      if (p.SATUAN) t.push(p.SATUAN);
    } else if (p.NILAI_NORMAL !== '') t.push('normal: ' + p.NILAI_NORMAL);
    return t.join(' ');
  }

  // ---------- drafts ----------
  function lsId(tgl, fid, sh) { return tgl + '_' + fid + '_' + sh; }
  function draft(tgl, fid, sh) {
    var id = lsId(tgl, fid, sh);
    if (!S.drafts[id]) S.drafts[id] = { id: id, tanggal: tgl, form_id: fid, shift: sh, r: {}, status: 'DRAFT' };
    return S.drafts[id];
  }
  function saveDrafts() { save('drafts', S.drafts); }
  function pruneDrafts() {
    // simpan draf 14 hari terakhir saja
    var lim = new Date(); lim.setDate(lim.getDate() - 14); var l = ymd(lim);
    Object.keys(S.drafts).forEach(function (k) { if (S.drafts[k].tanggal < l && S.drafts[k].status === 'TERSINKRON') delete S.drafts[k]; });
    saveDrafts();
  }

  // ---------- API ----------
  function api(action, body) {
    body = body || {};
    body.action = action;
    if (S.auth) body.token = S.auth.token;
    if (DEMO) return demoApi(body);
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok && /^AUTH/.test(j.error || '')) { logout(true); }
        if (!j.ok) throw new Error(j.error || 'Gagal');
        return j;
      });
  }
  function demoApi(b) {
    return new Promise(function (res, rej) {
      setTimeout(function () {
        var srv = load('demo_server', { logsheets: {}, handovers: {} });
        if (b.action === 'login') {
          if (!b.username) return rej(new Error('Isi username'));
          var peran = /spv/i.test(b.username) ? 'SPV' : /chief/i.test(b.username) ? 'CHIEF' : 'TEKNISI';
          return res({ ok: true, token: 'demo', user: { id: 'DEMO-' + b.username, nama: b.username, username: b.username, peran: peran } });
        }
        if (b.action === 'master') {
          return fetch('demo-master.json').then(function (r) { return r.json(); }).then(function (m) { m.ok = true; res(m); }, rej);
        }
        if (b.action === 'submit') {
          (b.logsheets || []).forEach(function (l) { srv.logsheets[l.id] = l; });
          (b.handovers || []).forEach(function (h) { h.STATUS = 'MENUNGGU DITERIMA'; srv.handovers[h.id] = h; });
          save('demo_server', srv);
          return res({ ok: true });
        }
        if (b.action === 'pendingHandover') {
          var list = Object.keys(srv.handovers).map(function (k) { return srv.handovers[k]; })
            .filter(function (h) { return h.STATUS === 'MENUNGGU DITERIMA'; })
            .map(function (h) {
              return { SERAH_ID: h.id, TANGGAL: h.tanggal, DARI_SHIFT: h.dari_shift, KE_SHIFT: h.ke_shift, DISERAHKAN_OLEH: h.oleh,
                TEMUAN: h.temuan, PEKERJAAN_TERTUNDA: h.tertunda,
                details: h.details.map(function (d) { return { ITEM_ID: d.item_id, JUMLAH_ADA: d.jumlah, KONDISI: d.kondisi, KETERANGAN: d.ket }; }) };
            });
          return res({ ok: true, list: list });
        }
        if (b.action === 'acceptHandover') {
          if (srv.handovers[b.id]) srv.handovers[b.id].STATUS = 'DITERIMA';
          save('demo_server', srv);
          return res({ ok: true });
        }
        rej(new Error('aksi demo tidak dikenal'));
      }, 300);
    });
  }

  // ---------- sync ----------
  var syncing = false;
  function pendingCount() { return Object.keys(S.outbox.logsheets).length + Object.keys(S.outbox.handovers).length; }
  function updateBadge() {
    var n = pendingCount();
    $badge.className = 'badge' + (n ? ' pending' : '');
    $badge.textContent = syncing ? 'Sinkron…' : n ? n + ' belum terkirim' : (navigator.onLine ? 'Tersinkron' : 'Offline');
  }
  function sync() {
    if (syncing || !S.auth || !pendingCount() || !navigator.onLine) { updateBadge(); return Promise.resolve(); }
    syncing = true; updateBadge();
    var ls = S.outbox.logsheets, ho = S.outbox.handovers;
    var lsIds = Object.keys(ls).slice(0, 10), hoIds = Object.keys(ho);
    var body = { device_id: S.deviceId, logsheets: lsIds.map(function (k) { return ls[k]; }), handovers: hoIds.map(function (k) { return ho[k]; }) };
    return api('submit', body).then(function (r) {
      var locked = (r && r.saved && r.saved.locked) || [];
      locked.forEach(function (k) {
        S.srv[k] = S.srv[k] && S.srv[k].status ? S.srv[k] : { status: 'DIPERIKSA SPV', catatan: '' };
        if (S.drafts[k]) S.drafts[k].status = 'TERSINKRON';
      });
      if (locked.length) { save('srvstatus', S.srv); toast(locked.length + ' logsheet sudah disetujui, perubahan tidak dikirim'); }
      lsIds.forEach(function (k) {
        // hapus dari outbox hanya jika tidak diubah selama sinkron
        if (ls[k] === body.logsheets[lsIds.indexOf(k)]) {
          delete ls[k];
          if (S.drafts[k] && S.drafts[k].status === 'TERKIRIM') S.drafts[k].status = 'TERSINKRON';
        }
      });
      hoIds.forEach(function (k) { delete ho[k]; });
      save('outbox', S.outbox); saveDrafts();
      syncing = false; updateBadge();
      if (pendingCount()) return sync();
      if (current.refresh) current.refresh();
    }).catch(function (e) {
      syncing = false; updateBadge();
      if (navigator.onLine) toast('Sinkron gagal: ' + e.message);
    });
  }
  window.addEventListener('online', sync);
  window.addEventListener('offline', updateBadge);
  setInterval(sync, 60000);

  function queueLogsheet(d) {
    var readings = Object.keys(d.r).filter(function (k) { return d.r[k].nilai !== '' && d.r[k].nilai !== undefined; }).map(function (k) {
      var x = d.r[k], parts = k.split('@');
      return { id: d.id + '_' + parts[0] + '_' + parts[1].replace(':', ''), param_id: parts[0], jam: parts[1], nilai: x.nilai, ket: x.ket || '', abnormal: !!x.abn, waktu: x.waktu };
    });
    S.outbox.logsheets[d.id] = { id: d.id, tanggal: d.tanggal, form_id: d.form_id, shift: d.shift, readings: readings };
    d.status = 'TERKIRIM';
    save('outbox', S.outbox); saveDrafts();
    updateBadge(); sync();
  }

  // ---------- screens ----------
  var current = {};

  function render(html) { $app.innerHTML = html; document.body.classList.remove('wide'); }

  function loginScreen(msg) {
    current = {};
    setHeader('Logsheet Madison Park');
    render(
      '<div class="card"><h3>Masuk</h3>' +
      (DEMO ? '<div class="msg warn">Mode demo: belum tersambung ke Google Sheets. Username bebas (pakai kata "spv" atau "chief" untuk mencoba peran lain), PIN bebas.</div>' : '') +
      (msg ? '<div class="msg err">' + esc(msg) + '</div>' : '') +
      '<label>Username</label><input id="u" autocomplete="username" autocapitalize="none">' +
      '<label>PIN</label><input id="p" type="password" inputmode="numeric" autocomplete="current-password">' +
      '<div style="height:12px"></div><button class="btn full" id="go">Masuk</button>' +
      '<p class="muted">Login pertama kali butuh internet. Setelah itu aplikasi bisa dipakai offline.</p></div>');
    var go = document.getElementById('go');
    go.addEventListener('click', function () {
      go.disabled = true;
      api('login', { username: document.getElementById('u').value, pin: document.getElementById('p').value })
        .then(function (r) {
          S.auth = { token: r.token, user: r.user }; save('auth', S.auth);
          return api('master');
        })
        .then(function (m) { setMaster(m); S.ctx = currentCtx(); save('ctx', S.ctx); home(); })
        .catch(function (e) { S.auth = null; save('auth', null); loginScreen(navigator.onLine ? e.message : 'Tidak ada internet. Login pertama butuh koneksi.'); });
    });
  }
  function setMaster(m) {
    S.master = { forms: m.forms, params: m.params, items: m.items, shifts: m.shifts, users: m.users || [], at: Date.now() };
    S.pmap = null;
    save('master', S.master);
  }
  function refreshMaster() {
    if (!navigator.onLine) return;
    api('master').then(function (m) { setMaster(m); if (current.refresh) current.refresh(); }).catch(function () {});
  }
  function logout(expired) {
    S.auth = null; save('auth', null);
    loginScreen(expired ? 'Sesi berakhir, silakan login ulang. Data yang belum terkirim tetap tersimpan.' : '');
  }

  function srvPill(st) {
    if (!st) return '';
    if (st.status === 'DIKETAHUI CHIEF') return '<span class="pill ok">Disetujui Chief</span>';
    if (st.status === 'DIPERIKSA SPV') return '<span class="pill info">Diperiksa SPV</span>';
    if (st.status === 'DIKEMBALIKAN') return '<span class="pill bad">Dikembalikan</span>';
    return '';
  }
  function isLocked(id) { var st = S.srv[id]; return !!st && (st.status === 'DIPERIKSA SPV' || st.status === 'DIKETAHUI CHIEF'); }
  var statusFetched = {};
  function fetchStatus(tgl) {
    if (DEMO || !navigator.onLine || (statusFetched[tgl] && Date.now() - statusFetched[tgl] < 60000)) return;
    statusFetched[tgl] = Date.now();
    api('statusList', { tanggal: tgl }).then(function (r) {
      Object.keys(S.srv).forEach(function (k) { if (k.indexOf(tgl + '_') === 0) delete S.srv[k]; });
      Object.keys(r.status).forEach(function (k) { S.srv[k] = r.status[k]; });
      // buang status lama (> 14 hari)
      var lim = new Date(); lim.setDate(lim.getDate() - 14); var l = ymd(lim);
      Object.keys(S.srv).forEach(function (k) { if (k.slice(0, 10) < l) delete S.srv[k]; });
      save('srvstatus', S.srv);
      if (current.refresh === home) home();
    }).catch(function () {});
  }
  function statusPill(d, total, filled, id) {
    var sp = srvPill(S.srv[id]);
    if (sp && !(d && (d.status === 'TERKIRIM' || d.status === 'DIUBAH'))) return sp;
    if (S.srv[id] && S.srv[id].status === 'DIKIRIM' && (!d || d.status === 'DRAFT' && !filled)) return '<span class="pill sent">Terkirim</span>';
    if (!d || !filled) return '<span class="pill">Belum diisi</span>';
    if (d.status === 'TERSINKRON') return '<span class="pill sent">Terkirim</span>';
    if (d.status === 'TERKIRIM') return '<span class="pill queued">Menunggu sinkron</span>';
    return '<span class="pill">Draf ' + filled + '/' + total + '</span>';
  }
  function countFilled(d, fid, shift) {
    var total = 0, filled = 0, abn = 0;
    slotsFor(fid, shift).forEach(function (j) {
      paramsAt(fid, j).forEach(function (p) {
        total++;
        var x = d && d.r[p.PARAM_ID + '@' + j];
        if (x && x.nilai !== '' && x.nilai !== undefined) { filled++; if (x.abn) abn++; }
      });
    });
    return { total: total, filled: filled, abn: abn };
  }

  function home() {
    var c = ctx(), u = S.auth.user;
    current = { refresh: home };
    setHeader('Logsheet Madison Park');
    var dates = [];
    for (var i = 0; i < 7; i++) { var d = new Date(); d.setDate(d.getDate() - i); dates.push(ymd(d)); }
    if (dates.indexOf(c.tanggal) < 0) dates.unshift(c.tanggal);
    var h = '<div class="card"><div class="row"><div><div class="muted">Masuk sebagai</div><b>' + esc(u.nama) + '</b> <span class="pill">' + esc(u.peran) + '</span></div>' +
      '<div style="flex:none"><button class="btn sec" id="logout">Keluar</button></div></div>' +
      '<div class="row"><div><label>Tanggal</label><select id="tgl">' + dates.map(function (x) { return '<option' + (x === c.tanggal ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select></div>' +
      '<div><label>Shift</label><select id="sh">' + SHIFT_ORDER.map(function (x) { return '<option' + (x === c.shift ? ' selected' : '') + '>' + x + '</option>'; }).join('') + '</select></div></div></div>';
    if (isApprover()) h += '<button class="btn full" id="appr" style="margin-bottom:8px;background:#2e7d32">Persetujuan' + (S.apprCount ? ' (' + S.apprCount + ' menunggu)' : '') + '</button>';
    h += '<button class="btn full" id="handover">Serah Terima Shift</button>';
    var daily = forms().filter(function (f) { return !isWeekly(f) && f.FORM_ID !== 'F01'; });
    var weekly = forms().filter(isWeekly);
    function list(fs) {
      return fs.map(function (f) {
        var slots = slotsFor(f.FORM_ID, c.shift);
        var d = S.drafts[lsId(c.tanggal, f.FORM_ID, c.shift)];
        var cnt = countFilled(d, f.FORM_ID, c.shift);
        var sub = slots[0] === '-' ? 'Sekali per pengecekan' : slots.length ? 'Jam ' + slots.join(', ') : 'Tidak ada pencatatan di shift ini';
        return '<div class="card form-item" data-f="' + esc(f.FORM_ID) + '"><div class="num">' + esc(f.URUTAN) + '</div><div class="info"><div class="name">' + esc(f.NAMA_FORM) + '</div><div class="sub">' + esc(sub) + '</div></div>' +
          (cnt.abn ? '<span class="pill bad">' + cnt.abn + ' abnormal</span>' : '') + (slots.length ? statusPill(d, cnt.total, cnt.filled, lsId(c.tanggal, f.FORM_ID, c.shift)) : '') + '</div>';
      }).join('');
    }
    h += '<h2>Logsheet harian</h2>' + list(daily) + '<h2>Logsheet mingguan</h2>' + list(weekly);
    h += '<p class="muted">Data master diperbarui: ' + (S.master.at ? new Date(S.master.at).toLocaleString('id-ID') : '-') + '. <a href="#" id="rm">Perbarui</a></p>';
    render(h);
    document.getElementById('tgl').addEventListener('change', function (e) { S.ctx.tanggal = e.target.value; save('ctx', S.ctx); home(); });
    document.getElementById('sh').addEventListener('change', function (e) { S.ctx.shift = e.target.value; save('ctx', S.ctx); home(); });
    document.getElementById('logout').addEventListener('click', function () {
      if (pendingCount() && !confirm('Masih ada ' + pendingCount() + ' data belum terkirim. Tetap keluar? (data tetap tersimpan di HP ini)')) return;
      logout();
    });
    document.getElementById('handover').addEventListener('click', handoverScreen);
    if (isApprover()) document.getElementById('appr').addEventListener('click', function () { approvalScreen(); });
    fetchStatus(c.tanggal);
    document.getElementById('rm').addEventListener('click', function (e) { e.preventDefault(); refreshMaster(); toast('Memperbarui data master…'); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-f]'), function (el) {
      el.addEventListener('click', function () {
        var fid = el.getAttribute('data-f');
        if (!slotsFor(fid, ctx().shift).length) { toast('Form ini tidak dicatat di shift ' + ctx().shift); return; }
        formScreen(fid);
      });
    });
  }

  function formScreen(fid, jam) {
    var c = ctx(), f = formById(fid), slots = slotsFor(fid, c.shift);
    if (!jam) {
      // pilih jam terdekat yang sudah lewat
      var now = new Date(), m = now.getHours() * 60 + now.getMinutes(), ds = dayStart();
      jam = slots[0];
      slots.forEach(function (j) { if (j !== '-' && ((toMin(j) - ds + 1440) % 1440) <= ((m - ds + 1440) % 1440)) jam = j; });
    }
    var d = draft(c.tanggal, fid, c.shift);
    current = { refresh: function () { formScreen(fid, jam); } };
    setHeader(f.NAMA_FORM, home);
    var ps = paramsAt(fid, jam);
    var lockedNow = isLocked(d.id), sst = S.srv[d.id];
    // draf di HP ini kosong tapi server sudah punya data (mis. dikembalikan / diisi dari HP lain): ambil dari server
    if (sst && !Object.keys(d.r).length && !d.pulled && !DEMO && navigator.onLine) {
      d.pulled = true;
      api('logsheetDetail', { ids: [d.id] }).then(function (r) {
        if (Object.keys(d.r).length) return;
        r.readings.forEach(function (y) {
          var p = paramById(y.param_id); var v = String(y.nilai);
          d.r[y.param_id + '@' + y.jam] = { nilai: v, ket: y.ket || '', abn: p ? isAbnormal(p, v) : !!y.abnormal, waktu: new Date().toISOString() };
        });
        if (r.readings.length) { d.status = 'TERSINKRON'; saveDrafts(); if (current.refresh) current.refresh(); }
      }).catch(function () { d.pulled = false; });
    }
    var h = '<div class="muted">' + esc(c.tanggal) + ' · Shift ' + esc(c.shift) + (d.status !== 'DRAFT' && !lockedNow ? ' · <b>sudah dikirim</b> (perubahan akan dikirim ulang)' : '') + '</div>';
    if (lockedNow) h += '<div class="msg warn">Logsheet ini sudah ' + (sst.status === 'DIKETAHUI CHIEF' ? 'disetujui Chief' : 'diperiksa SPV') + ', jadi tidak bisa diubah lagi.</div>';
    if (sst && sst.status === 'DIKEMBALIKAN') h += '<div class="msg err"><b>Dikembalikan:</b> ' + esc(sst.catatan || '-') + '<br>Perbaiki lalu kirim ulang.</div>';
    if (slots.length > 1) h += '<div class="slots">' + slots.map(function (j) {
      var cnt = paramsAt(fid, j).filter(function (p) { var x = d.r[p.PARAM_ID + '@' + j]; return x && x.nilai !== ''; }).length;
      return '<button class="slot' + (j === jam ? ' on' : '') + '" data-j="' + j + '">' + j + ' <small>' + cnt + '/' + paramsAt(fid, j).length + '</small></button>';
    }).join('') + '</div>';
    h += '<div class="row" style="margin:8px 0"><button class="btn sec" id="allnorm">Isi semua pilihan = normal</button></div>';
    var lastG = null, lastA = null;
    ps.forEach(function (p) {
      if (p.GRUP !== lastG) { if (lastA !== null) h += '</div>'; h += '<div class="grp">' + esc(p.GRUP) + '</div>'; lastG = p.GRUP; lastA = null; }
      if (p.ASET !== lastA) { if (lastA !== null) h += '</div>'; h += '<div class="asset"><div class="asset-name">' + esc(p.ASET) + '</div>'; lastA = p.ASET; }
      h += paramHtml(p, d.r[p.PARAM_ID + '@' + jam] || {});
    });
    if (lastA !== null) h += '</div>';
    h += '<div id="formmsg"></div>';
    h += '<div class="footer-bar"><div class="progress" id="prog" style="flex:1;align-self:center"></div><button class="btn" id="send">Kirim</button></div>';
    render(h);
    updateProg();

    function updateProg() {
      var cnt = countFilled(d, fid, c.shift);
      document.getElementById('prog').textContent = cnt.filled + '/' + cnt.total + ' terisi' + (cnt.abn ? ' · ' + cnt.abn + ' abnormal' : '');
    }
    function setVal(pid, val, ket) {
      var p = ps.filter(function (x) { return x.PARAM_ID === pid; })[0];
      var k = pid + '@' + jam, x = d.r[k] || {};
      if (val !== undefined) { x.nilai = val; x.waktu = new Date().toISOString(); x.abn = isAbnormal(p, val); }
      if (ket !== undefined) x.ket = ket;
      d.r[k] = x;
      if (d.status === 'TERSINKRON') d.status = 'DIUBAH';
      saveDrafts();
      var el = document.querySelector('.p[data-p="' + pid + '"]');
      if (el && val !== undefined) {
        var nel = document.createElement('div'); nel.innerHTML = paramHtml(p, x); nel = nel.firstChild;
        el.parentNode.replaceChild(nel, el); bind(nel);
        if (x.abn && !x.ket) { var ki = nel.querySelector('.ket'); if (ki && p.TIPE_INPUT !== 'ANGKA') ki.focus(); }
      }
      updateProg();
    }
    function bind(root) {
      Array.prototype.forEach.call(root.querySelectorAll('.chip'), function (b) {
        b.addEventListener('click', function () {
          var pid = b.closest('.p').getAttribute('data-p');
          var cur = (d.r[pid + '@' + jam] || {}).nilai;
          setVal(pid, cur === b.getAttribute('data-v') ? '' : b.getAttribute('data-v'));
        });
      });
      Array.prototype.forEach.call(root.querySelectorAll('input.val, textarea.val'), function (i) {
        i.addEventListener('change', function () { setVal(i.closest('.p').getAttribute('data-p'), i.value.trim().replace(',', '.')); });
      });
      Array.prototype.forEach.call(root.querySelectorAll('.ket'), function (i) {
        i.addEventListener('input', function () { setVal(i.closest('.p').getAttribute('data-p'), undefined, i.value); });
      });
    }
    bind($app);
    Array.prototype.forEach.call(document.querySelectorAll('[data-j]'), function (b) {
      b.addEventListener('click', function () { formScreen(fid, b.getAttribute('data-j')); });
    });
    document.getElementById('allnorm').addEventListener('click', function () {
      var n = 0;
      ps.forEach(function (p) {
        var x = d.r[p.PARAM_ID + '@' + jam];
        if (p.TIPE_INPUT === 'PILIHAN' && p.NILAI_NORMAL !== '' && (!x || x.nilai === '' || x.nilai === undefined)) {
          d.r[p.PARAM_ID + '@' + jam] = { nilai: String(p.NILAI_NORMAL), waktu: new Date().toISOString(), abn: false }; n++;
        }
      });
      saveDrafts(); toast(n + ' isian diisi normal'); formScreen(fid, jam);
    });
    var warned = false;
    if (lockedNow) { var sb = document.getElementById('send'); sb.disabled = true; sb.textContent = 'Terkunci'; }
    document.getElementById('send').addEventListener('click', function () {
      var msg = document.getElementById('formmsg');
      if (isLocked(d.id)) { toast('Logsheet sudah disetujui, tidak bisa diubah'); return; }
      var missingKet = [], empty = 0;
      slots.forEach(function (j) {
        paramsAt(fid, j).forEach(function (p) {
          var x = d.r[p.PARAM_ID + '@' + j];
          if (!x || x.nilai === '' || x.nilai === undefined) empty++;
          else if (x.abn && !String(x.ket || '').trim()) missingKet.push(j + ' ' + p.ASET + ' - ' + p.PARAMETER);
        });
      });
      if (missingKet.length) {
        msg.innerHTML = '<div class="msg err">Nilai abnormal wajib diberi keterangan:<br>' + missingKet.slice(0, 8).map(esc).join('<br>') + (missingKet.length > 8 ? '<br>…' : '') + '</div>';
        msg.scrollIntoView(); return;
      }
      if (empty && !warned) {
        warned = true;
        msg.innerHTML = '<div class="msg warn">' + empty + ' isian di shift ini masih kosong. Tekan Kirim sekali lagi untuk tetap mengirim (bisa dilengkapi dan dikirim ulang nanti).</div>';
        msg.scrollIntoView(); return;
      }
      queueLogsheet(d);
      toast(navigator.onLine ? 'Dikirim' : 'Disimpan, akan dikirim saat ada internet');
      home();
    });
  }

  function paramHtml(p, x) {
    var v = x.nilai === undefined ? '' : String(x.nilai);
    var h = '<div class="p' + (x.abn ? ' abn' : '') + '" data-p="' + esc(p.PARAM_ID) + '"><div class="lbl"><span>' + esc(p.PARAMETER) + '</span><span class="lim">' + esc(limitText(p)) + '</span></div>';
    if (p.TIPE_INPUT === 'PILIHAN') {
      h += '<div class="chips">' + String(p.PILIHAN).split('|').map(function (o) {
        return '<button class="chip' + (o === v ? ' on' : '') + '" data-v="' + esc(o) + '">' + esc(o) + '</button>';
      }).join('') + '</div>';
    } else if (p.TIPE_INPUT === 'TEKS') {
      h += '<textarea class="val">' + esc(v) + '</textarea>';
    } else {
      h += '<input class="val" type="text" inputmode="decimal" value="' + esc(v) + '" placeholder="' + esc(p.SATUAN || 'angka') + '">';
    }
    if (x.abn) h += '<input class="ket" type="text" placeholder="Keterangan wajib: sudah diperbaiki / lapor SPV / dll" value="' + esc(x.ket || '') + '">';
    return h + '</div>';
  }

  function handoverScreen() {
    var c = ctx(), u = S.auth.user;
    current = {};
    setHeader('Serah Terima Shift', home);
    var id = c.tanggal + '_' + c.shift + '_' + u.id;
    var hd = load('ho_' + id, null) || { id: id, tanggal: c.tanggal, dari_shift: c.shift, ke_shift: nextShift(c.shift), oleh: u.nama, temuan: '', tertunda: '', items: {} };
    var items = S.master.items;
    var h = '<div class="card"><b>Diterima dari shift lain</b><div id="pending" class="muted">Memuat…</div></div>';
    h += '<div class="card" id="hoform"><h3>Serahkan shift ' + esc(c.shift) + ' → ' + esc(hd.ke_shift) + '</h3><div class="muted">' + esc(c.tanggal) + ' · oleh ' + esc(u.nama) + '</div>';
    var lastK = null;
    h += '<table>';
    items.forEach(function (it) {
      if (it.KATEGORI !== lastK) { h += '<tr><th colspan="3">' + esc(it.KATEGORI) + '</th></tr>'; lastK = it.KATEGORI; }
      var x = hd.items[it.ITEM_ID] || { jumlah: String(it.JUMLAH_STANDAR), kondisi: 'OK' };
      h += '<tr data-i="' + esc(it.ITEM_ID) + '"><td>' + esc(it.ITEM) + '<div class="muted">standar ' + esc(it.JUMLAH_STANDAR) + '</div></td>' +
        '<td><input class="jml" value="' + esc(x.jumlah) + '"></td><td><select class="kon">' +
        ['OK', 'Kurang', 'Rusak', 'Dipinjam'].map(function (o) { return '<option' + (o === x.kondisi ? ' selected' : '') + '>' + o + '</option>'; }).join('') +
        '</select></td></tr>';
    });
    h += '</table><label>Temuan / kejadian selama shift</label><textarea id="temuan">' + esc(hd.temuan) + '</textarea>' +
      '<label>Pekerjaan tertunda untuk shift berikutnya</label><textarea id="tertunda">' + esc(hd.tertunda) + '</textarea></div>';
    h += '<div class="footer-bar"><button class="btn" id="hsend">Serahkan</button></div>';
    render(h);

    function collect() {
      hd.temuan = document.getElementById('temuan').value; hd.tertunda = document.getElementById('tertunda').value;
      Array.prototype.forEach.call(document.querySelectorAll('tr[data-i]'), function (tr) {
        hd.items[tr.getAttribute('data-i')] = { jumlah: tr.querySelector('.jml').value, kondisi: tr.querySelector('.kon').value };
      });
      save('ho_' + id, hd);
    }
    document.getElementById('hoform').addEventListener('change', collect);
    document.getElementById('hsend').addEventListener('click', function () {
      collect();
      S.outbox.handovers[id] = {
        id: id, tanggal: hd.tanggal, dari_shift: hd.dari_shift, ke_shift: hd.ke_shift, oleh: u.nama, waktu: new Date().toISOString(),
        temuan: hd.temuan, tertunda: hd.tertunda,
        details: Object.keys(hd.items).map(function (k) { return { item_id: k, jumlah: hd.items[k].jumlah, kondisi: hd.items[k].kondisi }; })
      };
      save('outbox', S.outbox); updateBadge(); sync();
      toast('Serah terima dikirim'); home();
    });

    var $p = document.getElementById('pending');
    if (!navigator.onLine && !DEMO) { $p.textContent = 'Butuh internet untuk melihat serah terima dari shift sebelumnya.'; return; }
    api('pendingHandover').then(function (r) {
      var list = r.list.filter(function (s) { return s.DISERAHKAN_OLEH !== u.id && s.DISERAHKAN_OLEH !== u.nama; });
      if (!list.length) { $p.textContent = 'Tidak ada serah terima yang menunggu.'; return; }
      var name = {}; items.forEach(function (i) { name[i.ITEM_ID] = i.ITEM; });
      var users = {}; (S.master.users || []).forEach(function (x) { users[x.id] = x.nama; });
      $p.innerHTML = list.map(function (s) {
        var issues = (s.details || []).filter(function (d) { return d.KONDISI !== 'OK'; });
        return '<div class="card" style="background:#f8fafc"><b>' + esc(s.TANGGAL) + ' · ' + esc(s.DARI_SHIFT) + ' → ' + esc(s.KE_SHIFT) + '</b>' +
          '<div class="muted">oleh ' + esc(users[s.DISERAHKAN_OLEH] || s.DISERAHKAN_OLEH) + '</div>' +
          (issues.length ? '<div class="msg warn">' + issues.map(function (d) { return esc(name[d.ITEM_ID] || d.ITEM_ID) + ': ' + esc(d.KONDISI) + ' (' + esc(d.JUMLAH_ADA) + ')'; }).join('<br>') + '</div>' : '<div class="muted">Semua kunci, tools & material OK</div>') +
          (s.TEMUAN ? '<div><b>Temuan:</b> ' + esc(s.TEMUAN) + '</div>' : '') +
          (s.PEKERJAAN_TERTUNDA ? '<div><b>Tertunda:</b> ' + esc(s.PEKERJAAN_TERTUNDA) + '</div>' : '') +
          '<div style="height:8px"></div><button class="btn sec full" data-acc="' + esc(s.SERAH_ID) + '">Terima serah terima</button></div>';
      }).join('');
      Array.prototype.forEach.call($p.querySelectorAll('[data-acc]'), function (b) {
        b.addEventListener('click', function () {
          b.disabled = true;
          api('acceptHandover', { id: b.getAttribute('data-acc') }).then(function () { toast('Serah terima diterima'); handoverScreen(); })
            .catch(function (e) { b.disabled = false; toast(e.message); });
        });
      });
    }).catch(function (e) { $p.textContent = 'Gagal memuat: ' + e.message; });
  }

  // ---------- persetujuan SPV & Chief ----------
  function role() { return S.auth && S.auth.user ? S.auth.user.peran : ''; }
  function isApprover() { return ['SPV', 'CHIEF', 'ADMIN'].indexOf(role()) >= 0; }
  function userName(id) { var u = (S.master.users || []).filter(function (x) { return x.id === id; })[0]; return u ? u.nama : (id || '-'); }
  function paramById(pid) {
    if (!S.pmap) { S.pmap = {}; S.master.params.forEach(function (p) { S.pmap[p.PARAM_ID] = p; }); }
    return S.pmap[pid];
  }
  var LOCKED = ['DIPERIKSA SPV', 'DIKETAHUI CHIEF'];
  // apakah pengguna ini bisa menyetujui item dengan status tsb
  function canAct(kind, status) {
    var r = role();
    if (r === 'SPV') return kind === 'serah' ? status === 'DITERIMA' : status === 'DIKIRIM';
    if (r === 'CHIEF') return kind === 'serah' ? (status === 'DITERIMA' || status === 'DIPERIKSA SPV') : (status === 'DIKIRIM' || status === 'DIPERIKSA SPV');
    return false;
  }
  function canUnlock(status) { return role() === 'SPV' && LOCKED.indexOf(status) >= 0; }
  // "menunggu saya": SPV = belum diperiksa, Chief = sudah diperiksa SPV
  function waitingMe(kind, status) {
    var r = role();
    if (r === 'SPV') return canAct(kind, status);
    if (r === 'CHIEF') return status === 'DIPERIKSA SPV';
    if (r === 'ADMIN') return status === 'DIKIRIM' || status === 'DITERIMA' || status === 'DIPERIKSA SPV';
    return false;
  }
  var ST_TXT = { 'DIKIRIM': 'Belum diperiksa', 'DITERIMA': 'Belum diperiksa', 'MENUNGGU DITERIMA': 'Belum diterima shift', 'DIPERIKSA SPV': 'Diperiksa SPV', 'DIKETAHUI CHIEF': 'Disetujui Chief', 'DIKEMBALIKAN': 'Dikembalikan' };
  var ST_CLS = { 'DIKIRIM': 'queued', 'DITERIMA': 'queued', 'DIPERIKSA SPV': 'info', 'DIKETAHUI CHIEF': 'ok', 'DIKEMBALIKAN': 'bad' };
  function stPill(st) { return '<span class="pill ' + (ST_CLS[st] || '') + '">' + esc(ST_TXT[st] || st) + '</span>'; }
  function fmtTime(isoS) { if (!isoS) return '-'; var d = new Date(isoS); return isNaN(d) ? isoS : d.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  function shiftIdx(s) { var i = SHIFT_ORDER.indexOf(s); return i < 0 ? 9 : i; }
  function firstName(id) { var n = userName(id); return String(n).split(' ').slice(0, 2).join(' '); }

  // logsheet dikelompokkan per form per hari (3 shift jadi satu lembar)
  var STAGE = { 'DIKEMBALIKAN': 0, 'DIKIRIM': 1, 'DIPERIKSA SPV': 2, 'DIKETAHUI CHIEF': 3 };
  function groupLs(list) {
    var g = {};
    list.forEach(function (x) {
      var k = x.tanggal + '_' + x.form_id;
      if (!g[k]) g[k] = { id: k, tanggal: x.tanggal, form_id: x.form_id, items: [], abn: 0 };
      g[k].items.push(x); g[k].abn += x.abn || 0;
    });
    return Object.keys(g).map(function (k) {
      var o = g[k];
      o.items.sort(function (a, b) { return shiftIdx(a.shift) - shiftIdx(b.shift); });
      o.low = o.items.reduce(function (m, x) { return STAGE[x.status] < STAGE[m] ? x.status : m; }, 'DIKETAHUI CHIEF');
      return o;
    });
  }
  function gWaiting(g) { return g.items.some(function (x) { return waitingMe('logsheet', x.status); }); }
  function gActIds(g) { return g.items.filter(function (x) { return canAct('logsheet', x.status); }).map(function (x) { return x.id; }); }
  function expectedShifts(fid) {
    var f = formById(fid); if (f && isWeekly(f)) return 1;
    return SHIFT_ORDER.filter(function (s) { return slotsFor(fid, s).length; }).length;
  }

  var AP = { tab: 'tunggu', kind: 'logsheet', data: null, sel: {} };
  function loadApproval() {
    return api('approvalList', { days: 7 }).then(function (r) {
      AP.data = r; AP.at = Date.now(); AP.groups = groupLs(r.logsheets);
      S.apprCount = AP.groups.filter(gWaiting).length + r.serah.filter(function (x) { return waitingMe('serah', x.status); }).length;
      return r;
    });
  }
  function hariTgl(t) {
    var p = String(t).split('-'); if (p.length !== 3) return t;
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    var H = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'], B = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    return H[d.getDay()] + ', ' + d.getDate() + ' ' + B[d.getMonth()] + ' ' + d.getFullYear();
  }
  function approvalScreen(reload) {
    current = { refresh: null };
    setHeader('Persetujuan', home);
    if (DEMO) { render('<div class="msg warn">Menu persetujuan butuh koneksi ke Google Sheets (tidak tersedia di mode demo).</div>'); return; }
    if (!AP.data || reload !== false) {
      render('<div class="card muted">Memuat data persetujuan…</div>');
      loadApproval().then(function () { approvalScreen(false); }).catch(function (e) {
        render('<div class="msg err">Gagal memuat: ' + esc(e.message) + '</div><button class="btn full" id="retry">Coba lagi</button>');
        document.getElementById('retry').addEventListener('click', function () { approvalScreen(); });
      });
      return;
    }
    var kind = AP.kind, isL = kind === 'logsheet';
    var list = isL ? AP.groups : AP.data.serah;
    var nWaitL = AP.groups.filter(gWaiting).length;
    var nWaitS = AP.data.serah.filter(function (x) { return waitingMe('serah', x.status); }).length;
    var isWait = function (x) { return isL ? gWaiting(x) : waitingMe('serah', x.status); };
    var canX = function (x) { return isL ? gActIds(x).length > 0 : canAct('serah', x.status); };
    if (AP.tab === 'tunggu') list = list.filter(isWait);
    list = list.slice().sort(function (a, b) {
      if (a.tanggal !== b.tanggal) return a.tanggal < b.tanggal ? 1 : -1;
      if (isL) { var fa = formById(a.form_id) || {}, fb = formById(b.form_id) || {}; return (fa.URUTAN || 0) - (fb.URUTAN || 0); }
      return shiftIdx(a.dari) - shiftIdx(b.dari);
    });
    Object.keys(AP.sel).forEach(function (k) { if (!list.some(function (x) { return x.id === k && canX(x); })) delete AP.sel[k]; });
    var h = '<div class="seg"><button data-k="logsheet" class="' + (isL ? 'on' : '') + '">Logsheet' + (nWaitL ? ' (' + nWaitL + ')' : '') + '</button>' +
      '<button data-k="serah" class="' + (!isL ? 'on' : '') + '">Serah terima' + (nWaitS ? ' (' + nWaitS + ')' : '') + '</button></div>';
    h += '<div class="seg small"><button data-t="tunggu" class="' + (AP.tab === 'tunggu' ? 'on' : '') + '">' + (role() === 'ADMIN' ? 'Belum selesai' : 'Menunggu saya') + '</button>' +
      '<button data-t="semua" class="' + (AP.tab === 'semua' ? 'on' : '') + '">Semua (7 hari)</button></div>';
    if (role() === 'ADMIN') h += '<div class="msg warn">Admin hanya bisa melihat. Persetujuan dilakukan oleh akun SPV atau Chief.</div>';
    var actable = list.filter(canX);
    if (actable.length) h += '<div class="row" style="margin:6px 0 4px"><button class="btn sec" id="selnorm">Pilih semua tanpa abnormal</button><button class="btn sec" id="selnone">Batal pilih</button></div>';
    if (!list.length) h += '<div class="card muted">Tidak ada data' + (AP.tab === 'tunggu' ? ' yang menunggu persetujuan Anda.' : '.') + '</div>';
    AP.open = AP.open || {};
    var dates = {};
    list.forEach(function (x) {
      var d = dates[x.tanggal] || (dates[x.tanggal] = { n: 0, w: 0, abn: 0, sel: 0 });
      d.n++; if (isWait(x)) d.w++; d.abn += (x.abn || 0); if (AP.sel[x.id]) d.sel++;
    });
    var lastGrp = null;
    list.forEach(function (x) {
      var grp = x.tanggal;
      if (grp !== lastGrp) {
        var d = dates[grp], op = !!AP.open[grp];
        h += '<div class="card dt-h' + (op ? ' open' : '') + '" data-g="' + esc(grp) + '"><span class="chev">' + (op ? '▾' : '▸') + '</span>' +
          '<div class="info"><div class="name">' + esc(hariTgl(grp)) + '</div><div class="sub">' + d.n + (isL ? ' form' : ' serah terima') +
          (d.sel ? ' · ' + d.sel + ' dipilih' : '') + '</div></div><div class="pills">' +
          (d.abn ? '<span class="pill bad">' + d.abn + ' abnormal</span>' : '') +
          (d.w ? '<span class="pill queued">' + d.w + ' menunggu</span>' : '<span class="pill ok">Selesai</span>') + '</div></div>';
        lastGrp = grp;
      }
      if (!AP.open[grp]) return;
      var title, sub, pill;
      if (isL) {
        var f = formById(x.form_id); title = f ? f.NAMA_FORM : x.form_id;
        var exp = expectedShifts(x.form_id);
        sub = x.items.map(function (y) { return y.shift + ': ' + (ST_TXT[y.status] || y.status); }).join(' · ') + (x.items.length < exp ? ' · ' + (exp - x.items.length) + ' shift belum kirim' : '');
        pill = stPill(x.low);
      } else {
        title = 'Shift ' + x.dari + ' → ' + x.ke; sub = 'Oleh ' + userName(x.oleh) + (x.diterima_oleh ? ' · diterima ' + userName(x.diterima_oleh) : '');
        pill = stPill(x.status);
      }
      h += '<div class="card ap-item sub-item" data-id="' + esc(x.id) + '">' +
        (canX(x) ? '<input type="checkbox" class="apchk" data-c="' + esc(x.id) + '"' + (AP.sel[x.id] ? ' checked' : '') + '>' : '<span style="width:22px;flex:none"></span>') +
        '<div class="info"><div class="name">' + esc(title) + '</div><div class="sub">' + esc(sub) + '</div></div>' +
        '<div class="pills">' + (x.abn ? '<span class="pill bad">' + x.abn + ' abnormal</span>' : '') + pill + '</div></div>';
    });
    var nSel = Object.keys(AP.sel).length;
    if (actable.length) h += '<div class="footer-bar"><button class="btn" id="apok"' + (nSel ? '' : ' disabled') + '>Setujui ' + nSel + ' yang dipilih</button></div>';
    h += '<p class="muted"><a href="#" id="apre">Muat ulang</a> · diperbarui ' + fmtTime(new Date(AP.at).toISOString()) + '</p>';
    render(h);
    Array.prototype.forEach.call(document.querySelectorAll('[data-k]'), function (b) { b.addEventListener('click', function () { AP.kind = b.getAttribute('data-k'); AP.sel = {}; approvalScreen(false); }); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-t]'), function (b) { b.addEventListener('click', function () { AP.tab = b.getAttribute('data-t'); approvalScreen(false); }); });
    document.getElementById('apre').addEventListener('click', function (e) { e.preventDefault(); approvalScreen(); });
    Array.prototype.forEach.call(document.querySelectorAll('.dt-h'), function (el) {
      el.addEventListener('click', function () { var g = el.getAttribute('data-g'); if (AP.open[g]) delete AP.open[g]; else AP.open[g] = 1; approvalScreen(false); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.apchk'), function (c) {
      c.addEventListener('click', function (e) { e.stopPropagation(); });
      c.addEventListener('change', function () { if (c.checked) AP.sel[c.getAttribute('data-c')] = 1; else delete AP.sel[c.getAttribute('data-c')]; approvalScreen(false); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('.ap-item'), function (el) {
      el.addEventListener('click', function () {
        var id = el.getAttribute('data-id');
        var x = (isL ? AP.groups : AP.data.serah).filter(function (y) { return y.id === id; })[0];
        if (x) { AP.note = ''; if (isL) sheetDetail(x); else serahDetail(x); }
      });
    });
    var sn = document.getElementById('selnorm');
    if (sn) sn.addEventListener('click', function () { actable.forEach(function (x) { if (!x.abn) AP.sel[x.id] = 1; }); approvalScreen(false); });
    var sx = document.getElementById('selnone');
    if (sx) sx.addEventListener('click', function () { AP.sel = {}; approvalScreen(false); });
    var ok = document.getElementById('apok');
    if (ok) ok.addEventListener('click', function () {
      var ids = [];
      Object.keys(AP.sel).forEach(function (k) {
        if (isL) { var g = AP.groups.filter(function (y) { return y.id === k; })[0]; if (g) ids = ids.concat(gActIds(g)); }
        else ids.push(k);
      });
      if (!ids.length) return;
      ok.disabled = true; ok.textContent = 'Menyimpan…';
      doApprove(kind, ids, 'setuju', '').then(function () { AP.sel = {}; approvalScreen(); }, function () { approvalScreen(false); });
    });
  }
  function doApprove(kind, ids, aksi, catatan) {
    return api('approve', { kind: kind, ids: ids, aksi: aksi, catatan: catatan }).then(function (r) {
      var verb = { setuju: ' disetujui', kembalikan: ' dikembalikan ke teknisi', buka: ' dibuka kuncinya' }[aksi];
      toast(r.done.length + verb + (r.skipped.length ? ', ' + r.skipped.length + ' dilewati (status sudah berubah)' : ''));
      return r;
    }).catch(function (e) { toast('Gagal: ' + e.message); throw e; });
  }
  function approverInfo(x) {
    var h = '';
    if (x.spv_id) h += '<div class="muted">SPV: ' + esc(userName(x.spv_id)) + ' · ' + esc(fmtTime(x.waktu_spv)) + (x.catatan_spv ? ' · "' + esc(x.catatan_spv) + '"' : '') + '</div>';
    if (x.chief_id) h += '<div class="muted">Chief: ' + esc(userName(x.chief_id)) + ' · ' + esc(fmtTime(x.waktu_chief)) + (x.catatan_chief ? ' · "' + esc(x.catatan_chief) + '"' : '') + '</div>';
    return h;
  }
  // setelah aksi: muat ulang data lalu buka lagi lembar yang sama
  function afterAction(gid) {
    AP.detail = null; AP.note = '';
    render('<div class="card muted">Memuat ulang…</div>');
    loadApproval().then(function () {
      var g = AP.groups.filter(function (y) { return y.id === gid; })[0];
      if (g) sheetDetail(g); else approvalScreen(false);
    }).catch(function () { approvalScreen(); });
  }

  // Lembar harian: kolom jam 08:00 → 05:00 berjajar, baris bawah = nama teknisi
  function sheetDetail(g) {
    current = { refresh: null };
    var f = formById(g.form_id) || { NAMA_FORM: g.form_id };
    setHeader(f.NAMA_FORM + ' · ' + g.tanggal, function () { approvalScreen(false); });
    var ids = g.items.map(function (x) { return x.id; });
    var cacheKey = 'L:' + ids.join(',');
    if (!AP.detail || AP.detail.key !== cacheKey) {
      render('<div class="card muted">Memuat lembar logsheet…</div>');
      api('logsheetDetail', { ids: ids }).then(function (r) { AP.detail = { key: cacheKey, r: r }; sheetDetail(g); })
        .catch(function (e) { render('<div class="msg err">Gagal memuat: ' + esc(e.message) + '</div>'); });
      return;
    }
    var rd = AP.detail.r.readings, ps = paramsOf(g.form_id);
    var weekly = isWeekly(f);
    // kolom = semua jam pencatatan form ini dalam satu hari, urut dari awal hari operasional
    var ds = dayStart(), jset = {};
    ps.forEach(function (p) { jamList(p).forEach(function (j) { jset[j] = 1; }); });
    rd.forEach(function (y) { jset[y.jam] = 1; });
    var jams = Object.keys(jset).sort(function (a, b) {
      if (a === '-' || b === '-') return a === '-' ? 1 : -1;
      return ((toMin(a) - ds + 1440) % 1440) - ((toMin(b) - ds + 1440) % 1440);
    });
    var shiftOfJam = function (j) { return j === '-' ? (g.items[0] ? g.items[0].shift : '') : shiftOf(toMin(j)); };
    var val = {}, tek = {};
    rd.forEach(function (y) {
      val[y.param_id + '@' + y.jam] = y;
      tek[y.jam] = tek[y.jam] || {}; tek[y.jam][y.teknisi_id] = (tek[y.jam][y.teknisi_id] || 0) + 1;
    });
    var byShift = {}; g.items.forEach(function (x) { byShift[x.shift] = x; });
    // kepala tabel: baris shift (digabung) + baris jam
    var h = '<div class="mx-wrap"><table class="mx"><thead><tr><th class="pcol" rowspan="2">Parameter</th>';
    var spans = [];
    jams.forEach(function (j) { var s = weekly ? 'Mingguan' : shiftOfJam(j); if (spans.length && spans[spans.length - 1].s === s) spans[spans.length - 1].n++; else spans.push({ s: s, n: 1 }); });
    spans.forEach(function (sp) { h += '<th colspan="' + sp.n + '" class="shd">' + esc(sp.s) + '</th>'; });
    h += '</tr><tr>' + jams.map(function (j) { return '<th>' + esc(j === '-' ? 'Nilai' : j) + '</th>'; }).join('') + '</tr></thead><tbody>';
    var lastA = null;
    ps.forEach(function (p) {
      var pj = jamList(p);
      if (p.ASET !== lastA) { h += '<tr class="arow"><td class="pcol" colspan="' + (jams.length + 1) + '">' + esc(p.ASET) + '</td></tr>'; lastA = p.ASET; }
      h += '<tr><td class="pcol">' + esc(p.PARAMETER) + (p.SATUAN ? ' <small>(' + esc(p.SATUAN) + ')</small>' : '') + '</td>';
      jams.forEach(function (j) {
        var y = val[p.PARAM_ID + '@' + j];
        if (pj.indexOf(j) < 0 && !y) { h += '<td class="na"></td>'; return; }
        h += '<td' + (y && y.abnormal ? ' class="bad" title="' + esc(y.ket || '') + '"' : '') + '>' + (y ? esc(y.nilai) : '<span class="muted">·</span>') + '</td>';
      });
      h += '</tr>';
    });
    h += '</tbody><tfoot><tr><td class="pcol">Teknisi</td>' + jams.map(function (j) {
      var t = tek[j]; if (!t) return '<td class="muted">-</td>';
      var best = Object.keys(t).sort(function (a, b) { return t[b] - t[a]; })[0];
      return '<td class="tk">' + esc(firstName(best)) + '</td>';
    }).join('') + '</tr></tfoot></table></div>';
    // daftar abnormal + keterangan
    var abn = rd.filter(function (y) { return y.abnormal; });
    if (abn.length) {
      h += '<div class="card"><b style="color:var(--bad)">' + abn.length + ' nilai abnormal</b>' + abn.map(function (y) {
        var p = paramById(y.param_id) || { ASET: '', PARAMETER: y.param_id };
        return '<div class="rd abn"><span>' + esc(y.jam) + ' · ' + esc(p.ASET) + ' – ' + esc(p.PARAMETER) + '</span><b>' + esc(y.nilai) + '</b></div><div class="rdket">' + esc(limitText(p)) + (y.ket ? ' · ' + esc(y.ket) : '') + '</div>';
      }).join('') + '</div>';
    }
    // status per shift + tombol per shift
    var anyBtn = false;
    h += '<div class="card"><b>Status per shift</b>';
    var shiftsShown = weekly ? g.items.map(function (x) { return x.shift; }) : SHIFT_ORDER.filter(function (s) { return slotsFor(g.form_id, s).length; });
    shiftsShown.forEach(function (s) {
      var x = byShift[s];
      h += '<div class="shrow"><div><b>' + esc(weekly ? 'Mingguan' : 'Shift ' + s) + '</b>' + (x ? ' · ' + esc(userName(x.teknisi_id)) + ' · ' + esc(fmtTime(x.waktu_kirim)) : '') + '</div><div>' + (x ? stPill(x.status) : '<span class="pill">Belum dikirim</span>') + '</div></div>';
      if (x) {
        h += approverInfo(x);
        var btns = '';
        if (canAct('logsheet', x.status)) btns += '<button class="btn sec sm" data-back="' + esc(x.id) + '">Kembalikan shift ini</button>';
        if (canUnlock(x.status)) btns += '<button class="btn sec sm" data-unlock="' + esc(x.id) + '">Buka kunci (perbaikan teknisi)</button>';
        if (btns) { anyBtn = true; h += '<div class="row" style="margin:4px 0 8px">' + btns + '</div>'; }
      }
    });
    h += '</div>';
    var act = gActIds(g);
    if (act.length || anyBtn) h += '<div class="card"><label>Catatan (wajib untuk Kembalikan / Buka kunci)</label><textarea id="apnote" placeholder="Contoh: nilai jam 11:00 trafo 2 salah ketik, mohon dicek ulang"></textarea></div>';
    if (act.length) h += '<div class="footer-bar"><button class="btn" id="apyes">Setujui ' + (act.length > 1 ? act.length + ' shift' : '') + '</button></div>';
    render(h);
    document.body.classList.add('wide');
    var note = document.getElementById('apnote');
    if (note && AP.note) note.value = AP.note;
    if (note) note.addEventListener('input', function () { AP.note = note.value; });
    function run(aksi, list) {
      var c = note ? note.value.trim() : '';
      if (aksi !== 'setuju' && !c) { toast('Isi catatan dulu: apa yang harus diperbaiki'); note.focus(); return; }
      Array.prototype.forEach.call(document.querySelectorAll('.btn'), function (b) { b.disabled = true; });
      doApprove('logsheet', list, aksi, c).then(function () { afterAction(g.id); }, function () {
        Array.prototype.forEach.call(document.querySelectorAll('.btn'), function (b) { b.disabled = false; });
      });
    }
    var y1 = document.getElementById('apyes'); if (y1) y1.addEventListener('click', function () { run('setuju', act); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-back]'), function (b) { b.addEventListener('click', function () { run('kembalikan', [b.getAttribute('data-back')]); }); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-unlock]'), function (b) { b.addEventListener('click', function () { run('buka', [b.getAttribute('data-unlock')]); }); });
  }

  function serahDetail(x) {
    current = { refresh: null };
    setHeader('Detail serah terima', function () { approvalScreen(false); });
    var cacheKey = 'S:' + x.id;
    if (!AP.detail || AP.detail.key !== cacheKey) {
      render('<div class="card muted">Memuat detail…</div>');
      api('serahDetail', { id: x.id }).then(function (r) { AP.detail = { key: cacheKey, r: r }; serahDetail(x); })
        .catch(function (e) { render('<div class="msg err">Gagal memuat: ' + esc(e.message) + '</div>'); });
      return;
    }
    var r = AP.detail.r;
    var h = '<div class="card"><h3>Serah terima ' + esc(x.dari) + ' → ' + esc(x.ke) + '</h3>' +
      '<div class="kv"><span>Tanggal</span><b>' + esc(x.tanggal) + '</b></div>' +
      '<div class="kv"><span>Diserahkan</span><b>' + esc(userName(x.oleh)) + ' · ' + esc(fmtTime(x.waktu_serah)) + '</b></div>' +
      '<div class="kv"><span>Diterima</span><b>' + (x.diterima_oleh ? esc(userName(x.diterima_oleh)) + ' · ' + esc(fmtTime(x.waktu_terima)) : '-') + '</b></div>' +
      '<div class="kv"><span>Status</span>' + stPill(x.status) + '</div>' + approverInfo(x) + '</div>';
    h += '<div class="card"><b>Temuan</b><div>' + esc(x.temuan || '-') + '</div><div style="height:8px"></div><b>Pekerjaan tertunda</b><div>' + esc(x.tertunda || '-') + '</div></div>';
    var items = {}; S.master.items.forEach(function (it) { items[it.ITEM_ID] = it; });
    h += '<div class="card"><table><tr><th>Barang</th><th>Jml</th><th>Kondisi</th></tr>' + r.details.map(function (d) {
      var it = items[d.item_id] || {};
      return '<tr' + (d.kondisi !== 'OK' ? ' class="abnrow"' : '') + '><td>' + esc(it.ITEM || d.item_id) + '</td><td>' + esc(d.jumlah) + '</td><td>' + esc(d.kondisi) + '</td></tr>';
    }).join('') + '</table></div>';
    if (canAct('serah', x.status)) h += '<div class="footer-bar"><button class="btn" id="apyes">Setujui</button></div>';
    render(h);
    var y1 = document.getElementById('apyes');
    if (y1) y1.addEventListener('click', function () {
      y1.disabled = true;
      doApprove('serah', [x.id], 'setuju', '').then(function () { AP.detail = null; approvalScreen(); }, function () { y1.disabled = false; });
    });
  }

  // ---------- start ----------
  if (DEMO) { $banner.hidden = false; $banner.textContent = 'Mode demo: data belum tersambung ke Google Sheets.'; }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js');
  updateBadge();
  if (S.auth && S.master) {
    var nc = currentCtx();
    if (!S.ctx || S.ctx.tanggal !== nc.tanggal || S.ctx.shift !== nc.shift) { S.ctx = nc; save('ctx', S.ctx); }
    pruneDrafts();
    home(); sync(); refreshMaster();
    if (isApprover() && !DEMO && navigator.onLine) loadApproval().then(function () { if (current.refresh === home) home(); }).catch(function () {});
  } else loginScreen();
})();
