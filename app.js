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
    deviceId: load('device', null)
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
    return api('submit', body).then(function () {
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

  function render(html) { $app.innerHTML = html; }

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

  function statusPill(d, total, filled) {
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
          (cnt.abn ? '<span class="pill bad">' + cnt.abn + ' abnormal</span>' : '') + (slots.length ? statusPill(d, cnt.total, cnt.filled) : '') + '</div>';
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
    var h = '<div class="muted">' + esc(c.tanggal) + ' · Shift ' + esc(c.shift) + (d.status !== 'DRAFT' ? ' · <b>sudah dikirim</b> (perubahan akan dikirim ulang)' : '') + '</div>';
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
    document.getElementById('send').addEventListener('click', function () {
      var msg = document.getElementById('formmsg');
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

  // ---------- start ----------
  if (DEMO) { $banner.hidden = false; $banner.textContent = 'Mode demo: data belum tersambung ke Google Sheets.'; }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js');
  updateBadge();
  if (S.auth && S.master) {
    var nc = currentCtx();
    if (!S.ctx || S.ctx.tanggal !== nc.tanggal || S.ctx.shift !== nc.shift) { S.ctx = nc; save('ctx', S.ctx); }
    pruneDrafts();
    home(); sync(); refreshMaster();
  } else loginScreen();
})();
