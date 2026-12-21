import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { DateTime } from 'luxon';
import type { Severity } from '@medguard/shared';
import { DISCLAIMER_UK } from '@medguard/shared';

const require = createRequire(import.meta.url);
const pdfmake = require('pdfmake');
let fontsReady = false;

function ensureFonts() {
  if (fontsReady) return;
  const dir = join(dirname(require.resolve('pdfmake/package.json')), 'fonts', 'Roboto');
  // documents are built only from our own data: forbid remote URLs and local files other than the bundled fonts
  pdfmake.setUrlAccessPolicy(() => false);
  pdfmake.setLocalAccessPolicy((p: string) => p.startsWith(dir));
  pdfmake.addFonts({
    Roboto: {
      normal: join(dir, 'Roboto-Regular.ttf'),
      bold: join(dir, 'Roboto-Medium.ttf'),
      italics: join(dir, 'Roboto-Italic.ttf'),
      bolditalics: join(dir, 'Roboto-MediumItalic.ttf'),
    },
  });
  fontsReady = true;
}

export const SEVERITY_WORD: Record<Severity | 'none', string> = {
  major: 'СЕРЙОЗНА (major)',
  moderate: 'ПОМІРНА (moderate)',
  minor: 'НЕЗНАЧНА (minor)',
  unknown: 'НЕВІДОМА (unknown)',
  none: 'не виявлено у базі',
};
export const STATUS_WORD: Record<string, string> = {
  planned: 'заплановано', notified: 'нагадано', taken: 'прийнято', snoozed: 'відкладено', skipped: 'пропущено свідомо', missed: 'не прийнято',
};

const fmt = (iso: string, tz: string) => DateTime.fromISO(iso, { zone: tz }).toFormat('dd.MM.yyyy HH:mm');

async function render(def: any): Promise<Buffer> {
  ensureFonts();
  return (await pdfmake.createPdf(def).getBuffer()) as Buffer;
}

function base(title: string, generatedAt: string, dataDate: string, content: any[]) {
  return {
    info: { title, author: 'MedGuard', creator: 'MedGuard' },
    pageSize: 'A4',
    pageMargins: [40, 50, 40, 70],
    defaultStyle: { font: 'Roboto', fontSize: 10 },
    styles: { h1: { fontSize: 16, bold: true, margin: [0, 0, 0, 6] }, h2: { fontSize: 12, bold: true, margin: [0, 10, 0, 4] }, small: { fontSize: 8, color: '#444444' } },
    footer: (page: number, pages: number) => ({
      margin: [40, 8, 40, 0],
      stack: [
        { text: DISCLAIMER_UK, style: 'small' },
        { text: `Джерело: MedGuard · Дані станом на ${dataDate} · Сформовано ${generatedAt} · стор. ${page}/${pages}`, style: 'small' },
      ],
    }),
    content: [{ text: title, style: 'h1' }, ...content],
  };
}

export type AdherenceReportData = {
  patientName: string; tz: string; from: string; to: string; generatedAt: string; dataVersion: string;
  summary: { percent: number | null; D: number; T: number; S: number; late: number; streakDays: number };
  events: { plannedAt: string; drug: string; dose: string; status: string; takenAt: string | null }[];
};

