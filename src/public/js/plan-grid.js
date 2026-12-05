// Inline-Bearbeitung des Monatsrasters: speichert jede Änderung sofort per fetch (PATCH/PUT)
// und aktualisiert Summen, Tagessaldo und Version aus der Server-Antwort.
(function () {
  'use strict';

  var csrfMeta = document.querySelector('meta[name="csrf-token"]');
  var csrf = csrfMeta ? csrfMeta.content : '';
  var statusEl = document.getElementById('save-status');
  var reasonInput = document.getElementById('change-reason');
  var nf = new Intl.NumberFormat('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var statusTimer = null;

  function fmtH(n) {
    if (n === null || n === undefined) return '–';
    var v = Math.round(n * 100) / 100;
    return nf.format(v === 0 ? 0 : v).replace('-', '−');
  }
  function fmtInput(n) {
    return n ? String(Math.round(n * 100) / 100).replace('.', ',') : '';
  }
  /** "1,5" -> 1.5; "" -> 0; ungültig -> NaN */
  function parseDecimal(s) {
    s = String(s || '').trim().replace(/\s/g, '');
    if (s === '') return 0;
    if (!/^\d*(?:[.,]\d+)?$/.test(s)) return NaN;
    return Number(s.replace(',', '.'));
  }

  /** Mehrarbeit in ganzen Minuten, sonstige Zahlenfelder in Stunden. */
  function isMinuteField(field) { return field === 'overtimeMinutes'; }
  function fmtField(field, v) {
    if (isMinuteField(field)) return v ? String(Math.round(v)) : '';
    return fmtInput(v);
  }
  function validateField(field, v) {
    if (isMinuteField(field)) {
      if (isNaN(v) || v < 0 || v > 1440 || Math.round(v) !== v) return 'Mehrarbeit: ganze Minuten zwischen 0 und 1440 (z. B. 30).';
      return null;
    }
    if (isNaN(v) || v < 0 || v > 24 || Math.abs(v * 4 - Math.round(v * 4)) > 1e-9) {
      return 'Stunden: Zahl zwischen 0 und 24, in Schritten von 0,25 (z. B. 6,5).';
    }
    return null;
  }

  function showStatus(kind, text, action) {
    if (!statusEl) return;
    clearTimeout(statusTimer);
    statusEl.className = 'save-status no-print ' + (kind || '');
    statusEl.textContent = text;
    if (action) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = action.label;
      b.addEventListener('click', action.onClick);
      statusEl.appendChild(b);
    }
    statusEl.hidden = false;
    if (kind === 'ok') statusTimer = setTimeout(function () { statusEl.hidden = true; }, 1800);
  }

  function apiUrl(grid, suffix) {
    return '/api/plan/' + encodeURIComponent(grid.dataset.userId) + '/' + grid.dataset.year + '/' + grid.dataset.month + (suffix || '');
  }

  function request(method, url, body) {
    var headers = { Accept: 'application/json' };
    if (body) {
      headers['Content-Type'] = 'application/json';
      headers['X-CSRF-Token'] = csrf;
    }
    return fetch(url, {
      method: method, headers: headers, credentials: 'same-origin', body: body ? JSON.stringify(body) : undefined,
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { status: res.status, ok: res.ok, data: data };
      });
    });
  }

  function setNeg(el, value) {
    if (el) el.classList.toggle('neg', value !== null && value !== undefined && value < 0);
  }

  function styleSelect(sel) {
    var opt = sel.options[sel.selectedIndex];
    var bg = opt && opt.dataset.bg;
    sel.style.backgroundColor = bg || '';
    sel.style.color = (opt && opt.dataset.fg) || '';
    if (opt && sel.parentNode.tagName === 'TD') sel.parentNode.title = opt.title || '';
    var printVal = sel.parentNode.querySelector('.print-val');
    if (printVal) {
      printVal.textContent = sel.value;
      printVal.style.backgroundColor = bg || '';
      printVal.style.color = (opt && opt.dataset.fg) || '';
    }
  }

  /** Server-Antwort (monthPayload) ins Raster übernehmen. */
  function applyPayload(grid, d) {
    grid.dataset.version = d.version;
    var vInput = grid.querySelector('.js-version');
    if (vInput) vInput.value = d.version;
    ['soll', 'plan', 'planMinusSoll', 'overtime', 'carryIn', 'balance', 'paidOut'].forEach(function (k) {
      grid.querySelectorAll('[data-f="' + k + '"]').forEach(function (el) {
        el.textContent = fmtH(d[k]);
        if (k === 'planMinusSoll' || k === 'balance' || k === 'carryIn') setNeg(el, d[k]);
      });
    });
    var hasBalance = d.carryIn !== null;
    Object.keys(d.extras || {}).forEach(function (f) {
      grid.querySelectorAll('[data-f="extra-' + f + '-count"]').forEach(function (el) { el.textContent = d.extras[f].count; });
      grid.querySelectorAll('[data-f="extra-' + f + '-hours"]').forEach(function (el) { el.textContent = fmtH(d.extras[f].hours); });
    });
    d.days.forEach(function (day) {
      // Freier Tag (F/WF ohne weitere Einträge): Spalte gelb ein-/ausschalten
      grid.querySelectorAll('[data-col="' + day.date + '"]').forEach(function (cell) {
        cell.classList.toggle('free-day', Boolean(day.freeDay));
      });
      var run = grid.querySelector('[data-run="' + day.date + '"]');
      if (run) {
        run.textContent = hasBalance ? fmtH(day.runningBalance) : '';
        setNeg(run, day.runningBalance);
      }
      grid.querySelectorAll('.shift-select[data-date="' + day.date + '"]').forEach(function (sel) {
        var value = day[sel.dataset.field] || '';
        if (document.activeElement !== sel && sel.value !== value) {
          sel.value = value;
          styleSelect(sel);
        }
        sel.dataset.prev = value;
      });
      grid.querySelectorAll('.ot-input[data-date="' + day.date + '"]').forEach(function (inp) {
        var shown = fmtField(inp.dataset.field, day[inp.dataset.field]);
        if (document.activeElement !== inp) inp.value = shown;
        inp.dataset.prev = shown;
        var pv = inp.parentNode.querySelector('.print-val');
        if (pv) pv.textContent = shown;
      });
    });
    var paid = grid.querySelector('.paid-out-input');
    if (paid) {
      if (document.activeElement !== paid) paid.value = fmtInput(d.paidOut);
      paid.dataset.prev = fmtInput(d.paidOut);
      var ppv = paid.parentNode.querySelector('.print-val');
      if (ppv) ppv.textContent = fmtH(d.paidOut);
    }
  }

  /** Nach einer Änderung: in der Jahresansicht die Folgemonate neu laden (Übertrag ändert sich). */
  function refreshFollowing(grid) {
    var grids = Array.prototype.slice.call(document.querySelectorAll('[data-grid]'));
    var idx = grids.indexOf(grid);
    grids.slice(idx + 1).forEach(function (g) {
      request('GET', apiUrl(g)).then(function (r) { if (r.ok) applyPayload(g, r.data); });
    });
  }

  function handleConflict() {
    showStatus('err', 'Der Plan wurde zwischenzeitlich geändert.', {
      label: 'Neu laden', onClick: function () { window.location.reload(); },
    });
  }

  function save(grid, el, method, url, body, revert) {
    body.version = Number(grid.dataset.version);
    var reason = reasonInput && reasonInput.value.trim();
    if (reason) body.reason = reason;
    var cell = el.closest('td') || el;
    cell.classList.remove('error-cell');
    cell.classList.add('saving');
    showStatus('', 'Speichern …');
    return request(method, url, body).then(function (r) {
      cell.classList.remove('saving');
      if (r.ok) {
        applyPayload(grid, r.data);
        cell.classList.remove('saved-flash');
        void cell.offsetWidth; // Animation neu starten
        cell.classList.add('saved-flash');
        showStatus('ok', r.data.changes ? 'Gespeichert ✓' : 'Keine Änderung');
        refreshFollowing(grid);
      } else if (r.status === 409) {
        revert();
        handleConflict();
      } else if (r.status === 401) {
        revert();
        showStatus('err', 'Sitzung abgelaufen – bitte neu anmelden.', {
          label: 'Anmelden', onClick: function () { window.location.href = '/login?next=' + encodeURIComponent(location.pathname); },
        });
      } else {
        revert();
        cell.classList.add('error-cell');
        showStatus('err', (r.data && r.data.error) || 'Speichern fehlgeschlagen.');
      }
    }).catch(function () {
      cell.classList.remove('saving');
      revert();
      cell.classList.add('error-cell');
      showStatus('err', 'Keine Verbindung zum Server. Änderung wurde nicht gespeichert.');
    });
  }

  function onChange(e) {
    var el = e.target;
    var grid = el.closest('[data-grid]');
    if (!grid) return;

    if (el.classList.contains('shift-select')) {
      var prevShift = el.dataset.prev || '';
      var body = {};
      body[el.dataset.field || 'shift'] = el.value || null;
      styleSelect(el);
      save(grid, el, 'PATCH', apiUrl(grid, '/days/' + el.dataset.date), body, function () {
        el.value = prevShift;
        styleSelect(el);
      });
    } else if (el.classList.contains('ot-input')) {
      var field = el.dataset.field;
      var prevOt = el.dataset.prev || '';
      var v = parseDecimal(el.value);
      var problem = validateField(field, v);
      if (problem) {
        el.closest('td').classList.add('error-cell');
        showStatus('err', problem);
        el.value = prevOt;
        return;
      }
      var payload = {};
      payload[field] = v;
      save(grid, el, 'PATCH', apiUrl(grid, '/days/' + el.dataset.date), payload, function () { el.value = prevOt; });
    } else if (el.classList.contains('paid-out-input')) {
      var prevPaid = el.dataset.prev || '';
      var p = parseDecimal(el.value);
      if (isNaN(p) || p < 0) {
        showStatus('err', 'Ausgezahlte Stunden: bitte eine Zahl ≥ 0 angeben.');
        el.value = prevPaid;
        return;
      }
      save(grid, el, 'PUT', apiUrl(grid, '/paid-out'), { hours: p }, function () { el.value = prevPaid; });
    }
  }

  document.querySelectorAll('[data-grid]').forEach(function (grid) {
    grid.querySelectorAll('.shift-select').forEach(function (s) { s.dataset.prev = s.value; });
    grid.querySelectorAll('.ot-input, .paid-out-input').forEach(function (i) { i.dataset.prev = i.value; });
    grid.addEventListener('change', onChange);
    var form = grid.querySelector('form.grid-form');
    // Mit JS wird sofort gespeichert; Enter im Zahlenfeld soll nicht den ganzen Monat abschicken.
    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      });
    }
  });

  // Monats-Picker: ‹ › wechseln das Jahr im aufgeklappten Feld, ein Monat springt direkt dorthin
  document.querySelectorAll('.js-month-picker').forEach(function (picker) {
    var base = picker.dataset.base;
    var shownYear = Number(picker.dataset.year);
    var currentYear = Number(picker.dataset.year);
    var currentMonth = picker.dataset.month;
    var todayKey = picker.dataset.today;
    var yearLabel = picker.querySelector('.js-mp-year');
    function render() {
      yearLabel.textContent = shownYear;
      picker.querySelectorAll('.mp-month').forEach(function (a) {
        a.href = base + shownYear + '/' + a.dataset.m;
        a.classList.toggle('current', shownYear === currentYear && a.dataset.m === currentMonth);
        a.classList.toggle('today', shownYear + '-' + a.dataset.m === todayKey);
      });
    }
    function step(delta) {
      return function (e) {
        e.preventDefault();
        shownYear += delta;
        render();
      };
    }
    picker.querySelector('.js-mp-prev').addEventListener('click', step(-1));
    picker.querySelector('.js-mp-next').addEventListener('click', step(1));
    picker.addEventListener('toggle', function () {
      if (!picker.open) { shownYear = currentYear; render(); }
    });
    // Schließen bei Klick außerhalb oder Escape
    document.addEventListener('click', function (e) { if (picker.open && !picker.contains(e.target)) picker.open = false; });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && picker.open) picker.open = false; });
  });

  // Mitarbeiterauswahl wechselt sofort
  document.querySelectorAll('.js-autosubmit select').forEach(function (s) {
    s.addEventListener('change', function () { s.form.submit(); });
  });
  document.querySelectorAll('.js-print').forEach(function (b) {
    b.addEventListener('click', function () { window.print(); });
  });
})();
