const express = require('express');
const path = require('path');
const bodyParser = require('body-parser');
const { Pool } = require('pg');
const sqlite3 = require('sqlite3').verbose();

const app = express();
const port = process.env.PORT || 3000;
const usePostgres = Boolean(process.env.DATABASE_URL);
const pool = usePostgres ? new Pool({ connectionString: process.env.DATABASE_URL }) : null;
let sqliteDb = null;

app.use(bodyParser.json());
app.use(express.static(path.join(__dirname, 'public')));

function normalizePoint(point = {}) {
  const extraData = {
    altitude: point.altitude || point.alt || point.elevation || null,
    accuracy: point.accuracy || point.horizontalAccuracy || point.hAccuracy || null,
    raw: point.extra_data || point.extraData || null,
  };

  return {
    timestamp: point.timestamp || point.time || point.timeStamp || null,
    latitude: point.latitude || point.lat || null,
    longitude: point.longitude || point.lon || point.lng || null,
    speed: point.speed || point.velocity || null,
    heading: point.heading || point.course || null,
    wind_speed: point.wind_speed || point.windSpeed || point.wind_speed_knots || null,
    wind_direction: point.wind_direction || point.windDirection || null,
    extra_data: extraData,
  };
}

function parseTrackPayload(body) {
  const source = body.track || body;
  return {
    name: source.name || source.track_name || source.trackName || null,
    description: source.description || source.desc || source.notes || null,
    start_time: source.start_time || source.startTime || source.start || null,
    end_time: source.end_time || source.endTime || source.end || null,
    distance_meters: source.distance_meters ?? source.distanceMeters ?? source.distance ?? null,
    points: body.points || body.track_points || source.points || [],
  };
}

function sqlToSqlite(sql) {
  return sql.replace(/\$\d+/g, '?');
}

function query(sql, params = []) {
  if (usePostgres) {
    return pool.query(sql, params);
  }

  return new Promise((resolve, reject) => {
    sqliteDb.all(sqlToSqlite(sql), params, (err, rows) => {
      if (err) return reject(err);
      resolve({ rows: rows || [] });
    });
  });
}

