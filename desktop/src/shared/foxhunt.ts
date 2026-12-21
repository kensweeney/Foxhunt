export type FoxhuntCommand = 'reset' | 'list';

export const SIGNAL_STRENGTHS = [
  'S0', 'S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9',
  'S9+10', 'S9+20', 'S9+30', 'S9+40',
] as const;

export interface FoxTeam {
  name: string;
  callsigns: string[];
}

// The report body the server accepts. The server assigns report_id.
export interface FoxReportBody {
  protocol: 'foxhunt,v2';
  team: FoxTeam;
  obs_time: string;
  antenna_type?: 'yagi' | 'loop' | 'doppler' | 'omni' | 'log_periodic' | 'other';
  bearing_valid: boolean;
  bearing: number;
  bearing_uncertainty_deg?: number;
  bearing_coverage_deg?: number;
  reference: 'magnetic' | 'true';
  bearing_source: 'compass' | 'manual' | 'gps_track' | 'gyro';
  compass_accuracy_deg?: number;
  signal: string;
  confidence?: 'low' | 'medium' | 'high';
  location_source: 'gps' | 'network' | 'manual' | 'none';
  gps_status?: 'captured' | 'stale' | 'none';
  lat: number;
  lon: number;
  gps_accuracy_m?: number;
  gps_time: string;
}

// A stored report, as the server returns it.
export interface StoredReport extends FoxReportBody {
  report_id: string;
  received_at: string;
}
