require("./helpers/env");
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { bulkInsert, bulkInsertIgnore, bulkUpdateByPk, bulkUpsert } = require("../src/migration/bulkInsert");

function fakeConn() {
  const calls = [];
  return {
    calls,
    query: async (sql, params) => {
      calls.push({ sql, params });
      return [{ insertId: 7 }];
    },
  };
}

const PROD_DATE = new Date("2026-12-21T16:40:57Z");

describe("updated_at lo pone MySQL en las tablas del lead", () => {
  it("INSERT usa CURRENT_TIMESTAMP y no manda la fecha de prod", async () => {
    const conn = fakeConn();
    await bulkInsert(conn, "db", "lead_party", ["id_lead", "created_at", "updated_at", "updated_by_user_id"], [
      [1, PROD_DATE, PROD_DATE, 9],
      [2, PROD_DATE, PROD_DATE, 9],
    ]);
    const { sql, params } = conn.calls[0];
    assert.match(sql, /VALUES \(\?, \?, CURRENT_TIMESTAMP, \?\), \(\?, \?, CURRENT_TIMESTAMP, \?\)$/);
    assert.deepEqual(params, [1, PROD_DATE, 9, 2, PROD_DATE, 9]);
  });

  it("INSERT IGNORE igual", async () => {
    const conn = fakeConn();
    await bulkInsertIgnore(conn, "db", "client_channel", ["id_client", "updated_at"], [[5, PROD_DATE]]);
    assert.match(conn.calls[0].sql, /VALUES \(\?, CURRENT_TIMESTAMP\)$/);
    assert.deepEqual(conn.calls[0].params, [5]);
  });

  it("UPDATE no toca updated_at: MySQL lo mueve solo si algo cambió", async () => {
    const conn = fakeConn();
    await bulkUpdateByPk(conn, "db", "lead_staff", "id_lead_staff", ["id_user", "updated_at", "updated_by_user_id"], [
      [100, 3, PROD_DATE, 9],
    ]);
    const { sql, params } = conn.calls[0];
    assert.equal(sql, "UPDATE `db`.`lead_staff` SET `id_user` = ?, `updated_by_user_id` = ? WHERE `id_lead_staff` = ?");
    assert.deepEqual(params, [3, 9, 100]);
  });

  it("UPSERT: CURRENT_TIMESTAMP al insertar, sin updated_at en el UPDATE", async () => {
    const conn = fakeConn();
    await bulkUpsert(conn, "db", "lead_legal", ["id_lead", "id_attorney", "created_at", "updated_at"], [
      [1, 199, PROD_DATE, PROD_DATE],
    ], { skipUpdate: ["id_lead"] });
    const { sql, params } = conn.calls[0];
    assert.match(sql, /VALUES \(\?, \?, \?, CURRENT_TIMESTAMP\)/);
    assert.match(sql, /ON DUPLICATE KEY UPDATE `id_attorney` = VALUES\(`id_attorney`\), `created_at` = VALUES\(`created_at`\)$/);
    assert.deepEqual(params, [1, 199, PROD_DATE]);
  });

  it("la tabla lead también", async () => {
    const conn = fakeConn();
    await bulkUpdateByPk(conn, "db", "lead", "id_lead", ["id_lead_status", "updated_at"], [[1, 4, PROD_DATE]]);
    assert.equal(conn.calls[0].sql, "UPDATE `db`.`lead` SET `id_lead_status` = ? WHERE `id_lead` = ?");
  });

  it("otras tablas siguen recibiendo la fecha que se les manda", async () => {
    const conn = fakeConn();
    await bulkInsert(conn, "db", "import_reject", ["id_lead", "updated_at"], [[1, PROD_DATE]]);
    assert.match(conn.calls[0].sql, /VALUES \(\?, \?\)$/);
    assert.deepEqual(conn.calls[0].params, [1, PROD_DATE]);
  });
});
