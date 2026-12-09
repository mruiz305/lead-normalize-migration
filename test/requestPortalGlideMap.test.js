require('./helpers/env');
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  fold,
  inferStatusCode,
  needsApproval,
  resolveFromCatalog,
  buildTypeIndex,
  buildStatusIndex,
  buildUserIndex,
  resolveUser,
  resolveLeadId,
  mapGlideRequest,
} = require('../src/migration/requestPortalGlideMap');

const TYPES = [
  { id_request_type: 1, type_code: 'HR_ONBOARD', type_label: 'HR - Onboard' },
  { id_request_type: 2, type_code: 'HR_OFFBOARD', type_label: 'HR - Offboard/Pause Deal' },
  { id_request_type: 13, type_code: 'INTAKE_TRANSFER', type_label: 'Intake - Transfer Cases' },
  { id_request_type: 23, type_code: 'IT_MACHINE_OUTPUT', type_label: 'IT - Request Machine OutPut' },
  { id_request_type: 20, type_code: 'IT_REPORT_BUG', type_label: 'IT - Report Bug' },
];

const STATUSES = [
  { id_request_status: 1, status_code: 'NOT_STARTED', status_label: 'Not Started' },
  { id_request_status: 2, status_code: 'IN_PROGRESS', status_label: 'In Progress' },
  { id_request_status: 5, status_code: 'NEEDS_APPROVAL', status_label: 'Needs Approval' },
  { id_request_status: 6, status_code: 'COMPLETED', status_label: 'Completed' },
  { id_request_status: 7, status_code: 'COMPLETED_CONFIRMED', status_label: 'Completed Confirmed' },
  { id_request_status: 8, status_code: 'NEEDS_MORE_INFO', status_label: 'Needs more Info' },
  { id_request_status: 10, status_code: 'CLOSED', status_label: 'Closed' },
  { id_request_status: 11, status_code: 'DENIED', status_label: 'Denied' },
];

function ctx(users = []) {
  return {
    typeIndex: buildTypeIndex(TYPES),
    statusIndex: buildStatusIndex(STATUSES),
    userIndex: buildUserIndex(users),
    leadByGlideId: new Map([[9001, 42]]),
    leadById: new Map([[42, 42]]),
  };
}

describe('fold / catalog resolve', () => {
  it('pliega etiqueta y code al mismo key', () => {
    assert.equal(fold('Not Started'), fold('NOT_STARTED'));
    assert.equal(fold('HR - Onboard'), 'hronboard');
  });

  it('resuelve tipos Glide que no pliegan al code', () => {
    const index = buildTypeIndex(TYPES);
    const { TYPE_ALIASES } = require('../src/migration/requestPortalGlideMap');
    assert.equal(resolveFromCatalog('HR - Offboard/Pause Deal', index, TYPE_ALIASES).item.id_request_type, 2);
    assert.equal(resolveFromCatalog('Intake - Transfer Cases', index, TYPE_ALIASES).item.id_request_type, 13);
    assert.equal(resolveFromCatalog('IT - Request Machine OutPut', index, TYPE_ALIASES).item.id_request_type, 23);
    assert.equal(resolveFromCatalog('IT - Report Bug', index, TYPE_ALIASES).item.id_request_type, 20);
  });

  it('resuelve status por etiqueta de Glide', () => {
    const index = buildStatusIndex(STATUSES);
    const { STATUS_ALIASES } = require('../src/migration/requestPortalGlideMap');
    assert.equal(resolveFromCatalog('Needs Approval', index).item.status_code, 'NEEDS_APPROVAL');
    assert.equal(resolveFromCatalog('Completed Confirmed', index).item.status_code, 'COMPLETED_CONFIRMED');
    assert.equal(
      resolveFromCatalog('Completed - Confirmed', index, STATUS_ALIASES).item.status_code,
      'COMPLETED_CONFIRMED'
    );
    assert.equal(
      resolveFromCatalog('TBD - Needs more info', index, STATUS_ALIASES).item.status_code,
      'NEEDS_MORE_INFO'
    );
  });
});

describe('inferStatusCode / needsApproval', () => {
  it('denied manda sobre completed', () => {
    assert.equal(inferStatusCode({ managementDenied: true, managementCompletedOn: '2026-01-01' }), 'DENIED');
  });

  it('needs approval si hay whoCanApprove y todavía no se resolvió', () => {
    assert.equal(needsApproval({ managementWhoCanApprove: 'Nubia' }, 'IN_PROGRESS'), true);
    assert.equal(needsApproval({ managementWhoCanApprove: 'Nubia', managementApproved: true }, 'IN_PROGRESS'), false);
  });
});

