#!/usr/bin/env node
/**
 * Espejo Glide General Request Portal → TNFG_INTAKE.request.
 *
 * Lee la tabla nativa con @glideapps/tables (no está en dbProduction) y
 * upsertea por glide_row_id ($rowID). No borra tickets que nacieron en el portal.
 *
 *   npm run sync:glide-requests
 *   npm run sync:glide-requests -- --dry-run
 *   npm run sync:glide-requests -- --limit 50
 *
 * Requiere GLIDE_TOKEN en .env (mismo que tnfg-intake-api).
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const config = require('../src/config');
const { withTarget, closeAll } = require('../src/db');
const { syncGlideRequests } = require('../src/migration/requestPortalGlideSync');

function parseArgs(argv) {
  const limitIdx = argv.indexOf('--limit');
  return {
    dryRun: argv.includes('--dry-run'),
    limit: limitIdx >= 0 ? Number(argv[limitIdx + 1]) || 0 : 0,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  console.log('sync:glide-requests — Glide Request Portal → request');
  console.log(`  Destino: ${config.target.host}/${config.target.database}`);
  console.log(`  App:     ${config.glide.app}`);
  console.log(`  Tabla:   ${config.glide.requestTable}`);
  console.log(`  Modo:    ${opts.dryRun ? 'dry-run' : 'LIVE'}${opts.limit ? ` · limit ${opts.limit}` : ''}\n`);

  await withTarget(async (targetConn) => {
    const s = await syncGlideRequests(targetConn, opts);
    if (s.schema?.changes?.length) {
      console.log(`  schema:   ${s.schema.changes.join(', ')}`);
    }
    console.log(`  glide:    ${s.glide} filas`);
    console.log(`  mapeadas: ${s.mapped}`);
    if (!opts.dryRun) {
      console.log(`  escritas: ${s.written}`);
      console.log(`  fotos:    ${s.pictures}`);
    } else {
      console.log('  (dry-run) no se escribió nada');
    }
    const skipParts = Object.entries(s.skipped)
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${k}=${n}`);
    if (skipParts.length) {
      console.log(`  omitidas: ${skipParts.join(' · ')}`);
    }
    if (s.sampleSkips.length) {
      console.log('  ejemplos omitidos:');
      for (const skip of s.sampleSkips) {
        console.log(
          `    · ${skip.reason}` +
            (skip.type ? ` tipo="${skip.type}"` : '') +
            (skip.email ? ` email=${skip.email}` : '') +
            (skip.rowId ? ` row=${skip.rowId}` : '')
        );
      }
    }
  });

  console.log('\n✓ sync:glide-requests listo');
}

main()
  .catch((e) => {
    console.error('\nError:', e.message || e);
    process.exitCode = 1;
  })
  .finally(() => closeAll());