export function buildAdherencePdf(d: AdherenceReportData): Promise<Buffer> {
  const pct = d.summary.percent === null ? '—' : `${d.summary.percent.toFixed(2)} %`;
  const rows = d.events.map((e) => [fmt(e.plannedAt, d.tz), e.drug, e.dose, STATUS_WORD[e.status] ?? e.status, e.takenAt ? fmt(e.takenAt, d.tz) : '']);
  return render(
    base('MedGuard — звіт про дотримання прийому ліків', fmt(d.generatedAt, d.tz), d.dataVersion, [
      { text: `Пацієнт: ${d.patientName}`, margin: [0, 0, 0, 2] },
      { text: `Період: ${d.from} — ${d.to} (часовий пояс ${d.tz})` },
      { text: 'Підсумок', style: 'h2' },
      { text: `Дотримання курсу: ${pct}`, bold: true },
      { text: `Заплановано (D): ${d.summary.D} · прийнято вчасно (T): ${d.summary.T} · свідомо пропущено (S): ${d.summary.S} · прийнято із запізненням: ${d.summary.late} · серія днів: ${d.summary.streakDays}` },
      { text: 'Формула: T / (D − S) × 100 %. Це довідковий показник, а не оцінка стану здоров’я.', style: 'small', margin: [0, 2, 0, 0] },
      { text: 'Журнал прийому', style: 'h2' },
      rows.length
        ? { table: { headerRows: 1, widths: [85, '*', 60, 90, 85], body: [['План', 'Препарат', 'Доза', 'Статус', 'Прийнято'].map((t) => ({ text: t, bold: true })), ...rows] }, layout: 'lightHorizontalLines' }
        : { text: 'Подій за обраний період немає.', italics: true },
    ]),
  );
}

export type CourseReportData = {
  patientName: string; tz: string; generatedAt: string; dataVersion: string;
  prescriptions: { drug: string; dose: string; schedules: string[]; startDate: string; endDate: string | null; status: string }[];
  check: null | {
    createdAt: string; maxSeverity: Severity | 'none'; dataVersion: string; unverified: string[];
    findings: { severity: Severity; message: string; recommendation?: string | null; source: string; acknowledged: boolean }[];
  };
};

export function buildCoursePdf(d: CourseReportData): Promise<Buffer> {
  const rx = d.prescriptions.map((p) => [p.drug, p.dose, p.schedules.join('; ') || '—', `${p.startDate}${p.endDate ? ` — ${p.endDate}` : ''}`]);
  const check: any[] = d.check
    ? [
        { text: `Остання перевірка сумісності: ${fmt(d.check.createdAt, d.tz)} · версія даних ${d.check.dataVersion}`, margin: [0, 0, 0, 2] },
        { text: `Найвища серйозність: ${SEVERITY_WORD[d.check.maxSeverity]}`, bold: true },
        ...(d.check.findings.length
          ? d.check.findings.map((f) => ({
              margin: [0, 4, 0, 0],
              stack: [
                { text: `${SEVERITY_WORD[f.severity]}${f.acknowledged ? ' · підтверджено пацієнтом' : ''}`, bold: true },
                { text: f.message },
                ...(f.recommendation ? [{ text: `Рекомендація: ${f.recommendation}`, italics: true }] : []),
                { text: `Джерело: ${f.source}`, style: 'small' },
              ],
            }))
          : [{ text: 'Взаємодій у базі не знайдено. База не охоплює всі можливі взаємодії — це не означає, що поєднання безпечне.', margin: [0, 4, 0, 0] }]),
        ...(d.check.unverified.length ? [{ text: `Не перевірено (немає даних про діючі речовини): ${d.check.unverified.join(', ')}`, margin: [0, 4, 0, 0], bold: true }] : []),
      ]
    : [{ text: 'Перевірку сумісності ще не виконували. Виконайте її в розділі «Перевірка».', italics: true }];
  return render(
    base('MedGuard — поточний курс і сумісність ліків', fmt(d.generatedAt, d.tz), d.dataVersion, [
      { text: `Пацієнт: ${d.patientName}` },
      { text: 'Активні препарати', style: 'h2' },
      rx.length
        ? { table: { headerRows: 1, widths: ['*', 70, '*', 100], body: [['Препарат', 'Доза', 'Розклад', 'Період'].map((t) => ({ text: t, bold: true })), ...rx] }, layout: 'lightHorizontalLines' }
        : { text: 'Активних призначень немає.', italics: true },
      { text: 'Сумісність', style: 'h2' },
      ...check,
    ]),
  );
}
