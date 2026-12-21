#!/usr/bin/env node
/**
 * Copia las marcas High Risk de prod (dbProduction.tblLeadsAuditHighRisk) a TNFG_INTAKE.lead.is_high_risk.
 * Solo marca en 1: nunca desmarca, porque el portal nuevo también escribe la columna.
 *
 * Sin flags no escribe nada. Para escribir: node scripts/sync-high-risk.js --apply
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const config = require('../src/config');
const { withSource, withTarget, closeAll } = require('../src/db');

async function main() {
  const apply = process.argv.includes('--apply');
  const src = config.source.database;
  const tgt = config.target.database;

  const [marks] = await withSource((c) =>
    c.query(`SELECT DISTINCT idLead FROM \`${src}\`.tblLeadsAuditHighRisk WHERE Value = 1`)
  );
  const ids = marks.map((r) => r.idLead);
  if (!ids.length) {
    console.log('High Risk: prod no tiene marcas');
    return;
  }

  await withTarget(async (c) => {
    const pending = `FROM \`${tgt}\`.\`lead\` WHERE glide_id IN (?) AND IFNULL(is_high_risk, 0) = 0`;
    const [[{ n }]] = await c.query(`SELECT COUNT(*) AS n ${pending}`, [ids]);
    console.log(`High Risk: prod ${ids.length} marcados · por marcar en ${tgt}: ${n}`);
    if (!apply) {
      console.log('  (solo lectura) usa --apply para escribir');
      return;
    }
    const [res] = await c.query(
      `UPDATE \`${tgt}\`.\`lead\` SET is_high_risk = 1 WHERE glide_id IN (?) AND IFNULL(is_high_risk, 0) = 0`,
      [ids]
    );
    console.log(`  marcados: ${res.affectedRows}`);
  });
}

main()
  .catch((e) => {
    console.error(e.message || e);
    process.exitCode = 1;
  })
  .finally(() => closeAll());
