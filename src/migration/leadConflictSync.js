/**
 * Espejo dbProduction.tblLeadConflictCase → TNFG_INTAKE.tblLeadConflictCase.
 *
 * IdLead en TNFG es lead.id_lead (lo que lee el portal); el IdLead de prod
 * va en glide_id. Lead de prod aún sin migrar → IdLead NULL hasta el próximo sync.
 *
 * El portal también inserta en esta tabla. Los dos autoincrementos se cruzaron
 * (el mismo Id es un lead en prod y otro en TNFG). Los Id del portal quedan
 * en >= RESERVE_ID; los de prod se upsertan por PK.
 *
 * shortcut: no borra filas que prod ya no tiene, porque un Id ausente en prod
 * puede ser un conflicto creado en TNFG. Cuando prod deje de escribir, pasar
 * a espejo con delete.
 * shortcut: si un Id de prod se acerca a RESERVE_ID, subir el rango.
 */
const config = require('../config');

const RESERVE_ID = 10_000_000;
const BATCH = 400;

const COLUMNS = [
  'Id',
  'IdLead',
  'glide_id',
  'isConflictCase',
  'isCaseResolved',
  'createdAt',
  'createdBy',
  'updatedAt',
  'row_changed_at',
  'updatedBy',
  'idMaestro',
];

function normBit(v) {
  if (v == null) return null;
  if (Buffer.isBuffer(v)) return v[0] ? 1 : 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return Number(v) ? 1 : 0;
}

function normDate(v) {
  if (v == null) return null;
  const t = v instanceof Date ? v.getTime() : new Date(v).getTime();
  return Number.isNaN(t) ? null : t;
}

function norm(row) {
  return {
    Id: Number(row.Id),
    IdLead: row.IdLead == null ? null : Number(row.IdLead),
    glide_id: row.glide_id == null ? null : Number(row.glide_id),
    isConflictCase: normBit(row.isConflictCase),
    isCaseResolved: normBit(row.isCaseResolved),
    createdAt: normDate(row.createdAt),
    createdBy: row.createdBy ?? null,
    updatedAt: normDate(row.updatedAt),
    row_changed_at: normDate(row.row_changed_at),
    updatedBy: row.updatedBy ?? null,
    idMaestro: row.idMaestro == null ? null : Number(row.idMaestro),
  };
}

function same(a, b) {
  return COLUMNS.every((c) => a[c] === b[c]);
}

/** Fila de prod con la forma de TNFG: IdLead de Glide → glide_id, IdLead → id_lead nuevo. */
function fromProd(row, leadIdByGlideId) {
  const r = norm({ ...row, glide_id: row.IdLead });
  r.IdLead = leadIdByGlideId.get(r.glide_id) ?? null;
  return r;
}

/**
 * @param {object[]} prodRows
 * @param {object[]} tnfgRows
 * @param {Map<number, number>} leadIdByGlideId lead.glide_id → lead.id_lead
 */
function planLeadConflictSync(prodRows, tnfgRows, leadIdByGlideId) {
  const prod = prodRows.map((r) => fromProd(r, leadIdByGlideId));
  const tnfg = tnfgRows.map(norm);
  if (prod.some((r) => r.Id >= RESERVE_ID)) {
    throw new Error(
      `tblLeadConflictCase: prod.Id llegó a ${RESERVE_ID}; hay que subir el rango del portal`,
    );
  }
  const prodById = new Map(prod.map((r) => [r.Id, r]));
  // El portal no escribe glide_id. Sin glide_id, una fila es copia de prod solo si
  // es la copia vieja (antes de glide_id): mismo Id y el IdLead de Glide de prod.
  const fromProdCopy = (r) => r.glide_id != null || prodById.get(r.Id)?.glide_id === r.IdLead;
  const local = tnfg.filter((r) => r.Id < RESERVE_ID && !fromProdCopy(r));
  const park = local.filter((r) => prodById.has(r.Id)).map((r) => r.Id);
  const parked = new Set(park);
  const tnfgById = new Map(tnfg.map((r) => [r.Id, r]));

  const upserts = [];
  for (const row of prod) {
    const current = parked.has(row.Id) ? null : tnfgById.get(row.Id);
    if (!current || !same(current, row)) upserts.push(row);
  }

  return {
    park,
    localIds: local.map((r) => r.Id),
    upserts,
    prodCount: prod.length,
    tnfgCount: tnfg.length,
  };
}

function sqlValue(row) {
  return COLUMNS.map((c) => {
    if (c === 'createdAt' || c === 'updatedAt' || c === 'row_changed_at') {
      return row[c] == null ? null : new Date(row[c]);
    }
    return row[c];
  });
}

async function applyPark(targetConn, table, plan) {
  if (!plan.park.length) return;
  const tgt = config.target.database;
  await targetConn.query(
    `UPDATE \`${tgt}\`.${table}
     SET idMaestro = idMaestro + ?
     WHERE idMaestro IN (?) AND Id IN (?)`,
    [RESERVE_ID, plan.park, plan.localIds],
  );
  await targetConn.query(
    `UPDATE \`${tgt}\`.${table} SET Id = Id + ? WHERE Id IN (?)`,
    [RESERVE_ID, plan.park],
  );
}

