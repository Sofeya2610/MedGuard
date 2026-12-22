// Response shapes of the MedGuard REST API (apps/api). Kept in one place; request bodies come from @medguard/shared.
import type { CheckResult, Finding, InboxKind, IntakeStatus, MaxSeverity, Role, RxStatus } from '@medguard/shared';

export type Paged<T> = { items: T[]; total: number; page: number; limit: number };

export type SessionUser = { id: string; email: string; fullName: string; role: Role; timezone: string; locale: 'uk' | 'en' };
export type LoginResponse = { accessToken: string; expiresIn: number; user: SessionUser };

export type Consent = { type: 'health_data' | 'notifications' | 'terms'; version: string; grantedAt: string };
export type Me = SessionUser & { emailVerified: boolean; createdAt: string; consents: Consent[] };

export type HealthProfile = {
  birthDate: string | null;
  sex: 'F' | 'M' | 'O' | null;
  conditions: string[];
  allergies: string[];
  updatedAt: string | null;
};
export type Condition = { code: string; nameUk: string; nameEn: string };

export type DrugHit = { id: number; tradeName: string; inn: string | null; form: string | null; strength: string | null; score: number };
export type Drug = {
  id: number;
  tradeName: string;
  inn: string | null;
  form: string | null;
  strength: string | null;
  atcCode: string | null;
  rxcui: string | null;
  source: string;
  normalized: boolean;
  substances: { id: number; name: string; nameUk: string | null; strength: string | null }[];
};
export type DrugLabel = { drugId: number; source: string; note: string; text: string | null; degraded: boolean };

export type Schedule = {
  id: string;
  prescriptionId: string;
  timeOfDay: string;
  daysOfWeek: number[];
  tz: string;
  graceMinutes: number;
  active: boolean;
};
export type Prescription = {
  id: string;
  drugId: number;
  drugName: string;
  inn: string | null;
  form: string | null;
  strength: string | null;
  doseAmount: number;
  doseUnit: string;
  withFood: boolean;
  instructions: string | null;
  startDate: string;
  endDate: string | null;
  status: RxStatus;
  createdAt: string;
  schedules: Schedule[];
};

export type { CheckResult, Finding };
export type StoredCheck = CheckResult & { checkId: string; trigger?: string; createdAt?: string };
export type CheckSummary = { id: string; trigger: string; maxSeverity: MaxSeverity; dataVersion: string; createdAt: string; findingsCount: number };

export type IntakeEvent = {
  id: string;
  plannedAt: string;
  status: IntakeStatus;
  takenAt: string | null;
  snoozedUntil: string | null;
  note: string | null;
  graceMinutes: number;
  deadlineAt: string;
  overdue: boolean;
  prescriptionId: string;
  drug: { id: number; name: string; inn: string | null; form: string | null; strength: string | null };
  dose: { amount: number; unit: string; withFood: boolean };
};
export type TodayResponse = { date: string; timezone: string; items: IntakeEvent[] };
export type Adherence = { days: number; percent: number | null; D: number; T: number; S: number; late: number; streakDays: number };

export type Channel = {
  id: string;
  type: 'email' | 'push' | 'telegram';
  address: string | null;
  verified: boolean;
  enabled: boolean;
  quietFrom: string | null;
  quietTo: string | null;
};
export type TelegramCode = { enabled: boolean; botUrl: string | null; code: string; expiresAt: string; instruction: string };

export type CareLink = {
  id: string;
  patientId: string;
  patientName?: string;
  caregiverId: string | null;
  inviteEmail: string;
  status: 'pending' | 'accepted' | 'revoked';
  canViewHistory: boolean;
  receiveMissedAlerts: boolean;
  receiveIntakeAlerts: boolean;
  createdAt: string;
};

export type InboxItem = {
  id: string;
  kind: InboxKind;
  createdAt: string;
  readAt: string | null;
  patient: { id: string; name: string; canOpen: boolean } | null;
  eventStatus: IntakeStatus | null;
  linkStatus: CareLink['status'] | null;
  data: {
    drug?: string;
    doseAmount?: number;
    doseUnit?: string;
    withFood?: boolean;
    plannedAt?: string;
    takenAt?: string | null;
    late?: boolean;
    repeated?: boolean;
    status?: RxStatus;
    endDate?: string;
    prescriptionId?: string;
    caregiver?: string;
    email?: string;
  };
};
export type InboxPage = Paged<InboxItem> & { unread: number };

export type SyncRun = {
  id: number;
  source: string;
  status: 'running' | 'success' | 'failed';
  startedAt: string;
  finishedAt: string | null;
  rowsAdded: number;
  rowsUpdated: number;
  rowsSkipped: number;
  stats: Record<string, unknown> | null;
  error: string | null;
};
export type UnmappedDrug = { id: number; tradeName: string; inn: string | null; form: string | null; strength: string | null; source: string };
export type AdminRule = {
  id: string;
  kind: 'interaction' | 'contraindication';
  substanceA: string;
  substanceB?: string;
  conditionCode?: string;
  severity: 'major' | 'moderate' | 'minor' | 'unknown';
  mechanism?: string | null;
  recommendation?: string | null;
  note?: string | null;
  source: string;
};
