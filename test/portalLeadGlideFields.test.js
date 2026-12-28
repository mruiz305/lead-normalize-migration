require('./helpers/env');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { transformLead } = require('../src/migration/pipeline');
const { buildMaps } = require('./helpers/mapsStub');
const {
  PORTAL_GLIDE_FIELDS,
  buildPortalPatch,
  applyPortalPatch,
  diffPortalPatch,
  describeDiff,
  wallClockToUtcMs,
  fillLostSignatures,
} = require('../src/migration/portalLeadGlideFields');

function lead(extra = {}) {
  return {
    idLead: 1001,
    firstName: 'Ana',
    lastName: 'Perez',
    phone: '3055551234',
    created: '2024-01-15 10:00:00',
    leadStatus: 'Signed',
    stage: 'Owned',
    attorney: 'Smith PA',
    legalStatus: 'Open',
    txLocation: 'Miami Clinic',
    clinicalStatus: 'Pending',
    dateCameIn: '2024-01-16 09:00:00',
    reasonDrop: null,
    ...extra,
  };
}

function fakeConn(answers = []) {
  const calls = [];
  let i = 0;
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      return [answers[i++] ?? { affectedRows: 1 }];
    },
  };
}

describe('buildPortalPatch', () => {
  it('toma solo estado, legal, clínica y fechas; nada del cliente ni del accidente', () => {
    const row = lead();
    const { patch, skipped } = buildPortalPatch(row, transformLead(row, buildMaps()));
    assert.deepEqual(Object.keys(patch).sort(), [
      'lead', 'lead_accident', 'lead_clinical', 'lead_injury', 'lead_legal', 'lead_org_snapshot', 'lead_timeline',
    ]);
    assert.equal(patch.lead.id_lead_status, 2);
    assert.equal(patch.lead.id_stage, 7);
    assert.equal(patch.lead_legal.id_attorney, 31);
    assert.equal(patch.lead_legal.id_legal_status, 1);
    assert.equal(patch.lead_clinical.id_tx_location, 41);
    assert.equal(patch.lead_timeline.date_came_in, '2024-01-16 09:00:00');
    assert.equal(patch.lead_timeline.reason_drop, null);
    assert.deepEqual(skipped, []);
    for (const t of Object.keys(patch)) {
      assert.ok(!('first_name' in patch[t]) && !('id_company_office' in patch[t]));
    }
  });

  it('un abogado o clínica que no matchea el catálogo se conserva del portal', () => {
    const row = lead({ attorney: 'Abogado Mal Tipeado', txLocation: 'Clinica X', leadStatus: 'Raro' });
    const { patch, skipped } = buildPortalPatch(row, transformLead(row, buildMaps()));
    assert.deepEqual(skipped.sort(), ['id_attorney', 'id_lead_status', 'id_tx_location']);
    assert.ok(!('id_attorney' in patch.lead_legal));
    assert.ok(!('id_tx_location' in patch.lead_clinical));
    assert.ok(!('id_lead_status' in patch.lead));
    assert.equal(patch.lead.id_stage, 7);
  });

  it('un valor vacío en Glide sí se escribe como NULL (quitaron el abogado)', () => {
    const row = lead({ attorney: '' });
    const { patch, skipped } = buildPortalPatch(row, transformLead(row, buildMaps()));
    assert.equal(patch.lead_legal.id_attorney, null);
    assert.deepEqual(skipped, []);
  });

  it('cada campo apunta a la columna correcta del array de transformLead', () => {
    // Si alguien reordena las columnas en pipeline.js, esto lo detecta.
    const row = lead({ dateLegalAccepted: 'LA', dateSigned: 'DS', visits: 4, ldot: 'LD', lkaDate: 'LKA' });
    const { patch } = buildPortalPatch(row, transformLead(row, buildMaps()));
    assert.equal(patch.lead_legal.date_legal_accepted, 'LA');
    assert.equal(patch.lead_legal.date_signed, 'DS');
    assert.equal(patch.lead_clinical.visits, 4);
    assert.equal(patch.lead_clinical.ldot, 'LD');
    assert.equal(patch.lead_timeline.lka_date, 'LKA');
    assert.equal(PORTAL_GLIDE_FIELDS.length, 39);
  });

  it('copia quién creó el lead y la fecha, también en legal y clínica', () => {
    const row = lead({ creator: 'creator@nofault.com' });
    const { patch, skipped } = buildPortalPatch(row, transformLead(row, buildMaps()));
    assert.equal(patch.lead.created_by_user_id, 502);
    assert.equal(patch.lead.created_at, '2024-01-15 10:00:00');
    assert.equal(patch.lead_legal.created_by_user_id, 502);
    assert.equal(patch.lead_legal.created_at, '2024-01-15 10:00:00');
    assert.equal(patch.lead_clinical.created_by_user_id, 502);
    assert.equal(patch.lead_timeline.created_at, '2024-01-15 10:00:00');
    assert.equal(patch.lead_accident.created_by_user_id, 502);
    assert.equal(patch.lead_org_snapshot.created_at, '2024-01-15 10:00:00');
    assert.equal(patch.lead_injury.created_by_user_id, 502);
    assert.deepEqual(skipped, []);
  });

  it('un creator que no está en app_user no pisa el que ya tiene el portal', () => {
    const row = lead({ creator: 'nadie@mail.com' });
    const { patch, skipped } = buildPortalPatch(row, transformLead(row, buildMaps()));
    assert.equal('created_by_user_id' in patch.lead, false);
    assert.equal('created_by_user_id' in patch.lead_legal, false);
    assert.ok(skipped.includes('created_by_user_id'));
    assert.equal(patch.lead.created_at, '2024-01-15 10:00:00');
  });
});

