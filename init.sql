-- PostgreSQL initialization script for sailboat-tracks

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
