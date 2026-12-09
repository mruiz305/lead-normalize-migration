/**
 * Glide General Request Portal → fila del modelo `request`.
 *
 * Los catálogos (tipo / status) ya existen en TNFG_INTAKE con las etiquetas
 * de Glide. Acá solo se resuelven ids y se arma el payload para no perder
 * columnas de management que el modelo no tiene como campo propio.
 */

function trimOrNull(v) {
  if (v == null) return null;
  const s = String(v).trim();
  return s === '' ? null : s;
}

function fold(v) {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '');
}

function toDate(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  const raw = String(v).trim();
  if (!raw) return null;
  const iso = new Date(raw);
  if (!Number.isNaN(iso.getTime())) return iso;
  const m = raw.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4}),\s*(\d{1,2}):(\d{2}):(\d{2})\s*(AM|PM)$/i
  );
  if (!m) return null;
  let [, month, day, year, hh, mm, ss, ap] = m;
  let hour = Number(hh);
  if (ap.toUpperCase() === 'PM' && hour < 12) hour += 12;
  if (ap.toUpperCase() === 'AM' && hour === 12) hour = 0;
  const parsed = new Date(Number(year), Number(month) - 1, Number(day), hour, Number(mm), Number(ss));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function toBool(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'boolean') return v;
  const s = String(v).trim().toLowerCase();
  if (['1', 'true', 'yes', 'y'].includes(s)) return true;
  if (['0', 'false', 'no', 'n'].includes(s)) return false;
  return null;
}

function pictureFileName(url) {
  const raw = trimOrNull(url);
  if (!raw) return null;
  try {
    const path = new URL(raw).pathname;
    const name = path.split('/').filter(Boolean).pop();
    return name || 'glide-request-picture';
  } catch {
    return 'glide-request-picture';
  }
}

/** Variantes que no pliegan al type_code (Offboard/Pause, Transfer Cases, Machine OutPut). */
const TYPE_ALIASES = {
  hroffboardpausedeal: 'HR_OFFBOARD',
  hroffboardpause: 'HR_OFFBOARD',
  offboardpausedeal: 'HR_OFFBOARD',
  offboard: 'HR_OFFBOARD',
  onboard: 'HR_ONBOARD',
  rehire: 'HR_REHIRE',
  levelup: 'HR_LEVEL_UP',
  reduction: 'HR_REDUCTION',
  rosterchange: 'HR_ROSTER_CHANGE',
  payissue: 'HR_PAY_ISSUE',
  intaketransfercases: 'INTAKE_TRANSFER',
  intaketransfer: 'INTAKE_TRANSFER',
  transfercases: 'INTAKE_TRANSFER',
  intakeconflictcase: 'INTAKE_CONFLICT',
  intakeconflict: 'INTAKE_CONFLICT',
  conflictcase: 'INTAKE_CONFLICT',
  itrequestmachineoutput: 'IT_MACHINE_OUTPUT',
  requestmachineoutput: 'IT_MACHINE_OUTPUT',
  machineoutput: 'IT_MACHINE_OUTPUT',
  reportbug: 'IT_REPORT_BUG',
  featureenhancement: 'IT_FEATURE',
  requestlog: 'IT_REQUEST_LOG',
  reimbursementboost: 'FINANCE_REIMB_BOOST',
  reimbursementtravel: 'FINANCE_REIMB_TRAVEL',
  reimbursementmealsbirthday: 'FINANCE_REIMB_MEALS',
  reimbursementmisc: 'FINANCE_REIMB_MISC',
};

/** Etiquetas reales de Glide que no coinciden 1:1 con status_label. */
const STATUS_ALIASES = {
  tbdneedsmoreinfo: 'NEEDS_MORE_INFO',
  needsmoreinfo: 'NEEDS_MORE_INFO',
  completedconfirmed: 'COMPLETED_CONFIRMED',
};

