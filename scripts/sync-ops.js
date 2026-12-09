#!/usr/bin/env node
/**
 * Un ciclo operativo prod → TNFG_INTAKE (incremental).
 *
 * Por defecto (vía sync:cron / CronManager):
 *   1) sync:ref-attorney          (prod.refAttorneys → ref_attorney)
 *   2) sync:ref-tx-location       (prod.refTXLocations → ref_tx_location, clínicas)
 *      sync:special-list          (prod.SpecialList → ref_special_list, espejo)
 *      sync:attorney-mapper       (prod.refAttorneys_portal_mapper → ref_attorney_portal_mapper)
 *   3) sync:users (g_users → app_user por rowId)
 *   4) sync:incremental
 *   5) migrate:gaps (src sin lead)
 *   6) sync:glide-mirrors (estado operativo y legal que el tablero lee)
 *   7) backfill:attorney-miss
 *   8) sync:lead-comments -- --resume
 *   9) sync:audit-buffers (g_usersAuditBuffer + tblLeadsAuditBuffer, solo id nuevo)
 *  10) sync:lead-conflict-case (tblLeadConflictCase, upsert desde prod)
 *
 * Los catálogos van antes del incremental: un abogado o clínica nuevo en prod
 * tiene que existir en destino para que el remigrate resuelva la FK del lead.
 *
 * El datamart ETL es independiente (su propio cron: ETL_DM_CRON).
 *
 * Opcionales: --with-catalogs --with-legacy-ops
 *             --skip-attorney --skip-clinics --skip-special-list --skip-users --skip-leads
 *             --skip-comments --skip-backfill --skip-mirrors --skip-audit-buffers
 *             --skip-conflict-case
 *
 * Uso:
 *   npm run sync:ops
 *   npm run sync:ops -- --dry-run
 */
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const { spawn } = require('child_process');
const path = require('path');
const { formatDuration } = require('../src/utils/timing');

const ROOT = path.join(__dirname, '..');

function parseArgs(argv) {
  return {
    dryRun: argv.includes('--dry-run'),
    withCatalogs: argv.includes('--with-catalogs'),
    withLegacyOps: argv.includes('--with-legacy-ops'),
    skipUsers: argv.includes('--skip-users'),
    skipAttorney: argv.includes('--skip-attorney'),
    skipClinics: argv.includes('--skip-clinics'),
    skipSpecialList: argv.includes('--skip-special-list'),
    skipLeads: argv.includes('--skip-leads'),
    skipComments: argv.includes('--skip-comments'),
    skipBackfill: argv.includes('--skip-backfill'),
    skipMirrors: argv.includes('--skip-mirrors'),
    skipAuditBuffers: argv.includes('--skip-audit-buffers'),
    skipConflict: argv.includes('--skip-conflict-case'),
    since: (() => {
      const i = argv.indexOf('--since');
      return i >= 0 ? argv[i + 1] : null;
    })(),
    hours: (() => {
      const i = argv.indexOf('--hours');
      return i >= 0 ? argv[i + 1] : null;
    })(),
  };
}

/**
 * spawn asíncrono, no spawnSync: este módulo corre dentro del proceso del
 * cron (sync:cron), y un spawnSync congela el event loop durante todo el paso.
 * node-cron no podía ni disparar los ticks ni marcar el solape, y llenaba el
 * log con "missed execution … Possible blocking IO". Con spawn el tick llega,
 * el guard `running` lo descarta y queda una línea de skip, no un warning.
 */
function runNpm(script, args = []) {
  const label = `${script}${args.length ? ' ' + args.join(' ') : ''}`;
  console.log(`\n→ npm run ${label}`);
  const t0 = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn('npm', ['run', script, ...(args.length ? ['--', ...args] : [])], {
      cwd: ROOT,
      stdio: 'inherit',
      env: process.env,
    });
    child.on('error', (err) => {
      reject(new Error(`No se pudo lanzar npm run ${script}: ${err.message}`));
    });
    child.on('close', (status) => {
      const elapsed = Date.now() - t0;
      if (status !== 0) {
        console.error(`  ✗ ${label} falló tras ${formatDuration(elapsed)}`);
        reject(new Error(`Falló: npm run ${script} (exit ${status})`));
        return;
      }
      console.log(`  ⏱ ${label}: ${formatDuration(elapsed)}`);
      resolve(elapsed);
    });
  });
}

function plan(opts) {
  const steps = [];
  if (opts.withCatalogs) {
    steps.push({ script: 'copy-catalogs', args: [] });
  } else {
    if (!opts.skipAttorney) {
      steps.push({ script: 'sync:ref-attorney', args: [] });
      steps.push({ script: 'sync:attorney-mapper', args: [] });
    }
    if (!opts.skipClinics) steps.push({ script: 'sync:ref-tx-location', args: [] });
  }
  // La lista especial cambia el estado del log y el CNV en el datamart.
  if (!opts.skipSpecialList) steps.push({ script: 'sync:special-list', args: [] });
  if (!opts.skipUsers) {
    steps.push({ script: 'sync:users', args: [] });
  }
  if (opts.withLegacyOps) steps.push({ script: 'copy:legacy-ops', args: [] });
  if (!opts.skipLeads) {
    const leadArgs = [];
    if (opts.since) leadArgs.push('--since', opts.since);
    if (opts.hours) leadArgs.push('--hours', String(opts.hours));
    steps.push({ script: 'sync:incremental', args: leadArgs });
    steps.push({ script: 'migrate:gaps', args: [] });
    // Después de gaps: los espejos cuelgan del lead, y uno que todavía no
    // migró deja su fila afuera hasta la corrida siguiente.
    if (!opts.skipMirrors) steps.push({ script: 'sync:glide-mirrors', args: [] });
  }
  if (!opts.skipBackfill) steps.push({ script: 'backfill:attorney-miss', args: [] });
  if (!opts.skipComments) {
    steps.push({ script: 'sync:lead-comments', args: ['--resume'] });
  }
  if (!opts.skipAuditBuffers) {
    steps.push({ script: 'sync:audit-buffers', args: [] });
  }
  if (!opts.skipConflict) {
    steps.push({ script: 'sync:lead-conflict-case', args: [] });
  }
  return steps;
}

async function runSyncOps(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const steps = plan(opts);

  console.log('sync:ops — ciclo prod → TNFG_INTAKE');
  console.log(`  Modo: ${opts.dryRun ? 'dry-run' : 'LIVE'}`);
  console.log('  Pasos:');
  for (const s of steps) {
    console.log(`    · ${s.script}${s.args.length ? ' ' + s.args.join(' ') : ''}`);
  }

  if (opts.dryRun) {
    console.log('\n(dry-run) no se ejecutó nada');
    return { dryRun: true, timings: [], totalMs: 0 };
  }

  const t0 = Date.now();
  const timings = [];
  for (const s of steps) {
    const ms = await runNpm(s.script, s.args);
    timings.push({
      step: `${s.script}${s.args.length ? ' ' + s.args.join(' ') : ''}`,
      ms,
    });
  }
  const totalMs = Date.now() - t0;
  console.log('\n── tiempos ──');
  for (const t of timings) {
    console.log(`  ${formatDuration(t.ms).padStart(8)}  ${t.step}`);
  }
  console.log(`\n✓ sync:ops listo en ${formatDuration(totalMs)}`);
  return { dryRun: false, timings, totalMs };
}

async function main() {
  await runSyncOps(process.argv.slice(2));
}

module.exports = { runSyncOps, parseArgs, plan };

if (require.main === module) {
  main().catch((e) => {
    console.error('\nError:', e.message || e);
    process.exitCode = 1;
  });
}
