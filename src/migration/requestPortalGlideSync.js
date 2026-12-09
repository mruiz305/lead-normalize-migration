const fs = require('fs');
const path = require('path');
const config = require('../config');
const {
  fetchGlideRequests,
  assertGlideConfigured,
} = require('../glide/requestPortalTable');
const {
  buildTypeIndex,
  buildStatusIndex,
  buildUserIndex,
  mapGlideRequest,
} = require('./requestPortalGlideMap');

const WRITE_BATCH = 200;

async function tableExists(conn, db, table) {
  const [rows] = await conn.query(
    `SELECT 1 FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? LIMIT 1`,
    [db, table]
  );
  return rows.length > 0;
}

async function columnExists(conn, db, table, column) {
  const [rows] = await conn.query(
    `SELECT 1 FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
    [db, table, column]
  );
  return rows.length > 0;
}

async function applySql(conn, relativePath) {
  const sql = fs.readFileSync(path.join(config.sqlDir, relativePath), 'utf8');
  await conn.query(sql);
}

/**
 * Crea el Request Portal si falta (mismo DDL que tnfg-intake-api) y agrega
 * glide_row_id para upsertar por $rowID de Glide.
 */
async function ensureRequestPortalSchema(targetConn) {
  const db = config.target.database;
  const changes = [];
  if (!(await tableExists(targetConn, db, 'request'))) {
    await applySql(targetConn, 'patches/add_request_portal.sql');
    changes.push('request+catalogs');
  }
  if (!(await columnExists(targetConn, db, 'request', 'glide_row_id'))) {
    await applySql(targetConn, 'patches/add_request_glide_row_id.sql');
    changes.push('glide_row_id');
  }
  return { changes };
}

async function loadLookups(targetConn) {
  const db = config.target.database;
  const [types, statuses, users] = await Promise.all([
    targetConn.query(
      `SELECT id_request_type, type_code, type_label FROM \`${db}\`.ref_request_type WHERE is_active = 1`
    ),
    targetConn.query(
      `SELECT id_request_status, status_code, status_label FROM \`${db}\`.ref_request_status WHERE is_active = 1`
    ),
    targetConn.query(
      `SELECT id_user, email, display_name, nick, legacy_row_id, id_company_office
       FROM \`${db}\`.app_user`
    ),
  ]);
  let leads = [[]];
  if (await tableExists(targetConn, db, 'lead')) {
    leads = await targetConn.query(
      `SELECT id_lead, glide_id FROM \`${db}\`.\`lead\``
    );
  }

  const leadByGlideId = new Map();
  const leadById = new Map();
  for (const r of leads[0]) {
    const idLead = Number(r.id_lead);
    leadById.set(idLead, idLead);
    if (r.glide_id != null) leadByGlideId.set(Number(r.glide_id), idLead);
  }

  return {
    typeIndex: buildTypeIndex(types[0]),
    statusIndex: buildStatusIndex(statuses[0]),
    userIndex: buildUserIndex(users[0]),
    leadByGlideId,
    leadById,
  };
}

function mapRows(glideRows, lookups) {
  const mapped = [];
  const skipped = {
    sin_id: 0,
    sin_tipo: 0,
    sin_status: 0,
    sin_submitter: 0,
    other: 0,
  };
  const sampleSkips = [];
  for (const row of glideRows) {
    const result = mapGlideRequest(row, lookups);
    if (!result.skip) {
      mapped.push(result.mapped);
      continue;
    }
    const key = result.skip.startsWith('sin_tipo') ? 'sin_tipo' : result.skip;
    if (skipped[key] != null) skipped[key] += 1;
    else skipped.other += 1;
    if (sampleSkips.length < 8) {
      sampleSkips.push({
        reason: result.skip,
        type: result.rawType ?? null,
        email: result.rawEmail ?? null,
        name: result.rawName ?? null,
        rowId: row.$rowID ?? row.legacyRowId ?? null,
      });
    }
  }
  return { mapped, skipped, sampleSkips };
}