describe('resolveUser / resolveLeadId', () => {
  const users = [
    { id_user: 10, email: 'ana@305nofault.com', display_name: 'Ana Ruiz', nick: 'ana', legacy_row_id: 'row-ana', id_company_office: 3 },
    { id_user: 11, email: 'bob@305nofault.com', display_name: 'Bob Lee', nick: null, legacy_row_id: null, id_company_office: 4 },
  ];
  const index = buildUserIndex(users);

  it('encuentra por email, nombre y rowId', () => {
    assert.equal(resolveUser('Ana@305nofault.com', index).id_user, 10);
    assert.equal(resolveUser('Ana Ruiz', index).id_user, 10);
    assert.equal(resolveUser('row-ana', index).id_user, 10);
    assert.equal(resolveUser('nadie@x.com', index), null);
  });

  it('no usa un nombre si hay dos app_user distintos', () => {
    const amb = buildUserIndex([
      ...users,
      { id_user: 99, email: 'otra@x.com', display_name: 'Ana Ruiz', nick: null, legacy_row_id: null, id_company_office: 1 },
    ]);
    assert.equal(resolveUser('Ana Ruiz', amb), null);
    assert.equal(resolveUser('ana@305nofault.com', amb).id_user, 10);
  });

  it('resuelve caseId por glide_id o id_lead', () => {
    const lookups = ctx();
    assert.equal(resolveLeadId('9001', lookups.leadByGlideId, lookups.leadById), 42);
    assert.equal(resolveLeadId('42', lookups.leadByGlideId, lookups.leadById), 42);
    assert.equal(resolveLeadId('nope', lookups.leadByGlideId, lookups.leadById), null);
  });
});

describe('mapGlideRequest', () => {
  const users = [
    { id_user: 10, email: 'ana@305nofault.com', display_name: 'Ana Ruiz', nick: 'ana', legacy_row_id: 'row-ana', id_company_office: 3 },
    { id_user: 11, email: 'bob@305nofault.com', display_name: 'Bob Lee', nick: null, legacy_row_id: null, id_company_office: 4 },
  ];

  it('mapea una fila completa al modelo request', () => {
    const result = mapGlideRequest(
      {
        $rowID: 'glide-1',
        requestLinker: 'Onboard Orlando',
        requestDescription: 'Hire new BA',
        requestTargetUser: 'Bob Lee',
        requestEmailAddress: 'newhire@305nofault.com',
        requestSubmittedBy: 'ana@305nofault.com',
        requestSubmittedOn: '2026-03-01T15:00:00.000Z',
        requestRequestType: 'HR - Onboard',
        requestCaseId: '9001',
        requestStatus: 'Needs Approval',
        requestPicture: 'https://cdn.example.com/pic.jpg',
        managementWhoCanApprove: 'Nubia',
      },
      ctx(users)
    );
    assert.equal(result.skip, null);
    assert.equal(result.mapped.glideRowId, 'glide-1');
    assert.equal(result.mapped.idRequestType, 1);
    assert.equal(result.mapped.idRequestStatus, 5);
    assert.equal(result.mapped.submittedByUserId, 10);
    assert.equal(result.mapped.relatedUserId, 11);
    assert.equal(result.mapped.idCompanyOffice, 4);
    assert.equal(result.mapped.onboardEmail, 'newhire@305nofault.com');
    assert.equal(result.mapped.title, 'Onboard Orlando');
    assert.equal(result.mapped.needsApproval, 1);
    assert.equal(result.mapped.payloadJson.id_lead, 42);
    assert.equal(result.mapped.payloadJson.origin, 'GLIDE');
    assert.equal(result.mapped.pictureName, 'pic.jpg');
  });

  it('resuelve submitter por nombre si el email de Glide no está en app_user', () => {
    const result = mapGlideRequest(
      {
        $rowID: 'alias-1',
        requestRequestType: 'IT - Report Bug',
        requestSubmittedBy: 'anaruiz.personal@gmail.com',
        requestSubmitter: 'Ana Ruiz',
      },
      ctx(users)
    );
    assert.equal(result.skip, null);
    assert.equal(result.mapped.submittedByUserId, 10);
    assert.equal(result.mapped.payloadJson.glide_submitted_by, 'anaruiz.personal@gmail.com');
  });

  it('omite sin submitter y sin tipo', () => {
    assert.equal(
      mapGlideRequest(
        { $rowID: 'x', requestRequestType: 'HR - Onboard', requestSubmittedBy: 'ghost@x.com' },
        ctx(users)
      ).skip,
      'sin_submitter'
    );
    assert.equal(
      mapGlideRequest(
        { $rowID: 'y', requestRequestType: 'Something Unknown', requestSubmittedBy: 'ana@305nofault.com' },
        ctx(users)
      ).skip.startsWith('sin_tipo'),
      true
    );
  });

  it('infiere DENIED si Glide no mandó status', () => {
    const result = mapGlideRequest(
      {
        $rowID: 'z',
        requestRequestType: 'IT - Report Bug',
        requestSubmittedBy: 'ana@305nofault.com',
        managementDenied: true,
        managementDeniedOn: '2026-04-02',
      },
      ctx(users)
    );
    assert.equal(result.skip, null);
    assert.equal(result.mapped.idRequestStatus, 11);
    assert.ok(result.mapped.closedAt);
  });
});
