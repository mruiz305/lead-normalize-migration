require("./helpers/env");
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { planIntakeChange } = require("../src/migration/intakeFromProd");

const active = (id, key, at) => ({ id_lead_staff: id, staff_key: key, is_active: 1, assigned_at: at, updated_at: at });
const retired = (id, key, at) => ({ id_lead_staff: id, staff_key: key, is_active: 0, assigned_at: null, updated_at: at });
const change = (intake, at) => ({ intake, changedAt: at });
const T = "2026-12-15 10:00:00";
const LATER = "2026-12-15 11:00:00";

describe("intaker cambiado en prod", () => {
  it("reemplaza al del portal", () => {
    assert.deepEqual(planIntakeChange([active(1, "a@x.com", T)], change("b@x.com", LATER)), { retire: [1] });
  });
  it("lo agrega si el portal no tiene ninguno", () => {
    assert.deepEqual(planIntakeChange([], change("b@x.com", LATER)), { retire: [] });
  });
  it("lo retira si en prod quedó vacío", () => {
    assert.deepEqual(planIntakeChange([active(1, "a@x.com", T)], change(null, LATER)), { retire: [1] });
  });
  it("no hace nada si ya coinciden, sin mirar mayúsculas", () => {
    assert.equal(planIntakeChange([active(1, "A@x.com", T)], change("a@x.com", LATER)), null);
    assert.equal(planIntakeChange([], change(null, LATER)), null);
  });
  it("no pisa una asignación del portal posterior a prod", () => {
    assert.equal(planIntakeChange([retired(1, "a@x.com", LATER), active(2, "b@x.com", LATER)], change("a@x.com", T)), null);
  });
  it("no toma el envío atrasado de la asignación anterior del portal", () => {
    assert.equal(planIntakeChange([active(2, "b@x.com", T)], change("a@x.com", "2026-12-15 10:00:20")), null);
  });
  it("no revive a uno que el portal retiró después", () => {
    assert.equal(planIntakeChange([retired(1, "a@x.com", LATER)], change("a@x.com", T)), null);
  });
  it("compara en UTC cuando los relojes difieren", () => {
    const offsets = { sourceOffsetSeconds: -5 * 3600, targetOffsetSeconds: 0 };
    assert.deepEqual(planIntakeChange([active(1, "a@x.com", T)], change("b@x.com", "2026-12-15 06:00:00"), offsets), { retire: [1] });
    assert.equal(planIntakeChange([active(1, "a@x.com", T)], change("b@x.com", "2026-12-15 04:00:00"), offsets), null);
  });
});