describe('applyPortalPatch / diffPortalPatch', () => {
  it('diff reporta columnas que difieren y tablas sin fila', async () => {
    const conn = fakeConn([[{ id_lead_status: 1, id_stage: 0 }], [], [{ id_attorney: 1 }], []]);
    const diff = await diffPortalPatch(conn, 1, {
      lead: { id_lead_status: 2, id_stage: 7 },
      lead_timeline: { date_came_in: 'x' },
      lead_legal: { id_attorney: 31 },
      lead_clinical: { id_tx_location: null },
    });
    assert.deepEqual(diff, {
      lead: { missing: false, changed: ['id_stage'] },
      lead_timeline: { missing: true, changed: ['date_came_in'] },
    });
    assert.deepEqual(describeDiff(diff), ['lead.id_stage', 'lead_timeline:(sin fila)']);
  });

  it('UPDATE solo las columnas que difieren, INSERT la 1:1 que falta, nunca inserta lead', async () => {
    const conn = fakeConn([{ affectedRows: 1 }, { affectedRows: 1 }]);
    const n = await applyPortalPatch(conn, 650000, {
      lead: { id_lead_status: 2, id_stage: 7 },
      lead_legal: { id_attorney: 31, id_legal_status: null },
      lead_clinical: { id_tx_location: 41 },
    }, {
      lead: { missing: false, changed: ['id_stage'] },
      lead_legal: { missing: true, changed: ['id_attorney', 'id_legal_status'] },
    });
    assert.equal(n, 2);
    assert.equal(conn.calls.length, 2);
    assert.match(conn.calls[0].sql, /^UPDATE `tnfg_intake_test`.`lead` SET `id_stage` = \?, updated_at = NOW\(\) WHERE id_lead = \?$/);
    assert.deepEqual(conn.calls[0].params, [7, 650000]);
    assert.match(conn.calls[1].sql, /^INSERT INTO `tnfg_intake_test`.`lead_legal` \(id_lead, `id_attorney`, `id_legal_status`, created_at, updated_at\) VALUES \(\?, \?, \?, NOW\(\), NOW\(\)\)$/);
    assert.deepEqual(conn.calls[1].params, [650000, 31, null]);
  });
});

describe('fechas y filas 1:1', () => {
  it('las fechas van con la hora de pared tal cual, sin conversión de zona', () => {
    const row = lead({ dateSigned: '2026-10-12 09:49:00', ldot: '2026-10-12' });
    const { patch } = buildPortalPatch(row, transformLead(row, buildMaps()));
    assert.equal(patch.lead_legal.date_signed, '2026-10-12 09:49:00');
    assert.equal(patch.lead_clinical.ldot, '2026-10-12');
  });

  it('una 1:1 que no existe no se crea solo por la fecha o el creador', async () => {
    const conn = fakeConn([[]]);
    const diff = await diffPortalPatch(conn, 1, {
      lead_accident: { created_at: '2024-01-15 10:00:00', created_by_user_id: 502 },
    });
    assert.deepEqual(diff, {});
    const n = await applyPortalPatch(conn, 1, {
      lead_accident: { created_at: '2024-01-15 10:00:00', created_by_user_id: 502 },
    }, { lead_accident: { missing: true, changed: ['created_at', 'created_by_user_id'] } });
    assert.equal(n, 0);
    assert.equal(conn.calls.length, 1);
  });

  it('una 1:1 que falta y viene toda NULL no se inserta', async () => {
    const conn = fakeConn();
    const n = await applyPortalPatch(conn, 1, { lead_legal: { id_attorney: null, date_signed: null } },
      { lead_legal: { missing: true, changed: ['id_attorney', 'date_signed'] } });
    assert.equal(n, 0);
    assert.equal(conn.calls.length, 0);
  });
});

describe('wallClockToUtcMs', () => {
  it('convierte hora de pared de prod (NY, -4h) y de INTAKE (UTC) al mismo eje', () => {
    const ny = wallClockToUtcMs('2026-10-13 19:50:00', -4 * 3600);
    const utc = wallClockToUtcMs('2026-10-13 23:50:00', 0);
    assert.equal(ny, utc);
    const asDate = wallClockToUtcMs(new Date(2026, 9, 13, 19, 50, 0), -4 * 3600);
    assert.equal(asDate, utc);
    assert.equal(wallClockToUtcMs(null, 0), null);
  });
});

describe('fillLostSignatures', () => {
  const opts = { srcTable: 'tblLeads_src', loadMaps: async () => buildMaps() };
  const signed = (extra) => lead({ dateSigned: '2026-10-06 15:50:01', ...extra });

  it('sin lead_legal crea la fila completa; con fila solo pone date_signed', async () => {
    const conn = fakeConn([[
      signed({ _idLead: 681558, _sinFila: 1 }),
      signed({ idLead: 1002, _idLead: 699571, _sinFila: 0 }),
    ]]);
    assert.deepEqual(await fillLostSignatures(conn, opts), [1001, 1002]);
    assert.equal(conn.calls.length, 3);
    assert.match(conn.calls[1].sql, /^INSERT INTO `tnfg_intake_test`.`lead_legal`/);
    assert.ok(conn.calls[1].params.includes(31));
    assert.match(conn.calls[2].sql, /SET `date_signed` = \?, updated_at = NOW\(\) WHERE id_lead = \?$/);
    assert.deepEqual(conn.calls[2].params, ['2026-10-06 15:50:01', 699571]);
  });

  it('en dry-run no escribe', async () => {
    const conn = fakeConn([[signed({ _idLead: 681558, _sinFila: 1 })]]);
    assert.deepEqual(await fillLostSignatures(conn, { ...opts, dryRun: true }), [1001]);
    assert.equal(conn.calls.length, 1);
  });
});
