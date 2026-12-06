-- Pain-point database. Plain SQLite, compatible with Cloudflare D1.
-- Dates are ISO-8601 text (YYYY-MM-DD or full timestamps).

PRAGMA foreign_keys = ON;

-- Top-level subject areas, e.g. "Banking & Accounts".
CREATE TABLE topics (
  id          INTEGER PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  description TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

-- Countries a pain point or experience applies to. "ALL" means everywhere.
CREATE TABLE countries (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

-- One problem, phrased the way a user would ask it.
-- status: open -> drafting -> needs_review -> solved (or outdated when rules change).
CREATE TABLE pain_points (
  id               INTEGER PRIMARY KEY,
  slug             TEXT NOT NULL UNIQUE,
  title            TEXT NOT NULL,
  summary          TEXT,
  topic_id         INTEGER NOT NULL REFERENCES topics(id),
  status           TEXT NOT NULL DEFAULT 'open'
                   CHECK (status IN ('open', 'drafting', 'needs_review', 'solved', 'outdated')),
  demand_score     INTEGER NOT NULL DEFAULT 0,  -- search impressions + "me too" votes
  me_too_count     INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  last_verified_at TEXT                         -- when a person last checked the solution
);
CREATE INDEX idx_pain_points_topic  ON pain_points(topic_id);
CREATE INDEX idx_pain_points_status ON pain_points(status);

CREATE TABLE pain_point_countries (
  pain_point_id INTEGER NOT NULL REFERENCES pain_points(id) ON DELETE CASCADE,
  country_code  TEXT NOT NULL REFERENCES countries(code),
  PRIMARY KEY (pain_point_id, country_code)
);

-- Pain points that users usually hit together ("next problems people like you had").
CREATE TABLE related_pain_points (
  pain_point_id INTEGER NOT NULL REFERENCES pain_points(id) ON DELETE CASCADE,
  related_id    INTEGER NOT NULL REFERENCES pain_points(id) ON DELETE CASCADE,
  PRIMARY KEY (pain_point_id, related_id)
);

-- Proof of demand: real search queries, forum threads, form submissions.
CREATE TABLE evidence (
  id            INTEGER PRIMARY KEY,
  pain_point_id INTEGER NOT NULL REFERENCES pain_points(id) ON DELETE CASCADE,
  source        TEXT NOT NULL CHECK (source IN ('gsc', 'bing', 'keyword_planner', 'trends',
                                                'reddit', 'quora', 'app_review', 'site_form', 'other')),
  text          TEXT NOT NULL,     -- the query or a short summary in our own words
  url           TEXT,              -- link to the original thread, when public
  impressions   INTEGER,
  clicks        INTEGER,
  position      REAL,
  period        TEXT,              -- e.g. "2026-09-06..2026-12-06"
  captured_at   TEXT NOT NULL
);
CREATE INDEX idx_evidence_pain_point ON evidence(pain_point_id);

-- The editor-written answer. One current solution per pain point; old ones kept for history.
CREATE TABLE solutions (
  id               INTEGER PRIMARY KEY,
  pain_point_id    INTEGER NOT NULL REFERENCES pain_points(id) ON DELETE CASCADE,
  short_answer     TEXT NOT NULL,
  body_md          TEXT,
  author_type      TEXT NOT NULL DEFAULT 'editor' CHECK (author_type IN ('editor', 'expert', 'ai_draft')),
  is_current       INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL,
  last_verified_at TEXT
);
CREATE INDEX idx_solutions_pain_point ON solutions(pain_point_id);

CREATE TABLE solution_steps (
  solution_id INTEGER NOT NULL REFERENCES solutions(id) ON DELETE CASCADE,
  step_no     INTEGER NOT NULL,
  text        TEXT NOT NULL,
  PRIMARY KEY (solution_id, step_no)
);

-- Official rules and references behind a solution.
CREATE TABLE sources (
  id          INTEGER PRIMARY KEY,
  solution_id INTEGER NOT NULL REFERENCES solutions(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  publisher   TEXT,
  url         TEXT,               -- NULL until someone confirms the exact link
  kind        TEXT NOT NULL DEFAULT 'official' CHECK (kind IN ('official', 'bank', 'news', 'community')),
  verified    INTEGER NOT NULL DEFAULT 0
);

-- "Worked for me" posts from the community. Shown only once approved.
CREATE TABLE experiences (
  id            INTEGER PRIMARY KEY,
  pain_point_id INTEGER NOT NULL REFERENCES pain_points(id) ON DELETE CASCADE,
  country_code  TEXT REFERENCES countries(code),
  text          TEXT NOT NULL,
  outcome       TEXT NOT NULL CHECK (outcome IN ('worked', 'did_not_work', 'tip')),
  helpful_count INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at    TEXT NOT NULL
);
CREATE INDEX idx_experiences_pain_point ON experiences(pain_point_id, status);

-- "Me too" votes. voter_hash is a salted hash, never an email or IP in plain text.
CREATE TABLE votes (
  pain_point_id INTEGER NOT NULL REFERENCES pain_points(id) ON DELETE CASCADE,
  voter_hash    TEXT NOT NULL,
  created_at    TEXT NOT NULL,
  PRIMARY KEY (pain_point_id, voter_hash)
);

-- Monetisation shown on a pain point page, always with a disclosure.
CREATE TABLE offers (
  id            INTEGER PRIMARY KEY,
  pain_point_id INTEGER NOT NULL REFERENCES pain_points(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('affiliate', 'lead', 'expert_listing', 'own_tool', 'ad')),
  partner       TEXT NOT NULL,
  label         TEXT NOT NULL,
  url           TEXT,
  disclosure    TEXT NOT NULL,
  active        INTEGER NOT NULL DEFAULT 1
);
