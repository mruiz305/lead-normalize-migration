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

// glide_id → id_lead nuevo
const leads = new Map([
  [10, 1010], [20, 1020], [50, 1050], [90, 1090], [568477, 2001], [638199, 2002],
]);
// fila ya sincronizada en TNFG: IdLead nuevo + glide_id de prod
const synced = (p) => row({ ...p, IdLead: leads.get(p.IdLead), glide_id: p.IdLead });

describe('planLeadConflictSync', () => {
  it('pone el id_lead nuevo en IdLead y el de prod en glide_id', () => {
    const plan = planLeadConflictSync([row({ Id: 7, IdLead: 638199, idMaestro: 7 })], [], leads);
    assert.equal(plan.upserts[0].IdLead, 2002);
    assert.equal(plan.upserts[0].glide_id, 638199);
  });

  it('lead de prod sin migrar: IdLead NULL y glide_id con el de prod', () => {
    const plan = planLeadConflictSync([row({ Id: 8, IdLead: 777 })], [], leads);
    assert.equal(plan.upserts[0].IdLead, null);
    assert.equal(plan.upserts[0].glide_id, 777);
  });

  it('inserta lo que falta en TNFG y no reescribe lo igual', () => {
    const prod = [row({ Id: 12793, IdLead: 638199, idMaestro: 12793 }), row({ Id: 2, IdLead: 20 })];
    const tnfg = [synced({ Id: 2, IdLead: 20 })];
    const plan = planLeadConflictSync(prod, tnfg, leads);
    assert.deepEqual(plan.park, []);
    assert.deepEqual(plan.upserts.map((r) => r.Id), [12793]);
  });

  it('reescribe la copia vieja (IdLead de Glide, sin glide_id) sin apartarla', () => {
    const prod = [row({ Id: 2, IdLead: 20 })];
    const tnfg = [row({ Id: 2, IdLead: 20 })];
    const plan = planLeadConflictSync(prod, tnfg, leads);
    assert.deepEqual(plan.park, []);
    assert.deepEqual(plan.localIds, []);
    assert.equal(plan.upserts[0].IdLead, 1020);
  });

  it('actualiza la fila de prod cuando cambió el lead o el resuelto', () => {
    const prod = [row({ Id: 5, IdLead: 50, isCaseResolved: 1 })];
    const tnfg = [synced({ Id: 5, IdLead: 50, isCaseResolved: 0 })];
    const plan = planLeadConflictSync(prod, tnfg, leads);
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
    const plan = planLeadConflictSync(prod, tnfg, leads);
    assert.deepEqual(plan.park, [3279]);
    assert.deepEqual(plan.localIds, [3279, 3280]);
    assert.deepEqual(plan.upserts.map((r) => r.glide_id), [568477]);
    assert.deepEqual(plan.upserts.map((r) => r.IdLead), [2001]);
  });

  it('no toca filas que el portal ya tiene por encima del rango reservado', () => {
    const prod = [row({ Id: 9, IdLead: 90 })];
    const tnfg = [row({ Id: RESERVE_ID + 4, IdLead: 718104, idMaestro: RESERVE_ID + 4 })];
    const plan = planLeadConflictSync(prod, tnfg, leads);
    assert.deepEqual(plan.park, []);
    assert.deepEqual(plan.localIds, []);
    assert.deepEqual(plan.upserts.map((r) => r.Id), [9]);
  });
});
