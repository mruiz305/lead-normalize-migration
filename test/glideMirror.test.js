const { test } = require('node:test');
const assert = require('node:assert/strict');
const { flush, sameValue, keepChanged } = require('../src/migration/glideMirror');

function fakeConn() {
  const calls = [];
  return {
    calls,
    beginTransaction: async () => calls.push('BEGIN'),
    commit: async () => calls.push('COMMIT'),
    rollback: async () => calls.push('ROLLBACK'),
    query: async (sql, params) => {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      return [{}];
    },
  };
}

const SPEC = {
  table: 'lead_legal_clinical_status',
  columns: ['glide_status_id', 'id_lead', 'legal_status'],
  uniqueLead: true,
};

test('flush uniqueLead: borra Id reasignados antes del upsert', async () => {
  const conn = fakeConn();
  await flush(conn, SPEC, [
    [8553, 436563, 'Confirmed'],
    [8554, 441244, 'CONFIRMED'],
  ]);

  assert.equal(conn.calls[0], 'BEGIN');
  const del = conn.calls[1];
  assert.match(del.sql, /^DELETE FROM .*lead_legal_clinical_status/);
  assert.match(del.sql, /\(glide_status_id, id_lead\) NOT IN \(\(\?, \?\), \(\?, \?\)\)/);
  assert.deepEqual(del.params, [
    [8553, 8554],
    [436563, 441244],
    8553, 436563,
    8554, 441244,
  ]);
  assert.match(conn.calls[2].sql, /^INSERT INTO .*ON DUPLICATE KEY UPDATE/);
  assert.equal(conn.calls[3], 'COMMIT');
});

test('flush sin uniqueLead: solo upsert', async () => {
  const conn = fakeConn();
  await flush(conn, { ...SPEC, uniqueLead: false }, [[1, 10, 'x']]);
  assert.deepEqual(
    conn.calls.filter((c) => typeof c === 'object').map((c) => c.sql.split(' ')[0]),
    ['INSERT']
  );
});

test('flush: rollback si falla la escritura', async () => {
  const conn = fakeConn();
  conn.query = async () => {
    throw new Error("Duplicate entry '436563'");
  };
  await assert.rejects(flush(conn, SPEC, [[8553, 436563, 'Confirmed']]), /Duplicate/);
  assert.deepEqual(conn.calls, ['BEGIN', 'ROLLBACK']);
});

test('sameValue: compara por valor, no por tipo de driver', () => {
  assert.equal(sameValue(null, undefined), true);
  assert.equal(sameValue(null, 0), false);
  assert.equal(sameValue('123.40', 123.4), true);
  assert.equal(sameValue('007', '7'), false);
  assert.equal(sameValue('Confirmed', 'CONFIRMED'), false);
  assert.equal(sameValue(new Date('2026-11-01T10:00:00Z'), new Date('2026-11-01T10:00:00Z')), true);
  assert.equal(sameValue(new Date('2026-11-01T10:00:00Z'), new Date('2026-11-01T10:00:01Z')), false);
  assert.equal(sameValue(true, 1), true);
});

function fakeTarget(localRows) {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      const ids = new Set(params[0]);
      return [localRows.filter((r) => ids.has(r.glide_status_id))];
    },
  };
}

const MIRROR = {
  table: 'lead_legal_clinical_status',
  columns: ['glide_status_id', 'id_lead', 'legal_status', 'row_changed_at'],
  uniqueLead: true,
};

test('keepChanged: omite filas iguales aunque row_changed_at cambie', async () => {
  const conn = fakeTarget([
    { glide_status_id: 1, id_lead: 10, legal_status: 'CONFIRMED', row_changed_at: new Date('2026-11-24T15:00:00Z') },
    { glide_status_id: 2, id_lead: 20, legal_status: 'PENDING', row_changed_at: new Date('2026-11-24T15:00:00Z') },
  ]);
  const later = new Date('2026-11-24T15:48:00Z');
  const rows = [
    [1, 10, 'CONFIRMED', later], // igual: Glide solo reescribió la fila
    [2, 20, 'CONFIRMED', later], // cambió el estado
    [3, 30, 'PENDING', later], // nueva
  ];
  const out = await keepChanged(conn, MIRROR, rows);
  assert.deepEqual(out.map((r) => r[0]), [2, 3]);
  assert.equal(conn.calls.length, 1);
  assert.match(conn.calls[0].sql, /^SELECT .* FROM .*lead_legal_clinical_status.* WHERE glide_status_id IN \(\?\)$/);
});

test('keepChanged: una fila que pasó a otro lead se escribe', async () => {
  const conn = fakeTarget([{ glide_status_id: 1, id_lead: 10, legal_status: 'X', row_changed_at: null }]);
  const out = await keepChanged(conn, MIRROR, [[1, 99, 'X', null]]);
  assert.deepEqual(out, [[1, 99, 'X', null]]);
});

test('keepChanged: lote vacío no consulta', async () => {
  const conn = fakeTarget([]);
  assert.deepEqual(await keepChanged(conn, MIRROR, []), []);
  assert.equal(conn.calls.length, 0);
});
