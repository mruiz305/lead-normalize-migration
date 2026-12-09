#!/usr/bin/env node
/** Append de g_usersAuditBuffer y tblLeadsAuditBuffer: solo filas con id mayor al destino. */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const { closeAll } = require('../src/db');
const { syncAuditBuffers } = require('../src/steps/copyLegacyOpsTables');

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  await syncAuditBuffers({ dryRun });
  await closeAll();
  console.log('\nListo.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
