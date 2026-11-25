const config = require('../config');

const READ_PAGE = 20000;
const WRITE_BATCH = 1000;

/**
 * Cuánto retrocede la ventana incremental respecto del último row_changed_at
 * que ya copiamos. Es margen para filas que Glide tocó mientras corríamos: sin
 * él, una escritura entre el SELECT y el commit se pierde hasta que ese lead
 * vuelva a cambiar, que puede ser nunca.
 */
const OVERLAP_MINUTES = 15;

/**
 * Espejo de una tabla de Glide dentro del modelo nuevo.
 *
 * Hay tablas de las que depende el tablero y que no se pueden derivar de lo
 * migrado — el estado operativo del lead, su estado legal/clínico vigente. El
 * modelo las tiene que guardar, no reconstruir, y este helper es la forma de
 * traerlas: identidad del origen, enlace al lead local, ventana incremental
 * por row_changed_at y upsert.
 *
 * El corte de la ventana sale del dato, no del reloj: es el mayor
 * row_changed_at que ya copiamos, menos el solape. Comparar valores de prod
 * contra valores de prod evita el problema que nos costó el sync incremental,
 * donde un corte armado con la hora local apuntaba al futuro de prod — que
 * corre en America/New_York — y no traía nada.
 */
async function resolveSince(targetConn, table) {
  const db = config.target.database;
  const [[row]] = await targetConn.query(
    `SELECT MAX(row_changed_at) AS last FROM \`${db}\`.${table}`
  );
  if (!row.last) return null;
  const since = new Date(row.last);
  since.setMinutes(since.getMinutes() - OVERLAP_MINUTES);
  return since;
}

async function loadLeadIdByGlideId(targetConn) {
  const db = config.target.database;
  const [rows] = await targetConn.query(
    `SELECT glide_id, id_lead FROM \`${db}\`.\`lead\` WHERE glide_id IS NOT NULL`
  );
  return new Map(rows.map((r) => [Number(r.glide_id), Number(r.id_lead)]));
}

async function* readSourcePages(sourceConn, sourceTable, select, since) {
  const src = config.source.database;
  const where = since ? 'row_changed_at >= ?' : '1=1';
  let afterId = 0;
  for (;;) {
    const params = since ? [since, afterId, READ_PAGE] : [afterId, READ_PAGE];
    const [rows] = await sourceConn.query(
      `SELECT ${select}
       FROM \`${src}\`.${sourceTable}
       WHERE ${where} AND Id > ?
       ORDER BY Id
       LIMIT ?`,
      params
    );
    if (!rows.length) return;
    yield rows;
    afterId = Number(rows[rows.length - 1].Id);
  }
}

/**
 * Glide renumera los Id de las tablas de una fila por lead: el mismo Id pasa a
 * otro lead. Upsertear por PK movería esa fila a un id_lead que todavía ocupa
 * otra, y UNIQUE(id_lead) lo rechaza. Para esas tablas la identidad es el lead,
 * así que se borran las filas locales que chocan por Id o por lead con otra
 * pareja antes de escribir.
 */
async function deleteReassigned(targetConn, spec, slice) {
  const db = config.target.database;
  const pk = spec.columns[0];
  const leadIdx = spec.columns.indexOf('id_lead');
  const pairs = slice.map((row) => [row[0], row[leadIdx]]);
  await targetConn.query(
    `DELETE FROM \`${db}\`.${spec.table}
     WHERE (${pk} IN (?) OR id_lead IN (?))
       AND (${pk}, id_lead) NOT IN (${pairs.map(() => '(?, ?)').join(', ')})`,
    [pairs.map((p) => p[0]), pairs.map((p) => p[1]), ...pairs.flat()]
  );
}

async function flush(targetConn, spec, batch) {
  if (!batch.length) return 0;
  const db = config.target.database;
  const { table, columns } = spec;
  const ph = `(${columns.map(() => '?').join(', ')})`;
  // La PK es la identidad de origen, así que un choque es una fila que Glide
  // ya nos había dado y volvió a cambiar.
  const update = columns
    .slice(1)
    .map((c) => `${c} = VALUES(${c})`)
    .join(', ');

  let written = 0;
  for (let i = 0; i < batch.length; i += WRITE_BATCH) {
    const slice = batch.slice(i, i + WRITE_BATCH);
    await targetConn.beginTransaction();
    try {
      if (spec.uniqueLead) await deleteReassigned(targetConn, spec, slice);
      await targetConn.query(
        `INSERT INTO \`${db}\`.${table} (${columns.join(', ')})
         VALUES ${slice.map(() => ph).join(', ')}
         ON DUPLICATE KEY UPDATE ${update}`,
        slice.flat()
      );
      await targetConn.commit();
    } catch (err) {
      await targetConn.rollback();
      throw err;
    }
    written += slice.length;
  }
  return written;
}

