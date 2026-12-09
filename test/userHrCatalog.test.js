const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { missingRankNames, resolveRankId } = require('../src/migration/userHrCatalog');

describe('missingRankNames', () => {
  it('agrega BA y deja los que ya están en el catálogo', () => {
    assert.deepEqual(
      missingRankNames(['MKR', 'QA', 'SILVER TEAM '], ['BA', 'MKR', 'SILVER TEAM', 'ba', 'GOLD DIRECTOR']),
      ['BA', 'GOLD DIRECTOR'],
    );
  });

  it('ignora vacíos', () => {
    assert.deepEqual(missingRankNames(['QA'], [null, '  ', 'QA']), []);
  });
});

describe('resolveRankId', () => {
  it('matchea trim + case', () => {
    const map = new Map([['ba', 28], ['silver team', 27]]);
    assert.equal(resolveRankId('BA', map), 28);
    assert.equal(resolveRankId('SILVER TEAM ', map), 27);
    assert.equal(resolveRankId('TNG', map), null);
  });
});
