const assert = require('node:assert/strict');
const request = require('supertest');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const tempDir = fs.mkdtempSync(
  path.join(os.tmpdir(), 'event-details-')
);

process.env.NODE_ENV = 'test';
process.env.DB_PATH = path.join(tempDir, 'test.db');
process.env.SESSION_SECRET = require('node:crypto')
  .randomBytes(32).toString('hex');

execFileSync(process.execPath, ['database/init.js'], {
  env: process.env
});

const app = require('../src/app');
const db = require('../src/data/db');

describe('AC-11: shared event details REST endpoint', () => {
  after(() => {
    db.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('AC-11: returns event details from SQLite', async () => {
    const response = await request(app)
      .get('/api/events/1')
      .expect(200);

    assert.equal(response.body.id, 1);
    assert.equal(response.body.title, 'Welcome Party');
    assert.equal(response.body.available_places, 100);
  });

  it('AC-12: rejects an invalid event identifier', async () => {
    await request(app)
      .get('/api/events/invalid')
      .expect(400);
  });

  it('AC-12: returns 404 for a missing event', async () => {
    await request(app)
      .get('/api/events/999999')
      .expect(404);
  });
});
