const config = require('../config');
const { clockOffsetSeconds, wallClockToUtcMs } = require('./portalLeadGlideFields');

const STAFF_INTAKE = 2;
// El portal asigna y leads-sync-api lo refleja en prod segundos después: un cambio de prod
// dentro de este margen puede ser el envío atrasado de la asignación anterior.
const PORTAL_ECHO_MS = 60 * 1000;

function norm(v) {
  const s = v == null ? '' : String(v).trim();
  return s === 'null' ? '' : s.toLowerCase();
}

/** Último cambio de intaker de cada lead en prod. Acotado a 7 días: la bitácora solo tiene índice por fecha. */
async function loadIntakeChanges(sourceConn, since) {
  const [rows] = await sourceConn.query(
    `SELECT idLead, DATE_FORMAT(updatedAt, '%Y-%m-%d %H:%i:%s') AS changedAt,
            JSON_UNQUOTE(JSON_EXTRACT(oldData, '$.intakeSpecialist')) AS before_,
            JSON_UNQUOTE(JSON_EXTRACT(newData, '$.intakeSpecialist')) AS after_
     FROM \`${config.source.database}\`.tblLeadsAuditBuffer
     WHERE updatedAt >= GREATEST(CAST(? AS DATETIME) - INTERVAL 1 HOUR, NOW() - INTERVAL 7 DAY)
       AND operation = 'UPDATE'
       AND NOT (JSON_EXTRACT(oldData, '$.intakeSpecialist') <=> JSON_EXTRACT(newData, '$.intakeSpecialist'))
     ORDER BY id`,
    [since]
  );
  const last = new Map();
  for (const r of rows) {
    if (norm(r.before_) === norm(r.after_)) continue;
    last.set(Number(r.idLead), {
      changedAt: r.changedAt,
      intake: norm(r.after_) ? String(r.after_).trim() : null,
    });
  }
  return last;
}

async function loadIntakeRows(conn, idLeads, lock = false) {
  const [rows] = await conn.query(
    `SELECT id_lead_staff, id_lead, staff_key, is_active,
            DATE_FORMAT(assigned_at, '%Y-%m-%d %H:%i:%s') AS assigned_at,
            DATE_FORMAT(updated_at, '%Y-%m-%d %H:%i:%s') AS updated_at
     FROM \`${config.target.database}\`.lead_staff
     WHERE id_lead IN (?) AND id_staff_kind = ${STAFF_INTAKE}
     ORDER BY id_lead_staff${lock ? ' FOR UPDATE' : ''}`,
    [idLeads]
  );
  return rows;
}

/**
 * Qué hacer con un lead: null si ya coincide o si el portal asignó después que prod.
 * @returns {null | { retire: number[] }}
 */
function planIntakeChange(rows, change, { sourceOffsetSeconds = 0, targetOffsetSeconds = 0 } = {}) {
  const current = rows.filter((r) => Number(r.is_active) === 1 && r.assigned_at != null);
  if (current.length ? current.every((r) => norm(r.staff_key) === norm(change.intake)) : !change.intake) return null;
  // Sin vigente, la última acción del portal es haber retirado al anterior.
  const portalTimes = (current.length ? current.map((r) => r.assigned_at) : rows.map((r) => r.updated_at))
    .map((t) => wallClockToUtcMs(t, targetOffsetSeconds));
  const prodMs = wallClockToUtcMs(change.changedAt, sourceOffsetSeconds);
  if (portalTimes.some((t) => prodMs <= t + PORTAL_ECHO_MS)) return null;
  return { retire: current.map((r) => Number(r.id_lead_staff)) };
}

/**
 * Lleva al portal los cambios de intaker hechos en prod, de leads GLIDE y PORTAL.
 * Gana el último cambio. Se escribe como lo hace el portal: el anterior queda
 * inactivo y sin assigned_at, y el nuevo entra en su propia fila.
 */
async function syncIntakeFromProd(sourceConn, targetConn, maps, { since, dryRun = false }) {
  const db = config.target.database;
  const stats = { reviewed: 0, changed: 0, samples: [] };
  const changes = await loadIntakeChanges(sourceConn, since);
  if (!changes.size) return stats;

  const offsets = {
    sourceOffsetSeconds: await clockOffsetSeconds(sourceConn),
    targetOffsetSeconds: await clockOffsetSeconds(targetConn),
  };
  const [leads] = await targetConn.query(
    `SELECT id_lead, glide_id FROM \`${db}\`.\`lead\` WHERE glide_id IN (?)`,
    [[...changes.keys()]]
  );
  if (!leads.length) return stats;

  const rowsByLead = new Map();
  for (const r of await loadIntakeRows(targetConn, leads.map((l) => Number(l.id_lead)))) {
    const key = Number(r.id_lead);
    if (!rowsByLead.has(key)) rowsByLead.set(key, []);
    rowsByLead.get(key).push(r);
  }
  for (const lead of leads) {
    const idLead = Number(lead.id_lead);
    const change = changes.get(Number(lead.glide_id));
    stats.reviewed += 1;
    if (!planIntakeChange(rowsByLead.get(idLead) || [], change, offsets)) continue;

    if (!dryRun) {
      await targetConn.beginTransaction();
      try {
        // Se vuelve a decidir con las filas bloqueadas: el portal pudo asignar mientras tanto.
        const plan = planIntakeChange(await loadIntakeRows(targetConn, [idLead], true), change, offsets);
        if (!plan) {
          await targetConn.rollback();
          continue;
        }
        if (plan.retire.length) {
          await targetConn.query(
            `UPDATE \`${db}\`.lead_staff SET is_active = 0, assigned_at = NULL, updated_at = NOW()
             WHERE id_lead_staff IN (?)`,
            [plan.retire]
          );
        }
        if (change.intake) {
          await targetConn.query(
            `INSERT INTO \`${db}\`.lead_staff (id_lead, id_staff_kind, id_user, staff_key, assigned_at, is_active)
             VALUES (?, ${STAFF_INTAKE}, ?, ?, ?, 1)`,
            [idLead, maps.userByEmail.get(norm(change.intake)) ?? null, change.intake, change.changedAt]
          );
        }
        await targetConn.commit();
      } catch (err) {
        await targetConn.rollback();
        throw err;
      }
    }
    stats.changed += 1;
    if (stats.samples.length < 10) {
      stats.samples.push({ glideId: Number(lead.glide_id), idLead, intake: change.intake });
    }
  }
  return stats;
}

module.exports = { syncIntakeFromProd, planIntakeChange };
