#!/usr/bin/env node
/**
 * Espejo dbProduction.tblLeadConflictCase → TNFG_INTAKE (upsert + aparta los Id del portal).
 * Uso: node scripts/sync-lead-conflict-case.js [--dry-run]
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const { withTarget, withSource, closeAll } = require('../src/db');
const { syncLeadConflictCase } = require('../src/migration/leadConflictSync');

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  console.log(`sync tblLeadConflictCase ← prod${dryRun ? ' (dry-run)' : ''}`);
  await withSource(async (sourceConn) => {
    await withTarget(async (targetConn) => {
      const s = await syncLeadConflictCase(sourceConn, targetConn, { dryRun });
      console.log(
        `  prod: ${s.prod} · antes: ${s.before} · apartados: ${s.parked} · upsert: ${s.upserted} · sin lead migrado: ${s.sinLead}`,
      );
      if (dryRun) console.log('  (dry-run) no se escribió nada');
    });
  });
}

main()
  .catch((e) => {
    console.error(e.message || e);
    process.exitCode = 1;
  })
  .finally(() => closeAll());
