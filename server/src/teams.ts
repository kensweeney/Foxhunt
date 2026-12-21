import type { DatabaseSync } from 'node:sqlite';

export interface FoxTeam {
  name: string;
  callsigns: string[];
}

interface TeamRow {
  name: string;
  callsigns: string;
}

export function listTeams(db: DatabaseSync): FoxTeam[] {
  const rows = db.prepare('SELECT name, callsigns FROM fox_teams ORDER BY name').all() as unknown as TeamRow[];
  return rows.map(toTeam);
}

export function upsertTeam(db: DatabaseSync, name: string, callsigns: string[]): FoxTeam {
  db.prepare(
    `INSERT INTO fox_teams (name, callsigns) VALUES (?, ?)
     ON CONFLICT (name) DO UPDATE SET callsigns = excluded.callsigns`,
  ).run(name, JSON.stringify(callsigns));
  return { name, callsigns };
}

export function deleteTeam(db: DatabaseSync, name: string): boolean {
  return Number(db.prepare('DELETE FROM fox_teams WHERE name = ?').run(name).changes) > 0;
}

function toTeam(row: TeamRow): FoxTeam {
  return { name: row.name, callsigns: JSON.parse(row.callsigns) as string[] };
}
