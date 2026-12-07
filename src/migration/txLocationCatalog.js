const config = require('../config');
const { withPortal } = require('../db');
const { resolvePrimaryStateId, upsertCatalogRows } = require('./attorneyCatalog');

function prodStatusToActive(status) {
  return String(status || '').trim().toUpperCase() === 'ACTIVE' ? 1 : 0;
}

function bitToBool(v) {
  if (v == null) return 0;
  if (Buffer.isBuffer(v)) return v[0] ? 1 : 0;
  return v ? 1 : 0;
}

function trimOrNull(v) {
  if (v == null) return null;
  const s = String(v).trim();
  return s || null;
}

function addLookupEntry(map, key, id, isActive) {
  const k = key.trim();
  if (!k) return;
  const prev = map.get(k);
  if (!prev) {
    map.set(k, { id, isActive: !!isActive });
    return;
  }
  if (isActive && !prev.isActive) {
    map.set(k, { id, isActive: true });
  }
}

async function loadTxLocationMap(targetConn) {
  const db = config.target.database;
  const byName = new Map();

  const [rows] = await targetConn.query(`
    SELECT id_tx_location, display_name, is_active
    FROM \`${db}\`.ref_tx_location
    WHERE display_name IS NOT NULL AND TRIM(display_name) <> ''
  `);
  for (const r of rows) {
    addLookupEntry(byName, r.display_name, r.id_tx_location, r.is_active);
  }

  function resolveTxLocationId(raw) {
    const key = String(raw).trim();
    if (!key) return null;
    const hit = byName.get(key);
    return hit ? hit.id : null;
  }

  return { byName, resolveTxLocationId };
}

/**
 * Coordenadas de la ubicación del portal (case_service.tx_location). Prod las
 * tiene malas en muchas clínicas: el centro de EEUU con los ejes invertidos
 * (todas las MHC) o el centro de la ciudad. El portal guarda latitud/longitud
 * por dirección. Se lee en SRC_ALT (case_service), no en el servidor de intake.
 */

function normName(v) {
  return String(v == null ? '' : v).trim().toLowerCase();
}

/**
 * WKT en el orden que usa la API (ST_X = longitud, ST_Y = latitud).
 * null si el par no es usable.
 */
function portalPointWkt(latitude, longitude) {
  if (latitude == null || longitude == null) return null;
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return `POINT(${lng} ${lat})`;
}

/** POINT del portal (X = longitud, Y = latitud). null si no es usable. */
function wktFromCoordinates(stored) {
  const m = /^POINT\(\s*([+-]?\d+(?:\.\d+)?)\s+([+-]?\d+(?:\.\d+)?)\s*\)$/i.exec(
    String(stored ?? '').trim()
  );
  if (!m) return null;
  return portalPointWkt(m[2], m[1]);
}

/** name (normalizado) → WKT. Si la otra instancia no responde, mapa vacío. */
async function loadPortalCoordinates() {
  const db = config.portalCase;
  if (!db) {
    console.warn('  ⚠ coordenadas del portal no disponibles (falta SRC_ALT_DB_*)');
    return new Map();
  }
  try {
    return await withPortal(async (conn) => {
      const [rows] = await conn.query(
        `SELECT name, ST_AsText(coordinates) AS coordinates_wkt
         FROM \`${db.database}\`.tx_location
         WHERE coordinates IS NOT NULL`
      );
      const byName = new Map();
      for (const r of rows) {
        const wkt = wktFromCoordinates(r.coordinates_wkt);
        if (wkt) byName.set(normName(r.name), wkt);
      }
      return byName;
    });
  } catch (err) {
    const skip = err.code === 'ER_NO_SUCH_TABLE' || err.code === 'ER_BAD_DB_ERROR'
      || err.code === 'ER_DBACCESS_DENIED_ERROR' || err.code === 'ER_TABLEACCESS_DENIED_ERROR'
      || err.code === 'ETIMEDOUT' || err.code === 'ECONNREFUSED' || err.code === 'ENOTFOUND';
    if (skip) {
      console.warn(`  ⚠ coordenadas del portal no disponibles (${db.host}/${db.database}.tx_location): ${err.code}`);
      return new Map();
    }
    throw err;
  }
}

/** Sync prod refTXLocations → ref_tx_location. Coordenadas: portal primero, prod si falta. */
async function syncTxLocationCatalog(sourceConn, targetConn, stateMap = {}) {
  const src = config.source.database;
  const tgt = config.target.database;

  const [rows] = await sourceConn.query(`
    SELECT idTXLocation, txLocation, txGroup, locationType, address,
           intEmailTargets, extEmailTargets, status, state, activeOnPortal,
           emails, emailsLD, ST_AsText(coordinates) AS coordinates_wkt
    FROM \`${src}\`.refTXLocations
    ORDER BY idTXLocation
  `);

  const portalCoords = await loadPortalCoordinates();

  const insertRows = [];
  let withState = 0;
  let fromPortal = 0;

  for (const r of rows) {
    const displayName = trimOrNull(r.txLocation);
    if (!displayName) continue;

    const idState = resolvePrimaryStateId(displayName, r.state, stateMap);
    if (idState) withState += 1;

    const portalWkt = portalCoords.get(normName(displayName));
    if (portalWkt) fromPortal += 1;

    insertRows.push([
      r.idTXLocation,
      displayName,
      trimOrNull(r.txGroup),
      trimOrNull(r.locationType),
      r.address,
      r.intEmailTargets,
      r.extEmailTargets,
      prodStatusToActive(r.status),
      idState,
      bitToBool(r.activeOnPortal),
      portalWkt || r.coordinates_wkt || 'POINT(0 0)',
      r.emails != null ? Number(r.emails) : 1,
      r.emailsLD != null ? Number(r.emailsLD) : 1,
    ]);
  }

  // Mismo criterio que ref_attorney: upsert por id de origen y baja lógica de
  // lo que ya no está en prod, nunca TRUNCATE (ver upsertCatalogRows).
  const { upserted, deactivated } = await upsertCatalogRows(targetConn, {
    table: `\`${tgt}\`.ref_tx_location`,
    pk: 'id_tx_location',
    columns: [
      'id_tx_location', 'display_name', 'tx_group', 'location_type_code', 'address',
      'int_email_targets', 'ext_email_targets', 'is_active', 'id_state',
      'is_active_on_portal', 'coordinates', 'is_emails_enabled', 'is_emails_ld_enabled',
    ],
    rows: insertRows,
    valueSql: (col) => (col === 'coordinates' ? 'ST_GeomFromText(?, 0)' : '?'),
  });

  return { locations: insertRows.length, withState, fromPortal, upserted, deactivated };
}

async function migrateLegacyRefTXLocations(targetConn, stateMap) {
  const tgt = config.target.database;
  const [tables] = await targetConn.query(
    `SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'refTXLocations' LIMIT 1`,
    [tgt]
  );
  if (!tables.length) return null;

  const [rows] = await targetConn.query(`
    SELECT idTXLocation, txLocation, txGroup, locationType, address,
           intEmailTargets, extEmailTargets, status, state, activeOnPortal,
           emails, emailsLD, ST_AsText(coordinates) AS coordinates_wkt
    FROM \`${tgt}\`.refTXLocations ORDER BY idTXLocation
  `);
  return syncTxLocationCatalog({ query: async () => [rows] }, targetConn, stateMap);
}

module.exports = {
  portalPointWkt,
  wktFromCoordinates,
  loadTxLocationMap,
  syncTxLocationCatalog,
  migrateLegacyRefTXLocations,
};
