/* Pruebas del motor de planificación de RutaEstudio (Node, sin dependencias).
 * Ejecutar: node tests/planner.test.js   (o: npm test)
 */
'use strict';
const assert = require('assert');
const P = require('../planner.js');

let ok = 0, fail = 0;
function test(name, fn) {
  try { fn(); ok++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + '\n    ' + e.message); }
}
const HOUR = 3600000;
// Lunes 7 de diciembre de 2026, 8:00 a. m. (hora local)
const NOW = new Date(2026, 11, 7, 8, 0).getTime();
function sched(work, maxStudy, extra) {
  const days = {};
  for (let d = 0; d < 7; d++) days[d] = { work: work, maxStudy: maxStudy };
  return Object.assign({ days, overrides: {}, preferred: 'noche', earliest: '06:00', latest: '23:00', safetyHours: 3, bufferMin: 30 }, extra || {});
}
const OFICINA = sched([{ start: '08:00', end: '17:00' }], 2);
function due(daysAhead, hh, mm) { const d = new Date(NOW); d.setDate(d.getDate() + daysAhead); d.setHours(hh, mm || 0, 0, 0); return d.toISOString(); }
function T(id, d, est, extra) { return Object.assign({ id, subjectId: 's1', title: id, type: 'Foro', due: d, estHours: est, spentHours: 0, done: false }, extra || {}); }
function overlaps(a, b) { return a.start < b.end && b.start < a.end; }

console.log('Utilidades');
test('toMin y fromMin convierten horas', () => { assert.strictEqual(P.toMin('08:30'), 510); assert.strictEqual(P.fromMin(510), '08:30'); });
test('formatHours escribe horas y minutos', () => { assert.strictEqual(P.formatHours(90), '1 h 30 min'); assert.strictEqual(P.formatHours(120), '2 h'); assert.strictEqual(P.formatHours(45), '45 min'); });
test('startOfWeek empieza el lunes', () => { const s = P.startOfWeek(new Date(2026, 11, 10)); assert.strictEqual(s.getDay(), 1); assert.strictEqual(s.getDate(), 7); });
test('horas por defecto según el tipo de entrega', () => { assert.strictEqual(P.DEFAULT_HOURS_BY_TYPE['Trabajo escrito'], 5); assert.strictEqual(P.DEFAULT_HOURS_BY_TYPE['Foro'], 1.5); });

console.log('Disponibilidad');
test('el turno de trabajo reduce el tiempo libre del día', () => {
  const libre = P.dayAvailability(sched([], 24), new Date(2026, 11, 8)).freeMin;
  const conTurno = P.dayAvailability(OFICINA, new Date(2026, 11, 8)).freeMin;
  assert.ok(conTurno < libre, conTurno + ' < ' + libre);
});
test('la disponibilidad respeta el máximo diario de estudio', () => { assert.strictEqual(P.dayAvailability(OFICINA, new Date(2026, 11, 8)).availableMin, 120); });
test('un turno que cruza la medianoche no deja estudiar de madrugada', () => {
  const s = sched([{ start: '22:00', end: '06:00' }], 8);
  const libres = P.freeIntervals(s, new Date(2026, 11, 8), Object.assign({}, P.DEFAULTS, { bufferMin: 0 }));
  const dia = new Date(2026, 11, 8).getTime();
  assert.ok(libres.length > 0, 'debe haber huecos libres de día');
  libres.forEach((iv) => { assert.ok(iv[0] >= dia + 6 * HOUR && iv[1] <= dia + 22 * HOUR, 'hueco libre dentro del turno nocturno'); });
});

