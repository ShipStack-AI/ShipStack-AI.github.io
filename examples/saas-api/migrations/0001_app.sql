-- The application's own tables. Module tables are prefixed shipstack_ and come from the packages.
CREATE TABLE teams (
  id         uuid PRIMARY KEY,
  name       text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE projects (
  id         uuid PRIMARY KEY,
  team_id    uuid NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  name       text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX projects_team_idx ON projects (team_id, created_at);
