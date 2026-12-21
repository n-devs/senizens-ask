CREATE SCHEMA IF NOT EXISTS attendance;

CREATE TABLE IF NOT EXISTS attendance.imports (
  batch_id text PRIMARY KEY,
  imported_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS attendance.active_import (
  slot smallint PRIMARY KEY DEFAULT 1 CHECK (slot = 1),
  batch_id text NOT NULL REFERENCES attendance.imports
);

CREATE TABLE IF NOT EXISTS attendance.sources (
  batch_id text NOT NULL REFERENCES attendance.imports,
  seq integer NOT NULL,
  filename text NOT NULL,
  label text NOT NULL,
  note text NOT NULL,
  count integer NOT NULL CHECK (count >= 0),
  PRIMARY KEY (batch_id, seq)
);

CREATE TABLE IF NOT EXISTS attendance.employees (
  batch_id text NOT NULL REFERENCES attendance.imports,
  seq integer NOT NULL,
  employee_id text NOT NULL,
  full_name text NOT NULL,
  department text NOT NULL,
  PRIMARY KEY (batch_id, employee_id),
  UNIQUE (batch_id, seq)
);

CREATE TABLE IF NOT EXISTS attendance.roster (
  batch_id text NOT NULL,
  seq integer NOT NULL,
  employee_id text NOT NULL,
  work_date date NOT NULL,
  shift text NOT NULL CHECK (shift IN ('D', 'N', 'M', 'OFF')),
  PRIMARY KEY (batch_id, employee_id, work_date),
  FOREIGN KEY (batch_id, employee_id) REFERENCES attendance.employees
);

-- Keep unmatched IDs and duplicate rows for reconciliation before calculating OT.
CREATE TABLE IF NOT EXISTS attendance.punches (
  batch_id text NOT NULL REFERENCES attendance.imports,
  seq integer NOT NULL,
  employee_id text NOT NULL,
  raw_code text NOT NULL,
  scanned_at timestamp(0) without time zone NOT NULL,
  machine text NOT NULL,
  PRIMARY KEY (batch_id, seq)
);
CREATE INDEX IF NOT EXISTS punches_employee_time
  ON attendance.punches (batch_id, employee_id, scanned_at);

CREATE TABLE IF NOT EXISTS attendance.leave_requests (
  batch_id text NOT NULL REFERENCES attendance.imports,
  seq integer NOT NULL,
  employee_id text NOT NULL,
  raw_code text NOT NULL,
  leave_type text NOT NULL,
  starts_on date NOT NULL,
  ends_on date NOT NULL CHECK (ends_on >= starts_on),
  status text NOT NULL,
  PRIMARY KEY (batch_id, seq)
);