async function applyUpserts(targetConn, table, upserts) {
  if (!upserts.length) return;
  const tgt = config.target.database;
  const update = COLUMNS.slice(1)
    .map((c) => `${c} = VALUES(${c})`)
    .join(', ');
  const ph = `(${COLUMNS.map(() => '?').join(', ')})`;
  for (let i = 0; i < upserts.length; i += BATCH) {
    const slice = upserts.slice(i, i + BATCH);
    await targetConn.query(
      `INSERT INTO \`${tgt}\`.${table} (${COLUMNS.join(', ')})
       VALUES ${slice.map(() => ph).join(', ')}
       ON DUPLICATE KEY UPDATE ${update}`,
      slice.flatMap(sqlValue),
    );
  }
}

async function raiseAutoIncrement(targetConn, table) {
  const tgt = config.target.database;
  const [[row]] = await targetConn.query(`SELECT MAX(Id) AS maxId FROM \`${tgt}\`.${table}`);
  // InnoDB ignora un AUTO_INCREMENT menor o igual al máximo ya usado.
  const next = Math.max(Number(row.maxId) + 1, RESERVE_ID);
  await targetConn.query(`ALTER TABLE \`${tgt}\`.${table} AUTO_INCREMENT = ?`, [next]);
}

/** La copia 1:1 desde prod recrea la tabla sin glide_id. */
async function ensureGlideIdColumn(targetConn, table) {
  const tgt = config.target.database;
  const [[col]] = await targetConn.query(
    `SELECT COUNT(*) AS n FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = 'glide_id'`,
    [tgt, table],
  );
  if (Number(col.n) > 0) return;
  await targetConn.query(
    `ALTER TABLE \`${tgt}\`.${table}
     ADD COLUMN glide_id INT NULL COMMENT 'IdLead de prod/Glide' AFTER IdLead,
     ADD KEY idx_conflict_glide_id (glide_id)`,
  );
}

async function loadLeadIdByGlideId(targetConn) {
  const tgt = config.target.database;
  const [rows] = await targetConn.query(
    `SELECT glide_id, id_lead FROM \`${tgt}\`.\`lead\` WHERE glide_id IS NOT NULL`,
  );
  return new Map(rows.map((r) => [Number(r.glide_id), Number(r.id_lead)]));
}

async function syncLeadConflictCase(sourceConn, targetConn, { dryRun = false } = {}) {
  const src = config.source.database;
  const tgt = config.target.database;
  const table = 'tblLeadConflictCase';

  const [prodRows] = await sourceConn.query(`SELECT * FROM \`${src}\`.${table}`);
  if (!prodRows.length) {
    throw new Error('tblLeadConflictCase vacía en prod; no se toca TNFG');
  }
  if (!dryRun) await ensureGlideIdColumn(targetConn, table);
  const [tnfgRows] = await targetConn.query(`SELECT * FROM \`${tgt}\`.${table}`);
  const leadIdByGlideId = await loadLeadIdByGlideId(targetConn);
  const plan = planLeadConflictSync(prodRows, tnfgRows, leadIdByGlideId);
  const stats = {
    prod: plan.prodCount,
    sinLead: plan.upserts.filter((r) => r.IdLead == null).length,
    before: plan.tnfgCount,
    parked: plan.park.length,
    upserted: plan.upserts.length,
  };
  if (dryRun) return stats;

  // idMaestro referencia Id. Al apartar y al insertar el hijo antes que el
  // maestro, la FK fk_maestro no deja escribir en ese orden.
  await targetConn.query('SET FOREIGN_KEY_CHECKS = 0');
  try {
    await targetConn.beginTransaction();
    try {
      await applyPark(targetConn, table, plan);
      await applyUpserts(targetConn, table, plan.upserts);
      const [[orphan]] = await targetConn.query(
        `SELECT COUNT(*) AS n
         FROM \`${tgt}\`.${table} c
         LEFT JOIN \`${tgt}\`.${table} m ON m.Id = c.idMaestro
         WHERE c.idMaestro IS NOT NULL AND m.Id IS NULL`,
      );
      if (Number(orphan.n) > 0) {
        throw new Error(`tblLeadConflictCase: ${orphan.n} idMaestro sin fila padre`);
      }
      await targetConn.commit();
    } catch (err) {
      await targetConn.rollback();
      throw err;
    }
    // ALTER hace commit implícito; va aparte para no cortar el upsert a medias.
    await raiseAutoIncrement(targetConn, table);
  } finally {
    await targetConn.query('SET FOREIGN_KEY_CHECKS = 1');
  }
  return stats;
}

module.exports = {
  RESERVE_ID,
  planLeadConflictSync,
  syncLeadConflictCase,
};
