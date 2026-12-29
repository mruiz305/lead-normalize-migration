require("./helpers/env");
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { loadExistingLeadGraph, upsertStaff } = require("../src/migration/existingLeadGraph");

const LEAD = 725418;
const SUBMITTER = 1;
const INTAKE = 2;

function fakeConn(staffRows) {
  const writes = [];
  return {
    writes,
    query: async (sql, params) => {
      if (/^\s*SELECT/.test(sql)) return [/\.lead_staff/.test(sql) ? staffRows : []];
      writes.push({ sql, params });
      return [{ insertId: 1 }];
    },
  };
}

async function syncLead(staffRows) {
  const conn = fakeConn(staffRows);
  const graph = await loadExistingLeadGraph(conn, "db", [LEAD]);
  const created = new Date("2026-12-21T14:51:05Z");
  await upsertStaff(conn, "db", [{
    _leadId: LEAD,
    audit: { createdAt: created, updatedAt: created, createdByUserId: 9, updatedByUserId: 9 },
    staff: [
      [LEAD, SUBMITTER, 10, "submitter@test.com", "Submitter", created],
      [LEAD, INTAKE, 20, "anterior@test.com", null, created],
    ],
  }], graph);
  return conn.writes;
}

const row = (id, kind) => ({ id_lead_staff: id, id_lead: LEAD, id_staff_kind: kind });

describe("intaker reasignado en el portal", () => {
  it("el sync no reactiva al anterior y sigue actualizando al submitter", async () => {
    const writes = await syncLead([row(1, SUBMITTER), row(2, INTAKE), row(3, INTAKE)]);
    assert.deepEqual(writes.map((w) => w.params.at(-1)), [1]);
  });

  it("sin reasignación, el sync sigue actualizando al intaker", async () => {
    const writes = await syncLead([row(1, SUBMITTER), row(2, INTAKE)]);
    assert.deepEqual(writes.map((w) => w.params.at(-1)), [1, 2]);
  });

  it("un lead sin intaker lo recibe del sync", async () => {
    const writes = await syncLead([row(1, SUBMITTER)]);
    assert.equal(writes.length, 2);
    assert.match(writes[1].sql, /^INSERT/);
    assert.ok(writes[1].params.includes("anterior@test.com"));
  });
});

describe("v_tblLeads", () => {
  it("intakeSpecialist sale solo del intaker vigente", () => {
    const sql = readFileSync(join(__dirname, "../sql/03_view_tblLeads_flat.sql"), "utf8");
    const intakeKey = sql.split("\n").find((line) => line.includes("AS intake_key"));
    assert.match(intakeKey, /id_staff_kind = 2 AND assigned_at IS NOT NULL AND is_active = 1 THEN staff_key/);
  });
});