function stripTypePrefix(code) {
  return String(code ?? '').replace(/^(HR|IT|FINANCE|INTAKE|RETENTION|AUDIT)_/i, '');
}

function buildCatalogIndex(items, getId, getLabel, getCode) {
  const byFold = new Map();
  const byCode = new Map();
  for (const item of items) {
    const labelKey = fold(getLabel(item));
    const code = String(getCode(item) ?? '').trim().toUpperCase();
    if (labelKey && !byFold.has(labelKey)) byFold.set(labelKey, item);
    if (code && !byCode.has(code)) byCode.set(code, item);
    const codeFold = fold(code);
    if (codeFold && !byFold.has(codeFold)) byFold.set(codeFold, item);
    const suffix = fold(stripTypePrefix(code));
    if (suffix && !byFold.has(suffix)) byFold.set(suffix, item);
  }
  return { items, byFold, byCode, getId, getLabel, getCode };
}

function resolveFromCatalog(raw, index, aliases = {}) {
  const text = trimOrNull(raw);
  if (!text) return { item: null, reason: 'empty' };
  const key = fold(text);
  const aliasCode = aliases[key];
  if (aliasCode && index.byCode.has(aliasCode)) {
    return { item: index.byCode.get(aliasCode), reason: 'alias' };
  }
  if (index.byFold.has(key)) {
    return { item: index.byFold.get(key), reason: 'exact' };
  }
  const upper = text.toUpperCase();
  if (index.byCode.has(upper)) {
    return { item: index.byCode.get(upper), reason: 'code' };
  }
  const hits = index.items.filter((item) => {
    const labelKey = fold(index.getLabel(item));
    const codeKey = fold(index.getCode(item));
    const suffix = fold(stripTypePrefix(index.getCode(item)));
    return (
      (labelKey && (labelKey.includes(key) || key.includes(labelKey))) ||
      (codeKey && (codeKey.includes(key) || key.includes(codeKey))) ||
      (suffix && suffix.length >= 5 && (key.includes(suffix) || suffix.includes(key)))
    );
  });
  if (hits.length === 1) return { item: hits[0], reason: 'fuzzy' };
  if (hits.length > 1) return { item: null, reason: 'ambiguous' };
  return { item: null, reason: 'unmatched' };
}

function inferStatusCode(row) {
  if (toBool(row.managementDenied) === true) return 'DENIED';
  if (toBool(row.managementConfirmedCompleted) === true) return 'COMPLETED_CONFIRMED';
  if (row.managementClosedOn) return 'CLOSED';
  if (row.managementCompletedOn) return 'COMPLETED';
  if (toBool(row.managementApproved) === true) return 'IN_PROGRESS';
  if (trimOrNull(row.managementWhoCanApprove)) return 'NEEDS_APPROVAL';
  return 'NOT_STARTED';
}

function needsApproval(row, statusCode) {
  if (statusCode === 'NEEDS_APPROVAL' || statusCode === 'ADMINISTRATOR_APPROVAL') {
    return true;
  }
  const pending =
    toBool(row.managementApproved) !== true &&
    toBool(row.managementDenied) !== true &&
    toBool(row.managementConfirmedCompleted) !== true &&
    !row.managementClosedOn &&
    !row.managementCompletedOn;
  return pending && Boolean(trimOrNull(row.managementWhoCanApprove));
}

function glideRowId(row) {
  return (
    trimOrNull(row.$rowID) ||
    trimOrNull(row.legacyRowId) ||
    trimOrNull(row.requestLinker)
  );
}

function pickSubmitterEmail(row) {
  return trimOrNull(row.requestSubmittedBy) || trimOrNull(row.requestSubmitter);
}

function addNameKey(byName, key, user) {
  if (!key) return;
  const current = byName.get(key);
  if (!current) {
    byName.set(key, user);
    return;
  }
  if (current === 'AMBIGUOUS') return;
  if (Number(current.id_user) !== Number(user.id_user)) {
    byName.set(key, 'AMBIGUOUS');
  }
}

