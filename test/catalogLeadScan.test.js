require('./helpers/env');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { syncInjurySiteCatalog } = require('../src/migration/injurySiteCatalog');
const { syncAtFaultTypeCatalog } = require('../src/migration/atFaultTypeCatalog');

/** Conexión falsa: responde según el SQL y anota cada consulta. */
function fakeConn({ existing = [], leadVals = [], prodAtFault = [] } = {}) {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      const s = sql.replace(/\s+/g, ' ').trim();
      calls.push({ sql: s, params });
      if (/^SELECT normalized_name FROM/.test(s)) return [existing.map((n) => ({ normalized_name: n }))];
      if (/SELECT DISTINCT TRIM\(v\) AS val/.test(s)) return [leadVals.map((val) => ({ val }))];
      if (/FROM .*refAtFaultTypes/.test(s)) return [prodAtFault];
      if (/^SELECT COUNT\(\*\) AS total/.test(s)) return [[{ total: existing.length }]];
      if (/^INSERT/.test(s)) return [{ affectedRows: params?.[0]?.length ?? 1 }];
      return [[]];
    },
  };
}

const leadScans = (c) => c.calls.filter((q) => /SELECT DISTINCT TRIM\(v\) AS val/.test(q.sql));
const inserts = (c, table) => c.calls.filter((q) => q.sql.startsWith('INSERT') && q.sql.includes(table));

test('injury: scanLeads=false no recorre la tabla de leads ni inserta', async () => {
  const conn = fakeConn({ existing: ['neck'], leadVals: ['Back'] });
  await syncInjurySiteCatalog(conn, conn, { truncate: false, scanLeads: false });
  assert.equal(leadScans(conn).length, 0);
  assert.equal(inserts(conn, 'ref_injury_site').length, 0);
});

test('injury: solo inserta los sitios que faltan, en un único INSERT', async () => {
  const conn = fakeConn({ existing: ['neck', 'back'], leadVals: ['Neck, Back', 'Knee', 'knee'] });
  const res = await syncInjurySiteCatalog(conn, conn, { truncate: false });
  assert.equal(leadScans(conn).length, 1);
  assert.match(leadScans(conn)[0].sql, /CROSS JOIN LATERAL/);
  assert.match(leadScans(conn)[0].sql, /TRIM\(v\) <> ''/);
  const ins = inserts(conn, 'ref_injury_site');
  assert.equal(ins.length, 1);
  assert.deepEqual(ins[0].params, [[['Knee', 'knee']]]);
  assert.equal(res.inserted, 1);
});

test('injury: sin sitios nuevos no inserta nada', async () => {
  const conn = fakeConn({ existing: ['neck'], leadVals: ['Neck'] });
  await syncInjurySiteCatalog(conn, conn, { truncate: false });
  assert.equal(inserts(conn, 'ref_injury_site').length, 0);
});

test('at-fault: scanLeads=false copia el catálogo de prod pero no recorre leads', async () => {
  const conn = fakeConn({ prodAtFault: [{ idAtFaultType: 1, atFaultType: 'Rear End' }], leadVals: ['Other'] });
  await syncAtFaultTypeCatalog(conn, conn, { truncate: false, scanLeads: false });
  assert.equal(leadScans(conn).length, 0);
  assert.equal(inserts(conn, 'ref_at_fault_type').length, 1); // solo el upsert de prod
});

test('at-fault: de los leads solo inserta tipos que faltan, en un único INSERT', async () => {
  const conn = fakeConn({ existing: ['rear end'], leadVals: ['Rear End', 'Side Swipe'] });
  await syncAtFaultTypeCatalog(conn, conn, { truncate: false });
  assert.match(leadScans(conn)[0].sql, /CROSS JOIN LATERAL/);
  assert.match(leadScans(conn)[0].sql, /TRIM\(v\) <> ''/);
  const ins = inserts(conn, 'ref_at_fault_type').filter((q) => q.sql.startsWith('INSERT IGNORE'));
  assert.equal(ins.length, 1);
  assert.deepEqual(ins[0].params, [[['Side Swipe', 'side swipe']]]);
});