console.log('Plan semanal');
const tareas = [T('foro', due(3, 23, 55), 1.5), T('trabajo', due(6, 23, 55), 5)];
const r = P.plan({ now: NOW, schedule: OFICINA, tasks: tareas });
test('asigna todas las horas cuando hay tiempo suficiente', () => {
  const foro = r.blocks.filter((b) => b.taskId === 'foro').reduce((a, b) => a + b.minutes, 0);
  const trab = r.blocks.filter((b) => b.taskId === 'trabajo').reduce((a, b) => a + b.minutes, 0);
  assert.strictEqual(foro, 90); assert.strictEqual(trab, 300);
});
test('los bloques duran entre 30 min y 2 h', () => { r.blocks.forEach((b) => assert.ok(b.minutes >= 30 && b.minutes <= 120, b.minutes)); });
test('ningún bloque choca con el horario laboral', () => {
  r.blocks.forEach((b) => {
    const d = new Date(b.start); const w = { start: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 8).getTime(), end: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 17).getTime() };
    assert.ok(!overlaps(b, w), 'bloque dentro del trabajo');
  });
});
test('los bloques terminan antes del cierre menos el margen de seguridad', () => {
  r.blocks.forEach((b) => { const t = tareas.find((x) => x.id === b.taskId); if (!b.inMargin) assert.ok(b.end <= new Date(t.due).getTime() - 3 * HOUR); });
});
test('no hay bloques en el pasado', () => { r.blocks.forEach((b) => assert.ok(b.start >= NOW)); });
test('los bloques de estudio no se solapan entre sí', () => { for (let i = 1; i < r.blocks.length; i++) assert.ok(r.blocks[i].start >= r.blocks[i - 1].end); });
test('no se supera el máximo diario de estudio', () => {
  const porDia = {}; r.blocks.forEach((b) => { const k = P.dateKey(b.start); porDia[k] = (porDia[k] || 0) + b.minutes; });
  Object.values(porDia).forEach((m) => assert.ok(m <= 120, m));
});

console.log('Semáforo de riesgo');
test('verde cuando cabe con holgura', () => { const x = P.plan({ now: NOW, schedule: OFICINA, tasks: [T('a', due(10, 23, 55), 2)] }); assert.strictEqual(x.tasks.a.risk, 'verde'); });
test('amarillo cuando cierra en menos de 72 h', () => { const x = P.plan({ now: NOW, schedule: OFICINA, tasks: [T('a', due(2, 23, 55), 1)] }); assert.strictEqual(x.tasks.a.risk, 'amarillo'); });
test('rojo y faltante cuando no cabe antes del cierre', () => {
  const x = P.plan({ now: NOW, schedule: OFICINA, tasks: [T('a', due(1, 23, 55), 10)] });
  assert.strictEqual(x.tasks.a.risk, 'rojo'); assert.ok(x.tasks.a.missingMin > 0); assert.strictEqual(x.shortfalls.length, 1); assert.ok(x.shortfalls[0].suggestions.length >= 3);
});
test('rojo como vencida cuando el cierre ya pasó', () => { const x = P.plan({ now: NOW, schedule: OFICINA, tasks: [T('a', due(-1, 23, 55), 2)] }); assert.strictEqual(x.tasks.a.risk, 'rojo'); assert.strictEqual(x.tasks.a.overdue, true); });
test('las entregas completadas no reciben bloques', () => { const x = P.plan({ now: NOW, schedule: OFICINA, tasks: [T('a', due(5, 23, 55), 3, { done: true })] }); assert.strictEqual(x.blocks.length, 0); assert.strictEqual(x.tasks.a.risk, 'completada'); });
test('las horas ya invertidas reducen lo que se planifica', () => { const x = P.plan({ now: NOW, schedule: OFICINA, tasks: [T('a', due(8, 23, 55), 4, { spentHours: 3 })] }); assert.strictEqual(x.blocks.reduce((a, b) => a + b.minutes, 0), 60); });
test('el semáforo de la materia toma el peor color de sus entregas', () => {
  const ts = [T('a', due(10, 23, 55), 2), T('b', due(1, 23, 55), 10)];
  const x = P.plan({ now: NOW, schedule: OFICINA, tasks: ts });
  assert.deepStrictEqual(P.subjectRisk('s1', ts, x), { risk: 'rojo', pending: 2 });
});

console.log('\n' + ok + ' pruebas correctas, ' + fail + ' fallidas');
process.exit(fail ? 1 : 0);
