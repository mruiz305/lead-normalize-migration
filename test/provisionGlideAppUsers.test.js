const test = require('node:test');
const assert = require('node:assert');
const { personaActiveFlag, usersToProvision } = require('../src/security/provisionGlideAppUsers');

test('un usuario activo ya cargado entra aunque esta corrida no lo inserte', () => {
  const pending = usersToProvision(
    [{ idUser: 10, email: 'viejo@mail.com', isActive: 1 }],
    [{ idUser: 20, email: 'nuevo@mail.com', hrStatus: 'Active' }]
  );
  assert.deepStrictEqual(
    pending.map((u) => u.idUser),
    [10, 20]
  );
});

test('la fila de app_user gana sobre el alta de la misma corrida', () => {
  const pending = usersToProvision(
    [{ idUser: 20, email: 'nuevo@mail.com', isActive: 1, hrStatus: 'Active' }],
    [{ idUser: 20, email: 'nuevo@mail.com', hrStatus: 'Termed' }]
  );
  assert.strictEqual(pending.length, 1);
  assert.strictEqual(personaActiveFlag(pending[0]), 1);
});

test('is_active de app_user manda; si no viene, Termed y Removed quedan apagados', () => {
  assert.strictEqual(personaActiveFlag({ isActive: 0, hrStatus: 'Active' }), 0);
  assert.strictEqual(personaActiveFlag({ isActive: 1, hrStatus: 'Termed' }), 1);
  assert.strictEqual(personaActiveFlag({ hrStatus: 'Termed' }), 0);
  assert.strictEqual(personaActiveFlag({ hrStatus: 'Removed' }), 0);
  assert.strictEqual(personaActiveFlag({ hrStatus: 'Active' }), 1);
});
