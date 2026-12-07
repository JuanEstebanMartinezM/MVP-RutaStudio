/*
 * RutaEstudio · MVP (sitio 100 % estático, datos en localStorage)
 * Interfaz en español (es-CO). Lógica de planificación en planner.js
 */
(function () {
  'use strict';

  // ===== Configuración =====
  // URL del formulario de retroalimentación (Google Forms, Microsoft Forms, etc.).
  // Mientras sea "#", el botón muestra un aviso de que pronto se configurará.
  // v2: las URL se leen de config.js (editable desde GitHub sin tocar el código)
  var CFG = window.RUTA_CONFIG || {};
  var FEEDBACK_URL = CFG.FEEDBACK_URL || 'https://forms.gle/pcZnAhBVJJZ9Fant6';
  var WAITLIST_URL = CFG.WAITLIST_URL || FEEDBACK_URL;
  var PREMIUM_PRICE = CFG.PREMIUM_PRICE || 'COP 9.900 al mes';
  var APP_VERSION = '2.0.0';
  var NEW_SUBJECT = '__nueva__';
  var STORAGE_KEY = 'rutaestudio:v1';
  var LOCALE = 'es-CO';

  var P = window.RutaPlanner;
  var HOUR = 3600000, DAY = 24 * HOUR;
  var TYPES = ['Foro', 'Quiz', 'Lectura', 'Trabajo escrito', 'Parcial', 'Otro'];
  var COLORS = ['#2BB3A3', '#3D7DD8', '#7B61D9', '#E07A3F', '#D6497A', '#2E9E5B', '#B8860B', '#1F3A5F'];
  var DOW_ORDER = [1, 2, 3, 4, 5, 6, 0];
  var DOW_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  var RISK_LABEL = { verde: 'A tiempo', amarillo: 'Atención', rojo: 'En riesgo', completada: 'Completada' };
  var BAND_LABEL = { manana: 'Mañana', tarde: 'Tarde', noche: 'Noche' };

  // ===== Estado =====
  var state = load();
  var ui = { view: null, weekOffset: 0, entregasTab: 'entregas', filtroEstado: 'pendientes', filtroMateria: '', horarioSemana: 0, showPast: false, firstRender: true, highlight: null };
  var planCache = null;
  var undoSnapshot = null;
  var deferredInstall = null;

  function defaultSchedule() {
    var days = {};
    for (var i = 0; i < 7; i++) {
      days[i] = {
        work: i >= 1 && i <= 5 ? [{ start: '08:00', end: '17:00' }] : (i === 6 ? [{ start: '08:00', end: '12:00' }] : []),
        maxStudy: i === 0 ? 4 : (i === 6 ? 3 : 2)
      };
    }
    return { days: days, overrides: {}, preferred: 'noche', earliest: '06:00', latest: '23:00', safetyHours: 3, bufferMin: 30 };
  }

  function emptyState() {
    return {
      version: 1, profile: null, subjects: [], tasks: [], schedule: defaultSchedule(),
      sessions: [], metrics: { registrations: [] }, notified: {}, demo: false
    };
  }

  function load() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return emptyState();
      var s = JSON.parse(raw);
      var base = emptyState();
      for (var k in base) if (s[k] === undefined) s[k] = base[k];
      if (!s.schedule.overrides) s.schedule.overrides = {};
      if (!s.metrics.registrations) s.metrics.registrations = [];
      return s;
    } catch (e) {
      return emptyState();
    }
  }

  function save() {
    planCache = null;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
    catch (e) { toast('No se pudo guardar en este navegador (almacenamiento lleno o bloqueado).'); }
  }

  function snapshot() { undoSnapshot = JSON.stringify(state); }
  function undo() {
    if (!undoSnapshot) return;
    state = JSON.parse(undoSnapshot); undoSnapshot = null; save(); render(); toast('Acción deshecha.');
  }

  // ===== Utilidades =====
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function esc(s) {
    return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function $all(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function num(v, def) { var n = parseFloat(String(v).replace(',', '.')); return isNaN(n) ? def : n; }

  var F = {
    diaLargo: new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }),
    diaCorto: new Intl.DateTimeFormat(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' }),
    fecha: new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short' }),
    fechaAnio: new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'long', year: 'numeric' }),
    hora: new Intl.DateTimeFormat(LOCALE, { hour: 'numeric', minute: '2-digit', hour12: true }),
    diaSemana: new Intl.DateTimeFormat(LOCALE, { weekday: 'long' })
  };
  function fHora(t) { return F.hora.format(new Date(t)).replace(/[\u00a0\u202f]/g, ' '); }
  function fCierre(t) { return F.diaCorto.format(new Date(t)) + ', ' + fHora(t); }
  function fRango(a, b) {
    var ha = fHora(a), hb = fHora(b);
    var pa = ha.slice(-5), pb = hb.slice(-5);
    if (pa === pb) return ha.slice(0, -5).trim() + ' – ' + hb;
    return ha + ' – ' + hb;
  }
  function fHoras(min) { return P.formatHours(Math.max(0, Math.round(min))); }
  function fNumHoras(h) { return String(Math.round(h * 10) / 10).replace('.', ',') + ' h'; }
  function relativo(t) {
    var diff = t - Date.now();
    var abs = Math.abs(diff);
    var txt;
    if (abs < HOUR) txt = Math.max(1, Math.round(abs / 60000)) + ' min';
    else if (abs < 36 * HOUR) txt = Math.round(abs / HOUR) + ' h';
    else { var d = Math.round(abs / DAY); txt = d + (d === 1 ? ' día' : ' días'); }
    return diff >= 0 ? 'Cierra en ' + txt : 'Venció hace ' + txt;
  }
  function toDateInput(d) { d = new Date(d); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function toTimeInput(d) { d = new Date(d); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function fromInputs(date, time) {
    var p = date.split('-').map(Number), t = (time || '23:55').split(':').map(Number);
    return new Date(p[0], p[1] - 1, p[2], t[0], t[1]);
  }
  function subj(id) { return state.subjects.find(function (s) { return s.id === id; }) || { name: 'Sin materia', color: '#8A97A8' }; }
  function task(id) { return state.tasks.find(function (t) { return t.id === id; }); }
  function semClass(r) { return 'sem sem-' + r; }

  // ===== Plan =====
  function usedByDay() {
    var m = {};
    state.sessions.forEach(function (s) { var k = P.dateKey(s.start); m[k] = (m[k] || 0) + s.minutes; });
    return m;
  }
  function getPlan() {
    if (!planCache) {
      planCache = P.plan({ now: Date.now(), tasks: state.tasks, schedule: state.schedule, usedByDay: usedByDay() });
    }
    return planCache;
  }

  function weekStats(weekStart) {
    var plan = getPlan();
    var start = weekStart.getTime(), end = P.addDays(weekStart, 7).getTime();
    var available = 0;
    for (var i = 0; i < 7; i++) available += P.dayAvailability(state.schedule, P.addDays(weekStart, i)).availableMin;
    var planned = 0;
    plan.blocks.forEach(function (b) { if (b.start >= start && b.start < end) planned += b.minutes; });
    var done = 0;
    state.sessions.forEach(function (s) { if (s.start >= start && s.start < end) done += s.minutes; });
    return { availableMin: available, plannedMin: planned + done, doneMin: done };
  }

  function progressStats() {
    var now = Date.now();
    var closed = state.tasks.filter(function (t) { return t.done || new Date(t.due).getTime() < now; });
    var onTime = closed.filter(function (t) { return t.done && t.completedAt && new Date(t.completedAt).getTime() <= new Date(t.due).getTime(); });
    var done = state.tasks.filter(function (t) { return t.done; }).length;
    var counts = { verde: 0, amarillo: 0, rojo: 0 };
    var plan = getPlan();
    state.tasks.forEach(function (t) { var r = plan.tasks[t.id]; if (r && counts[r.risk] !== undefined) counts[r.risk]++; });
    var regs = state.metrics.registrations;
    var avgReg = regs.length ? regs.reduce(function (a, r) { return a + r.ms / (r.count || 1); }, 0) / regs.length : null;
    return {
      closed: closed.length, onTime: onTime.length,
      pct: closed.length ? Math.round(onTime.length / closed.length * 100) : null,
      done: done, total: state.tasks.length, counts: counts, avgRegMs: avgReg, regs: regs.length
    };
  }

  // ===== Datos de demostración (Andrés) =====
  function demoState() {
    var today = P.startOfDay(new Date());
    function at(offset, hhmm) {
      var t = (hhmm || '23:55').split(':').map(Number);
      var d = P.addDays(today, offset); d.setHours(t[0], t[1], 0, 0); return d.toISOString();
    }
    var s = emptyState();
    s.demo = true;
    s.profile = { name: 'Andrés', email: '', program: 'Tecnología en Desarrollo de Software (virtual)', createdAt: new Date().toISOString(), privacyAccepted: true };
    s.subjects = [
      { id: 'm-emp', name: 'Emprendimiento', color: '#2BB3A3' },
      { id: 'm-est', name: 'Estadística I', color: '#7B61D9' },
      { id: 'm-poo', name: 'Programación orientada a objetos', color: '#E07A3F' },
      { id: 'm-com', name: 'Comunicación oral y escrita', color: '#3D7DD8' }
    ];
    function T(id, sid, title, type, off, est, spent, done, completedOff) {
      return {
        id: id, subjectId: sid, title: title, type: type, due: at(off), estHours: est, spentHours: spent || 0,
        done: !!done, completedAt: done ? at(completedOff, '20:30') : null, createdAt: at(-10, '12:00')
      };
    }
    s.tasks = [
      T('t1', 'm-emp', 'Foro: idea de negocio (semana 3)', 'Foro', -1, 1.5, 1.5, true, -1),
      T('t2', 'm-est', 'Quiz semana 3: medidas de tendencia', 'Quiz', -2, 2, 2, true, -2),
      T('t3', 'm-com', 'Lectura fundamental 4', 'Lectura', -3, 2, 2, true, -2),
      T('t4', 'm-poo', 'Foro semana 4: herencia y polimorfismo', 'Foro', -1, 1.5, 0.5, false),
      T('t5', 'm-est', 'Quiz semana 5: probabilidad', 'Quiz', 1, 2, 0.5, false),
      T('t6', 'm-emp', 'Entrega previa escenario 5: validación del problema', 'Trabajo escrito', 2, 5, 1, false),
      T('t7', 'm-poo', 'Parcial semana 5', 'Parcial', 3, 4, 0, false),
      T('t8', 'm-poo', 'Taller escenario 5: diagrama de clases', 'Trabajo escrito', 3, 6, 0, false),
      T('t9', 'm-com', 'Lectura fundamental 6', 'Lectura', 5, 2, 0, false),
      T('t10', 'm-emp', 'Foro semana 6: propuesta de valor', 'Foro', 6, 1.5, 0, false),
      T('t11', 'm-est', 'Quiz semana 6: distribuciones', 'Quiz', 9, 2, 0, false),
      T('t12', 'm-emp', 'Entrega final escenario 7: MVP y pitch', 'Trabajo escrito', 13, 8, 0, false)
    ];
    // Horario rotativo de call center: 48 h/semana
    var days = {};
    for (var i = 0; i < 7; i++) {
      var work = [];
      if (i >= 1 && i <= 3) work = [{ start: '06:00', end: '14:00' }];
      if (i >= 4 && i <= 6) work = [{ start: '14:00', end: '22:00' }];
      days[i] = { work: work, maxStudy: i === 0 ? 5 : (i === 6 ? 3 : 2.5) };
    }
    s.schedule = { days: days, overrides: {}, preferred: 'noche', earliest: '06:00', latest: '23:30', safetyHours: 3, bufferMin: 30 };
    // La próxima semana el turno rota (semana concreta editada)
    var nextMonday = P.addDays(P.startOfWeek(today), 7);
    for (var j = 0; j < 6; j++) {
      var d = P.addDays(nextMonday, j);
      var dow = d.getDay();
      s.schedule.overrides[P.dateKey(d)] = { work: dow <= 3 ? [{ start: '14:00', end: '22:00' }] : [{ start: '06:00', end: '14:00' }] };
    }
    // Sesiones de estudio ya realizadas
    function S(taskId, off, start, mins) {
      var st = new Date(at(off, start)).getTime();
      return { id: uid(), taskId: taskId, start: st, end: st + mins * 60000, minutes: mins };
    }
    s.sessions = [S('t1', -1, '19:00', 90), S('t6', -1, '06:30', 60), S('t5', -2, '20:00', 30)];
    return s;
  }

  // ===== Enrutador =====
  var VIEWS = ['bienvenida', 'inicio', 'plan', 'entregas', 'horario', 'perfil'];
  function currentRoute() {
    var h = (location.hash || '').replace(/^#\/?/, '');
    var v = h.split('?')[0];
    if (!state.profile) return 'bienvenida';
    return VIEWS.indexOf(v) >= 0 ? v : 'inicio';
  }
  function go(view) { if (location.hash === '#/' + view) render(); else location.hash = '#/' + view; }

  function render() {
    var view = currentRoute();
    var changed = ui.view !== view;
    ui.view = view;
    if (view !== 'plan') ui.highlight = null;
    document.body.classList.toggle('sin-nav', view === 'bienvenida');
    VIEWS.forEach(function (v) { $('#view-' + v).hidden = v !== view; });
    $all('#nav a').forEach(function (a) {
      if (a.getAttribute('data-view') === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    var titles = { bienvenida: 'Bienvenida', inicio: 'Inicio', plan: 'Plan semanal', entregas: 'Entregas', horario: 'Mi horario', perfil: 'Perfil' };
    document.title = titles[view] + ' · RutaEstudio';
    RENDER[view]($('#view-' + view));
    if (changed && !ui.firstRender) {
      var h1 = $('#view-' + view + ' h1');
      if (h1) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: true }); }
      window.scrollTo(0, 0);
    }
    ui.firstRender = false;
  }

  var RENDER = {};

  // ===== Vista: Bienvenida =====
  RENDER.bienvenida = function (el) {
    var p = state.profile || {};
    el.innerHTML =
      '<div class="bienvenida-grid">' +
      '<div class="hero">' +
      '<h1>Tus entregas, convertidas en un plan que sí cabe en tu semana</h1>' +
      '<p>RutaEstudio convierte tus entregas en un plan semanal ajustado a tu horario laboral, con recordatorios antes de que sea tarde y semáforo de riesgo por materia.</p>' +
      '<ul>' +
      '<li>Registra tus entregas en pocos clics (o una semana completa con «Semana tipo»).</li>' +
      '<li>Indica tus turnos de trabajo (incluso rotativos o nocturnos).</li>' +
      '<li>Recibe bloques de estudio concretos y alertas si algo no alcanza.</li>' +
      '</ul>' +
      '<div class="hero-demo" aria-label="Ejemplo de plan">' +
      '<p class="hero-demo-t">Así se ve tu semana</p>' +
      '<div class="hero-row"><span class="hero-h">Lun · 7:00 – 8:30 p. m.</span><span>Lectura fundamental 6</span><span class="sem sem-verde">A tiempo</span></div>' +
      '<div class="hero-row"><span class="hero-h">Mié · 6:30 – 8:00 p. m.</span><span>Foro semana 6</span><span class="sem sem-amarillo">Atención</span></div>' +
      '<div class="hero-row"><span class="hero-h">Dom · 9:00 – 11:00 a. m.</span><span>Taller escenario 5</span><span class="sem sem-rojo">En riesgo</span></div>' +
      '</div></div>' +
      '<div class="card">' +
      '<h2>Crea tu perfil</h2>' +
      '<form id="form-perfil-nuevo" novalidate>' +
      '<div class="field"><label for="pn-nombre">Nombre</label><input id="pn-nombre" name="name" required maxlength="60" autocomplete="given-name" value="' + esc(p.name) + '"></div>' +
      '<div class="field"><label for="pn-correo">Correo (opcional)</label><input id="pn-correo" name="email" type="email" maxlength="120" autocomplete="email" value="' + esc(p.email) + '">' +
      '<p class="hint">Solo se guarda en tu dispositivo. Lo usaremos para avisos del plan Premium cuando esté disponible.</p></div>' +
      '<div class="field"><label for="pn-programa">Programa académico (opcional)</label><input id="pn-programa" name="program" maxlength="120" list="dl-programas" value="' + esc(p.program) + '">' +
      '<datalist id="dl-programas"><option value="Administración de Empresas (virtual)"><option value="Ingeniería de Software (virtual)"><option value="Ingeniería Industrial (virtual)"><option value="Contaduría Pública (virtual)"><option value="Psicología (virtual)"><option value="Tecnología en Desarrollo de Software (virtual)"></datalist></div>' +
      '<div class="privacidad" id="aviso-privacidad"><strong>Tu privacidad primero.</strong> Tus datos (perfil, materias, entregas y horario) se guardan <strong>solo en este navegador</strong>; no se envían a ningún servidor. ' +
      'Tratamos tu información conforme a la Ley 1581 de 2012 (protección de datos personales, Colombia): puedes consultarla, exportarla o borrarla en cualquier momento desde Perfil.</div>' +
      '<div class="field check"><input type="checkbox" id="pn-acepto" name="accept" required><label for="pn-acepto">Entiendo el aviso de privacidad y autorizo el tratamiento de mis datos en este dispositivo.</label></div>' +
      '<p class="form-error" id="pn-error" role="alert"></p>' +
      '<div class="botones-col">' +
      '<button type="submit" class="btn btn-primary btn-block">Crear mi perfil</button>' +
      '<button type="button" class="btn btn-accent btn-block" data-action="cargar-demo">Cargar datos de demostración</button>' +
      '<button type="button" class="btn btn-danger-ghost btn-block" data-action="borrar-todo">Borrar todos mis datos</button>' +
      '</div></form></div></div>';
    $('#form-perfil-nuevo').addEventListener('submit', function (e) {
      e.preventDefault();
      var f = e.target;
      var name = f.name.value.trim();
      var err = $('#pn-error');
      if (!name) { err.textContent = 'Escribe tu nombre para continuar.'; f.name.focus(); return; }
      if (f.email.value && !f.email.checkValidity()) { err.textContent = 'Revisa el formato del correo.'; f.email.focus(); return; }
      if (!f.accept.checked) { err.textContent = 'Debes aceptar el aviso de privacidad para continuar.'; f.accept.focus(); return; }
      state.profile = { name: name, email: f.email.value.trim(), program: f.program.value.trim(), createdAt: new Date().toISOString(), privacyAccepted: true };
      save();
      toast('¡Listo, ' + name + '! Ahora registra tus materias y configura tu horario.');
      go('inicio');
    });
  };

  // ===== Vista: Inicio =====
  function shortfallHtml(plan, compact) {
    if (!plan.shortfalls.length) return '';
    var total = plan.shortfalls.reduce(function (a, sf) { return a + sf.missingMin; }, 0);
    var items = plan.shortfalls.map(function (sf) {
      var t = task(sf.taskId), s = subj(t.subjectId);
      return '<li><strong>Faltan ' + esc(fHoras(sf.missingMin)) + '</strong> para cumplir «' + esc(t.title) + '» · ' + esc(s.name) + ' · cierre ' + esc(fCierre(sf.due)) +
        ' · <button class="link-btn" data-action="editar-entrega" data-id="' + esc(t.id) + '">Editar</button></li>';
    }).join('');
    var sugs = [];
    plan.shortfalls.forEach(function (sf) { sf.suggestions.forEach(function (x) { if (sugs.indexOf(x) < 0) sugs.push(x); }); });
    return '<section class="alerta alerta-roja" aria-labelledby="h-faltantes"><h2 id="h-faltantes">No alcanzas con todo: faltan ' + esc(fHoras(total)) +
      (plan.shortfalls.length === 1 ? ' en 1 entrega' : ' en ' + plan.shortfalls.length + ' entregas') + '</h2>' +
      '<ul class="small">' + items + '</ul>' +
      (compact
        ? '<div class="fila"><a class="btn btn-ghost btn-sm" href="#/plan">Ver sugerencias en el plan</a><a class="btn btn-ghost btn-sm" href="#/horario">Ajustar horario</a></div>'
        : '<details class="sugerencias"' + (window.matchMedia('(min-width: 960px)').matches ? ' open' : '') + '><summary>Ver sugerencias (' + Math.min(4, sugs.length) + ')</summary><ul class="small">' + sugs.slice(0, 4).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></details>' +
          '<div class="fila"><a class="btn btn-ghost btn-sm" href="#/horario">Ajustar horario</a></div>') +
      '</section>';
  }

  function overdueHtml() {
    var now = Date.now();
    var od = state.tasks.filter(function (t) { return !t.done && new Date(t.due).getTime() <= now; });
    if (!od.length) return '';
    return '<section class="alerta alerta-amarilla" aria-labelledby="h-vencidas"><h2 id="h-vencidas">' +
      (od.length === 1 ? 'Tienes 1 entrega vencida sin completar' : 'Tienes ' + od.length + ' entregas vencidas sin completar') + '</h2>' +
      '<ul class="small">' + od.map(function (t) {
        return '<li><strong>' + esc(t.title) + '</strong> (' + esc(subj(t.subjectId).name) + ') · ' + esc(relativo(new Date(t.due).getTime())) +
          ' · <button class="link-btn" data-action="toggle-completada" data-id="' + esc(t.id) + '">Marcar como entregada</button></li>';
      }).join('') + '</ul><p class="small">Si aún puedes entregarla, escribe a tu tutor y registra la nueva fecha editando la entrega.</p></section>';
  }

  function semaforoHtml(plan) {
    if (!state.subjects.length) {
      return '<p class="muted">Aún no tienes materias. <button class="link-btn" data-action="nueva-materia">Agrega tu primera materia</button>.</p>';
    }
    return '<div class="semaforo-grid">' + state.subjects.map(function (s) {
      var r = P.subjectRisk(s.id, state.tasks, plan);
      var pendientes = state.tasks.filter(function (t) { return t.subjectId === s.id && !t.done; })
        .sort(function (a, b) { return new Date(a.due) - new Date(b.due); });
      var next = pendientes.find(function (t) { return new Date(t.due).getTime() > Date.now(); });
      var risk = r.pending ? r.risk : 'verde';
      return '<div class="materia-risk" style="--c:' + esc(s.color) + '">' +
        '<div class="luz" aria-hidden="true"><span class="' + (risk === 'rojo' ? 'on-rojo' : '') + '"></span><span class="' + (risk === 'amarillo' ? 'on-amarillo' : '') + '"></span><span class="' + (risk === 'verde' ? 'on-verde' : '') + '"></span></div>' +
        '<div class="info"><div class="nombre">' + esc(s.name) + '</div>' +
        '<div class="detalle">' + (r.pending ? r.pending + (r.pending === 1 ? ' pendiente' : ' pendientes') : 'Sin pendientes') +
        (next ? ' · próxima: ' + esc(F.diaCorto.format(new Date(next.due))) : '') + '</div></div>' +
        '<span class="' + semClass(risk) + '">' + RISK_LABEL[risk] + '</span></div>';
    }).join('') + '</div>';
  }

  function proximosHtml(plan, limit) {
    var now = Date.now();
    var list = state.tasks.filter(function (t) { return !t.done && new Date(t.due).getTime() > now; })
      .sort(function (a, b) { return new Date(a.due) - new Date(b.due); });
    if (limit) list = list.slice(0, limit);
    if (!list.length) return '<p class="muted">No tienes cierres próximos. <button class="link-btn" data-action="nueva-entrega">Registra una entrega</button>.</p>';
    return '<ul class="lista">' + list.map(function (t) {
      var due = new Date(t.due).getTime();
      var left = due - now;
      var r = plan.tasks[t.id] || { risk: 'verde', reason: '' };
      var aviso = left <= DAY ? '<span class="tag tag-urgente">Aviso: cierra en menos de 1 día</span>'
        : left <= 3 * DAY ? '<span class="tag tag-aviso">Aviso: cierra en menos de 3 días</span>' : '';
      var s = subj(t.subjectId);
      return '<li class="item" style="--c:' + esc(s.color) + '"><span class="barra" aria-hidden="true"></span><div>' +
        '<p class="titulo">' + esc(t.title) + '</p>' +
        '<div class="meta"><span>' + esc(s.name) + '</span><span>' + esc(fCierre(due)) + '</span><span>' + esc(relativo(due)) + '</span></div>' +
        '<div class="fila"><span class="' + semClass(r.risk) + '" title="' + esc(r.reason) + '">' + RISK_LABEL[r.risk] + '</span>' + aviso +
        '<span class="small muted">' + esc(r.reason) + '</span></div>' +
        '<div class="acciones"><button class="btn btn-ghost btn-sm" data-action="ver-en-plan" data-id="' + esc(t.id) + '">Ver en el plan</button>' +
        '<a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="' + esc(gcalLink(t)) + '">Google Calendar</a>' +
        '<button class="btn btn-ghost btn-sm" data-action="editar-entrega" data-id="' + esc(t.id) + '">Editar</button></div>' +
        '</div></li>';
    }).join('') + '</ul>';
  }

  function progresoHtml() {
    var st = progressStats();
    var ws = weekStats(P.startOfWeek(new Date()));
    var pctHoras = ws.availableMin ? Math.min(100, Math.round(ws.plannedMin / ws.availableMin * 100)) : 0;
    return '<div class="kpis">' +
      '<div class="kpi"><strong>' + (st.pct === null ? '—' : st.pct + ' %') + '</strong><span>Entregas completadas a tiempo (' + st.onTime + ' de ' + st.closed + ' cerradas)</span></div>' +
      '<div class="kpi"><strong>' + st.done + '/' + st.total + '</strong><span>Entregas completadas en total</span></div>' +
      '<div class="kpi"><strong>' + esc(fHoras(ws.doneMin)) + '</strong><span>Estudiadas esta semana</span></div>' +
      '</div>' +
      '<div class="barra-horas"><div class="fila"><strong class="small">Horas planificadas vs. disponibles esta semana</strong>' +
      '<span class="small muted" style="margin-left:auto">' + esc(fHoras(ws.plannedMin)) + ' de ' + esc(fHoras(ws.availableMin)) + '</span></div>' +
      '<div class="progreso" role="progressbar" aria-label="Horas planificadas frente a disponibles" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pctHoras + '"><span style="width:' + pctHoras + '%"></span></div></div>' +
      '<h3 style="margin-top:1rem">Entregas por semáforo</h3>' +
      '<div class="conteo-sem"><div class="c-verde"><strong>' + st.counts.verde + '</strong>A tiempo</div>' +
      '<div class="c-amarillo"><strong>' + st.counts.amarillo + '</strong>Atención</div>' +
      '<div class="c-rojo"><strong>' + st.counts.rojo + '</strong>En riesgo</div></div>';
  }

  // v2: indicador del tiempo de registro, separado de los porcentajes (Tabla 22, T6)
  function fDur(ms) {
    if (ms < 60000) return Math.max(1, Math.round(ms / 1000)) + ' s';
    return (Math.round(ms / 6000) / 10).toString().replace('.', ',') + ' min';
  }
  function registroHtml() {
    var st = progressStats();
    var regs = state.metrics.registrations;
    if (st.avgRegMs === null) {
      return '<p class="small muted" style="margin:0">Aún no hay registros. Cuando agregues una entrega, aquí verás cuánto tardaste (meta: menos de 5 min por entrega).</p>';
    }
    var ok = st.avgRegMs < 5 * 60000;
    var last = regs[regs.length - 1];
    return '<div class="reloj-reg"><span class="reloj-ico" aria-hidden="true">⏱</span><div>' +
      '<p class="reloj-num"><strong>' + esc(fDur(st.avgRegMs)) + '</strong> <span>por entrega</span></p>' +
      '<p class="small muted" style="margin:0">Tiempo promedio para registrar una entrega · ' + st.regs + ' registro' + (st.regs === 1 ? '' : 's') +
      (last ? ' · último: ' + esc(fDur(last.ms / (last.count || 1))) : '') + '</p></div>' +
      '<span class="sem ' + (ok ? 'sem-verde' : 'sem-rojo') + '">' + (ok ? 'Cumple la meta (&lt; 5 min)' : 'Supera la meta de 5 min') + '</span></div>';
  }

  // v2: asistente de primera vez con pasos marcados
  function setupSteps() {
    return [
      { ok: state.subjects.length > 0, html: state.subjects.length ? 'Materias registradas (' + state.subjects.length + ')' : '<button class="link-btn" data-action="nueva-materia">Agrega tus materias</button> <span class="muted">(o créalas al registrar la entrega)</span>' },
      { ok: !!state.horarioOk, html: state.horarioOk ? 'Horario de trabajo configurado' : '<a href="#/horario">Revisa tu horario de trabajo</a> · <button class="link-btn" data-action="horario-ok">Mi horario ya está bien</button>' },
      { ok: state.tasks.length > 0, html: state.tasks.length ? 'Entregas registradas (' + state.tasks.length + ')' : '<button class="link-btn" data-action="nueva-entrega">Registra tu primera entrega</button> o usa «Semana tipo»' }
    ];
  }
  function asistenteHtml() {
    if (state.demo) return '';
    var steps = setupSteps();
    var done = steps.filter(function (x) { return x.ok; }).length;
    if (done === steps.length) return '';
    return '<section class="alerta alerta-info asistente"><h2>Empieza en 3 pasos · ' + done + ' de 3 listos</h2>' +
      '<div class="progreso" role="progressbar" aria-label="Pasos completados" aria-valuemin="0" aria-valuemax="3" aria-valuenow="' + done + '"><span style="width:' + Math.round(done / 3 * 100) + '%"></span></div>' +
      '<ol class="pasos">' + steps.map(function (x) { return '<li class="' + (x.ok ? 'ok' : '') + '"><span class="check" aria-hidden="true">' + (x.ok ? '✓' : '') + '</span><span>' + x.html + '</span></li>'; }).join('') + '</ol></section>';
  }

  function novedadesHtml() {
    if (state.seenV2 || !state.profile) return '';
    return '<section class="alerta alerta-amarilla novedades"><h2>Novedades de la versión 2</h2><ul class="small">' +
      '<li>Crea la materia desde el mismo formulario de la entrega.</li>' +
      '<li>Botón «Ver en el plan» en cada entrega para ubicar sus bloques de estudio.</li>' +
      '<li>Un solo botón «Agregar todo a mi calendario», con guía para Android, iPhone y computador.</li>' +
      '<li>Indicador claro del tiempo que tardas en registrar una entrega.</li>' +
      '<li>Plan Premium (' + esc(PREMIUM_PRICE) + ') con lista de espera.</li></ul>' +
      '<button class="btn btn-ghost btn-sm" data-action="cerrar-novedades">Entendido</button></section>';
  }

  function calendarioHtml(compact) {
    return '<div class="cal-box"><button class="btn btn-primary' + (compact ? ' btn-sm' : '') + '" data-action="ics-todo">📅 Agregar todo a mi calendario</button>' +
      '<button class="link-btn small" data-action="guia-calendario">¿Cómo se importa?</button></div>';
  }

  function hoyHtml(plan) {
    var today = P.startOfDay(new Date()).getTime(), tomorrow = today + DAY;
    var blocks = plan.blocks.filter(function (b) { return b.start >= today && b.start < tomorrow; });
    if (!blocks.length) {
      var next = plan.blocks[0];
      return '<p class="muted">Hoy no tienes bloques de estudio pendientes.' + (next ? ' Tu próximo bloque: ' + esc(fCierre(next.start).replace(/, [^,]*$/, '')) + ', ' + esc(fRango(next.start, next.end)) + '.' : '') + '</p>';
    }
    return '<ul class="bloques">' + blocks.map(blockHtml).join('') + '</ul>';
  }

  RENDER.inicio = function (el) {
    var plan = getPlan();
    var p = state.profile;
    var notifState = notifStatus();
    el.innerHTML =
      '<div class="view-head"><div><h1>Hola, ' + esc(p.name) + '</h1><p class="muted" style="margin:0">' + esc(cap(F.diaLargo.format(new Date()))) + '</p></div>' +
      '<div class="acciones"><button class="btn btn-primary" data-action="nueva-entrega">+ Nueva entrega</button></div></div>' +
      (state.demo ? '<p class="alerta alerta-info small" style="padding:.6rem .9rem">Estás viendo datos de demostración (perfil de Andrés, call center con turnos rotativos). Puedes borrarlos en Perfil.</p>' : '') +
      novedadesHtml() + asistenteHtml() +
      shortfallHtml(plan, true) +
      overdueHtml() +
      '<div class="inicio-grid"><div>' +
      '<section class="card" aria-labelledby="h-sem"><div class="card-head"><h2 id="h-sem">Semáforo por materia</h2></div>' + semaforoHtml(plan) +
      '<p class="small muted" style="margin:.7rem 0 0">Verde: cabe con holgura · Amarillo: cabe justo o cierra en menos de 72 h · Rojo: no cabe antes del cierre o está vencida.</p></section>' +
      '<section class="card" aria-labelledby="h-hoy"><div class="card-head"><h2 id="h-hoy">Hoy toca estudiar</h2><div class="acciones"><a class="btn btn-ghost btn-sm" href="#/plan">Ver plan semanal</a></div></div>' + hoyHtml(plan) + '</section>' +
      '<section class="card" aria-labelledby="h-prog" id="panel-progreso"><div class="card-head"><h2 id="h-prog">Tu progreso</h2></div>' + progresoHtml() + '</section>' +
      '<section class="card" aria-labelledby="h-reg" id="panel-registro"><div class="card-head"><h2 id="h-reg">Tiempo de registro</h2></div>' + registroHtml() + '</section>' +
      '</div><div>' +
      '<section class="card" aria-labelledby="h-prox" id="proximos-cierres"><div class="card-head"><h2 id="h-prox">Próximos cierres y recordatorios</h2></div>' +
      '<div class="alerta alerta-info small" style="padding:.6rem .8rem">' +
      '<strong>Recordatorios:</strong> ' + esc(notifState.text) + ' ' +
      (notifState.canAsk ? '<button class="btn btn-accent btn-sm" data-action="notificaciones">Activar notificaciones</button> ' : '') +
      '<div style="margin-top:.5rem">' + calendarioHtml(true) + '</div>' +
      '<p style="margin:.4rem 0 0">Incluye tus bloques de estudio y los cierres, con avisos 3 días y 1 día antes.</p></div>' +
      proximosHtml(plan, 8) + '</section>' +
      '</div></div>';
  };

  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  // ===== Vista: Plan semanal =====
  function blockHtml(b) {
    var t = task(b.taskId) || { title: '(entrega eliminada)', subjectId: null };
    var s = subj(t.subjectId);
    return '<li class="bloque' + (b.inMargin ? ' margen' : '') + (ui.highlight === b.taskId ? ' resaltado' : '') + '" style="--c:' + esc(s.color) + '">' +
      '<span class="hora">' + esc(fRango(b.start, b.end)) + ' · ' + esc(fHoras(b.minutes)) + '</span>' +
      '<span class="que">' + esc(t.title) + '</span>' +
      '<span class="materia"><span class="materia-dot" style="--c:' + esc(s.color) + '" aria-hidden="true"></span>' + esc(s.name) + '</span>' +
      (b.inMargin ? '<span class="materia"><strong>Usa tu margen de seguridad</strong></span>' : '') +
      '<button class="btn btn-ghost btn-sm" data-action="bloque-hecho" data-task="' + esc(b.taskId) + '" data-start="' + b.start + '" data-end="' + b.end + '" aria-label="Marcar como hecho: ' + esc(t.title) + ', ' + esc(fRango(b.start, b.end)) + '">✓ Hecho</button>' +
      '</li>';
  }

  function highlightBanner() {
    if (!ui.highlight) return '';
    var t = task(ui.highlight); if (!t) return '';
    var n = getPlan().blocks.filter(function (b) { return b.taskId === t.id; }).length;
    return '<div class="alerta alerta-info small resaltado-banner" role="status"><strong>Mostrando «' + esc(t.title) + '»</strong> · ' + n + ' bloque' + (n === 1 ? '' : 's') + ' de estudio resaltado' + (n === 1 ? '' : 's') + ' y su cierre. ' +
      '<button class="link-btn" data-action="quitar-resaltado">Quitar resaltado</button></div>';
  }

  function verEnPlan(id) {
    var t = task(id); if (!t) return;
    var plan = getPlan();
    var blocks = plan.blocks.filter(function (b) { return b.taskId === id; });
    var target = blocks.length ? blocks[0].start : new Date(t.due).getTime();
    var w0 = P.startOfWeek(new Date()).getTime(), wt = P.startOfWeek(new Date(target)).getTime();
    ui.weekOffset = Math.round((wt - w0) / (7 * DAY));
    ui.highlight = id;
    if (target < Date.now()) ui.showPast = true;
    if (!blocks.length) toast(t.done ? 'Esta entrega ya está completada: te mostramos su cierre.' : 'Esta entrega no tiene bloques pendientes; te mostramos su cierre.');
    go('plan');
    setTimeout(function () {
      var el = $('#view-plan .resaltado');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 80);
  }

  RENDER.plan = function (el) {
    var plan = getPlan();
    var now = Date.now();
    var weekStart = P.addDays(P.startOfWeek(new Date()), ui.weekOffset * 7);
    var weekEnd = P.addDays(weekStart, 6);
    var ws = weekStats(weekStart);
    var todayKey = P.dateKey(new Date());
    var daysHtml = '', pastCount = 0;
    for (var i = 0; i < 7; i++) {
      var day = P.addDays(weekStart, i);
      var key = P.dateKey(day);
      var dStart = day.getTime(), dEnd = P.addDays(day, 1).getTime();
      var cfg = P.dayConfig(state.schedule, day);
      var prevCfg = P.dayConfig(state.schedule, P.addDays(day, -1));
      var items = [];
      (prevCfg.work || []).forEach(function (w) {
        if (P.toMin(w.end) <= P.toMin(w.start)) items.push({ t: dStart, html: '<li class="bloque trabajo"><span class="hora">12:00 a. m. – ' + esc(fHora(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, P.toMin(w.end)))) + '</span><span class="que">Trabajo (turno de la noche anterior)</span></li>' });
      });
      (cfg.work || []).forEach(function (w) {
        var s = P.toMin(w.start), e = P.toMin(w.end);
        if (s === null || e === null) return;
        var a = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, s).getTime();
        var b = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, e <= s ? e + 1440 : e).getTime();
        items.push({ t: a, html: '<li class="bloque trabajo"><span class="hora">' + esc(fRango(a, b)) + '</span><span class="que">Trabajo' + (e <= s ? ' (cruza la medianoche)' : '') + '</span></li>' });
      });
      state.sessions.forEach(function (ss) {
        if (ss.start >= dStart && ss.start < dEnd) {
          var t = task(ss.taskId) || { title: '(entrega eliminada)' }, sb = subj(t.subjectId);
          items.push({ t: ss.start, html: '<li class="bloque hecho" style="--c:' + esc(sb.color) + '"><span class="hora">' + esc(fRango(ss.start, ss.end)) + '</span><span class="que">✓ ' + esc(t.title) + '</span><span class="materia">Hecho · ' + esc(sb.name) + '</span></li>' });
        }
      });
      plan.blocks.forEach(function (b) { if (b.start >= dStart && b.start < dEnd) items.push({ t: b.start, html: blockHtml(b) }); });
      state.tasks.forEach(function (t) {
        var due = new Date(t.due).getTime();
        if (due >= dStart && due < dEnd) {
          var r = plan.tasks[t.id] || { risk: 'verde' };
          items.push({ t: due, html: '<li class="bloque cierre' + (ui.highlight === t.id ? ' resaltado' : '') + '"><span class="hora">' + esc(fHora(due)) + ' · Cierre</span><span class="que">' + esc(t.title) + '</span><span class="materia">' + esc(subj(t.subjectId).name) + ' · <span class="' + semClass(r.risk) + '">' + RISK_LABEL[r.risk] + '</span></span></li>' });
        }
      });
      items.sort(function (a, b) { return a.t - b.t; });
      var av = P.dayAvailability(state.schedule, day);
      var cls = 'dia' + (key === todayKey ? ' hoy' : '') + (dEnd <= now ? ' pasado' : '');
      if (dEnd <= now) pastCount++;
      daysHtml += '<section class="' + cls + '" aria-label="' + esc(F.diaLargo.format(day)) + '">' +
        '<div class="dia-head"><h3>' + esc(cap(F.diaCorto.format(day))) + (key === todayKey ? ' <span class="tag tag-hoy">Hoy</span>' : '') + '</h3>' +
        '<span class="cap">Disponible para estudiar: ' + esc(fHoras(av.availableMin)) + '</span></div>' +
        (items.length ? '<ul class="bloques">' + items.map(function (x) { return x.html; }).join('') + '</ul>' : '<p class="vacio">Día libre</p>') +
        '</section>';
    }
    el.innerHTML =
      '<div class="view-head"><h1>Plan semanal</h1><div class="acciones">' +
      calendarioHtml(false) +
      '<button class="btn btn-ghost" data-action="nueva-entrega">+ Nueva entrega</button></div></div>' +
      highlightBanner() +
      '<div class="semana-nav" role="group" aria-label="Navegar entre semanas">' +
      '<button class="btn btn-ghost btn-sm" data-action="semana-prev" aria-label="Semana anterior">‹<span class="txt"> Anterior</span></button>' +
      '<span class="rango" aria-live="polite">' + esc(F.fecha.format(weekStart)) + ' – ' + esc(F.fecha.format(weekEnd)) + '</span>' +
      '<button class="btn btn-ghost btn-sm" data-action="semana-next" aria-label="Semana siguiente"><span class="txt">Siguiente </span>›</button>' +
      (ui.weekOffset !== 0 ? '<button class="btn btn-ghost btn-sm" data-action="semana-hoy">Esta semana</button>' : '') +
      '<span class="small muted resumen">Planificado ' + esc(fHoras(ws.plannedMin)) + ' de ' + esc(fHoras(ws.availableMin)) + ' disponibles</span></div>' +
      shortfallHtml(plan, false) +
      '<div class="leyenda" aria-hidden="true"><span style="--b:#8A97A8">Trabajo</span><span style="--b:var(--acento)">Bloque de estudio</span><span style="--b:var(--verde)">Hecho</span><span style="--b:var(--amarillo)">Usa el margen</span><span style="--b:var(--rojo)">Cierre</span></div>' +
      (pastCount ? '<button class="btn btn-ghost btn-sm btn-pasados" data-action="ver-pasados" aria-expanded="' + ui.showPast + '">' + (ui.showPast ? 'Ocultar días anteriores' : 'Mostrar días anteriores de esta semana (' + pastCount + ')') + '</button>' : '') +
      '<div class="dias' + (ui.showPast ? ' ver-pasados' : '') + '">' + daysHtml + '</div>' +
      '<p class="small muted" style="margin-top:1rem">El plan se recalcula automáticamente cuando registras entregas, marcas bloques como hechos o cambias tu horario. Bloques de 30 min a 2 h, terminando al menos ' + esc(String(plan.options.safetyHours)) + ' h antes de cada cierre.</p>';
  };

  // ===== Vista: Entregas y materias =====
  RENDER.entregas = function (el) {
    var plan = getPlan();
    var tabs = '<div class="segmentado" role="tablist" aria-label="Entregas o materias">' +
      '<button role="tab" id="tab-entregas" aria-controls="panel-entregas" aria-selected="' + (ui.entregasTab === 'entregas') + '" data-action="tab" data-tab="entregas">Entregas</button>' +
      '<button role="tab" id="tab-materias" aria-controls="panel-entregas" aria-selected="' + (ui.entregasTab === 'materias') + '" data-action="tab" data-tab="materias">Materias (' + state.subjects.length + ')</button></div>';
    var body;
    if (ui.entregasTab === 'materias') {
      body = '<div class="card-head"><h2>Mis materias</h2><div class="acciones"><button class="btn btn-primary" data-action="nueva-materia">+ Nueva materia</button></div></div>' +
        (state.subjects.length ? '<ul class="lista">' + state.subjects.map(function (s) {
          var r = P.subjectRisk(s.id, state.tasks, plan);
          var total = state.tasks.filter(function (t) { return t.subjectId === s.id; }).length;
          return '<li class="item" style="--c:' + esc(s.color) + '"><span class="barra" aria-hidden="true"></span><div>' +
            '<p class="titulo">' + esc(s.name) + '</p><div class="meta"><span>' + total + ' entregas</span><span>' + r.pending + ' pendientes</span></div>' +
            '<div class="fila"><span class="' + semClass(r.pending ? r.risk : 'verde') + '">' + RISK_LABEL[r.pending ? r.risk : 'verde'] + '</span></div>' +
            '<div class="acciones"><button class="btn btn-ghost btn-sm" data-action="editar-materia" data-id="' + esc(s.id) + '">Editar</button>' +
            '<button class="btn btn-ghost btn-sm" data-action="semana-tipo" data-subject="' + esc(s.id) + '">Semana tipo</button>' +
            '<button class="btn btn-ghost btn-sm" data-action="nueva-entrega" data-subject="' + esc(s.id) + '">+ Entrega</button></div></div></li>';
        }).join('') + '</ul>' : '<p class="muted">Aún no tienes materias registradas.</p>');
    } else {
      var now = Date.now();
      var list = state.tasks.filter(function (t) {
        if (ui.filtroMateria && t.subjectId !== ui.filtroMateria) return false;
        if (ui.filtroEstado === 'pendientes') return !t.done;
        if (ui.filtroEstado === 'completadas') return t.done;
        return true;
      }).sort(function (a, b) { return ui.filtroEstado === 'completadas' ? new Date(b.due) - new Date(a.due) : new Date(a.due) - new Date(b.due); });
      body = '<div class="filtros">' +
        '<label for="filtro-estado" class="sr-only">Estado</label><select id="filtro-estado" data-filter="estado">' +
        [['pendientes', 'Pendientes'], ['completadas', 'Completadas'], ['todas', 'Todas']].map(function (o) { return '<option value="' + o[0] + '"' + (ui.filtroEstado === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>' +
        '<label for="filtro-materia" class="sr-only">Materia</label><select id="filtro-materia" data-filter="materia"><option value="">Todas las materias</option>' +
        state.subjects.map(function (s) { return '<option value="' + esc(s.id) + '"' + (ui.filtroMateria === s.id ? ' selected' : '') + '>' + esc(s.name) + '</option>'; }).join('') + '</select>' +
        '<span class="small muted">' + list.length + ' resultado' + (list.length === 1 ? '' : 's') + '</span></div>' +
        (list.length ? '<ul class="lista">' + list.map(function (t) {
          var s = subj(t.subjectId), due = new Date(t.due).getTime();
          var r = plan.tasks[t.id] || { risk: 'verde', reason: '' };
          var pct = t.estHours ? Math.min(100, Math.round((t.spentHours || 0) / t.estHours * 100)) : 0;
          return '<li class="item' + (t.done ? ' completada' : '') + '" style="--c:' + esc(s.color) + '"><span class="barra" aria-hidden="true"></span><div>' +
            '<p class="titulo">' + esc(t.title) + '</p>' +
            '<div class="meta"><span>' + esc(s.name) + '</span><span class="tag">' + esc(t.type) + '</span><span>Cierre: ' + esc(fCierre(due)) + '</span>' + (!t.done ? '<span>' + esc(relativo(due)) + '</span>' : '') + '</div>' +
            '<div class="fila"><span class="' + semClass(r.risk) + '">' + RISK_LABEL[r.risk] + '</span>' +
            '<div class="progreso" role="progressbar" aria-label="Avance en horas" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '"><span style="width:' + pct + '%"></span></div>' +
            '<span class="small muted">' + esc(fNumHoras(t.spentHours || 0)) + ' de ' + esc(fNumHoras(t.estHours)) + '</span></div>' +
            (!t.done && r.reason ? '<p class="small muted" style="margin:.3rem 0 0">' + esc(r.reason) + (r.missingMin && !r.overdue ? ': faltan ' + esc(fHoras(r.missingMin)) : '') + '</p>' : '') +
            '<div class="acciones">' +
            '<button class="btn btn-ghost btn-sm" data-action="toggle-completada" data-id="' + esc(t.id) + '">' + (t.done ? 'Marcar pendiente' : '✓ Completada') + '</button>' +
            '<button class="btn btn-ghost btn-sm" data-action="ver-en-plan" data-id="' + esc(t.id) + '">Ver en el plan</button>' +
            '<button class="btn btn-ghost btn-sm" data-action="editar-entrega" data-id="' + esc(t.id) + '">Editar</button>' +
            (!t.done ? '<a class="btn btn-ghost btn-sm" target="_blank" rel="noopener" href="' + esc(gcalLink(t)) + '">Google Calendar</a>' : '') +
            '</div></div></li>';
        }).join('') + '</ul>' : '<p class="muted">No hay entregas con este filtro.</p>');
    }
    el.innerHTML =
      '<div class="view-head"><h1>Entregas</h1><div class="acciones">' +
      '<button class="btn btn-ghost" data-action="semana-tipo">Semana tipo</button>' +
      '<button class="btn btn-primary" data-action="nueva-entrega">+ Nueva entrega</button></div></div>' +
      tabs + '<div id="panel-entregas" role="tabpanel" aria-labelledby="tab-' + ui.entregasTab + '" class="entregas-grid">' + body + '</div>';
  };

  // ===== Vista: Horario =====
  function dayEditorHtml(scope, key, label, cfg, modified) {
    var work = cfg.work || [];
    return '<div class="dia-horario' + (modified ? ' modificado' : '') + '">' +
      '<header><h3>' + esc(label) + '</h3>' +
      (modified ? '<span class="tag tag-aviso">Modificado</span><button class="link-btn small" data-action="reset-dia" data-key="' + esc(key) + '">Restablecer</button>' : '') + '</header>' +
      (work.length ? work.map(function (w, i) {
        var cruza = P.toMin(w.end) <= P.toMin(w.start);
        var id = 'h-' + scope + '-' + key + '-' + i;
        return '<div class="turno"><label class="sr-only" for="' + id + '-s">Inicio del turno ' + (i + 1) + ' (' + esc(label) + ')</label>' +
          '<input type="time" id="' + id + '-s" value="' + esc(w.start) + '" data-h="turno" data-scope="' + scope + '" data-key="' + esc(key) + '" data-idx="' + i + '" data-field="start">' +
          '<span class="a">a</span><label class="sr-only" for="' + id + '-e">Fin del turno ' + (i + 1) + ' (' + esc(label) + ')</label>' +
          '<input type="time" id="' + id + '-e" value="' + esc(w.end) + '" data-h="turno" data-scope="' + scope + '" data-key="' + esc(key) + '" data-idx="' + i + '" data-field="end">' +
          '<button class="icon-btn" data-action="del-turno" data-scope="' + scope + '" data-key="' + esc(key) + '" data-idx="' + i + '" aria-label="Quitar turno ' + (i + 1) + ' de ' + esc(label) + '">×</button></div>' +
          '<p class="turno-nota" data-nota="' + id + '"' + (cruza ? '' : ' hidden') + '>Cruza la medianoche: termina al día siguiente.</p>';
      }).join('') : '<p class="vacio">Sin trabajo este día</p>') +
      '<button class="btn btn-ghost btn-sm" data-action="add-turno" data-scope="' + scope + '" data-key="' + esc(key) + '">+ Añadir turno</button>' +
      '<div class="max-estudio"><label for="max-' + scope + '-' + esc(key) + '">Máx. horas de estudio</label>' +
      '<input type="number" min="0" max="16" step="0.5" id="max-' + scope + '-' + esc(key) + '" value="' + esc(cfg.maxStudy) + '" data-h="max" data-scope="' + scope + '" data-key="' + esc(key) + '" inputmode="decimal"></div>' +
      '</div>';
  }

  function scheduleTarget(scope, key, create) {
    if (scope === 'base') return state.schedule.days[key];
    var ov = state.schedule.overrides[key];
    if (!ov && create) {
      var parts = key.split('-').map(Number);
      var eff = P.dayConfig(state.schedule, new Date(parts[0], parts[1] - 1, parts[2]));
      ov = state.schedule.overrides[key] = { work: JSON.parse(JSON.stringify(eff.work || [])), maxStudy: eff.maxStudy };
    }
    return ov;
  }

  RENDER.horario = function (el) {
    var sc = state.schedule;
    var baseHtml = DOW_ORDER.map(function (d) { return dayEditorHtml('base', String(d), cap(DOW_NAMES[d]), sc.days[d], false); }).join('');
    var ws = P.addDays(P.startOfWeek(new Date()), ui.horarioSemana * 7);
    var weekHtml = '';
    for (var i = 0; i < 7; i++) {
      var day = P.addDays(ws, i), key = P.dateKey(day);
      weekHtml += dayEditorHtml('semana', key, cap(F.diaCorto.format(day)), P.dayConfig(sc, day), !!sc.overrides[key]);
    }
    var semOpts = [0, 1, 2, 3].map(function (n) {
      var d = P.addDays(P.startOfWeek(new Date()), n * 7);
      return '<option value="' + n + '"' + (ui.horarioSemana === n ? ' selected' : '') + '>' + (n === 0 ? 'Esta semana' : n === 1 ? 'Próxima semana' : 'Semana del') + ' (' + esc(F.fecha.format(d)) + ' – ' + esc(F.fecha.format(P.addDays(d, 6))) + ')</option>';
    }).join('');
    var stats = weekStats(P.startOfWeek(new Date()));
    el.innerHTML =
      '<div class="view-head"><h1>Mi horario</h1><div class="acciones"><a class="btn btn-primary" href="#/plan">Ver plan recalculado</a></div></div>' +
      '<p class="muted">Indica tus turnos de trabajo y cuánto puedes estudiar cada día. Los cambios se guardan solos y el plan se recalcula. <span id="horario-resumen"><strong>Esta semana tienes ' + esc(fHoras(stats.availableMin)) + ' disponibles para estudiar.</strong></span></p>' +
      '<section class="card" aria-labelledby="h-pref"><h2 id="h-pref">Preferencias de estudio</h2>' +
      '<fieldset class="field"><legend>Franja preferida para estudiar</legend><div class="chips">' +
      ['manana', 'tarde', 'noche'].map(function (b) {
        return '<label class="chip"><input type="radio" class="sr-only" name="pref-franja" value="' + b + '"' + (sc.preferred === b ? ' checked' : '') + ' data-h="pref">' + BAND_LABEL[b] + '</label>';
      }).join('') + '</div></fieldset>' +
      '<div class="pref-grid">' +
      '<div class="field"><label for="pref-temprano">Hora más temprana</label><input type="time" id="pref-temprano" value="' + esc(sc.earliest) + '" data-h="earliest"></div>' +
      '<div class="field"><label for="pref-tarde">Hora más tardía</label><input type="time" id="pref-tarde" value="' + esc(sc.latest) + '" data-h="latest"></div>' +
      '<div class="field"><label for="pref-margen">Margen de seguridad antes del cierre (h)</label><input type="number" min="0" max="48" step="1" id="pref-margen" value="' + esc(sc.safetyHours) + '" data-h="safety"></div>' +
      '<div class="field"><label for="pref-buffer">Traslado y descanso alrededor del trabajo (min)</label><input type="number" min="0" max="180" step="15" id="pref-buffer" value="' + esc(sc.bufferMin) + '" data-h="buffer"></div>' +
      '</div></section>' +
      '<section class="card" aria-labelledby="h-base"><h2 id="h-base">Horario base (se repite cada semana)</h2>' +
      '<p class="small muted">Para turnos nocturnos escribe, por ejemplo, de 10:00 p. m. a 6:00 a. m.: RutaEstudio entiende que termina al día siguiente.</p>' +
      '<div class="dias-horario">' + baseHtml + '</div></section>' +
      '<section class="card" aria-labelledby="h-semana"><div class="card-head"><h2 id="h-semana">Cambio de turno en una semana concreta</h2>' +
      '<div class="acciones"><label for="sel-semana" class="sr-only">Semana a editar</label><select id="sel-semana" data-h="semana-sel">' + semOpts + '</select>' +
      '<button class="btn btn-ghost btn-sm" data-action="reset-semana">Restablecer semana</button></div></div>' +
      '<p class="small muted">Lo que cambies aquí solo aplica a esa semana; el horario base no se modifica.</p>' +
      '<div class="dias-horario">' + weekHtml + '</div></section>';
  };

  function onHorarioChange(e) {
    var t = e.target, h = t.getAttribute('data-h');
    if (!h) return;
    var sc = state.schedule;
    if (h === 'turno' || h === 'max') {
      var scope = t.getAttribute('data-scope'), key = t.getAttribute('data-key');
      var target = scheduleTarget(scope, key, true);
      if (h === 'turno') {
        if (!t.value) return;
        target.work[Number(t.getAttribute('data-idx'))][t.getAttribute('data-field')] = t.value;
        var w = target.work[Number(t.getAttribute('data-idx'))];
        var nota = $('[data-nota="' + t.id.replace(/-[se]$/, '') + '"]');
        if (nota) nota.hidden = !(P.toMin(w.end) <= P.toMin(w.start));
      } else {
        target.maxStudy = Math.max(0, Math.min(16, num(t.value, 0)));
      }
      if (scope === 'semana') { var card = t.closest('.dia-horario'); if (card) card.classList.add('modificado'); }
    } else if (h === 'pref') { sc.preferred = t.value; }
    else if (h === 'earliest') { if (t.value) sc.earliest = t.value; }
    else if (h === 'latest') { if (t.value) sc.latest = t.value; }
    else if (h === 'safety') sc.safetyHours = Math.max(0, num(t.value, 3));
    else if (h === 'buffer') sc.bufferMin = Math.max(0, num(t.value, 0));
    else if (h === 'semana-sel') { ui.horarioSemana = Number(t.value); render(); return; }
    save();
    var res = $('#horario-resumen');
    if (res) res.innerHTML = '<strong>Esta semana tienes ' + esc(fHoras(weekStats(P.startOfWeek(new Date())).availableMin)) + ' disponibles para estudiar.</strong> Plan recalculado.';
  }

  // ===== Vista: Perfil =====
  RENDER.perfil = function (el) {
    var p = state.profile;
    var ns = notifStatus();
    el.innerHTML =
      '<div class="view-head"><h1>Perfil</h1></div>' +
      '<div class="inicio-grid"><div>' +
      '<section class="card" aria-labelledby="h-datos"><h2 id="h-datos">Mis datos</h2><form id="form-perfil" novalidate>' +
      '<div class="field"><label for="pf-nombre">Nombre</label><input id="pf-nombre" name="name" required maxlength="60" value="' + esc(p.name) + '"></div>' +
      '<div class="field"><label for="pf-correo">Correo (opcional)</label><input id="pf-correo" name="email" type="email" maxlength="120" value="' + esc(p.email) + '"></div>' +
      '<div class="field"><label for="pf-programa">Programa académico</label><input id="pf-programa" name="program" maxlength="120" value="' + esc(p.program) + '"></div>' +
      '<p class="form-error" id="pf-error" role="alert"></p>' +
      '<button class="btn btn-primary" type="submit">Guardar cambios</button></form></section>' +
      '<section class="card" aria-labelledby="h-rec"><h2 id="h-rec">Recordatorios</h2>' +
      '<p class="small">' + esc(ns.text) + '</p>' +
      (ns.canAsk ? '<button class="btn btn-accent" data-action="notificaciones">Activar notificaciones</button>' : '') +
      '<div style="margin-top:.7rem">' + calendarioHtml(false) + '</div>' +
      '<p class="small muted" style="margin-top:.6rem">Un solo archivo con tus bloques de estudio y tus cierres. Cada cierre trae avisos 3 días y 1 día antes. <button class="link-btn" data-action="ics-entregas">Exportar solo los cierres</button></p></section>' +
      '<section class="card premium" aria-labelledby="h-prem"><h2 id="h-prem">Plan Premium <span class="tag">Próximamente</span></h2>' +
      '<p class="precio"><strong>' + esc(PREMIUM_PRICE) + '</strong></p>' +
      '<ul class="small"><li>Recordatorios por WhatsApp antes de cada cierre</li><li>Estadísticas de cumplimiento por materia y por semestre</li><li>Grupos de compromiso con compañeros</li><li>Sincronización entre celular y computador</li></ul>' +
      '<p class="small muted">El plan gratuito seguirá incluyendo el plan semanal, el semáforo y los recordatorios del calendario.</p>' +
      '<button class="btn btn-accent" data-action="lista-espera">Quiero unirme a la lista de espera</button></section>' +
      '<section class="card" aria-labelledby="h-op"><h2 id="h-op">Tu opinión nos ayuda</h2><p class="small">Estamos validando RutaEstudio con estudiantes que trabajan. Cuéntanos qué te sirvió y qué no.</p>' +
      '<button class="btn btn-accent" data-action="feedback">Danos tu opinión</button></section>' +
      '</div><div>' +
      '<section class="card" aria-labelledby="h-priv"><h2 id="h-priv">Privacidad y datos</h2>' +
      '<div class="privacidad"><strong>Tus datos se guardan solo en este navegador.</strong> No hay servidor ni cuentas: nadie más puede verlos. Conforme a la Ley 1581 de 2012 puedes conocer, actualizar, exportar o suprimir tu información cuando quieras. Si cambias de navegador o borras el historial, usa el respaldo para no perderla.</div>' +
      '<div class="botones-col">' +
      '<button class="btn btn-ghost" data-action="exportar-json">Exportar respaldo (JSON)</button>' +
      '<button class="btn btn-ghost" data-action="importar-json">Importar respaldo</button>' +
      '<button class="btn btn-ghost" data-action="cargar-demo">Cargar datos de demostración</button>' +
      '<button class="btn btn-danger-ghost" data-action="borrar-todo">Borrar todos mis datos</button></div></section>' +
      '<section class="card" aria-labelledby="h-app"><h2 id="h-app">Aplicación</h2>' +
      '<p class="small">RutaEstudio funciona sin conexión y puedes instalarla en tu celular o computador.</p>' +
      '<button class="btn btn-primary" data-action="instalar" id="btn-instalar"' + (deferredInstall ? '' : ' hidden') + '>Instalar RutaEstudio</button>' +
      '<p class="small muted" id="txt-instalar"' + (deferredInstall ? ' hidden' : '') + '>Para instalarla usa el menú del navegador: «Agregar a pantalla de inicio» o «Instalar aplicación».</p>' +
      '<p class="small muted">Versión ' + APP_VERSION + ' (MVP, segunda versión) · Proyecto de emprendimiento, Politécnico Grancolombiano.</p></section>' +
      '</div></div>';
    $('#form-perfil').addEventListener('submit', function (e) {
      e.preventDefault();
      var f = e.target, name = f.name.value.trim();
      if (!name) { $('#pf-error').textContent = 'El nombre no puede quedar vacío.'; f.name.focus(); return; }
      if (f.email.value && !f.email.checkValidity()) { $('#pf-error').textContent = 'Revisa el formato del correo.'; f.email.focus(); return; }
      state.profile.name = name; state.profile.email = f.email.value.trim(); state.profile.program = f.program.value.trim();
      save(); $('#pf-error').textContent = ''; toast('Perfil actualizado.');
    });
  };

  // ===== Diálogos =====
  function openDialog(d) { if (!d.open) d.showModal(); var first = d.querySelector('[autofocus], input:not([type=hidden]):not(.sr-only), select'); if (first) setTimeout(function () { first.focus(); }, 30); }
  function closeDialog(d) { if (d.open) d.close(); }

  // --- Entrega ---
  var feState = { started: 0, autoTitle: '', hoursTouched: false, returnTo: null };

  function fillSubjectSelect(sel, selected, allowNew) {
    sel.innerHTML = state.subjects.map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (s.id === selected ? ' selected' : '') + '>' + esc(s.name) + '</option>';
    }).join('') + (allowNew ? '<option value="' + NEW_SUBJECT + '"' + (selected === NEW_SUBJECT ? ' selected' : '') + '>➕ Nueva materia…</option>' : '');
  }

  function toggleNuevaMateria() {
    var nueva = $('#fe-materia').value === NEW_SUBJECT;
    $('#fe-nueva-wrap').hidden = !nueva;
    if (nueva) setTimeout(function () { $('#fe-materia-nueva').focus(); }, 40);
  }

  function nextColor() {
    var used = state.subjects.map(function (x) { return x.color; });
    return COLORS.find(function (c) { return used.indexOf(c) < 0; }) || COLORS[state.subjects.length % COLORS.length];
  }

  function openEntrega(id, subjectId) {
    var d = $('#dlg-entrega'), f = $('#form-entrega');
    var t = id ? task(id) : null;
    f.reset();
    $('#fe-error').textContent = '';
    $('#dlg-entrega-titulo').textContent = t ? 'Editar entrega' : 'Nueva entrega';
    $('#fe-eliminar').hidden = !t;
    var lastSubject = subjectId || (t && t.subjectId) || state.lastSubjectId || (state.subjects[0] && state.subjects[0].id) || NEW_SUBJECT;
    if (lastSubject !== NEW_SUBJECT && !state.subjects.some(function (s) { return s.id === lastSubject; })) lastSubject = state.subjects[0] ? state.subjects[0].id : NEW_SUBJECT;
    fillSubjectSelect($('#fe-materia'), lastSubject, true);
    toggleNuevaMateria();
    var type = t ? t.type : (state.lastType || 'Foro');
    $('#fe-tipos').innerHTML = TYPES.map(function (x) {
      return '<label class="chip"><input type="radio" class="sr-only" name="type" value="' + x + '"' + (x === type ? ' checked' : '') + '>' + x + '</label>';
    }).join('');
    f.id.value = t ? t.id : '';
    var due = t ? new Date(t.due) : P.addDays(new Date(), 1);
    f.date.value = toDateInput(due);
    f.time.value = t ? toTimeInput(due) : '23:55';
    f.estHours.value = t ? t.estHours : P.DEFAULT_HOURS_BY_TYPE[type];
    f.spentHours.value = t ? (t.spentHours || 0) : 0;
    f.done.checked = t ? !!t.done : false;
    f.title.value = t ? t.title : '';
    feState = { started: t ? 0 : Date.now(), autoTitle: '', hoursTouched: !!t, editing: !!t };
    if (!t) autoTitle();
    renderAtajos();
    updateCierreTxt();
    fillTitleSuggestions();
    openDialog(d);
    setTimeout(function () { (t ? $('#fe-titulo') : $('#fe-fecha')).focus(); }, 40);
  }

  function renderAtajos() {
    var today = P.startOfDay(new Date());
    var sunday = P.addDays(today, (7 - today.getDay()) % 7);
    var opts = [['Hoy', today], ['Mañana', P.addDays(today, 1)], ['Este domingo', sunday], ['En 7 días', P.addDays(today, 7)]];
    $('#fe-atajos').innerHTML = opts.map(function (o) {
      return '<button type="button" class="chip" data-atajo="' + toDateInput(o[1]) + '">' + o[0] + '</button>';
    }).join('');
  }

  function updateCierreTxt() {
    var f = $('#form-entrega'), el = $('#fe-cierre-txt');
    if (!f.date.value) { el.textContent = ''; return; }
    var d = fromInputs(f.date.value, f.time.value || '23:55');
    el.textContent = 'Cierra el ' + F.diaLargo.format(d) + ' a las ' + fHora(d) + ' (' + relativo(d.getTime()).toLowerCase() + ').';
  }

  function currentType() { var r = $('#form-entrega input[name=type]:checked'); return r ? r.value : 'Otro'; }

  function autoTitle() {
    var f = $('#form-entrega');
    if (feState.editing) return;
    if (f.title.value && f.title.value !== feState.autoTitle) return;
    var type = currentType(), sid = f.subjectId.value === NEW_SUBJECT ? '' : f.subjectId.value;
    var n = state.tasks.filter(function (t) { return t.subjectId === sid && t.type === type; }).length + 1;
    var title = type === 'Otro' ? '' : type + ' ' + n;
    f.title.value = title; feState.autoTitle = title;
  }

  function fillTitleSuggestions() {
    var seen = {};
    var opts = [];
    state.tasks.slice().reverse().forEach(function (t) { if (!seen[t.title]) { seen[t.title] = 1; opts.push(t.title); } });
    ['Foro semana ', 'Quiz semana ', 'Lectura fundamental ', 'Entrega previa escenario ', 'Entrega final escenario ', 'Parcial semana '].forEach(function (p) {
      for (var i = 1; i <= 8; i++) if (!seen[p + i]) opts.push(p + i);
    });
    $('#dl-titulos').innerHTML = opts.slice(0, 60).map(function (o) { return '<option value="' + esc(o) + '">'; }).join('');
  }

  function saveEntrega(e) {
    e.preventDefault();
    var f = e.target, err = $('#fe-error');
    var title = f.title.value.trim();
    if (!f.subjectId.value) { err.textContent = 'Elige una materia.'; return; }
    var newSubjName = '';
    if (f.subjectId.value === NEW_SUBJECT) {
      newSubjName = $('#fe-materia-nueva').value.trim();
      if (!newSubjName) { err.textContent = 'Escribe el nombre de la nueva materia.'; $('#fe-materia-nueva').focus(); return; }
    }
    if (!title) { err.textContent = 'Escribe un título para la entrega.'; f.title.focus(); return; }
    if (!f.date.value) { err.textContent = 'Elige la fecha de cierre.'; f.date.focus(); return; }
    var est = num(f.estHours.value, NaN), spent = num(f.spentHours.value, 0);
    if (!(est > 0)) { err.textContent = 'Las horas estimadas deben ser mayores que 0.'; f.estHours.focus(); return; }
    if (spent < 0) { err.textContent = 'Las horas invertidas no pueden ser negativas.'; f.spentHours.focus(); return; }
    var due = fromInputs(f.date.value, f.time.value || '23:55');
    var subjectId = f.subjectId.value;
    if (subjectId === NEW_SUBJECT) {
      var ex = state.subjects.find(function (s) { return s.name.toLowerCase() === newSubjName.toLowerCase(); });
      if (ex) subjectId = ex.id;
      else { var ns = { id: uid(), name: newSubjName, color: nextColor() }; state.subjects.push(ns); subjectId = ns.id; }
    }
    var id = f.id.value;
    var isNew = !id;
    var t = isNew ? { id: uid(), createdAt: new Date().toISOString() } : task(id);
    var wasDone = !!t.done;
    t.subjectId = subjectId; t.title = title; t.type = currentType();
    t.due = due.toISOString(); t.estHours = est; t.spentHours = spent; t.done = f.done.checked;
    if (t.done && !wasDone) t.completedAt = new Date().toISOString();
    if (!t.done) t.completedAt = null;
    if (isNew) {
      state.tasks.push(t);
      if (feState.started) state.metrics.registrations.push({ ms: Date.now() - feState.started, at: new Date().toISOString(), count: 1 });
    }
    state.lastSubjectId = t.subjectId; state.lastType = t.type;
    save();
    closeDialog($('#dlg-entrega'));
    var r = getPlan().tasks[t.id];
    var secs = isNew && feState.started ? Math.round((Date.now() - feState.started) / 1000) : null;
    toast((isNew ? 'Entrega registrada' + (secs !== null ? ' en ' + fDur(secs * 1000) : '') : 'Entrega actualizada') + (newSubjName ? ' (materia «' + newSubjName + '» creada)' : '') + '. Semáforo: ' + RISK_LABEL[r.risk] + '.', 'Ver en el plan', function () { verEnPlan(t.id); });
    render();
  }

  // --- Materia ---
  var fmCallback = null;
  function openMateria(id, cb) {
    var s = id ? state.subjects.find(function (x) { return x.id === id; }) : null;
    var f = $('#form-materia');
    f.reset();
    fmCallback = cb || null;
    $('#fm-error').textContent = '';
    $('#dlg-materia-titulo').textContent = s ? 'Editar materia' : 'Nueva materia';
    $('#fm-eliminar').hidden = !s;
    f.id.value = s ? s.id : '';
    f.name.value = s ? s.name : '';
    var used = state.subjects.map(function (x) { return x.color; });
    var color = s ? s.color : (COLORS.find(function (c) { return used.indexOf(c) < 0; }) || COLORS[0]);
    var names = ['Verde azulado', 'Azul', 'Morado', 'Naranja', 'Rosado', 'Verde', 'Mostaza', 'Azul marino'];
    $('#fm-colores').innerHTML = COLORS.map(function (c, i) {
      return '<label class="color-opt" style="background:' + c + '"><input type="radio" class="sr-only" name="color" value="' + c + '"' + (c === color ? ' checked' : '') + '><span class="sr-only">' + names[i] + '</span></label>';
    }).join('');
    openDialog($('#dlg-materia'));
  }

  function saveMateria(e) {
    e.preventDefault();
    var f = e.target, name = f.name.value.trim();
    if (!name) { $('#fm-error').textContent = 'Escribe el nombre de la materia.'; f.name.focus(); return; }
    var dup = state.subjects.find(function (s) { return s.name.toLowerCase() === name.toLowerCase() && s.id !== f.id.value; });
    if (dup) { $('#fm-error').textContent = 'Ya tienes una materia con ese nombre.'; f.name.focus(); return; }
    var colorInput = f.querySelector('input[name=color]:checked');
    var s;
    if (f.id.value) { s = state.subjects.find(function (x) { return x.id === f.id.value; }); }
    else { s = { id: uid() }; state.subjects.push(s); }
    s.name = name; s.color = colorInput ? colorInput.value : COLORS[0];
    state.lastSubjectId = s.id;
    save();
    closeDialog($('#dlg-materia'));
    toast('Materia guardada.');
    var cb = fmCallback; fmCallback = null;
    if (cb) cb(s); else render();
  }

  // --- Semana tipo ---
  var fsStarted = 0;
  function openSemanaTipo(subjectId) {
    fsStarted = Date.now();
    if (!state.subjects.length) { toast('Primero agrega una materia.'); openMateria(null, function () { openSemanaTipo(); }); return; }
    var f = $('#form-semana');
    f.reset();
    $('#fs-error').textContent = '';
    fillSubjectSelect($('#fs-materia'), subjectId || state.lastSubjectId || state.subjects[0].id);
    var monday = P.startOfWeek(new Date());
    f.start.value = toDateInput(monday);
    var items = [
      { on: true, type: 'Lectura', dow: 1, h: 2 },
      { on: true, type: 'Foro', dow: 3, h: 1.5 },
      { on: true, type: 'Quiz', dow: 0, h: 2 },
      { on: false, type: 'Trabajo escrito', dow: 0, h: 5 }
    ];
    var dayOpts = function (sel) { return DOW_ORDER.map(function (d) { return '<option value="' + d + '"' + (d === sel ? ' selected' : '') + '>' + cap(DOW_NAMES[d]) + '</option>'; }).join(''); };
    $('#fs-items').innerHTML = items.map(function (it, i) {
      return '<div class="template-item"><label class="field check" style="margin:0"><input type="checkbox" name="on-' + i + '"' + (it.on ? ' checked' : '') + '><span>' + it.type + '</span></label>' +
        '<input type="hidden" name="type-' + i + '" value="' + it.type + '">' +
        '<label class="sr-only" for="fs-dia-' + i + '">Día de cierre de ' + it.type + '</label><select id="fs-dia-' + i + '" name="dow-' + i + '">' + dayOpts(it.dow) + '</select>' +
        '<label class="sr-only" for="fs-h-' + i + '">Horas estimadas de ' + it.type + '</label><input id="fs-h-' + i + '" type="number" name="h-' + i + '" min="0.5" step="0.5" value="' + it.h + '" aria-describedby="fs-h-hint"></div>';
    }).join('') + '<p class="hint" id="fs-h-hint">Columnas: entrega · día de cierre (11:55 p. m.) · horas estimadas.</p>';
    openDialog($('#dlg-semana'));
  }

  function saveSemanaTipo(e) {
    e.preventDefault();
    var f = e.target;
    var started = fsStarted || Date.now();
    if (!f.start.value) { $('#fs-error').textContent = 'Elige la fecha de inicio.'; return; }
    var monday = P.startOfWeek(fromInputs(f.start.value, '00:00'));
    var weeks = Math.max(1, Math.min(16, Math.round(num(f.weeks.value, 1))));
    var sid = f.subjectId.value;
    var created = 0, skipped = 0, now = Date.now();
    for (var w = 0; w < weeks; w++) {
      var wk = P.addDays(monday, w * 7);
      for (var i = 0; i < 4; i++) {
        if (!f['on-' + i].checked) continue;
        var type = f['type-' + i].value, dow = Number(f['dow-' + i].value);
        var offset = (dow + 6) % 7;
        var due = P.addDays(wk, offset); due.setHours(23, 55, 0, 0);
        if (due.getTime() <= now) { skipped++; continue; }
        state.tasks.push({
          id: uid(), subjectId: sid, title: type + ' · semana del ' + F.fecha.format(wk), type: type,
          due: due.toISOString(), estHours: Math.max(0.5, num(f['h-' + i].value, P.DEFAULT_HOURS_BY_TYPE[type])),
          spentHours: 0, done: false, completedAt: null, createdAt: new Date().toISOString()
        });
        created++;
      }
    }
    if (!created) { $('#fs-error').textContent = 'No se creó ninguna entrega: revisa las fechas (no se crean entregas ya vencidas).'; return; }
    state.metrics.registrations.push({ ms: Date.now() - started, at: new Date().toISOString(), count: created });
    state.lastSubjectId = sid;
    save();
    closeDialog($('#dlg-semana'));
    toast('Se agregaron ' + created + ' entregas' + (skipped ? ' (se omitieron ' + skipped + ' con fecha pasada)' : '') + '.');
    render();
  }

  // --- Confirmación ---
  var confirmCb = null;
  function confirmar(titulo, texto, ok, cb) {
    $('#dlg-confirm-titulo').textContent = titulo;
    $('#dlg-confirm-texto').textContent = texto;
    $('#dlg-confirm-ok').textContent = ok || 'Sí, continuar';
    confirmCb = cb;
    openDialog($('#dlg-confirm'));
    setTimeout(function () { $('#dlg-confirm .btn-ghost').focus(); }, 40);
  }

  // ===== Acciones =====
  function markBlockDone(taskId, start, end) {
    var t = task(taskId);
    if (!t) return;
    snapshot();
    var minutes = Math.round((end - start) / 60000);
    var now = Date.now();
    // Si el bloque es futuro, se registra como hecho "ahora"
    var realStart = start > now ? now - minutes * 60000 : start;
    state.sessions.push({ id: uid(), taskId: taskId, start: realStart, end: realStart + minutes * 60000, minutes: minutes });
    t.spentHours = Math.round(((t.spentHours || 0) + minutes / 60) * 100) / 100;
    save();
    var restante = Math.max(0, t.estHours - t.spentHours);
    toast('¡Bien! Sumaste ' + fHoras(minutes) + ' a «' + t.title + '».' + (restante <= 0 ? ' Ya completaste las horas estimadas: márcala como entregada.' : ' Plan recalculado.'), 'Deshacer', undo);
    render();
  }

  function toggleDone(id) {
    var t = task(id); if (!t) return;
    snapshot();
    t.done = !t.done;
    t.completedAt = t.done ? new Date().toISOString() : null;
    if (t.done && (t.spentHours || 0) < t.estHours) t.spentHours = t.spentHours || 0;
    save();
    toast(t.done ? 'Entrega marcada como completada.' : 'Entrega marcada como pendiente.', 'Deshacer', undo);
    render();
  }

  function deleteTask(id) {
    var t = task(id); if (!t) return;
    confirmar('Eliminar entrega', '¿Eliminar «' + t.title + '»? Esta acción se puede deshacer justo después.', 'Eliminar', function () {
      snapshot();
      state.tasks = state.tasks.filter(function (x) { return x.id !== id; });
      state.sessions = state.sessions.filter(function (x) { return x.taskId !== id; });
      save(); closeDialog($('#dlg-entrega')); render();
      toast('Entrega eliminada.', 'Deshacer', undo);
    });
  }

  function deleteSubject(id) {
    var s = state.subjects.find(function (x) { return x.id === id; }); if (!s) return;
    var n = state.tasks.filter(function (t) { return t.subjectId === id; }).length;
    confirmar('Eliminar materia', '¿Eliminar «' + s.name + '»' + (n ? ' y sus ' + n + ' entregas' : '') + '?', 'Eliminar', function () {
      snapshot();
      var ids = state.tasks.filter(function (t) { return t.subjectId === id; }).map(function (t) { return t.id; });
      state.subjects = state.subjects.filter(function (x) { return x.id !== id; });
      state.tasks = state.tasks.filter(function (t) { return t.subjectId !== id; });
      state.sessions = state.sessions.filter(function (x) { return ids.indexOf(x.taskId) < 0; });
      if (ui.filtroMateria === id) ui.filtroMateria = '';
      save(); closeDialog($('#dlg-materia')); render();
      toast('Materia eliminada.', 'Deshacer', undo);
    });
  }

  function loadDemo() {
    var apply = function () {
      state = demoState(); save(); ui.weekOffset = 0;
      toast('Datos de demostración cargados: perfil de Andrés.');
      go('inicio');
    };
    if (state.profile && !state.demo && state.tasks.length) {
      confirmar('Cargar demostración', 'Se reemplazarán tus datos actuales por los de demostración. Te recomendamos exportar un respaldo antes.', 'Reemplazar', apply);
    } else apply();
  }

  function deleteAll() {
    confirmar('Borrar todos mis datos', 'Se eliminarán tu perfil, materias, entregas, horario y sesiones de este navegador. No se puede deshacer.', 'Borrar todo', function () {
      localStorage.removeItem(STORAGE_KEY);
      state = emptyState(); planCache = null; undoSnapshot = null;
      toast('Tus datos fueron eliminados de este navegador.');
      go('bienvenida');
    });
  }

  function download(name, content, mime) {
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 500);
  }

  function exportJson() {
    var data = JSON.parse(JSON.stringify(state));
    data.exportedAt = new Date().toISOString(); data.app = 'RutaEstudio'; data.appVersion = APP_VERSION;
    download('rutaestudio-respaldo-' + P.dateKey(new Date()) + '.json', JSON.stringify(data, null, 2), 'application/json');
    toast('Respaldo descargado.');
  }

  function importJson(file) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(reader.result);
        if (!data || !Array.isArray(data.tasks) || !Array.isArray(data.subjects) || !data.schedule) throw new Error('formato');
        confirmar('Importar respaldo', 'Se reemplazarán tus datos actuales por los del archivo (' + data.subjects.length + ' materias, ' + data.tasks.length + ' entregas).', 'Importar', function () {
          var base = emptyState();
          for (var k in base) if (data[k] === undefined) data[k] = base[k];
          delete data.exportedAt; delete data.app; delete data.appVersion;
          state = data; save(); toast('Respaldo importado.'); go(state.profile ? 'inicio' : 'bienvenida');
        });
      } catch (e) { toast('El archivo no es un respaldo válido de RutaEstudio.'); }
    };
    reader.readAsText(file);
  }

  function openFeedback() {
    if (!FEEDBACK_URL || FEEDBACK_URL === '#') {
      toast('Muy pronto habilitaremos el formulario de opinión. ¡Gracias por tu interés!');
      return;
    }
    window.open(FEEDBACK_URL, '_blank', 'noopener');
  }
  function openUrl(u) {
    if (!u || u === '#') { toast('Muy pronto abriremos la lista de espera. ¡Gracias por tu interés!'); return; }
    window.open(u, '_blank', 'noopener');
  }

  // ===== Calendario (.ics y Google Calendar) =====
  function icsDate(t) {
    var d = new Date(t);
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z';
  }
  function icsText(s) { return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
  function fold(line) {
    var out = [], cur = '';
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (unescape(encodeURIComponent(cur + ch)).length > 74) { out.push(cur); cur = ' ' + ch; } else cur += ch;
    }
    out.push(cur);
    return out.join('\r\n');
  }
  function icsCalendar(name, events) {
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//RutaEstudio//MVP ' + APP_VERSION + '//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'X-WR-CALNAME:' + icsText(name), 'X-WR-TIMEZONE:America/Bogota'];
    var stamp = icsDate(Date.now());
    events.forEach(function (ev) {
      lines.push('BEGIN:VEVENT', 'UID:' + ev.uid + '@rutaestudio', 'DTSTAMP:' + stamp, 'DTSTART:' + icsDate(ev.start), 'DTEND:' + icsDate(ev.end),
        'SUMMARY:' + icsText(ev.summary), 'DESCRIPTION:' + icsText(ev.description));
      ev.alarms.forEach(function (a) {
        lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:' + a.trigger, 'DESCRIPTION:' + icsText(a.text), 'END:VALARM');
      });
      lines.push('END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    return lines.map(fold).join('\r\n') + '\r\n';
  }
  function exportIcsEntregas() {
    var now = Date.now();
    var list = state.tasks.filter(function (t) { return !t.done && new Date(t.due).getTime() > now; });
    if (!list.length) { toast('No hay entregas pendientes para exportar.'); return; }
    var events = list.map(function (t) {
      var due = new Date(t.due).getTime(), s = subj(t.subjectId);
      return {
        uid: 'entrega-' + t.id, start: due - 30 * 60000, end: due,
        summary: 'Cierre: ' + t.title + ' (' + s.name + ')',
        description: t.type + ' · ' + s.name + '\nHoras estimadas: ' + t.estHours + '\nCreado con RutaEstudio.',
        alarms: [
          { trigger: '-P3D', text: 'Faltan 3 días: ' + t.title },
          { trigger: '-P1D', text: 'Falta 1 día: ' + t.title }
        ]
      };
    });
    download('rutaestudio-entregas.ics', icsCalendar('RutaEstudio · Entregas', events), 'text/calendar;charset=utf-8');
    toast('Se exportaron ' + events.length + ' entregas con avisos 3 días y 1 día antes.');
  }
  function exportIcsPlan(showGuide) {
    var plan = getPlan();
    var now = Date.now();
    var events = plan.blocks.map(function (b) {
      var t = task(b.taskId), s = subj(t.subjectId);
      return {
        uid: 'bloque-' + b.taskId + '-' + b.start, start: b.start, end: b.end,
        summary: 'Estudiar: ' + t.title, description: s.name + ' · bloque de ' + fHoras(b.minutes) + '\nCierre: ' + fCierre(new Date(t.due).getTime()),
        alarms: [{ trigger: '-PT15M', text: 'En 15 min: ' + t.title }]
      };
    });
    // Se incluyen también los cierres con avisos de 3 días y 1 día
    state.tasks.forEach(function (t) {
      var due = new Date(t.due).getTime();
      if (t.done || due <= now) return;
      events.push({
        uid: 'entrega-' + t.id, start: due - 30 * 60000, end: due, summary: 'Cierre: ' + t.title + ' (' + subj(t.subjectId).name + ')',
        description: 'Fecha límite de entrega.', alarms: [{ trigger: '-P3D', text: 'Faltan 3 días: ' + t.title }, { trigger: '-P1D', text: 'Falta 1 día: ' + t.title }]
      });
    });
    if (!events.length) { toast('No hay bloques ni entregas para exportar.'); return; }
    download('rutaestudio-calendario.ics', icsCalendar('RutaEstudio · Plan de estudio', events), 'text/calendar;charset=utf-8');
    var nb = plan.blocks.length, nc = events.length - nb;
    var resumen = nb + (nb === 1 ? ' bloque de estudio' : ' bloques de estudio') + ' y ' + nc + (nc === 1 ? ' cierre' : ' cierres');
    toast('Listo: ' + resumen + ' en un solo archivo.');
    if (showGuide) { $('#guia-resumen').textContent = 'Se descargó «rutaestudio-calendario.ics» con ' + resumen + '. Ábrelo así:'; openDialog($('#dlg-calendario')); }
  }
  function gcalLink(t) {
    var due = new Date(t.due).getTime(), s = subj(t.subjectId);
    var params = [
      'action=TEMPLATE',
      'text=' + encodeURIComponent('Cierre: ' + t.title + ' (' + s.name + ')'),
      'dates=' + icsDate(due - 30 * 60000) + '/' + icsDate(due),
      'details=' + encodeURIComponent(t.type + ' · ' + s.name + ' · ' + t.estHours + ' h estimadas. Creado con RutaEstudio.'),
      'ctz=America/Bogota'
    ];
    return 'https://calendar.google.com/calendar/render?' + params.join('&');
  }

  // ===== Notificaciones =====
  function notifStatus() {
    if (!('Notification' in window)) return { text: 'Tu navegador no admite notificaciones. Usa la exportación al calendario.', canAsk: false };
    if (Notification.permission === 'granted') return { text: 'Notificaciones activas: te avisaremos 3 días y 1 día antes de cada cierre y antes de cada bloque mientras la app esté abierta.', canAsk: false };
    if (Notification.permission === 'denied') return { text: 'Bloqueaste las notificaciones. Puedes habilitarlas en la configuración del sitio de tu navegador o usar la exportación al calendario.', canAsk: false };
    return { text: 'Activa las notificaciones para recibir avisos 3 días y 1 día antes de cada cierre.', canAsk: true };
  }

  function requestNotif() {
    if (!('Notification' in window)) return;
    Notification.requestPermission().then(function (p) {
      toast(p === 'granted' ? 'Notificaciones activadas.' : 'No se activaron las notificaciones.');
      if (p === 'granted') { notify('RutaEstudio', 'Así se verán tus recordatorios de entregas.', 'prueba'); checkReminders(); }
      render();
    });
  }

  function notify(title, body, tag) {
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.controller) {
        navigator.serviceWorker.ready.then(function (reg) { reg.showNotification(title, { body: body, tag: tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', lang: 'es-CO' }); });
      } else {
        new Notification(title, { body: body, tag: tag, icon: 'icons/icon-192.png', lang: 'es-CO' });
      }
    } catch (e) { /* sin notificaciones */ }
  }

  function checkReminders() {
    if (!state.profile || !('Notification' in window) || Notification.permission !== 'granted') return;
    var now = Date.now(), changed = false;
    state.tasks.forEach(function (t) {
      if (t.done) return;
      var due = new Date(t.due).getTime(), left = due - now;
      if (left <= 0) return;
      var key = null, msg = null;
      if (left <= DAY) { key = t.id + ':1d'; msg = 'Cierra en menos de 1 día (' + fCierre(due) + ').'; }
      else if (left <= 3 * DAY) { key = t.id + ':3d'; msg = 'Cierra en menos de 3 días (' + fCierre(due) + ').'; }
      if (key && !state.notified[key]) {
        state.notified[key] = now; changed = true;
        notify(t.title + ' · ' + subj(t.subjectId).name, msg, key);
      }
    });
    var plan = getPlan();
    plan.blocks.forEach(function (b) {
      var key = 'blk:' + b.taskId + ':' + b.start;
      if (b.start - now <= 10 * 60000 && b.start > now && !state.notified[key]) {
        state.notified[key] = now; changed = true;
        notify('Hora de estudiar', (task(b.taskId) || {}).title + ' · ' + fRango(b.start, b.end), key);
      }
    });
    if (changed) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* */ } }
  }

  // ===== Toast =====
  var toastTimer = null;
  function toast(msg, actionLabel, action) {
    var el = $('#toast');
    el.innerHTML = '<span>' + esc(msg) + '</span>' + (actionLabel ? '<button type="button">' + esc(actionLabel) + '</button>' : '');
    el.hidden = false;
    if (actionLabel) el.querySelector('button').addEventListener('click', function () { el.hidden = true; action(); });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, actionLabel ? 7000 : 4500);
  }

  // ===== Eventos =====
  document.addEventListener('click', function (e) {
    var closeBtn = e.target.closest('[data-close]');
    if (closeBtn) { var dlg = closeBtn.closest('dialog'); if (dlg) closeDialog(dlg); return; }
    var atajo = e.target.closest('[data-atajo]');
    if (atajo) { $('#fe-fecha').value = atajo.getAttribute('data-atajo'); updateCierreTxt(); return; }
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var a = el.getAttribute('data-action');
    var id = el.getAttribute('data-id');
    switch (a) {
      case 'feedback': openFeedback(); break;
      case 'nueva-entrega': openEntrega(null, el.getAttribute('data-subject')); break;
      case 'editar-entrega': openEntrega(id); break;
      case 'toggle-completada': toggleDone(id); break;
      case 'nueva-materia': openMateria(null); break;
      case 'editar-materia': openMateria(id); break;
      case 'semana-tipo': openSemanaTipo(el.getAttribute('data-subject')); break;
      case 'bloque-hecho': markBlockDone(el.getAttribute('data-task'), Number(el.getAttribute('data-start')), Number(el.getAttribute('data-end'))); break;
      case 'semana-prev': ui.weekOffset--; render(); break;
      case 'semana-next': ui.weekOffset++; render(); break;
      case 'semana-hoy': ui.weekOffset = 0; render(); break;
      case 'ver-pasados': ui.showPast = !ui.showPast; render(); var bp = $('.btn-pasados'); if (bp) bp.focus(); break;
      case 'tab': ui.entregasTab = el.getAttribute('data-tab'); render(); var tb = $('#tab-' + ui.entregasTab); if (tb) tb.focus(); break;
      case 'ics-entregas': exportIcsEntregas(); break;
      case 'ics-plan': case 'ics-todo': exportIcsPlan(true); break;
      case 'guia-calendario': openDialog($('#dlg-calendario')); break;
      case 'ver-en-plan': verEnPlan(id); break;
      case 'quitar-resaltado': ui.highlight = null; render(); break;
      case 'horario-ok': state.horarioOk = true; save(); render(); toast('Perfecto. Puedes cambiar tu horario cuando quieras en «Horario».'); break;
      case 'cerrar-novedades': state.seenV2 = true; save(); render(); break;
      case 'lista-espera': openUrl(WAITLIST_URL); break;
      case 'notificaciones': requestNotif(); break;
      case 'exportar-json': exportJson(); break;
      case 'importar-json': $('#file-import').click(); break;
      case 'cargar-demo': loadDemo(); break;
      case 'borrar-todo': deleteAll(); break;
      case 'instalar':
        if (deferredInstall) { deferredInstall.prompt(); deferredInstall.userChoice.then(function () { deferredInstall = null; render(); }); }
        break;
      case 'add-turno': {
        var tgt = scheduleTarget(el.getAttribute('data-scope'), el.getAttribute('data-key'), true);
        tgt.work = tgt.work || [];
        tgt.work.push({ start: '08:00', end: '17:00' });
        state.horarioOk = true;
        save(); render();
        var inputs = $all('input[data-key="' + el.getAttribute('data-key') + '"][data-field="start"]');
        if (inputs.length) inputs[inputs.length - 1].focus();
        break;
      }
      case 'del-turno': {
        var tg = scheduleTarget(el.getAttribute('data-scope'), el.getAttribute('data-key'), true);
        tg.work.splice(Number(el.getAttribute('data-idx')), 1);
        save(); render(); toast('Turno eliminado. Plan recalculado.');
        break;
      }
      case 'reset-dia': delete state.schedule.overrides[el.getAttribute('data-key')]; save(); render(); break;
      case 'reset-semana': {
        var ws = P.addDays(P.startOfWeek(new Date()), ui.horarioSemana * 7);
        for (var i = 0; i < 7; i++) delete state.schedule.overrides[P.dateKey(P.addDays(ws, i))];
        save(); render(); toast('Semana restablecida al horario base.');
        break;
      }
    }
  });

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.closest('#view-horario')) { state.horarioOk = true; onHorarioChange(e); return; }
    var filt = t.getAttribute('data-filter');
    if (filt === 'estado') { ui.filtroEstado = t.value; render(); $('#filtro-estado').focus(); return; }
    if (filt === 'materia') { ui.filtroMateria = t.value; render(); $('#filtro-materia').focus(); return; }
    if (t.closest('#form-entrega')) {
      if (t.name === 'type') {
        if (!feState.hoursTouched) $('#fe-horas').value = P.DEFAULT_HOURS_BY_TYPE[t.value];
        autoTitle();
      }
      if (t.name === 'subjectId') { toggleNuevaMateria(); autoTitle(); }
      if (t.name === 'estHours') feState.hoursTouched = true;
    }
  });
  document.addEventListener('input', function (e) {
    if (e.target.id === 'fe-horas') feState.hoursTouched = true;
    if (e.target.id === 'fe-fecha' || e.target.id === 'fe-hora') updateCierreTxt();
  });

  $('#form-entrega').addEventListener('submit', saveEntrega);
  $('#form-materia').addEventListener('submit', saveMateria);
  $('#form-semana').addEventListener('submit', saveSemanaTipo);
  $('#form-confirm').addEventListener('submit', function (e) {
    e.preventDefault(); closeDialog($('#dlg-confirm'));
    var cb = confirmCb; confirmCb = null; if (cb) cb();
  });
  $('#fe-eliminar').addEventListener('click', function () { deleteTask($('#form-entrega').id.value); });
  $('#fm-eliminar').addEventListener('click', function () { deleteSubject($('#form-materia').id.value); });
  $('#file-import').addEventListener('change', function (e) { if (e.target.files[0]) importJson(e.target.files[0]); e.target.value = ''; });
  $('#dlg-materia').addEventListener('close', function () {
    if (fmCallback && !$('#dlg-materia').open) { /* cancelado */ fmCallback = null; }
  });

  window.addEventListener('hashchange', render);
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); deferredInstall = e; if (ui.view === 'perfil') render(); });
  window.addEventListener('storage', function (e) { if (e.key === STORAGE_KEY) { state = load(); planCache = null; render(); } });

  // Recalcular periódicamente (el plan depende de la hora actual)
  setInterval(function () {
    checkReminders();
    var anyOpen = $all('dialog').some(function (d) { return d.open; });
    var editing = document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if (!anyOpen && !editing) { planCache = null; render(); }
  }, 5 * 60000);
  setInterval(checkReminders, 60000);

  // Service worker (PWA, funciona sin conexión)
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () { /* sin SW */ }); });
  }

  // API mínima para pruebas automatizadas
  window.RutaEstudio = { state: function () { return state; }, render: render, version: APP_VERSION };

  render();
  checkReminders();
})();
