const test = require('node:test');
const assert = require('node:assert/strict');
const { staleIds } = require('../scripts/sync-tblLeads-src');

test('staleIds: prod más nuevo, faltante o copia sin fecha se re-copian', () => {
  const prod = [
    { idLead: 1, updated: '2026-08-25 17:00:24' }, // más nuevo que la copia
    { idLead: 2, updated: '2026-08-21 10:00:00' }, // igual
    { idLead: 3, updated: '2026-08-20 10:00:00' }, // la copia es más nueva
    { idLead: 4, updated: '2026-08-01 00:00:00' }, // falta en la copia
    { idLead: 5, updated: '2026-08-01 00:00:00' }, // copia sin updated
    { idLead: 6, updated: null },                  // prod sin updated: no se toca
  ];
  const copy = [
    { idLead: 1, updated: '2026-08-21 10:25:19' },
    { idLead: 2, updated: '2026-08-21 10:00:00' },
    { idLead: 3, updated: '2026-08-22 10:00:00' },
    { idLead: 5, updated: null },
    { idLead: 6, updated: '2026-08-01 00:00:00' },
  ];
  assert.deepEqual(staleIds(prod, copy), [1, 4, 5]);
});

test('staleIds acepta Date y string mezclados', () => {
  assert.deepEqual(
    staleIds([{ idLead: '7', updated: new Date('2026-09-02T12:00:00') }], [{ idLead: 7, updated: '2026-09-01 12:00:00' }]),
    [7]
  );
});
