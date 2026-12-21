/**
 * En estas tablas `updated_at` lo pone MySQL (DEFAULT / ON UPDATE CURRENT_TIMESTAMP):
 * dice cuándo se escribió o cambió de verdad esa fila. El sync arma las filas con la
 * fecha del lead en prod, y si la mandara, una fila nueva quedaría con una hora anterior
 * a la de su escritura y el ETL del datamart no la vería. Al insertar va CURRENT_TIMESTAMP;
 * al actualizar no se toca, y MySQL la mueve solo si algún dato cambió.
 */
const DB_STAMPED_TABLES = new Set([
  'lead', 'lead_legal', 'lead_clinical', 'lead_accident', 'lead_timeline', 'lead_org_snapshot',
  'lead_insurance', 'lead_party', 'lead_staff', 'lead_injury', 'lead_injury_site',
  'lead_party_injury_site', 'lead_sync_flag', 'client', 'client_address', 'client_channel',
]);
const STAMP_COL = 'updated_at';

/** Índice de updated_at en `columns` si la tabla lo deja a MySQL; -1 si no. */
function stampIndex(table, columns) {
  return DB_STAMPED_TABLES.has(table) ? columns.indexOf(STAMP_COL) : -1;
}

function dropAt(arr, i) {
  return i < 0 ? arr : [...arr.slice(0, i), ...arr.slice(i + 1)];
}

/** Placeholders de una fila de INSERT y la fila sin el valor que reemplaza CURRENT_TIMESTAMP. */
function insertShape(table, columns, rows) {
  const si = stampIndex(table, columns);
  const rowPh = `(${columns.map((c, i) => (i === si ? 'CURRENT_TIMESTAMP' : '?')).join(', ')})`;
  return { rowPh, params: rows.map((r) => dropAt(r, si)).flat() };
}

async function bulkInsert(conn, db, table, columns, rows) {
  if (!rows.length) return null;
  const quoted = table === 'lead' ? '`lead`' : `\`${table}\``;
  const colList = columns.map((c) => `\`${c}\``).join(', ');
  const { rowPh, params } = insertShape(table, columns, rows);
  const sql = `INSERT INTO \`${db}\`.${quoted} (${colList}) VALUES ${rows.map(() => rowPh).join(', ')}`;
  const [result] = await conn.query(sql, params);
  return result.insertId;
}

async function bulkInsertIgnore(conn, db, table, columns, rows) {
  if (!rows.length) return;
  const colList = columns.map((c) => `\`${c}\``).join(', ');
  const { rowPh, params } = insertShape(table, columns, rows);
  const sql = `INSERT IGNORE INTO \`${db}\`.\`${table}\` (${colList}) VALUES ${rows.map(() => rowPh).join(', ')}`;
  await conn.query(sql, params);
}

/** rows: [pk, ...columnValues] en el mismo orden que `columns` (sin el pk). */
async function bulkUpdateByPk(conn, db, table, pk, columns, rows) {
  if (!rows.length) return 0;
  const quoted = table === 'lead' ? '`lead`' : `\`${table}\``;
  const si = stampIndex(table, columns);
  const assignments = dropAt(columns, si).map((c) => `\`${c}\` = ?`).join(', ');
  const sql = `UPDATE \`${db}\`.${quoted} SET ${assignments} WHERE \`${pk}\` = ?`;
  for (const row of rows) {
    const pkVal = row[0];
    const values = dropAt(row.slice(1), si);
    await conn.query(sql, [...values, pkVal]);
  }
  return rows.length;
}

/**
 * INSERT; si choca la PK/UNIQUE, UPDATE las columnas (salvo skipUpdate).
 * Tablas 1:1 con PK = id_lead: actualiza in-place, no recicla la fila.
 */
async function bulkUpsert(conn, db, table, columns, rows, {
  skipUpdate = ['created_at', 'created_by_user_id'],
} = {}) {
  if (!rows.length) return;
  const quoted = table === 'lead' ? '`lead`' : `\`${table}\``;
  const colList = columns.map((c) => `\`${c}\``).join(', ');
  const { rowPh, params } = insertShape(table, columns, rows);
  const stamped = stampIndex(table, columns) >= 0;
  const updateCols = columns.filter((c) => !skipUpdate.includes(c) && !(stamped && c === STAMP_COL));
  if (!updateCols.length) {
    throw new Error(`bulkUpsert ${table}: skipUpdate dejó el UPDATE vacío`);
  }
  const updates = updateCols.map((c) => `\`${c}\` = VALUES(\`${c}\`)`).join(', ');
  const sql = `INSERT INTO \`${db}\`.${quoted} (${colList}) VALUES ${rows.map(() => rowPh).join(', ')}
    ON DUPLICATE KEY UPDATE ${updates}`;
  await conn.query(sql, params);
}

module.exports = { bulkInsert, bulkInsertIgnore, bulkUpdateByPk, bulkUpsert, DB_STAMPED_TABLES };
