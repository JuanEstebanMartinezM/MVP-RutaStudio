/*
 * RutaEstudio - Motor de planificación (lógica pura, sin DOM).
 * Funciona en el navegador (window.RutaPlanner) y en Node (require('./planner.js')).
 *
 * Idea general:
 *  1. Para cada día entre hoy y el último cierre pendiente se calculan los "huecos libres":
 *     ventana de estudio [hora más temprana, hora más tardía] menos los turnos de trabajo
 *     (incluye turnos que cruzan la medianoche y un tiempo de desplazamiento/descanso).
 *  2. Los huecos se ordenan dando prioridad a la franja preferida (mañana/tarde/noche).
 *  3. Se recorren los días en orden y, en cada hueco, se asigna la entrega pendiente con
 *     el cierre más próximo (EDF); desempate: más horas restantes primero.
 *     Bloques de 30 min a 2 h, con pausa entre bloques, sin pasar el máximo diario y
 *     terminando antes del cierre menos el margen de seguridad.
 *  4. Lo que no cupo se intenta ubicar usando el margen de seguridad (queda "justo").
 *  5. Lo que aún no cabe se reporta como faltante (semáforo rojo) con sugerencias.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RutaPlanner = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MIN = 60000;
  var HOUR = 60 * MIN;

  var DEFAULTS = {
    minBlock: 30,      // minutos
    maxBlock: 120,     // minutos
    breakMin: 15,      // pausa entre bloques consecutivos
    slotMin: 15,       // granularidad de horarios
    safetyHours: 3,    // terminar al menos X horas antes del cierre
    bufferMin: 30,     // desplazamiento / descanso antes y después del trabajo
    horizonMaxDays: 70
  };

  // Franjas en minutos desde medianoche
  var BANDS = {
    manana: [300, 720],   // 05:00 - 12:00
    tarde: [720, 1080],   // 12:00 - 18:00
    noche: [1080, 1440]   // 18:00 - 24:00
  };

  var DEFAULT_HOURS_BY_TYPE = {
    'Foro': 1.5,
    'Quiz': 2,
    'Lectura': 2,
    'Trabajo escrito': 5,
    'Parcial': 4,
    'Otro': 2
  };

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function toMin(hhmm) {
    if (hhmm === undefined || hhmm === null || hhmm === '') return null;
    var p = String(hhmm).split(':');
    var h = Number(p[0]), m = Number(p[1] || 0);
    if (isNaN(h) || isNaN(m)) return null;
    return h * 60 + m;
  }

  function fromMin(m) {
    m = ((m % 1440) + 1440) % 1440;
    return pad(Math.floor(m / 60)) + ':' + pad(m % 60);
  }

  function dateKey(d) {
    d = new Date(d);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function startOfDay(d) {
    d = new Date(d);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function addDays(d, n) {
    d = new Date(d);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  }

  // Lunes de la semana de la fecha dada
  function startOfWeek(d) {
    var s = startOfDay(d);
    var dow = (s.getDay() + 6) % 7; // 0 = lunes
    return addDays(s, -dow);
  }

  function atMinutes(day, mins) {
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, mins).getTime();
  }

  function merge(opts) {
    var o = {};
    for (var k in DEFAULTS) o[k] = DEFAULTS[k];
    if (opts) for (var j in opts) if (opts[j] !== undefined && opts[j] !== null) o[j] = opts[j];
    return o;
  }

  // Configuración efectiva de un día: semana concreta (override) o horario base
  function dayConfig(schedule, day) {
    var base = (schedule && schedule.days && schedule.days[day.getDay()]) || { work: [], maxStudy: 0 };
    var ov = schedule && schedule.overrides && schedule.overrides[dateKey(day)];
    if (!ov) return base;
    return {
      work: ov.work !== undefined ? ov.work : base.work,
      maxStudy: ov.maxStudy !== undefined ? ov.maxStudy : base.maxStudy
    };
  }

  // Intervalos absolutos (ms) de trabajo que pueden tocar el día dado
  function workIntervals(schedule, day, bufferMin) {
    var res = [];
    for (var off = -1; off <= 1; off++) {
      var d = addDays(day, off);
      var cfg = dayConfig(schedule, d);
      var work = cfg.work || [];
      for (var i = 0; i < work.length; i++) {
        var s = toMin(work[i].start), e = toMin(work[i].end);
        if (s === null || e === null || s === e) continue;
        if (e <= s) e += 1440; // cruza la medianoche
        res.push([atMinutes(d, s - bufferMin), atMinutes(d, e + bufferMin)]);
      }
    }
    return res;
  }

  function subtract(intervals, cut) {
    var out = [];
    for (var i = 0; i < intervals.length; i++) {
      var a = intervals[i];
      if (cut[1] <= a[0] || cut[0] >= a[1]) { out.push(a); continue; }
      if (cut[0] > a[0]) out.push([a[0], cut[0]]);
      if (cut[1] < a[1]) out.push([cut[1], a[1]]);
    }
    return out;
  }

  function ceilToSlot(t, day, slotMin) {
    var base = day.getTime();
    var slot = slotMin * MIN;
    return base + Math.ceil((t - base) / slot) * slot;
  }

  // Huecos libres para estudiar en un día (sin contar lo ya planificado)
  function freeIntervals(schedule, day, opts, fromTime) {
    var o = merge(opts);
    var earliest = toMin(schedule.earliest);
    var latest = toMin(schedule.latest);
    if (earliest === null) earliest = 360;
    if (latest === null || latest === 0) latest = 1440;
    if (latest <= earliest) latest = 1440;
    var free = [[atMinutes(day, earliest), atMinutes(day, latest)]];
    var work = workIntervals(schedule, day, o.bufferMin);
    for (var i = 0; i < work.length; i++) free = subtract(free, work[i]);
    var res = [];
    for (var j = 0; j < free.length; j++) {
      var s = free[j][0], e = free[j][1];
      if (fromTime && e <= fromTime) continue;
      if (fromTime && s < fromTime) s = fromTime;
      s = ceilToSlot(s, day, o.slotMin);
      if (e - s >= o.minBlock * MIN) res.push([s, e]);
    }
    return res;
  }

  function sumMin(intervals) {
    var t = 0;
    for (var i = 0; i < intervals.length; i++) t += intervals[i][1] - intervals[i][0];
    return Math.round(t / MIN);
  }

  // Minutos disponibles de estudio en un día = min(huecos libres, máximo diario)
  function dayAvailability(schedule, day, opts) {
    var d = startOfDay(day);
    var cfg = dayConfig(schedule, d);
    var freeMin = sumMin(freeIntervals(schedule, d, opts));
    var capMin = Math.round((Number(cfg.maxStudy) || 0) * 60);
    return { freeMin: freeMin, capMin: capMin, availableMin: Math.min(freeMin, capMin) };
  }

  // Divide los huecos por franja y los ordena: primero la franja preferida
  function orderByPreference(intervals, day, preferred) {
    var pieces = [];
    var bounds = [0, 300, 720, 1080, 1440, 1440 + 300];
    for (var i = 0; i < intervals.length; i++) {
      var s = intervals[i][0], e = intervals[i][1];
      for (var b = 0; b < bounds.length - 1; b++) {
        var bs = atMinutes(day, bounds[b]), be = atMinutes(day, bounds[b + 1]);
        var ps = Math.max(s, bs), pe = Math.min(e, be);
        if (pe > ps) {
          var mid = (ps - day.getTime()) / MIN;
          var band = mid < 300 ? 'madrugada' : mid < 720 ? 'manana' : mid < 1080 ? 'tarde' : 'noche';
          pieces.push({ s: ps, e: pe, band: band });
        }
      }
    }
    // Fusionar piezas contiguas del mismo tipo (preferida / no preferida) para no cortar bloques
    var merged = [];
    for (var k = 0; k < pieces.length; k++) {
      var p = pieces[k];
      p.pref = p.band === preferred;
      var last = merged[merged.length - 1];
      if (last && last.e === p.s && last.pref === p.pref) last.e = p.e;
      else merged.push(p);
    }
    pieces = merged;
    pieces.sort(function (a, b) {
      var pa = a.pref ? 0 : 1;
      var pb = b.pref ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return a.s - b.s;
    });
    return pieces;
  }

  function roundDownSlot(min, slotMin) { return Math.floor(min / slotMin) * slotMin; }
  function roundUpSlot(min, slotMin) { return Math.ceil(min / slotMin) * slotMin; }

  function desiredBlock(remainingMin, o) {
    var need = Math.max(o.minBlock, roundUpSlot(remainingMin, o.slotMin));
    if (need <= o.maxBlock) return need;
    if (need - o.maxBlock < o.minBlock) return need - o.minBlock; // evita dejar una cola menor a 30 min
    return o.maxBlock;
  }

  function allocate(days, work, deadlineOf, o, inMargin, blocks) {
    for (var di = 0; di < days.length; di++) {
      var day = days[di];
      for (var si = 0; si < day.segments.length; si++) {
        var seg = day.segments[si];
        var cursor = seg.s;
        var guard = 0;
        while (cursor < seg.e && guard++ < 200) {
          var capLeft = day.capMin - day.usedMin;
          if (capLeft < o.minBlock) break;
          var candidates = work.filter(function (t) { return t.remaining > 0 && deadlineOf(t) > cursor; });
          if (!candidates.length) break;
          candidates.sort(function (a, b) {
            if (a.due !== b.due) return a.due - b.due;        // EDF
            return b.remaining - a.remaining;                  // desempate
          });
          var chosen = null, len = 0;
          for (var c = 0; c < candidates.length; c++) {
            var t = candidates[c];
            var want = desiredBlock(t.remaining, o);
            var limit = Math.min(want, (seg.e - cursor) / MIN, capLeft, (deadlineOf(t) - cursor) / MIN);
            limit = roundDownSlot(limit, o.slotMin);
            if (limit >= o.minBlock) { chosen = t; len = limit; break; }
          }
          if (!chosen) break;
          var start = cursor, end = cursor + len * MIN;
          blocks.push({
            id: chosen.id + '@' + start,
            taskId: chosen.id,
            subjectId: chosen.subjectId,
            start: start,
            end: end,
            minutes: len,
            inMargin: !!inMargin
          });
          chosen.remaining = Math.max(0, chosen.remaining - len);
          chosen.planned += len;
          if (inMargin) chosen.usesMargin = true;
          if (!chosen.finish || end > chosen.finish) chosen.finish = end;
          day.usedMin += len;
          cursor = end + o.breakMin * MIN;
        }
        seg.s = Math.min(Math.max(cursor, seg.s), seg.e);
      }
    }
  }

  /**
   * Calcula el plan.
   * @param {Object} input
   *   now: Date|number
   *   tasks: [{id, subjectId, title, due (ISO|ms), estHours, spentHours, done}]
   *   subjects: [{id, name}]
   *   schedule: {days:{0..6:{work:[{start,end}], maxStudy}}, overrides:{'YYYY-MM-DD':{...}},
   *              preferred:'manana'|'tarde'|'noche', earliest:'HH:MM', latest:'HH:MM',
   *              safetyHours, bufferMin}
   *   usedByDay: {'YYYY-MM-DD': minutos ya estudiados (sesiones registradas)}
   *   options: sobrescribe DEFAULTS
   */
  function plan(input) {
    var now = new Date(input.now || Date.now()).getTime();
    var schedule = input.schedule || { days: {} };
    var o = merge(input.options);
    if (schedule.safetyHours !== undefined && (!input.options || input.options.safetyHours === undefined)) o.safetyHours = Number(schedule.safetyHours);
    if (schedule.bufferMin !== undefined && (!input.options || input.options.bufferMin === undefined)) o.bufferMin = Number(schedule.bufferMin);
    var usedByDay = input.usedByDay || {};
    var tasks = input.tasks || [];

    var info = {};
    var work = [];
    var lastDue = now;
    tasks.forEach(function (t) {
      var due = new Date(t.due).getTime();
      var est = Math.round((Number(t.estHours) || 0) * 60);
      var spent = Math.round((Number(t.spentHours) || 0) * 60);
      var remaining = Math.max(0, est - spent);
      var item = {
        id: t.id, subjectId: t.subjectId, due: due,
        remaining: remaining, initialRemaining: remaining,
        planned: 0, usesMargin: false, finish: null
      };
      info[t.id] = item;
      if (!t.done && due > now && remaining > 0) {
        work.push(item);
        if (due > lastDue) lastDue = due;
      }
    });

    // Construir días del horizonte
    var today = startOfDay(now);
    var nDays = Math.min(o.horizonMaxDays, Math.ceil((lastDue - today.getTime()) / (24 * HOUR)) + 1);
    var days = [];
    for (var i = 0; i < Math.max(nDays, 1); i++) {
      var day = addDays(today, i);
      var cfg = dayConfig(schedule, day);
      var key = dateKey(day);
      var cap = Math.round((Number(cfg.maxStudy) || 0) * 60) - (usedByDay[key] || 0);
      var free = freeIntervals(schedule, day, o, i === 0 ? now : null);
      days.push({
        key: key,
        date: day,
        capMin: Math.max(0, cap),
        usedMin: 0,
        freeMin: sumMin(free),
        segments: orderByPreference(free, day, schedule.preferred || 'noche')
      });
    }

    var blocks = [];
    // Pasada 1: respetando el margen de seguridad
    allocate(days, work, function (t) { return t.due - o.safetyHours * HOUR; }, o, false, blocks);
    // Pasada 2: lo que falta, usando el margen (queda "justo")
    if (work.some(function (t) { return t.remaining > 0; })) {
      allocate(days, work, function (t) { return t.due; }, o, true, blocks);
    }
    blocks.sort(function (a, b) { return a.start - b.start; });

    // Evaluación de riesgo
    var results = {};
    var shortfalls = [];
    tasks.forEach(function (t) {
      var it = info[t.id];
      var r = {
        taskId: t.id,
        remainingMin: it.initialRemaining,
        plannedMin: it.planned,
        missingMin: 0,
        finish: it.finish,
        usesMargin: it.usesMargin,
        risk: 'verde',
        reason: 'Cabe con holgura'
      };
      if (t.done) { r.risk = 'completada'; r.reason = 'Completada'; r.remainingMin = 0; }
      else if (it.due <= now) {
        r.risk = 'rojo'; r.reason = 'Vencida sin completar'; r.missingMin = it.initialRemaining; r.overdue = true;
      } else if (it.initialRemaining === 0) {
        r.risk = 'verde'; r.reason = 'Lista: márcala como completada cuando la envíes';
      } else if (it.remaining > 0) {
        r.risk = 'rojo'; r.missingMin = it.remaining;
        r.reason = 'No cabe antes del cierre';
      } else if (it.usesMargin) {
        r.risk = 'amarillo'; r.reason = 'Cabe justo: usa tu margen de seguridad';
      } else if (it.due - now < 72 * HOUR) {
        r.risk = 'amarillo'; r.reason = 'Cierra en menos de 72 h y tiene trabajo pendiente';
      } else if (it.finish && it.due - it.finish < 24 * HOUR) {
        r.risk = 'amarillo'; r.reason = 'Cabe justo: terminas menos de 24 h antes del cierre';
      }
      results[t.id] = r;
      if (r.risk === 'rojo' && !r.overdue) {
        shortfalls.push({
          taskId: t.id,
          missingMin: r.missingMin,
          due: it.due,
          suggestions: suggestionsFor(days, it, r.missingMin, o, schedule)
        });
      }
    });

    return {
      now: now,
      blocks: blocks,
      tasks: results,
      shortfalls: shortfalls,
      days: days.map(function (d) {
        return { key: d.key, capMin: d.capMin, usedMin: d.usedMin, freeMin: d.freeMin };
      }),
      options: o
    };
  }

  function suggestionsFor(days, task, missingMin, o, schedule) {
    var s = [];
    // Tiempo libre que quedó sin usar por el tope diario antes del cierre
    var blockedByCap = 0;
    for (var i = 0; i < days.length; i++) {
      var d = days[i];
      if (d.date.getTime() > task.due) break;
      var left = 0;
      d.segments.forEach(function (seg) {
        var e = Math.min(seg.e, task.due);
        if (e > seg.s) left += (e - seg.s) / MIN;
      });
      if (d.usedMin >= d.capMin) blockedByCap += left;
    }
    if (blockedByCap >= 30) {
      s.push('Sube tus horas máximas de estudio en algunos días: hay ' + formatHours(Math.min(blockedByCap, missingMin * 2)) +
        ' libres antes del cierre que tu tope diario no te deja usar.');
    }
    s.push('Amplía tu franja de estudio (hora más temprana o más tardía) o reduce el margen de seguridad (' + o.safetyHours + ' h).');
    s.push('Si ya avanzaste, registra las horas invertidas o ajusta la estimación.');
    s.push('Prioriza esta entrega hoy y, si no alcanzas, habla a tiempo con tu tutor.');
    return s;
  }

  function formatHours(min) {
    var h = Math.floor(min / 60), m = Math.round(min % 60);
    if (h && m) return h + ' h ' + m + ' min';
    if (h) return h + ' h';
    return m + ' min';
  }

  var RISK_ORDER = { rojo: 3, amarillo: 2, verde: 1, completada: 0 };

  // Riesgo agregado por materia = el peor de sus entregas pendientes
  function subjectRisk(subjectId, tasks, result) {
    var worst = 'verde', pending = 0;
    tasks.forEach(function (t) {
      if (t.subjectId !== subjectId) return;
      var r = result.tasks[t.id];
      if (!r || r.risk === 'completada') return;
      pending++;
      if (RISK_ORDER[r.risk] > RISK_ORDER[worst]) worst = r.risk;
    });
    return { risk: worst, pending: pending };
  }

  return {
    plan: plan,
    dayAvailability: dayAvailability,
    freeIntervals: freeIntervals,
    workIntervals: workIntervals,
    dayConfig: dayConfig,
    subjectRisk: subjectRisk,
    formatHours: formatHours,
    toMin: toMin,
    fromMin: fromMin,
    dateKey: dateKey,
    startOfDay: startOfDay,
    startOfWeek: startOfWeek,
    addDays: addDays,
    DEFAULTS: DEFAULTS,
    BANDS: BANDS,
    DEFAULT_HOURS_BY_TYPE: DEFAULT_HOURS_BY_TYPE,
    RISK_ORDER: RISK_ORDER
  };
});