/**
 * Glide reescribe estas tablas completas cada pocos minutos, y row_changed_at
 * (ON UPDATE CURRENT_TIMESTAMP) queda en el último minuto para todas las filas.
 * Medido el 2026-11-24: 67,016 de 67,016 en tblLeadsDataLegalClinicalStatus y
 * 125,462 de 125,462 en tblLeadsLogsStatus. La ventana incremental trae
 * entonces la tabla entera en cada ciclo, y reescribirla costaba ~1,100 M filas
 * en 35 días. Por eso, antes de escribir, se descartan las filas cuyos datos
 * ya están iguales en destino. row_changed_at no cuenta: cambia aunque el dato no.
 */
const IGNORED_ON_COMPARE = new Set(['row_changed_at']);
const COMPARE_CHUNK = 5000;

/** Igualdad por valor entre lo que entrega el origen y lo que devuelve el destino. */
function sameValue(a, b) {
  if (a == null || b == null) return a == null && b == null;
  if (a instanceof Date || b instanceof Date) {
    const ta = a instanceof Date ? a.getTime() : new Date(a).getTime();
    const tb = b instanceof Date ? b.getTime() : new Date(b).getTime();
    return ta === tb;
  }
  if (Buffer.isBuffer(a) || Buffer.isBuffer(b)) return String(a) === String(b);
  if (typeof a === 'boolean') a = a ? 1 : 0;
  if (typeof b === 'boolean') b = b ? 1 : 0;
  // DECIMAL llega como string y DOUBLE como número: se comparan como número
  // solo cuando uno de los dos ya es número, para no igualar '007' con '7'.
  if (typeof a === 'number' || typeof b === 'number') return Number(a) === Number(b);
  return String(a) === String(b);
}

/** Deja solo las filas nuevas o con algún dato distinto al de destino. */
async function keepChanged(targetConn, spec, rows) {
  if (!rows.length) return rows;
  const db = config.target.database;
  const { table, columns } = spec;
  const pk = columns[0];
  const compared = columns
    .map((c, i) => [c, i])
    .filter(([c]) => !IGNORED_ON_COMPARE.has(c));

  const out = [];
  for (let i = 0; i < rows.length; i += COMPARE_CHUNK) {
    const slice = rows.slice(i, i + COMPARE_CHUNK);
    const [local] = await targetConn.query(
      `SELECT ${columns.join(', ')} FROM \`${db}\`.${table} WHERE ${pk} IN (?)`,
      [slice.map((r) => r[0])]
    );
    const byPk = new Map(local.map((r) => [String(r[pk]), r]));
    for (const row of slice) {
      const prev = byPk.get(String(row[0]));
      if (!prev || compared.some(([c, idx]) => !sameValue(row[idx], prev[c]))) out.push(row);
    }
  }
  return out;
}

/** Glide a veces tiene 2 Ids para el mismo lead; UNIQUE(id_lead) no admite dos en el mismo INSERT. */
function dedupeByLead(batch, spec) {
  const leadIdx = spec.columns.indexOf("id_lead");
  if (leadIdx < 0) return batch;
  const byLead = new Map();
  for (const row of batch) byLead.set(Number(row[leadIdx]), row);
  return [...byLead.values()];
}

/**
 * @param {object} spec
 * @param {string} spec.table        tabla destino en el modelo
 * @param {string} spec.sourceTable  tabla en Glide
 * @param {string} spec.select       columnas a leer del origen (incluye Id e IdLead)
 * @param {string[]} spec.columns    columnas a escribir; la primera es la PK
 * @param {(row, idLead) => any[]} spec.mapRow
 */
async function mirrorGlideTable(sourceConn, targetConn, spec, { full = false, onProgress } = {}) {
  const since = full ? null : await resolveSince(targetConn, spec.table);
  const leadIdByGlideId = await loadLeadIdByGlideId(targetConn);

  let read = 0;
  let written = 0;
  let unchanged = 0;
  let sinLead = 0;

  for await (const rows of readSourcePages(sourceConn, spec.sourceTable, spec.select, since)) {
    read += rows.length;
    const batch = [];
    for (const r of rows) {
      const idLead = leadIdByGlideId.get(Number(r.IdLead));
      if (!idLead) {
        sinLead += 1;
        continue;
      }
      batch.push(spec.mapRow(r, idLead));
    }
    const deduped = spec.uniqueLead ? dedupeByLead(batch, spec) : batch;
    const toWrite = await keepChanged(targetConn, spec, deduped);
    unchanged += deduped.length - toWrite.length;
    written += await flush(targetConn, spec, toWrite);
    if (onProgress) onProgress({ read, written, unchanged, sinLead });
  }

  return { since, read, written, unchanged, sinLead };
}

module.exports = {
  OVERLAP_MINUTES,
  resolveSince,
  flush,
  sameValue,
  keepChanged,
  mirrorGlideTable,
};
