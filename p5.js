/*
  P5 My appointments
  FR-09: cancel an upcoming appointment (with confirmation, slot released)
  FR-10: reschedule an upcoming appointment to another open slot of the same doctor.
         Order: recheck new slot -> reserve new slot -> update appointment -> release old slot LAST.

  Rules (DG-05):
    Upcoming (Confirmed/Pending, date in the future): Cancel + Reschedule
    Cancelled / Completed: no buttons

  Sample data lives in localStorage under "clinicP5State.v1" (in-memory fallback if blocked).
  Appointment shape: { id, doctorId, date: "YYYY-MM-DD", time: "HH:MM", status, slotKey }
  slotKey = doctorId|date|time. A slot is "booked" when its key is in state.booked.
*/
(function () {
  'use strict';

  var STORE_KEY = 'clinicP5State.v1';
  var DAYS_AHEAD = 7;
  var SLOT_TIMES = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '12:00', '12:30', '13:00', '13:30'];

  var DOCTORS = {
    d1: { name: 'Dr. Sara Hassan', specialty: 'Cardiology', clinic: 'Main Clinic, Floor 2' },
    d2: { name: 'Dr. Omar Nabil', specialty: 'Dermatology', clinic: 'Main Clinic, Floor 1' },
    d3: { name: 'Dr. Mona Adel', specialty: 'Pediatrics', clinic: 'Children Wing, Floor 1' },
    d4: { name: 'Dr. Karim Fathy', specialty: 'Orthopedics', clinic: 'Main Clinic, Floor 3' }
  };

  /* ---------- Date helpers (all local time) ---------- */

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function toISO(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function addDays(n) {
    var d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() + n);
    return toISO(d);
  }
  function parseDate(iso, time) {
    var p = iso.split('-');
    var t = (time || '00:00').split(':');
    return new Date(+p[0], +p[1] - 1, +p[2], +t[0], +t[1]);
  }
  function fmtDate(iso) {
    return parseDate(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
  }
  function fmtTime(t) {
    var p = t.split(':');
    var h = +p[0];
    return ((h % 12) || 12) + ':' + p[1] + ' ' + (h < 12 ? 'AM' : 'PM');
  }
  function slotKey(doctorId, date, time) { return doctorId + '|' + date + '|' + time; }

  /* ---------- Sample data and storage ---------- */

  function othersBooked(doctorId, date, time) {
    var h = 0, s = doctorId + date + time;
    for (var i = 0; i < s.length; i++) { h = (h * 31 + s.charCodeAt(i)) >>> 0; }
    return h % 4 === 0;
  }

  function freshState() {
    var appointments = [
      { id: 'APT-1001', doctorId: 'd1', date: addDays(2), time: '10:00', status: 'Confirmed' },
      { id: 'APT-1002', doctorId: 'd2', date: addDays(5), time: '11:30', status: 'Confirmed' },
      { id: 'APT-1003', doctorId: 'd3', date: addDays(-3), time: '09:30', status: 'Completed' },
      { id: 'APT-1004', doctorId: 'd4', date: addDays(1), time: '12:00', status: 'Cancelled' }
    ];
    var booked = new Set();

    // Slots taken by other patients
    Object.keys(DOCTORS).forEach(function (id) {
      for (var d = 1; d <= DAYS_AHEAD; d++) {
        var date = addDays(d);
        SLOT_TIMES.forEach(function (t) {
          if (othersBooked(id, date, t)) booked.add(slotKey(id, date, t));
        });
      }
    });

    // This patient's own appointments
    appointments.forEach(function (a) {
      a.slotKey = slotKey(a.doctorId, a.date, a.time);
      if (a.status === 'Confirmed' || a.status === 'Pending') booked.add(a.slotKey);
      else booked.delete(a.slotKey); // cancelled slot was released
    });

    return { seededOn: addDays(0), appointments: appointments, booked: booked };
  }

  function loadState() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        var s = JSON.parse(raw);
        if (s && s.seededOn === addDays(0) && Array.isArray(s.appointments) && Array.isArray(s.booked)) {
          return { seededOn: s.seededOn, appointments: s.appointments, booked: new Set(s.booked) };
        }
      }
    } catch (e) { /* storage blocked: fall through to fresh data */ }
    return freshState();
  }

  function saveState() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        seededOn: state.seededOn,
        appointments: state.appointments,
        booked: Array.from(state.booked)
      }));
    } catch (e) { /* ignore */ }
  }

  var state = loadState();

  /* ---------- Appointment rules ---------- */

  function startOf(a) { return parseDate(a.date, a.time); }

  function isActionable(a) {
    return (a.status === 'Confirmed' || a.status === 'Pending') && startOf(a) > new Date();
  }

  function effectiveStatus(a) {
    if ((a.status === 'Confirmed' || a.status === 'Pending') && startOf(a) <= new Date()) return 'Completed';
    return a.status;
  }

  function getAppt(id) {
    return state.appointments.filter(function (a) { return a.id === id; })[0];
  }

  /* ---------- Elements ---------- */

  function $(id) { return document.getElementById(id); }
  var upcomingList = $('upcomingList'), upcomingEmpty = $('upcomingEmpty');
  var pastList = $('pastList'), pastEmpty = $('pastEmpty');
  var notice = $('notice');

  var cancelDialog = $('cancelDialog'), cancelSummary = $('cancelSummary');
  var keepBtn = $('keepBtn'), confirmCancelBtn = $('confirmCancelBtn');

  var rsDialog = $('rescheduleDialog'), rsSummary = $('rsSummary'), rsDate = $('rsDate');
  var rsSlots = $('rsSlots'), rsNoSlots = $('rsNoSlots'), rsChoice = $('rsChoice');
  var rsError = $('rsError'), rsConfirm = $('rsConfirmBtn'), rsKeep = $('rsKeepBtn');
  var demoConflict = $('demoConflict');

  var cancelId = null;
  var rs = null; // { id, date, time }

  /* ---------- Rendering the list ---------- */

  function rowHTML(a) {
    var doc = DOCTORS[a.doctorId];
    var st = effectiveStatus(a);
    var d = parseDate(a.date);
    var wd = d.toLocaleDateString('en-US', { weekday: 'short' });
    var mon = d.toLocaleDateString('en-US', { month: 'short' });
    var canAct = isActionable(a);

    var buttons = canAct
      ? '<button type="button" class="btn btn-outline" data-act="reschedule" aria-label="Reschedule appointment with ' + doc.name + '">Reschedule</button>' +
        '<button type="button" class="btn btn-danger-outline" data-act="cancel" aria-label="Cancel appointment with ' + doc.name + '">Cancel</button>'
      : '';

    return '<li class="appt' + (st === 'Cancelled' ? ' is-cancelled' : '') + (canAct ? '' : ' is-inactive') + '" data-id="' + a.id + '">' +
      '<div class="when" aria-hidden="true"><span class="wd">' + wd + '</span><span class="num">' + d.getDate() + '</span><span class="mon">' + mon + '</span></div>' +
      '<div class="info"><h3>' + doc.name + '</h3><p>' + doc.specialty + '</p><p>' + doc.clinic + '</p>' +
      '<p class="time">' + fmtDate(a.date) + ' at ' + fmtTime(a.time) + '</p></div>' +
      '<span class="badge st-' + st.toLowerCase() + '">' + st + '</span>' +
      '<div class="actions">' + buttons + '</div></li>';
  }

  function render() {
    var upcoming = state.appointments.filter(isActionable).sort(function (a, b) { return startOf(a) - startOf(b); });
    var rest = state.appointments.filter(function (a) { return !isActionable(a); })
      .sort(function (a, b) { return startOf(b) - startOf(a); });

    upcomingList.innerHTML = upcoming.map(rowHTML).join('');
    pastList.innerHTML = rest.map(rowHTML).join('');
    upcomingEmpty.hidden = upcoming.length > 0;
    pastEmpty.hidden = rest.length > 0;
    upcomingList.hidden = upcoming.length === 0;
    pastList.hidden = rest.length === 0;
  }

  /* ---------- Notices ---------- */

  function showNotice(type, message) {
    notice.innerHTML =
      '<div class="notice notice-' + type + '" tabindex="-1">' +
      '<p>' + message + '</p>' +
      '<button type="button" class="notice-close" data-act="dismiss">Dismiss</button></div>';
    var box = notice.firstChild;
    box.scrollIntoView({ block: 'nearest' });
    box.focus({ preventScroll: true });
  }

  /* ---------- Cancel (FR-09) ---------- */

  function openCancel(id) {
    var a = getAppt(id);
    if (!a || !isActionable(a)) {
      render();
      showNotice('error', 'This appointment can no longer be cancelled.');
      return;
    }
    cancelId = id;
    cancelSummary.textContent = DOCTORS[a.doctorId].name + ', ' + fmtDate(a.date) + ' at ' + fmtTime(a.time);
    cancelDialog.showModal();
  }

  function confirmCancel() {
    var a = getAppt(cancelId);
    cancelDialog.close();
    if (!a || !isActionable(a)) {
      render();
      showNotice('error', 'This appointment can no longer be cancelled.');
      return;
    }
    a.status = 'Cancelled';        // keep the record, mark it cancelled
    state.booked.delete(a.slotKey); // release the slot
    saveState();
    render();
    showNotice('success', 'Your appointment with ' + DOCTORS[a.doctorId].name + ' on ' +
      fmtDate(a.date) + ' at ' + fmtTime(a.time) + ' has been cancelled.');
    cancelId = null;
  }

  /* ---------- Reschedule (FR-10) ---------- */

  function openReschedule(id) {
    var a = getAppt(id);
    if (!a || !isActionable(a)) {
      render();
      showNotice('error', 'This appointment can no longer be rescheduled.');
      return;
    }
    var doc = DOCTORS[a.doctorId];
    rs = { id: id, date: null, time: null };

    rsSummary.textContent = doc.name + ', ' + doc.specialty + '. Current time: ' + fmtDate(a.date) + ' at ' + fmtTime(a.time) + '.';

    var dates = [];
    for (var i = 1; i <= DAYS_AHEAD; i++) dates.push(addDays(i));
    rsDate.innerHTML = dates.map(function (d) { return '<option value="' + d + '">' + fmtDate(d) + '</option>'; }).join('');
    rs.date = dates.indexOf(a.date) !== -1 ? a.date : dates[0];
    rsDate.value = rs.date;

    demoConflict.checked = false;
    hideRsError();
    renderSlots();
    rsDialog.showModal();
  }

  function renderSlots() {
    var a = getAppt(rs.id);
    var anyOpen = false;

    rsSlots.innerHTML = SLOT_TIMES.map(function (t) {
      var key = slotKey(a.doctorId, rs.date, t);
      var isCurrent = key === a.slotKey;
      var isTaken = state.booked.has(key);
      var cls = 'slot' + (isCurrent ? ' is-current' : (isTaken ? ' is-booked' : ''));
      var label = isCurrent ? 'Current' : (isTaken ? 'Booked' : 'Open');
      var disabled = isCurrent || isTaken;
      if (!disabled) anyOpen = true;
      return '<button type="button" class="' + cls + '" data-time="' + t + '" aria-pressed="' + (rs.time === t) + '"' +
        (disabled ? ' disabled' : '') + '><span class="t">' + fmtTime(t) + '</span><small>' + label + '</small></button>';
    }).join('');

    rsNoSlots.hidden = anyOpen;
    updateChoice();
  }

  function updateChoice() {
    if (rs.time) {
      rsChoice.textContent = 'New time: ' + fmtDate(rs.date) + ' at ' + fmtTime(rs.time);
      rsConfirm.disabled = false;
    } else {
      rsChoice.textContent = 'Select a time to continue.';
      rsConfirm.disabled = true;
    }
  }

  function showRsError(msg) { rsError.textContent = msg; rsError.hidden = false; }
  function hideRsError() { rsError.hidden = true; rsError.textContent = ''; }

  function selectSlot(btn) {
    rs.time = btn.getAttribute('data-time');
    hideRsError();
    Array.prototype.forEach.call(rsSlots.querySelectorAll('.slot'), function (b) {
      b.setAttribute('aria-pressed', String(b === btn));
    });
    updateChoice();
  }

  function confirmReschedule() {
    var a = getAppt(rs.id);
    if (!a || !isActionable(a)) {
      rsDialog.close();
      render();
      showNotice('error', 'This appointment can no longer be rescheduled.');
      return;
    }
    if (!rs.time) return;

    var newKey = slotKey(a.doctorId, rs.date, rs.time);

    // Same time as the current appointment: nothing changes, nothing is released
    if (newKey === a.slotKey) {
      showRsError('This is already your current appointment time. Choose a different time.');
      return;
    }

    // Demo only: another patient grabs the slot before we confirm
    if (demoConflict.checked) {
      state.booked.add(newKey);
      demoConflict.checked = false;
    }

    // 1. Recheck the new slot. On conflict the old appointment stays untouched.
    if (state.booked.has(newKey)) {
      rs.time = null;
      saveState();
      renderSlots();
      showRsError('This time was just booked by another patient. Your current appointment has not changed. Choose another time.');
      var firstOpen = rsSlots.querySelector('.slot:not(:disabled)');
      if (firstOpen) firstOpen.focus();
      return;
    }

    // 2. Reserve the new slot
    state.booked.add(newKey);

    // 3. Update the same appointment record
    var oldKey = a.slotKey;
    a.date = rs.date;
    a.time = rs.time;
    a.slotKey = newKey;
    a.status = 'Confirmed';

    // 4. Release the old slot LAST
    state.booked.delete(oldKey);

    saveState();
    rsDialog.close();
    render();
    showNotice('success', 'Your appointment has been rescheduled to ' + fmtDate(a.date) + ' at ' +
      fmtTime(a.time) + ' with ' + DOCTORS[a.doctorId].name + '. Your previous time is now open for other patients.');
  }

  /* ---------- Events ---------- */

  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-act]');
    if (!btn) return;
    var act = btn.getAttribute('data-act');
    var row = btn.closest('.appt');

    if (act === 'cancel' && row) openCancel(row.getAttribute('data-id'));
    else if (act === 'reschedule' && row) openReschedule(row.getAttribute('data-id'));
    else if (act === 'dismiss') notice.innerHTML = '';
  });

  keepBtn.addEventListener('click', function () { cancelDialog.close(); });
  confirmCancelBtn.addEventListener('click', confirmCancel);
  cancelDialog.addEventListener('close', function () { cancelId = null; });

  rsKeep.addEventListener('click', function () { rsDialog.close(); });
  rsConfirm.addEventListener('click', confirmReschedule);
  rsDialog.addEventListener('close', function () { rs = null; demoConflict.checked = false; });

  rsDate.addEventListener('change', function () {
    rs.date = rsDate.value;
    rs.time = null;
    hideRsError();
    renderSlots();
  });

  rsSlots.addEventListener('click', function (e) {
    var btn = e.target.closest('.slot');
    if (btn && !btn.disabled) selectSlot(btn);
  });

  // Click on the dark backdrop closes a dialog
  [cancelDialog, rsDialog].forEach(function (dlg) {
    dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close(); });
  });

  $('resetBtn').addEventListener('click', function () {
    state = freshState();
    saveState();
    notice.innerHTML = '';
    render();
  });

  render();
})();