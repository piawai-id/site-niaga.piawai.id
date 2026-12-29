/* api.js - menghubungkan aplikasi DonatJS dengan DonatJS API. Sama persis di semua aplikasi; bedanya hanya di config.js:
   appApi = {url, db}; appSso.klien = portal SSO; appSso.server = aplikasi klien.
   Data dan hak akses dari server; di peramban hanya token yang disimpan. Muat SETELAH semua skrip kit. */
(function () {
    var URL_API = window.DONAT_API || appApi.url, DB = appApi.db;
    var KUNCI = appInfo.prefix + '.token';
    var S = auth.sso, PORTAL = S.penerbit();

    function token() { try { return localStorage.getItem(KUNCI) || ''; } catch (e) { return ''; } }
    function simpanToken(t) { try { if (t) { localStorage.setItem(KUNCI, t); } else { localStorage.removeItem(KUNCI); } } catch (e) {} }

    // data ada = POST {data}; tanpa data = GET
    function panggil(path, data) {
        var h = {};
        if (data) { h['Content-Type'] = 'application/json'; }
        if (token()) { h.Authorization = 'Bearer ' + token(); }
        return fetch(URL_API + path, { method: data ? 'POST' : 'GET', headers: h, body: data ? JSON.stringify({ data: data }) : undefined })
            .catch(function () { throw new Error('Server tidak dapat dihubungi'); })
            .then(function (r) {
                return r.json().catch(function () { return {}; }).then(function (j) {
                    if (j.status) { return j; }
                    var e = new Error(j.msg || 'Gagal'); e.status = r.status; throw e;
                });
            });
    }
    function sso(aksi, data) { return panggil('/sso/auth/' + aksi, data).then(function (r) { return r.data[0]; }); }

    // tidak memakai dataset tersimpan di peramban; sisa data demo dibuang
    d.service.loaded = true;
    ['dataset', 'auth_users', 'auth_reset', 'auth_fail'].forEach(function (k) { try { localStorage.removeItem(appInfo.prefix + '.' + k); } catch (e) {} });

    var saya = null; // akun yang login: {id (di sso), email, nama, peran}
    var kolom = {};  // kolom yang boleh dikirim per tabel, menurut server

    function baris(tb, o) {
        var r = ui.kosong(tb);
        Object.keys(r).forEach(function (k) { if (o[k] !== null && o[k] !== undefined) { r[k] = o[k]; } });
        return r;
    }
    function kosongkan() { Object.keys(dataset).forEach(function (tb) { dataset[tb].data = []; }); }
    function lupakan() { simpanToken(''); auth.db.del('auth_session'); saya = null; kosongkan(); }

    // tabel yang tidak boleh dibaca peran ini dianggap kosong
    function muatTabel(tb) {
        return panggil('/' + DB + '/' + tb + '/table').then(function (r) {
            kolom[tb] = r.tipe.map(function (t) { return t.id; }).filter(function (k) { return k !== 'id'; });
            dataset[tb].data = r.data.map(function (o) { return baris(tb, o); });
        }, function (e) { if (e.status !== 403) { throw e; } dataset[tb].data = []; });
    }
    function muat() {
        if (!token()) { lupakan(); return Promise.resolve(); }
        return sso('saya', { klien: DB }).then(function (u) {
            saya = u;
            return Promise.all(Object.keys(dataset).map(muatTabel)).then(function () {
                auth.db.set('auth_session', { email: u.email.toLowerCase(), name: u.nama, at: Date.now() });
            });
        }).catch(function (e) {
            if (e.status === 401 || e.status === 403) { lupakan(); }
            d.info(e.message);
        });
    }
    function masuk(t) {
        simpanToken(t);
        return muat().then(function () {
            if (!saya) { throw new Error('Akun tidak dapat masuk ke ' + appInfo.nama); }
            auth._menu = null;
            navigate(auth.izin('beranda', 'dashboard') ? auth.rute.setelah : auth.rute.beranda);
        });
    }

    /* ---- simpan/ubah/hapus: menggantikan penulisan lokal DonatJS ---- */
    function nilai(tb, k, v) {
        var tipe = k === 'password' ? 'text' : ui.tipe(tb, k).nama;
        if (v === null || v === undefined) { v = ''; }
        if (tipe === 'ref') { return Number(v) || ''; }
        if ((tipe === 'number' || tipe === 'rp') && v !== '') { return Number(v); }
        return String(v).trim();
    }
    // isian yang biasanya dilengkapi kit: slug unik dan kolom pemilik pada data baru
    function lengkapi(p, data) {
        var cols = kolom[p.t] || [];
        if (cols.indexOf('slug') >= 0 && p.t !== 'aplikasi' && 'slug' in data) {
            var dasar = auth.slugify(data.slug || data.nama) || 'item', s = dasar, n = 2;
            while (ui.baris(p.t).some(function (r) { return r.slug === s && r.id != p.id; })) { s = dasar + '-' + n++; }
            data.slug = s;
        }
        // catatan kegiatan (mis. kasir) tidak punya nama di form: pakai nama kegiatannya
        if (p.mod === 'create' && !data.nama && data.kegiatan) { data.nama = data.kegiatan; }
        var milik = p.mod === 'create' && (auth.aturan().milik || {})[p.t], aku = auth.akun();
        if (milik && milik.indexOf('.') < 0 && aku && !data[milik]) { data[milik] = aku.id; }
        return data;
    }
    function kirim(p) {
        var tb = p.t, dasar = '/' + DB + '/' + tb + '/';
        if (p.mod === 'delete') { return panggil(dasar + 'delete/' + String(p.id), {}); }
        var lama = p.mod === 'update' ? ui.rec(tb, p.id) || {} : null, data = lengkapi(p, Object.assign({}, p.data)), body = {};
        var cols = (kolom[tb] || []).concat(DB === 'sso' && tb === 'pengguna' ? ['password'] : []);
        cols.forEach(function (k) {
            if (!(k in data)) { return; }
            var v = nilai(tb, k, data[k]);
            if (k === 'password' && v === '') { return; }
            if (lama ? v === nilai(tb, k, lama[k]) : v === '') { return; }
            body[k] = v;
        });
        if (!lama) { return panggil(dasar + 'create', body); }
        return Object.keys(body).length ? panggil(dasar + 'update/' + Number(p.id), body) : Promise.resolve();
    }
    d.service.req = function (p, callback) {
        if (!/^(create|update|delete)$/.test(p.mod)) {
            setTimeout(function () { callback(d.service.local(p)); }, 0); return;
        }
        var balas = function () { var t = dataset[p.t]; callback(JSON.stringify({ status: true, tb: p.t, tipe: t.tipe, data: t.data })); };
        // hapus bisa ikut mengubah rincian di server, jadi muat ulang semuanya
        kirim(p).then(function () { return p.mod === 'delete' ? muat() : muatTabel(p.t); }).then(balas).catch(function (e) {
            if (window.katalog) { katalog.st.simpan = false; }
            if (e.status === 401) { lupakan(); return navigate('auth/login/1'); }
            // menandai pesan dibaca tidak boleh menghalangi pesan dibuka
            if (e.status === 403 && p.t === 'pesan' && p.mod === 'update') { return balas(); }
            d.info(e.message);
        });
    };

    /* ---- login, logout, akun ---- */
    auth.login = function (ev) {
        ev.preventDefault();
        if (!auth.checkCap()) { return false; }
        sso('login', { email: d.gebi('au-email').value.trim().toLowerCase(), password: d.gebi('au-pw').value })
            .then(function (r) { return masuk(r.token); })
            .catch(function (e) { auth.msg(e.message); auth.refreshCap(); });
        return false;
    };
    auth.logout = function () {
        lupakan(); auth._menu = null;
        if (S.klien()) { return location.assign(appSso.server + '?logout=' + encodeURIComponent(appSso.slug)); }
        d.info('Anda sudah keluar'); navigate(auth.rute.beranda);
    };
    auth.controller.register = auth.controller.forgot = function () {
        auth.shell('Akun lembaga', 'Akun baru dan reset sandi dilakukan oleh admin di portal SSO.',
            '<p class="au-links"><a href="javascript:void(0)" onclick="navigate(\'auth/login/1\')">Kembali ke halaman masuk</a></p>');
    };

    if (PORTAL) {
        /* ---- penerbit SSO: kode sekali pakai dari server ---- */
        S.proses = function () {
            var m = S.ingat(S.MINTA); if (!m) { return false; }
            if (Date.now() - m.at > (appSso.tunggu || 600000)) { S.ingat(S.MINTA, null); return false; }
            if (!auth.session()) { return false; }
            var slug = Object.keys(appSso.klien).filter(function (k) { return appSso.klien[k].app === m.app; })[0];
            S.ingat(S.MINTA, null);
            auth.shell('Mengalihkan', 'Membuka aplikasi...', '');
            sso('otorisasi', { klien: slug, state: m.state })
                .then(function (r) { location.replace(r.redirect); })
                .catch(function (e) {
                    if (e.status === 401) { S.ingat(S.MINTA, m); lupakan(); return navigate('auth/login/' + slug); }
                    auth.shell('Akses ditolak', ui.esc(e.message), '<p class="au-links"><a href="javascript:void(0)" onclick="navigate(\'' + auth.rute.beranda + '\')">Ke Beranda</a></p>');
                });
            return true;
        };
        var saring = S.saring;
        S.saring = function () {
            if (/^\?logout/.test(location.search)) { lupakan(); }
            return saring();
        };
        // menu "Sandi Akun": ganti sandi sendiri (sandi pengguna lain diatur admin lewat menu Pengguna)
        if (window.lms) {
            lms.controller.akun = function () {
                var f = function (id, label, ac) { return '<div class="au-field"><label for="' + id + '">' + label + '</label><input class="input" id="' + id + '" type="password" autocomplete="' + ac + '" minlength="8" required></div>'; };
                ui.halaman('Sandi Akun', 'Ganti kata sandi Anda', '<form onsubmit="return ssoSandi(event)">' +
                    f('sd_lama', 'Sandi lama', 'current-password') + f('sd_baru', 'Sandi baru (min. 8 karakter)', 'new-password') +
                    '<div class="aksi-bar"><button type="submit" class="' + css.button + '">Simpan</button></div></form>');
            };
        }
        window.ssoSandi = function (ev) {
            ev.preventDefault();
            sso('sandi', { lama: d.gebi('sd_lama').value, baru: d.gebi('sd_baru').value })
                .then(function () { d.info('Sandi diganti'); ev.target.reset(); })
                .catch(function (e) { d.info(e.message); });
            return false;
        };
        auth.controller.publik = function () { auth.shell('Profil publik', 'Belum tersedia.', ''); };
    } else {
        /* ---- klien SSO: tukar kode dari portal menjadi token ---- */

       var POPUP = window.name === 'sso-login' && !!window.opener;
var PWA = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
var pindah = window.navigate;
window.navigate = function (rute) {
    if (!PWA && !POPUP && !saya && /^auth\/login/.test(rute)) {
        var w = window.open(location.pathname + '?auth/login/1', 'sso-login', 'width=480,height=680');
        if (w) { w.focus(); return; }
    }
    return pindah.apply(this, arguments);
};
       
        var h = /^#sso=([\w-]+\.[\w-]+\.[\w-]+)&state=([a-f0-9]{32})$/.exec(location.hash);
        if (h) { history.replaceState(null, '', location.pathname + location.search); }
        S.terima = function () {
            if (auth.session()) { return navigate(auth.rute.setelah); }
            var state = S.ingat(S.STATE); S.ingat(S.STATE, null);
            var kode = h && h[2] === state ? h[1] : ''; h = null;
            if (!kode) { return S.gagal('Permintaan login tidak cocok.'); }
            auth.shell('Masuk', 'Memeriksa akun...', '');
            sso('tukar', { klien: DB, kode: kode })
                .then(function (r) {
                    if (!POPUP) { return masuk(r.token); }
                    simpanToken(r.token);
                    window.opener.location.reload();
                    window.close();
                })
                .catch(function (e) { S.gagal(e.message); });
        };
    }

    // alur belajar yang menulis dari peramban belum didukung server (kunci jawaban tidak dikirim ke mahasiswa)
    if (window.appLms && window.lms) {
        lms.controller.ikut = lms.controller.tandai = function () { d.info('Belum tersedia. Pendaftaran dan progres dicatat admin.'); };
        lms.controller.ujian = lms.controller.mulai = function () {
            lms.view.kosong('Ujian belum tersedia', 'Ujian online menunggu penilaian di server.');
        };
    }

    // kit menulis "mode dataset" di kaki sidebar; ganti dengan nama organisasi
    document.addEventListener('DOMContentLoaded', function () {
        var f = document.querySelector('#menu .sidebar-footer');
        if (f) { f.textContent = appInfo.organisasi; }
    });

    /* ---- rute baru dijalankan setelah data dari server termuat ---- */
    var rute = window.url, siap = muat();
    window.url = function () { var a = arguments; siap.then(function () { rute.apply(null, a); }); };
})();
