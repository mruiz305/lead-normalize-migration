const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { copyTableData, recreateTableFromSource } = require('../src/steps/copyLegacyOpsTables');

function fakeSource(rows) {
  const sql = [];
  return {
    sql,
    async query(q) {
      sql.push(q);
      if (/KEY_COLUMN_USAGE/.test(q)) return [[]]; // sin PK
      if (/COUNT\(\*\)/.test(q)) return [[{ c: rows.length }]];
      if (/TABLE_TYPE/.test(q)) return [[{ t: 'VIEW' }]];
      if (/information_schema\.COLUMNS/.test(q)) {
        return [[{ COLUMN_NAME: 'idLead', COLUMN_TYPE: 'int', DATA_TYPE: 'int', IS_NULLABLE: 'NO', EXTRA: '' }]];
      }
      return [[]];
    },
    connection: {
      query: (q) => {
        sql.push(q);
        return { stream: () => Readable.from(rows) };
      },
    },
    destroy() { this.destroyed = true; },
  };
}

function fakeTarget({ failInsert = false } = {}) {
  const t = { ids: [], sql: [] };
  t.query = async (q, params) => {
    t.sql.push(q);
    if (/^INSERT/.test(q)) {
      if (failInsert) throw new Error('insert falló');
      t.ids.push(...params);
    }
    return [{}];
  };
  return t;
}

const rows = Array.from({ length: 25 }, (_, i) => ({ idLead: i + 1 }));

test('origen sin PK: cada fila se copia una sola vez y no se usa OFFSET', async () => {
  const src = fakeSource(rows);
  const tgt = fakeTarget();
  assert.equal(await copyTableData(src, tgt, 'vLogReportLeadsArchive', 10), 25);
  assert.deepEqual(tgt.ids, rows.map((r) => r.idLead));
  assert.equal(tgt.sql.filter((q) => /^INSERT/.test(q)).length, 3);
  assert.ok(!src.sql.some((q) => /OFFSET/i.test(q)));
});

test('origen sin PK: si falla el INSERT se corta la conexión y el error sale', async () => {
  const src = fakeSource(rows);
  await assert.rejects(copyTableData(src, fakeTarget({ failInsert: true }), 'vLogReportLeadsArchive', 10), /insert falló/);
  assert.equal(src.destroyed, true);
});

test('la vista del archivo se materializa con PRIMARY KEY', async () => {
  const tgt = fakeTarget();
  await recreateTableFromSource(fakeSource(rows), tgt, 'vLogReportLeadsArchive');
  assert.match(tgt.sql.find((q) => /^CREATE TABLE/.test(q)), /PRIMARY KEY \(`idLead`\)/);
});
