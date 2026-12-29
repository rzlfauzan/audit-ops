/* Lapisan penghubung frontend statis ke API Apps Script. Menggantikan google.script.run dan google.script.history.
 * Alur: email kantor -> kode 6 digit lewat email (apiOtpRequest) -> apiOtpVerify -> token sesi -> tiap panggilan membawa token sesi.
 * Konfigurasi di config.js: API_URL. POST bertipe text/plain supaya tanpa preflight CORS (Apps Script tidak menjawab preflight). */
(function () {
  const C = window.APP_CONFIG || {}, SKEY = 'mkt-audit-session-v3';
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let sess = null; try { sess = JSON.parse(localStorage.getItem(SKEY) || 'null'); } catch (e) {}
  const valid = () => !!(sess && sess.session && sess.exp > Date.now() + 60000);
  const store = s => { sess = s; try { s ? localStorage.setItem(SKEY, JSON.stringify(s)) : localStorage.removeItem(SKEY); } catch (e) {} };

  async function post(body) {
    let res;
    try { res = await fetch(C.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow' }); }
    catch (e) { throw new Error('Koneksi ke server gagal. Periksa jaringan lalu coba lagi.'); }
    let j; try { j = await res.json(); } catch (e) { throw new Error('Jawaban server tidak terbaca. Coba lagi sebentar lagi.'); }
    if (!j.ok) { const err = new Error(j.error || 'Permintaan gagal.'); err.code = j.code || ''; throw err; }
    return j.data;
  }

  /* ----- masuk dengan kode sekali pakai lewat email kantor ----- */
  let waiting = null;
  async function loadData() { const d = await post({ fn: 'apiData', session: sess.session, args: [] }); Object.assign(DATA, d); }

  window.AUTH = {
    requestCode(email) { return post({ fn: 'apiOtpRequest', email }); },
    async verifyCode(email, code) {
      const r = await post({ fn: 'apiOtpVerify', email, code });
      store({ session: r.session, email: r.email, exp: r.exp });
      await loadData();
      const w = waiting; waiting = null; if (w) w.res(r.email);
      if (window.__authDone) window.__authDone(r.email);
    },
    /* Pastikan ada sesi sah dan DATA termuat. Bila belum, layar masuk (kode email) tampil dan panggilan menunggu sampai berhasil. */
    async ensure(show) {
      if (valid()) { if (!DATA.sites.length) { try { await loadData(); } catch (e) { if (e.code !== 'AUTH') throw e; store(null); return this.ensure(show); } } return; }
      store(null);
      if (waiting) return waiting.p;
      let res; const p = new Promise(r => { res = r; }); waiting = { res, p };
      show(null);
      return p;
    },
    logout() { store(null); location.reload(); },
    expired() { store(null); }
  };

  /* ----- google.script.run: API(...) di App.html tetap memanggil lewat sini ----- */
  async function invoke(fn, args) {
    for (let k = 0; k < 2; k++) {
      if (!valid()) await window.AUTH.ensure(window.__authShow || (() => {}));
      try { return await post({ fn, args, session: sess.session }); }
      catch (e) { if (e.code === 'AUTH' && k === 0) { store(null); continue; } throw e; }
    }
  }
  function runner(ok, fail) { return new Proxy({}, { get: (_, k) => {
    if (k === 'withSuccessHandler') return f => runner(f, fail);
    if (k === 'withFailureHandler') return f => runner(ok, f);
    return (...args) => { invoke(String(k), JSON.parse(JSON.stringify(args))).then(r => ok && ok(r), e => fail && fail(e)); };
  } }); }
  window.google = window.google || {};
  let hch = null;
  window.google.script = { run: runner(), history: {
    push(state, params, hash) { try { history.pushState(state, '', '#' + (hash || '')); } catch (e) {} },
    setChangeHandler(f) { hch = f; }
  } };
  window.addEventListener('popstate', e => { if (hch && e.state) hch({ state: e.state }); });

  /* tautan di email: ?a=setuju|ba&d=ID */
  const q = new URLSearchParams(location.search), a = q.get('a'), d = q.get('d');
  window.BOOT = (a === 'setuju' || a === 'ba') && /^[A-Za-z0-9-]{4,40}$/.test(d || '') ? { a, d } : {};
})();