function buildUserIndex(users) {
  const byEmail = new Map();
  const byRowId = new Map();
  const byName = new Map();
  for (const u of users) {
    const email = trimOrNull(u.email)?.toLowerCase();
    const rowId = trimOrNull(u.legacy_row_id);
    if (email && !byEmail.has(email)) byEmail.set(email, u);
    if (rowId && !byRowId.has(rowId)) byRowId.set(rowId, u);
    addNameKey(byName, fold(u.display_name), u);
    addNameKey(byName, fold(u.nick), u);
  }
  return { byEmail, byRowId, byName };
}

function resolveUser(raw, index) {
  const text = trimOrNull(raw);
  if (!text) return null;
  const email = text.toLowerCase();
  if (email.includes('@') && index.byEmail.has(email)) return index.byEmail.get(email);
  if (index.byRowId.has(text)) return index.byRowId.get(text);
  const nameKey = fold(text);
  const byName = nameKey ? index.byName.get(nameKey) : null;
  if (byName && byName !== 'AMBIGUOUS') return byName;
  return null;
}

/** Email de Glide primero; si no está en app_user, el nombre del submitter. */
function resolveSubmitter(row, index) {
  return (
    resolveUser(row.requestSubmittedBy, index) ||
    resolveUser(row.requestSubmitter, index)
  );
}

function resolveLeadId(raw, leadByGlideId, leadById) {
  const text = trimOrNull(raw);
  if (!text) return null;
  const n = Number(text);
  if (!Number.isFinite(n) || n <= 0) return null;
  if (leadByGlideId.has(n)) return leadByGlideId.get(n);
  if (leadById.has(n)) return leadById.get(n);
  return null;
}

function buildPayload(row, extras = {}) {
  const payload = {
    origin: 'GLIDE',
    glide_legacy_row_id: trimOrNull(row.legacyRowId),
    request_linker: trimOrNull(row.requestLinker),
    target_user_raw: trimOrNull(row.requestTargetUser),
    glide_submitted_by: trimOrNull(row.requestSubmittedBy),
    glide_submitter_name: trimOrNull(row.requestSubmitter),
    glide_case_id: trimOrNull(row.requestCaseId),
    who_can_approve: trimOrNull(row.managementWhoCanApprove),
    management_access: trimOrNull(row.managementAccess),
    approved: toBool(row.managementApproved),
    approved_by: trimOrNull(row.managementApprovedBy),
    approved_on: toDate(row.managementApprovedOn),
    denied: toBool(row.managementDenied),
    denied_by: trimOrNull(row.managementDeniedBy),
    denied_on: toDate(row.managementDeniedOn),
    confirmed_completed: toBool(row.managementConfirmedCompleted),
    confirmed_completed_by: trimOrNull(row.managementConfirmedCompletedBy),
    confirmed_completed_on: toDate(row.managementConfirmedCompletedOn),
    completed_by: trimOrNull(row.managementCompletedBy),
    closed_by: trimOrNull(row.managementClosedBy),
    first_day_of_year: toDate(row.firstDayofTheYear),
  };
  if (extras.idLead) payload.id_lead = extras.idLead;
  if (extras.repEmail) payload.rep_email = extras.repEmail;
  if (extras.idLead) {
    payload.case_transfers = [
      {
        id_lead: extras.idLead,
        lead_name: extras.leadName ?? null,
        lead_phone: null,
        lead_status: null,
        submitter_name: null,
        transfer_to_user_id: extras.relatedUserId ?? null,
        transfer_to_name: null,
        assign_to_request_subject: true,
        notes: 'Migrado desde Glide requestCaseId',
      },
    ];
  }
  return payload;
}

/**
 * @param {object} row fila cruda de Glide
 * @param {object} ctx
 */
