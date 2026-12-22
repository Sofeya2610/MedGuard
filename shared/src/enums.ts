export const SEVERITIES = ['major', 'moderate', 'minor', 'unknown'] as const;
export type Severity = (typeof SEVERITIES)[number];
export type MaxSeverity = Severity | 'none';

export const ROLES = ['patient', 'caregiver', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const INTAKE_STATUSES = ['planned', 'notified', 'taken', 'snoozed', 'skipped', 'missed'] as const;
export type IntakeStatus = (typeof INTAKE_STATUSES)[number];

export const RX_STATUSES = ['active', 'paused', 'completed', 'cancelled'] as const;
export type RxStatus = (typeof RX_STATUSES)[number];

export const CHANNEL_TYPES = ['email', 'push', 'telegram'] as const;
export type ChannelType = (typeof CHANNEL_TYPES)[number];

export const CARE_STATUSES = ['pending', 'accepted', 'revoked'] as const;
export type CareStatus = (typeof CARE_STATUSES)[number];

export const CHECK_TRIGGERS = ['add_drug', 'profile_change', 'manual', 'dataset_update'] as const;
export type CheckTrigger = (typeof CHECK_TRIGGERS)[number];

export const NOTIF_STATUSES = ['queued', 'sent', 'delivered', 'failed'] as const;
export type NotifStatus = (typeof NOTIF_STATUSES)[number];

export type FindingKind = 'drug_drug' | 'duplication' | 'drug_condition';

export type Finding = {
  /** stored findings only */
  id?: string;
  acknowledgedAt?: string | null;
  /** deterministic id of the finding (same inputs -> same fingerprint); used to acknowledge before a check is stored */
  fingerprint?: string;
  kind: FindingKind;
  severity: Severity;
  drugA?: number;
  drugB?: number;
  interactionId?: number;
  contraId?: number;
  message: string;
  mechanism?: string;
  recommendation?: string;
  source: string;
};

export type CheckResult = {
  maxSeverity: MaxSeverity;
  findings: Finding[];
  dataVersion: string;
  disclaimer: string;
  degraded?: boolean;
  unverifiedDrugs: number[];
};

export const DISCLAIMER_UK =
  'MedGuard — довідковий інструмент, а не медична консультація. База даних не охоплює всі можливі взаємодії; ' +
  'відсутність попередження не означає, що поєднання безпечне. Будь-які зміни в лікуванні узгоджуйте з лікарем.';

/** Items of the in-app feed. dose_*, course_* and link_* are for the patient, care_* for the caregiver. */
export const INBOX_KINDS = [
  'dose_upcoming', 'dose_due', 'dose_last_call', 'dose_missed', 'course_ended',
  'care_taken', 'care_skipped', 'care_missed', 'care_course',
  'care_invite', 'care_revoked', 'link_accepted', 'link_declined', 'link_left',
] as const;
export type InboxKind = (typeof INBOX_KINDS)[number];
