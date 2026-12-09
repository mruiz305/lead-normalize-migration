require('./helpers/env');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { planLeadConflictSync, RESERVE_ID } = require('../src/migration/leadConflictSync');

function row(partial) {
  return {
    Id: 1,
    IdLead: 10,
    isConflictCase: 1,
    isCaseResolved: 0,
    createdAt: new Date('2026-12-08T23:57:35Z'),
    createdBy: 'system',
    updatedAt: null,
    row_changed_at: new Date('2026-12-08T23:57:35Z'),
    updatedBy: null,
    idMaestro: 1,
    ...partial,
  };
}

describe('planLeadConflictSync', () => {
  it('inserta lo que falta en TNFG y no reescribe lo igual', () => {
    const prod = [row({ Id: 12793, IdLead: 638199, idMaestro: 12793 }), row({ Id: 2, IdLead: 20 })];
    const tnfg = [row({ Id: 2, IdLead: 20 })];
    const plan = planLeadConflictSync(prod, tnfg);
    assert.deepEqual(plan.park, []);
    assert.deepEqual(plan.upserts.map((r) => r.Id), [12793]);
  });

  it('actualiza la fila de prod cuando cambió el lead o el resuelto', () => {
    const prod = [row({ Id: 5, IdLead: 50, isCaseResolved: 1 })];
    const tnfg = [row({ Id: 5, IdLead: 50, isCaseResolved: 0 })];
    const plan = planLeadConflictSync(prod, tnfg);
    assert.equal(plan.upserts.length, 1);
    assert.equal(plan.upserts[0].isCaseResolved, 1);
    assert.deepEqual(plan.park, []);
  });

  it('aparta el Id del portal cuando choca con prod y deja el grupo local', () => {
    const prod = [row({ Id: 3279, IdLead: 568477, idMaestro: 3279 })];
    const tnfg = [
      row({ Id: 3279, IdLead: 715358, idMaestro: 3279, createdBy: 'everli.14@gmail.com' }),
      row({ Id: 3280, IdLead: 715701, idMaestro: 3279, createdBy: 'everli.14@gmail.com' }),
    ];
    const plan = planLeadConflictSync(prod, tnfg);
    assert.deepEqual(plan.park, [3279]);
    assert.deepEqual(plan.localIds, [3279, 3280]);
    assert.deepEqual(plan.upserts.map((r) => r.IdLead), [568477]);
  });

  it('no toca filas que el portal ya tiene por encima del rango reservado', () => {
    const prod = [row({ Id: 9, IdLead: 90 })];
    const tnfg = [row({ Id: RESERVE_ID + 4, IdLead: 718104, idMaestro: RESERVE_ID + 4 })];
    const plan = planLeadConflictSync(prod, tnfg);
    assert.deepEqual(plan.park, []);
    assert.deepEqual(plan.localIds, []);
    assert.deepEqual(plan.upserts.map((r) => r.Id), [9]);
  });
});
