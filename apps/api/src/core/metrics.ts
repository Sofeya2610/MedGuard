import { Counter, Registry } from 'prom-client';

export function createMetrics() {
  const registry = new Registry();
  const httpRequests = new Counter({
    name: 'http_requests_total',
    help: 'HTTP requests',
    labelNames: ['method', 'status'] as const,
    registers: [registry],
  });
  const schedulerTicks = new Counter({ name: 'scheduler_ticks_total', help: 'Scheduler ticks', registers: [registry] });
  const remindersSent = new Counter({ name: 'reminders_sent_total', help: 'Notifications sent', registers: [registry] });
  const remindersFailed = new Counter({ name: 'reminders_failed_total', help: 'Notifications failed', registers: [registry] });
  return { registry, httpRequests, schedulerTicks, remindersSent, remindersFailed };
}
export type Metrics = ReturnType<typeof createMetrics>;
