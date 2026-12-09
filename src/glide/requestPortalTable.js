const glide = require('@glideapps/tables');
const config = require('../config');

/**
 * Tabla nativa Glide "General Request Portal".
 * Misma app que Users / User Settings; el token vive en GLIDE_TOKEN.
 */
const REQUEST_PORTAL_COLUMNS = {
  legacyRowId: { type: 'string', name: 'WS2XW' },
  requestLinker: { type: 'string', name: 'Ej0xP' },
  requestDescription: { type: 'string', name: 'yxjTb' },
  requestTargetUser: { type: 'string', name: 'HluSw' },
  requestEmailAddress: { type: 'string', name: 'd4L98' },
  requestSubmittedBy: { type: 'email-address', name: 'RvFrT' },
  requestSubmitter: { type: 'email-address', name: '43OAB' },
  requestSubmittedOn: { type: 'date-time', name: '1cMnx' },
  requestRequestType: { type: 'string', name: 'wogKJ' },
  requestCaseId: { type: 'string', name: 'hNu6u' },
  requestRequestGroup: { type: 'string', name: 'Dmi3P' },
  requestStatus: { type: 'string', name: 'SosIw' },
  requestPicture: { type: 'image-uri', name: 'G4jpQ' },
  managementWhoCanApprove: { type: 'string', name: '5JTMx' },
  managementAccess: { type: 'string', name: 'KRAXk' },
  managementApproved: { type: 'boolean', name: 'byKLs' },
  managementApprovedBy: { type: 'string', name: 'Jjblp' },
  managementApprovedOn: { type: 'date-time', name: 'fgnCq' },
  managementDenied: { type: 'boolean', name: 'XmzuA' },
  managementDeniedBy: { type: 'string', name: '09g22' },
  managementDeniedOn: { type: 'date-time', name: 'TxLy0' },
  managementConfirmedCompleted: { type: 'boolean', name: 'soguV' },
  managementConfirmedCompletedBy: { type: 'string', name: 'd3vA0' },
  managementConfirmedCompletedOn: { type: 'date-time', name: 'J9S5C' },
  managementCompletedOn: { type: 'date-time', name: 'VYx74' },
  managementCompletedBy: { type: 'string', name: 'F96hk' },
  managementClosedOn: { type: 'date-time', name: 'EITW5' },
  managementClosedBy: { type: 'string', name: 'MUgDH' },
  firstDayofTheYear: { type: 'date-time', name: 'GZjLF' },
};

function assertGlideConfigured() {
  const { token, app, requestTable } = config.glide;
  const missing = [];
  if (!token) missing.push('GLIDE_TOKEN');
  if (!app) missing.push('GLIDE_APP');
  if (!requestTable) missing.push('GLIDE_REQUEST_TABLE');
  if (missing.length) {
    throw new Error(`Glide Request Portal no configurado. Falta: ${missing.join(', ')}`);
  }
}

function createRequestPortalTable(overrides = {}) {
  const cfg = { ...config.glide, ...overrides };
  if (!cfg.token) {
    throw new Error('GLIDE_TOKEN es obligatorio para leer Request Portal');
  }
  return glide.table({
    token: cfg.token,
    app: cfg.app,
    table: cfg.requestTable,
    columns: REQUEST_PORTAL_COLUMNS,
  });
}

async function fetchGlideRequests(table = createRequestPortalTable()) {
  return table.get();
}

module.exports = {
  REQUEST_PORTAL_COLUMNS,
  assertGlideConfigured,
  createRequestPortalTable,
  fetchGlideRequests,
};