async function upsertRequests(targetConn, batch) {
  if (!batch.length) return 0;
  const db = config.target.database;
  const cols = [
    'glide_row_id',
    'id_request_type',
    'id_request_status',
    'submitted_by_user_id',
    'related_user_id',
    'id_company_office',
    'onboard_email',
    'title',
    'description',
    'payload_json',
    'needs_approval',
    'completed_at',
    'closed_at',
    'created_at',
    'created_by_user_id',
    'updated_by_user_id',
  ];
  const ph = `(${cols.map(() => '?').join(', ')})`;
  const update = cols
    .slice(1)
    .map((c) => `${c} = VALUES(${c})`)
    .join(', ');
  const values = batch.flatMap((r) => [
    r.glideRowId,
    r.idRequestType,
    r.idRequestStatus,
    r.submittedByUserId,
    r.relatedUserId,
    r.idCompanyOffice,
    r.onboardEmail,
    r.title,
    r.description,
    JSON.stringify(r.payloadJson),
    r.needsApproval,
    r.completedAt,
    r.closedAt,
    r.createdAt,
    r.createdByUserId,
    r.updatedByUserId,
  ]);
  await targetConn.query(
    `INSERT INTO \`${db}\`.request (${cols.join(', ')})
     VALUES ${batch.map(() => ph).join(', ')}
     ON DUPLICATE KEY UPDATE ${update}, updated_at = CURRENT_TIMESTAMP`,
    values
  );
  return batch.length;
}

async function upsertPictures(targetConn, batch) {
  const withPic = batch.filter((r) => r.pictureUrl);
  if (!withPic.length) return 0;
  const db = config.target.database;
  const [ids] = await targetConn.query(
    `SELECT id_request, glide_row_id FROM \`${db}\`.request
     WHERE glide_row_id IN (?)`,
    [withPic.map((r) => r.glideRowId)]
  );
  const idByGlide = new Map(ids.map((r) => [r.glide_row_id, Number(r.id_request)]));
  let written = 0;
  for (const row of withPic) {
    const idRequest = idByGlide.get(row.glideRowId);
    if (!idRequest) continue;
    const [existing] = await targetConn.query(
      `SELECT id_request_attachment FROM \`${db}\`.request_attachment
       WHERE id_request = ? AND file_url = ? LIMIT 1`,
      [idRequest, row.pictureUrl]
    );
    if (existing.length) continue;
    await targetConn.query(
      `INSERT INTO \`${db}\`.request_attachment
         (id_request, file_kind, file_name, file_url, mime_type, created_by_user_id)
       VALUES (?, 'image', ?, ?, 'image/*', ?)`,
      [idRequest, row.pictureName, row.pictureUrl, row.createdByUserId]
    );
    written += 1;
  }
  return written;
}

async function syncGlideRequests(targetConn, opts = {}) {
  const {
    dryRun = false,
    limit = 0,
    fetchRows = fetchGlideRequests,
  } = opts;

  if (fetchRows === fetchGlideRequests) assertGlideConfigured();

  const schema = dryRun ? { changes: [] } : await ensureRequestPortalSchema(targetConn);
  const lookups = await loadLookups(targetConn);
  if (!lookups.typeIndex.items.length || !lookups.statusIndex.items.length) {
    throw new Error(
      'Faltan catálogos ref_request_type / ref_request_status. Corré el SQL de request-portal o este sync sin --dry-run.'
    );
  }

  const glideRows = await fetchRows();
  const sliced = limit > 0 ? glideRows.slice(0, limit) : glideRows;
  const { mapped, skipped, sampleSkips } = mapRows(sliced, lookups);

  const stats = {
    glide: glideRows.length,
    considered: sliced.length,
    mapped: mapped.length,
    written: 0,
    pictures: 0,
    skipped,
    sampleSkips,
    schema,
  };
  if (dryRun) return stats;

  for (let i = 0; i < mapped.length; i += WRITE_BATCH) {
    const chunk = mapped.slice(i, i + WRITE_BATCH);
    stats.written += await upsertRequests(targetConn, chunk);
    stats.pictures += await upsertPictures(targetConn, chunk);
  }
  return stats;
}

module.exports = {
  WRITE_BATCH,
  ensureRequestPortalSchema,
  loadLookups,
  mapRows,
  syncGlideRequests,
};
