const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'club-events-session-store-'));
const previousEnv = {
  DB_PATH: process.env.DB_PATH,
  SESSION_SECRET: process.env.SESSION_SECRET,
  NODE_ENV: process.env.NODE_ENV,
};
process.env.DB_PATH = path.join(tmpDir, 'test.db');
process.env.SESSION_SECRET = 'sqlite-session-store-test-secret';
process.env.NODE_ENV = 'production';

require('../database/init');
const app = require('../src/app');
const db = require('../src/data/db');
const SQLiteSessionStore = require('../src/data/sqliteSessionStore');

function storeCall(store, method, ...args) {
  return new Promise((resolve, reject) => {
    store[method](...args, (error, value) => {
      if (error) reject(error);
      else resolve(value);
    });
  });
}

describe('SQLite-backed production session store', () => {
  const store = new SQLiteSessionStore();

  after(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const [name, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('starts the HTTP app in production mode and creates the session table', async () => {
    assert.strictEqual((await request(app).get('/health')).status, 200);
    assert.ok(db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'sessions'"
    ).get());
  });

  it('stores, reads, touches, and destroys serialized sessions', async () => {
    const expires = new Date(Date.now() + 60_000);
    const sessionData = {
      userId: 23,
      cookie: {
        expires,
        originalMaxAge: 60_000,
      },
    };

    await storeCall(store, 'set', 'session-one', sessionData);
    assert.deepStrictEqual(await storeCall(store, 'get', 'session-one'), {
      userId: 23,
      cookie: {
        expires: expires.toISOString(),
        originalMaxAge: 60_000,
      },
    });

    const extendedExpiry = new Date(Date.now() + 120_000);
    await storeCall(store, 'touch', 'session-one', {
      ...sessionData,
      cookie: { expires: extendedExpiry, originalMaxAge: 120_000 },
    });
    assert.strictEqual(
      db.prepare('SELECT expires FROM sessions WHERE sid = ?').get('session-one').expires,
      extendedExpiry.getTime()
    );

    await storeCall(store, 'destroy', 'session-one');
    assert.strictEqual(await storeCall(store, 'get', 'session-one'), null);
  });

  it('does not return expired sessions and prunes them during writes', async () => {
    db.prepare('INSERT INTO sessions (sid, sess, expires) VALUES (?, ?, ?)')
      .run('expired-session', JSON.stringify({ userId: 24 }), Date.now() - 1);
    assert.strictEqual(await storeCall(store, 'get', 'expired-session'), null);

    await storeCall(store, 'set', 'fresh-session', {
      userId: 25,
      cookie: { expires: new Date(Date.now() + 60_000), originalMaxAge: 60_000 },
    });
    assert.strictEqual(
      db.prepare('SELECT sid FROM sessions WHERE sid = ?').get('expired-session'),
      undefined
    );
  });

  it('AC-11: MCP identity rejects a missing session in the real SQLite store', async () => {
    const { createSessionIdentity } =
      require('../mcp-server/sessionIdentity');

    const resolveUser = createSessionIdentity({
      store,
      sessionToken: 'nonexistent-test-session',
      authService: {
        getUserById: async () => {
          assert.fail('User lookup must not run without a valid session');
        }
      }
    });

    assert.strictEqual(await resolveUser(), null);
  });

  it('AC-11: MCP identity rejects an expired session', async () => {
    const { createSessionIdentity } =
      require('../mcp-server/sessionIdentity');

    const resolveUser = createSessionIdentity({
      store,
      sessionToken: 'expired-session',
      authService: {
        getUserById: async () => {
          assert.fail('Expired sessions must not resolve a user');
        }
      }
    });

    assert.strictEqual(await resolveUser(), null);
  });

  it('AC-11: MCP identity rejects a destroyed session', async () => {
    const { createSessionIdentity } =
      require('../mcp-server/sessionIdentity');

    const resolveUser = createSessionIdentity({
      store,
      sessionToken: 'session-one',
      authService: {
        getUserById: async () => {
          assert.fail('Destroyed sessions must not resolve a user');
        }
      }
    });

    assert.strictEqual(await resolveUser(), null);
  });

  it('AC-11: MCP tools read real event data through the shared service', async () => {
    const { createProjectTools } =
      require('../mcp-server/projectTools');
    const eventService = require('../src/services/eventService');

    const tools = createProjectTools({
      eventService,
      resolveUser: async () => null
    });

    const list = await tools.call('list_events');
    assert.notStrictEqual(list.isError, true);

    const events = JSON.parse(list.content[0].text);
    assert.ok(events.length >= 3);

    const details = await tools.call('get_event_details', {
      event_id: events[0].id
    });

    assert.notStrictEqual(details.isError, true);
    assert.deepStrictEqual(
      JSON.parse(details.content[0].text),
      await eventService.getEventDetails(events[0].id)
    );
  });

  it('AC-11: registers a test student through MCP and rejects a revoked session', async () => {
    const { createSessionIdentity } =
      require('../mcp-server/sessionIdentity');
    const { createProjectTools } =
      require('../mcp-server/projectTools');
    const authService = require('../src/services/authService');
    const eventService = require('../src/services/eventService');

    const user = await authService.register(
      'mcp-integration@example.com',
      'syntheticTestPassword123'
    );

    const token = require('node:crypto').randomUUID();

    await storeCall(store, 'set', token, {
      userId: user.id,
      cookie: {
        expires: new Date(Date.now() + 60000),
        originalMaxAge: 60000
      }
    });

    const resolveUser = createSessionIdentity({
      store, authService, sessionToken: token
    });

    const tools = createProjectTools({
      eventService, resolveUser
    });

    const events = await eventService.getUpcomingEvents();

    const result = await tools.call('register_for_event', {
      event_id: events[0].id
    });

    assert.notStrictEqual(result.isError, true);

    const registrations =
      await eventService.getUserRegistrations(user.id);

    assert.strictEqual(registrations.length, 1);

    await storeCall(store, 'destroy', token);

    const denied = await tools.call('register_for_event', {
      event_id: events[1].id
    });

    assert.strictEqual(denied.isError, true);

    assert.strictEqual(
      (await eventService.getUserRegistrations(user.id)).length,
      1
    );
  });
});
