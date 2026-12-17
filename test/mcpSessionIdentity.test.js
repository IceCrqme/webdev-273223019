const assert = require('node:assert/strict');
const { createSessionIdentity } =
  require('../mcp-server/sessionIdentity');

describe('AC-11: MCP session identity', () => {
  function makeResolver(token, session, user) {
    return createSessionIdentity({
      sessionToken: token,
      store: {
        get: (sid, callback) => callback(null, session)
      },
      authService: {
        getUserById: async () => {
          if (!user) throw new Error('User not found');
          return user;
        }
      }
    });
  }

  it('AC-11: resolves an authenticated session', async () => {
    const user = { id: 17, role: 'student' };
    const resolve = makeResolver(
      'synthetic-test-session', { userId: 17 }, user
    );
    assert.deepStrictEqual(await resolve(), user);
  });

  it('AC-11: rejects a missing session token', async () => {
    const resolve = makeResolver('', null, null);
    assert.strictEqual(await resolve(), null);
  });

  it('AC-11: rejects an unavailable session', async () => {
    const resolve = makeResolver(
      'synthetic-test-session', null, null
    );
    assert.strictEqual(await resolve(), null);
  });

  it('AC-11: rejects a session without a valid user', async () => {
    const resolve = makeResolver(
      'synthetic-test-session', {}, null
    );
    assert.strictEqual(await resolve(), null);
  });

  it('AC-11: rejects a deleted user', async () => {
    const resolve = makeResolver(
      'synthetic-test-session', { userId: 17 }, null
    );
    assert.strictEqual(await resolve(), null);
  });
});