function run(sql, params = []) {
  if (usePostgres) {
    return pool.query(sql, params).then((result) => ({ ...result, lastID: result.rows?.[0]?.id ?? null }));
  }

  return new Promise((resolve, reject) => {
    sqliteDb.run(sqlToSqlite(sql), params, function (err) {
      if (err) return reject(err);
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

async function saveTrack(payload) {
  const { name, description, start_time, end_time, distance_meters, points } = payload;
  if (!name || !points || !Array.isArray(points) || points.length === 0) {
    throw new Error('Missing required track name or points');
  }

  const normalizedPoints = points
    .map(normalizePoint)
    .filter((point) => point.latitude != null && point.longitude != null);

  if (normalizedPoints.length === 0) {
    throw new Error('Track points must include latitude and longitude');
  }

  const insertTrackSql = usePostgres
    ? 'INSERT INTO tracks (name, description, start_time, end_time, distance_meters) VALUES ($1, $2, $3, $4, $5) RETURNING id'
    : 'INSERT INTO tracks (name, description, start_time, end_time, distance_meters) VALUES (?, ?, ?, ?, ?)';

  const insertTrack = await run(insertTrackSql, [
    name,
    description || null,
    start_time || null,
    end_time || null,
    distance_meters || null,
  ]);

  const trackId = insertTrack.lastID ?? insertTrack.rows?.[0]?.id;
  const pointInserts = normalizedPoints.map((point, index) => run(
    `INSERT INTO track_points (track_id, timestamp, latitude, longitude, speed, heading, wind_speed, wind_direction, extra_data, point_order)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [trackId, point.timestamp || null, point.latitude, point.longitude,
      point.speed || null, point.heading || null, point.wind_speed || null, point.wind_direction || null,
      point.extra_data || null, index]
  ));

  await Promise.all(pointInserts);
  return trackId;
}

async function initDb() {
  if (!usePostgres) {
    sqliteDb = new sqlite3.Database(path.join(__dirname, 'data.sqlite'));
    await new Promise((resolve, reject) => {
      sqliteDb.run('PRAGMA foreign_keys = ON', (err) => {
        if (err) return reject(err);
        resolve();
      });
    });
    await new Promise((resolve, reject) => {
      sqliteDb.exec(`
        CREATE TABLE IF NOT EXISTS tracks (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          description TEXT,
          start_time TEXT,
          end_time TEXT,
          distance_meters NUMERIC,
          created_at TEXT DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS track_points (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          track_id INTEGER REFERENCES tracks(id) ON DELETE CASCADE,
          timestamp TEXT,
          latitude NUMERIC NOT NULL,
          longitude NUMERIC NOT NULL,
          speed NUMERIC,
          heading NUMERIC,
          wind_speed NUMERIC,
          wind_direction NUMERIC,
          extra_data TEXT,
          point_order INTEGER NOT NULL
        );
      `, (err) => {
        if (err) return reject(err);
        resolve();
      });
    });
    return;
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tracks (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      start_time TIMESTAMPTZ,
      end_time TIMESTAMPTZ,
      distance_meters NUMERIC,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS track_points (
      id SERIAL PRIMARY KEY,
      track_id INTEGER REFERENCES tracks(id) ON DELETE CASCADE,
      timestamp TIMESTAMPTZ,
      latitude NUMERIC NOT NULL,
      longitude NUMERIC NOT NULL,
      speed NUMERIC,
      heading NUMERIC,
      wind_speed NUMERIC,
      wind_direction NUMERIC,
      extra_data JSONB,
      point_order INTEGER NOT NULL
    );
  `);
}

app.get('/api/tracks', async (req, res) => {
  try {
    const result = await query('SELECT * FROM tracks ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Unable to fetch tracks' });
  }
});

app.get('/api/tracks/:id', async (req, res) => {
  try {
    const trackId = parseInt(req.params.id, 10);
    const trackResult = await query('SELECT * FROM tracks WHERE id = $1', [trackId]);
    if (trackResult.rows.length === 0) {
      return res.status(404).json({ error: 'Track not found' });
    }
    const pointsResult = await query(
      'SELECT * FROM track_points WHERE track_id = $1 ORDER BY point_order ASC',
      [trackId]
    );

    res.json({ track: trackResult.rows[0], points: pointsResult.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Unable to fetch track details' });
  }
});

app.delete('/api/tracks/:id', async (req, res) => {
  try {
    const trackId = parseInt(req.params.id, 10);
    if (Number.isNaN(trackId)) {
      return res.status(400).json({ error: 'Invalid track ID' });
    }

    const sql = usePostgres ? 'DELETE FROM tracks WHERE id = $1' : 'DELETE FROM tracks WHERE id = ?';
    const result = await run(sql, [trackId]);
    const deleted = usePostgres ? result.rowCount : result.changes;

    if (!deleted) {
      return res.status(404).json({ error: 'Track not found' });
    }

    res.status(204).end();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Unable to delete track' });
  }
});

app.post('/api/tracks', async (req, res) => {
  try {
    const payload = parseTrackPayload(req.body);
    const trackId = await saveTrack(payload);
    res.status(201).json({ id: trackId });
  } catch (err) {
    console.error(err);
    res.status(400).json({ error: err.message || 'Unable to save track' });
  }
});

app.post('/api/tracks/mobile', async (req, res) => {
  try {
    const payload = parseTrackPayload(req.body);
    const trackId = await saveTrack(payload);
    res.status(201).json({ id: trackId });
  } catch (err) {
    console.error(err);
    res.status(400).json({ error: err.message || 'Unable to save mobile track' });
  }
});

app.get('/api/tracks/:id/compare/:otherId', async (req, res) => {
  try {
    const trackId = parseInt(req.params.id, 10);
    const otherId = parseInt(req.params.otherId, 10);

    const trackQuery = query('SELECT * FROM tracks WHERE id = $1', [trackId]);
    const otherQuery = query('SELECT * FROM tracks WHERE id = $1', [otherId]);
    const [trackResult, otherResult] = await Promise.all([trackQuery, otherQuery]);

    if (trackResult.rows.length === 0 || otherResult.rows.length === 0) {
      return res.status(404).json({ error: 'One or both tracks not found' });
    }

    const compareSql = usePostgres
      ? 'SELECT * FROM track_points WHERE track_id = ANY($1::int[]) ORDER BY track_id, point_order ASC'
      : 'SELECT * FROM track_points WHERE track_id IN (?, ?) ORDER BY track_id, point_order ASC';
    const compareParams = usePostgres ? [[trackId, otherId]] : [trackId, otherId];

    const pointsResult = await query(compareSql, compareParams);
    res.json({
      track: trackResult.rows[0],
      otherTrack: otherResult.rows[0],
      points: pointsResult.rows
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Unable to compare tracks' });
  }
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

initDb().then(() => {
  app.listen(port, () => {
    console.log(`Server listening on http://localhost:${port}`);
    if (!usePostgres) {
      console.log('Using local SQLite database at data.sqlite');
    }
  });
}).catch((err) => {
  console.error('Failed to initialize database', err);
  process.exit(1);
});
