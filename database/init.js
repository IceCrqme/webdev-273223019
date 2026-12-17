const Database = require('better-sqlite3');
const path = require('path');

const dbPath = process.env.DB_PATH || path.join(__dirname, 'club_events.db');
const db = new Database(dbPath);

db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password TEXT,
    google_id TEXT UNIQUE,
    role TEXT DEFAULT 'student',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT,
    date DATETIME NOT NULL,
    location TEXT NOT NULL,
    capacity INTEGER NOT NULL,
    organizer_id INTEGER REFERENCES users(id),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS registrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    event_id INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (event_id) REFERENCES events(id),
    UNIQUE(user_id, event_id)
  );
`);

// Generate future dates for demonstration events.
function futureDate(days) {
  return new Date(Date.now() + days * 86400000)
    .toISOString()
    .slice(0, 19)
    .replace('T', ' ');
}

// Seed some dummy events if table is empty
const eventCount = db.prepare('SELECT COUNT(*) as count FROM events').get().count;
if (eventCount === 0) {
  const insertEvent = db.prepare('INSERT INTO events (title, description, date, location, capacity) VALUES (?, ?, ?, ?, ?)');
  insertEvent.run('Welcome Party', 'Come and meet your fellow club members!', futureDate(7), 'Student Center', 100);
  insertEvent.run('Coding Workshop', 'Learn the basics of Node.js and Express.', futureDate(14), 'Lab 101', 30);
  insertEvent.run('Club Hackathon', 'A weekend of building and learning.', futureDate(21), 'Main Hall', 50);
  console.log('Database seeded with dummy events.');
} else {
  console.log('Database already contains events.');
}

db.close();

require('./migrations/001_registrations_migration')(dbPath);
require('./migrations/002_event_organizer_id_migration')(dbPath);

console.log('Database migrations applied.');
console.log('Database initialized.');