function mapGlideRequest(row, ctx) {
  const id = glideRowId(row);
  if (!id) return { skip: 'sin_id' };

  const typeHit = resolveFromCatalog(
    row.requestRequestType,
    ctx.typeIndex,
    TYPE_ALIASES
  );
  if (!typeHit.item) return { skip: `sin_tipo:${typeHit.reason}`, rawType: trimOrNull(row.requestRequestType) };

  const statusHit = resolveFromCatalog(row.requestStatus, ctx.statusIndex, STATUS_ALIASES);
  const inferredCode = inferStatusCode(row);
  const statusItem =
    statusHit.item ||
    ctx.statusIndex.byCode.get(inferredCode) ||
    ctx.statusIndex.byCode.get('NOT_STARTED');
  if (!statusItem) return { skip: 'sin_status' };

  const submitter = resolveSubmitter(row, ctx.userIndex);
  if (!submitter) {
    return {
      skip: 'sin_submitter',
      rawEmail: pickSubmitterEmail(row),
      rawName: trimOrNull(row.requestSubmitter),
    };
  }

  const related =
    resolveUser(row.requestTargetUser, ctx.userIndex) ||
    resolveUser(row.requestEmailAddress, ctx.userIndex);
  const onboardEmail = trimOrNull(row.requestEmailAddress);
  const lead = resolveLeadId(row.requestCaseId, ctx.leadByGlideId, ctx.leadById);
  const statusCode = String(ctx.statusIndex.getCode(statusItem)).toUpperCase();

  const pictureUrl = trimOrNull(row.requestPicture);
  return {
    skip: null,
    mapped: {
      glideRowId: id,
      idRequestType: ctx.typeIndex.getId(typeHit.item),
      idRequestStatus: ctx.statusIndex.getId(statusItem),
      submittedByUserId: submitter.id_user,
      relatedUserId: related?.id_user ?? null,
      idCompanyOffice: related?.id_company_office ?? submitter.id_company_office ?? null,
      onboardEmail,
      title: trimOrNull(row.requestLinker) || trimOrNull(row.requestRequestType),
      description: trimOrNull(row.requestDescription),
      payloadJson: buildPayload(row, {
        idLead: lead,
        leadName: null,
        relatedUserId: related?.id_user ?? null,
        repEmail: onboardEmail,
      }),
      needsApproval: needsApproval(row, statusCode) ? 1 : 0,
      completedAt: toDate(row.managementCompletedOn) || toDate(row.managementConfirmedCompletedOn),
      closedAt: toDate(row.managementClosedOn) || toDate(row.managementDeniedOn),
      createdAt: toDate(row.requestSubmittedOn),
      createdByUserId: submitter.id_user,
      updatedByUserId:
        resolveUser(row.managementApprovedBy, ctx.userIndex)?.id_user ||
        resolveUser(row.managementCompletedBy, ctx.userIndex)?.id_user ||
        submitter.id_user,
      pictureUrl,
      pictureName: pictureFileName(pictureUrl),
    },
  };
}

function buildTypeIndex(types) {
  return buildCatalogIndex(
    types,
    (t) => Number(t.id_request_type),
    (t) => t.type_label,
    (t) => t.type_code
  );
}

function buildStatusIndex(statuses) {
  return buildCatalogIndex(
    statuses,
    (s) => Number(s.id_request_status),
    (s) => s.status_label,
    (s) => s.status_code
  );
}

module.exports = {
  TYPE_ALIASES,
  STATUS_ALIASES,
  trimOrNull,
  fold,
  toDate,
  toBool,
  pictureFileName,
  glideRowId,
  pickSubmitterEmail,
  inferStatusCode,
  needsApproval,
  buildUserIndex,
  resolveUser,
  resolveSubmitter,
  resolveLeadId,
  resolveFromCatalog,
  buildTypeIndex,
  buildStatusIndex,
  buildPayload,
  mapGlideRequest,
};
