const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = randomBytes(32).toString('hex');
process.env.DB_PATH = ':memory:';

const app = require('../src/app');

describe('AC-1: Application startup', () => {
  it('AC-1: starts successfully and responds to health requests', async () => {
    const response = await request(app).get('/health');
    assert.strictEqual(response.status, 200);
  });
});
