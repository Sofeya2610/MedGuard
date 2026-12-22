import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { http } from './http';
import type {
  Adherence,
  AdminRule,
  CareLink,
  Channel,
  CheckResult,
  CheckSummary,
  Condition,
  Drug,
  DrugHit,
  DrugLabel,
  HealthProfile,
  InboxPage,
  IntakeEvent,
  Me,
  Paged,
  Prescription,
  Schedule,
  StoredCheck,
  SyncRun,
  TodayResponse,
  UnmappedDrug,
} from './types';

const get = async <T,>(url: string, params?: object) => (await http.get<T>(url, { params })).data;

export const qk = {
  me: ['me'] as const,
  health: ['health-profile'] as const,
  rx: (status?: string) => ['prescriptions', status ?? 'all'] as const,
  rxOne: (id: string) => ['prescription', id] as const,
  today: ['intake', 'today'] as const,
  intake: (p: object) => ['intake', 'list', p] as const,
  adherence: (days: number, drugId?: number) => ['adherence', days, drugId ?? null] as const,
  checks: (page: number) => ['checks', page] as const,
  check: (id: string) => ['check', id] as const,
  channels: ['channels'] as const,
  care: ['care', 'links'] as const,
  carePatients: ['care', 'patients'] as const,
  inbox: (page: number, unread: boolean, limit: number) => ['inbox', page, unread, limit] as const,
};

/* ── account ─────────────────────────────────────────── */
export const useMe = () => useQuery({ queryKey: qk.me, queryFn: () => get<Me>('/me') });
export const useHealthProfile = (enabled = true) =>
  useQuery({ queryKey: qk.health, queryFn: () => get<HealthProfile>('/me/health-profile'), enabled });

/* ── catalog ─────────────────────────────────────────── */
export const useDrugSearch = (q: string) =>
  useQuery({
    queryKey: ['drugs', q],
    queryFn: () => get<Paged<DrugHit>>('/drugs', { q, limit: 8 }),
    enabled: q.trim().length >= 2,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
export const useDrug = (id?: number) => useQuery({ queryKey: ['drug', id], queryFn: () => get<Drug>(`/drugs/${id}`), enabled: !!id, staleTime: 300_000 });
export const useDrugLabel = (id: number, enabled: boolean) =>
  useQuery({ queryKey: ['drug-label', id], queryFn: () => get<DrugLabel>(`/drugs/${id}/label`), enabled, staleTime: 600_000 });
export const useConditions = (q: string) =>
  useQuery({
    queryKey: ['conditions', q],
    queryFn: () => get<Paged<Condition>>('/conditions', { q }),
    enabled: q.trim().length >= 1,
    placeholderData: keepPreviousData,
  });

/* ── course ──────────────────────────────────────────── */
export const usePrescriptions = (status?: string) =>
  useQuery({ queryKey: qk.rx(status), queryFn: () => get<Paged<Prescription>>('/prescriptions', { status, limit: 100 }) });
export const usePrescription = (id: string) => useQuery({ queryKey: qk.rxOne(id), queryFn: () => get<Prescription>(`/prescriptions/${id}`) });
export const usePreviewCheck = (drugId?: number) =>
  useQuery({
    queryKey: ['preview-check', drugId],
    queryFn: async () => (await http.post<CheckResult>('/prescriptions/preview-check', { drugId })).data,
    enabled: !!drugId,
    staleTime: 0,
  });

export function useInvalidateCourse() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ['prescriptions'] }),
      qc.invalidateQueries({ queryKey: ['prescription'] }),
      qc.invalidateQueries({ queryKey: ['intake'] }),
      qc.invalidateQueries({ queryKey: ['checks'] }),
      qc.invalidateQueries({ queryKey: ['adherence'] }),
    ]);
}

export const useSaveSchedules = (id: string) => {
  const inv = useInvalidateCourse();
  return useMutation({
    mutationFn: async (schedules: Omit<Schedule, 'id' | 'prescriptionId' | 'active'>[]) =>
      (await http.put(`/prescriptions/${id}/schedules`, { schedules })).data,
    onSuccess: () => inv(),
  });
};

/* ── checks ──────────────────────────────────────────── */
export const useChecks = (page = 1) => useQuery({ queryKey: qk.checks(page), queryFn: () => get<Paged<CheckSummary>>('/checks', { page, limit: 10 }) });
export const useCheck = (id: string) => useQuery({ queryKey: qk.check(id), queryFn: () => get<StoredCheck>(`/checks/${id}`) });

/* ── intake ──────────────────────────────────────────── */
export const useToday = () => useQuery({ queryKey: qk.today, queryFn: () => get<TodayResponse>('/intake/today'), refetchInterval: 60_000 });
export const useIntake = (p: { from?: string; to?: string; drugId?: number; page: number; limit: number }) =>
  useQuery({ queryKey: qk.intake(p), queryFn: () => get<Paged<IntakeEvent>>('/intake', p), placeholderData: keepPreviousData });
export const useAdherence = (days: number, drugId?: number) =>
  useQuery({ queryKey: qk.adherence(days, drugId), queryFn: () => get<Adherence>('/adherence', { days, drugId }) });

/* ── channels / care ─────────────────────────────────── */
export const useChannels = () => useQuery({ queryKey: qk.channels, queryFn: async () => (await get<{ items: Channel[] }>('/channels')).items });
export const useCareLinks = () => useQuery({ queryKey: qk.care, queryFn: async () => (await get<{ items: CareLink[] }>('/care/links')).items });
export const useCarePatients = () =>
  useQuery({ queryKey: qk.carePatients, queryFn: async () => (await get<{ items: CareLink[] }>('/care/patients')).items });

/* ── in-app notifications ────────────────────────────── */
export const useInbox = (page = 1, unread = false, limit = 20) =>
  useQuery({
    queryKey: qk.inbox(page, unread, limit),
    queryFn: () => get<InboxPage>('/notifications', { page, limit, ...(unread ? { unread: true } : {}) }),
    refetchInterval: 30_000,
    placeholderData: keepPreviousData,
  });
export function useInboxActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: ['inbox'] });
  return {
    read: useMutation({ mutationFn: (id: string) => http.post(`/notifications/${id}/read`), onSettled: refresh }),
    readAll: useMutation({ mutationFn: () => http.post('/notifications/read-all'), onSettled: refresh }),
  };
}

/* ── admin ───────────────────────────────────────────── */
export const useSyncRuns = (page = 1) => useQuery({ queryKey: ['admin', 'runs', page], queryFn: () => get<Paged<SyncRun>>('/admin/sync-runs', { page, limit: 20 }) });
export const useUnmapped = (page = 1) =>
  useQuery({ queryKey: ['admin', 'unmapped', page], queryFn: () => get<Paged<UnmappedDrug>>('/admin/drug-mapping', { page, limit: 20 }), placeholderData: keepPreviousData });
export const useRules = () => useQuery({ queryKey: ['admin', 'rules'], queryFn: async () => (await get<{ items: AdminRule[] }>('/admin/rules')).items });
