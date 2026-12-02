const test = require('node:test');
const assert = require('node:assert');
const { findRemovedFromGlide } = require('../src/migration/appUserSync');

const glide = [
  { rowId: 'NEW-1', email: 'Rep@Mail.com' },
  { rowId: 'KEEP-2', email: 'otro@mail.com' },
];

test('marca la fila vieja si Glide recreó el usuario con otro rowId', () => {
  const existing = [
    { id_user: 10, legacy_row_id: 'OLD-1', email: ' rep@mail.com ' },
    { id_user: 11, legacy_row_id: 'NEW-1', email: 'rep@mail.com' },
  ];
  assert.deepStrictEqual(findRemovedFromGlide(existing, glide), [10]);
});

test('no toca huérfanos sin el mismo email vigente, ni usuarios sin rowId', () => {
  const existing = [
    { id_user: 20, legacy_row_id: 'GONE-9', email: 'prueba@mail.com' },
    { id_user: 21, legacy_row_id: null, email: 'rep@mail.com' },
    { id_user: 22, legacy_row_id: 'KEEP-2', email: 'otro@mail.com' },
  ];
  assert.deepStrictEqual(findRemovedFromGlide(existing, glide), []);
});

test('una carga vacía de Glide no marca a nadie', () => {
  const existing = [{ id_user: 30, legacy_row_id: 'OLD-1', email: 'rep@mail.com' }];
  assert.deepStrictEqual(findRemovedFromGlide(existing, []), []);
});
