import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Db } from './connection.js';
import { rebuildSearchIndex } from '../modules/catalog/search.js';

/**
 * Synthetic DEMO data. Interactions and contraindications here are illustrative (source 'manual-demo',
 * license 'demo') and MUST NOT be used as medical information.
 */
const SUBSTANCES: [string, string, string | null, string][] = [
  // first six = spec seed (ids 1..6)
  ['warfarin', 'варфарин', '11289', 'B01AA03'],
  ['acetylsalicylic acid', 'ацетилсаліцилова кислота', '1191', 'B01AC06'],
  ['metformin', 'метформін', '6809', 'A10BA02'],
  ['lisinopril', 'лізиноприл', '29046', 'C09AA03'],
  ['atorvastatin', 'аторвастатин', '83367', 'C10AA05'],
  ['ibuprofen', 'ібупрофен', '5640', 'M01AE01'],
  ['amlodipine', 'амлодипін', null, 'C08CA01'],
  ['simvastatin', 'симвастатин', null, 'C10AA01'],
  ['clarithromycin', 'кларитроміцин', null, 'J01FA09'],
  ['omeprazole', 'омепразол', null, 'A02BC01'],
  ['clopidogrel', 'клопідогрель', null, 'B01AC04'],
  ['digoxin', 'дигоксин', null, 'C01AA05'],
  ['amiodarone', 'аміодарон', null, 'C01BD01'],
  ['spironolactone', 'спіронолактон', null, 'C03DA01'],
  ['fluoxetine', 'флуоксетин', null, 'N06AB03'],
  ['tramadol', 'трамадол', null, 'N02AX02'],
  ['sildenafil', 'силденафіл', null, 'G04BE03'],
  ['nitroglycerin', 'нітрогліцерин', null, 'C01DA02'],
  ['methotrexate', 'метотрексат', null, 'L04AX03'],
  ['paracetamol', 'парацетамол', null, 'N02BE01'],
  ['levothyroxine', 'левотироксин', null, 'H03AA01'],
  ['calcium carbonate', 'кальцію карбонат', null, 'A12AA04'],
  ['losartan', 'лозартан', null, 'C09CA01'],
  ['furosemide', 'фуросемід', null, 'C03CA01'],
  ['bisoprolol', 'бісопролол', null, 'C07AB07'],
  ['diclofenac', 'диклофенак', null, 'M01AB05'],
  ['gliclazide', 'гліклазид', null, 'A10BB09'],
  ['ciprofloxacin', 'ципрофлоксацин', null, 'J01MA02'],
  ['pantoprazole', 'пантопразол', null, 'A02BC02'],
  ['rosuvastatin', 'розувастатин', null, 'C10AA07'],
];

// [substance a name, substance b name, severity, mechanism, recommendation]
const INTERACTIONS: [string, string, string, string, string][] = [
  ['warfarin', 'acetylsalicylic acid', 'major', 'Адитивний антитромботичний ефект, ризик кровотеч', 'Одночасний прийом лише за призначенням лікаря з контролем МНВ'],
  ['lisinopril', 'ibuprofen', 'moderate', 'НПЗП можуть знижувати антигіпертензивну дію та підвищувати ризик нефротоксичності', 'Контролюйте тиск і функцію нирок'],
  ['warfarin', 'ibuprofen', 'major', 'Підвищений ризик шлунково-кишкових кровотеч', 'Обговоріть із лікарем до початку прийому'],
  ['acetylsalicylic acid', 'ibuprofen', 'moderate', 'Конкуренція за зв’язування, підвищений ризик ураження слизової шлунка', 'Обговоріть схему прийому з лікарем'],
  ['simvastatin', 'clarithromycin', 'major', 'Підвищення концентрації статину, ризик ураження м’язів', 'Обговоріть із лікарем до початку прийому'],
  ['clopidogrel', 'omeprazole', 'moderate', 'Можливе зниження антиагрегантного ефекту', 'Обговоріть із лікарем вибір препарату для шлунка'],
  ['digoxin', 'amiodarone', 'major', 'Підвищення рівня дигоксину в крові', 'Потрібен контроль лікаря'],
  ['lisinopril', 'spironolactone', 'major', 'Ризик гіперкаліємії', 'Потрібен контроль калію лікарем'],
  ['fluoxetine', 'tramadol', 'major', 'Ризик серотонінового синдрому', 'Не поєднуйте без призначення лікаря'],
  ['sildenafil', 'nitroglycerin', 'major', 'Різке зниження артеріального тиску', 'Не поєднуйте без призначення лікаря'],
  ['methotrexate', 'ibuprofen', 'major', 'Зниження виведення метотрексату, токсичність', 'Потрібен контроль лікаря'],
  ['amlodipine', 'simvastatin', 'moderate', 'Підвищення експозиції симвастатину', 'Обговоріть дозування з лікарем'],
  ['levothyroxine', 'calcium carbonate', 'moderate', 'Зниження всмоктування левотироксину', 'Розділяйте прийом у часі за порадою лікаря'],
  ['warfarin', 'paracetamol', 'minor', 'Регулярний прийом може злегка змінювати МНВ', 'Повідомте лікаря про регулярний прийом'],
  ['atorvastatin', 'amlodipine', 'minor', 'Незначне підвищення рівня статину', 'Додаткових дій зазвичай не потрібно'],
  ['metformin', 'furosemide', 'minor', 'Можливі зміни рівня метформіну', 'Повідомте лікаря'],
  ['lisinopril', 'losartan', 'moderate', 'Подвійна блокада РААС: ризик гіпотензії та гіперкаліємії', 'Потрібен контроль лікаря'],
  ['losartan', 'atorvastatin', 'unknown', 'Дані щодо взаємодії неоднозначні (демо)', 'Обговоріть з лікарем'],
  ['diclofenac', 'warfarin', 'major', 'Підвищений ризик кровотеч', 'Обговоріть із лікарем до початку прийому'],
  ['ciprofloxacin', 'calcium carbonate', 'minor', 'Зниження всмоктування антибіотика', 'Розділяйте прийом у часі'],
  ['bisoprolol', 'amiodarone', 'moderate', 'Ризик брадикардії', 'Потрібен контроль пульсу'],
  ['gliclazide', 'ciprofloxacin', 'moderate', 'Ризик гіпоглікемії', 'Контролюйте рівень глюкози'],
];

const CONTRAINDICATIONS: [string, string, string, string][] = [
  ['ibuprofen', 'N18', 'major', 'Ібупрофен небажаний при хронічній хворобі нирок'],
  ['diclofenac', 'N18', 'major', 'НПЗП небажані при хронічній хворобі нирок'],
  ['metformin', 'N18', 'moderate', 'Потрібне коригування за функцією нирок — обговоріть із лікарем'],
  ['acetylsalicylic acid', 'K25', 'major', 'Ризик ускладнень при виразці шлунка'],
  ['ibuprofen', 'K25', 'major', 'Ризик ускладнень при виразці шлунка'],
  ['spironolactone', 'N18', 'moderate', 'Ризик гіперкаліємії при ХХН'],
  ['bisoprolol', 'J45', 'moderate', 'Бета-блокатори можуть погіршувати перебіг астми'],
];

// [trade_name, inn, form, strength, ATC, [substance names], aliases]
type DrugRow = [string, string | null, string, string, string | null, string[], string[]];
const DRUGS: DrugRow[] = [
  ['Варфарин Нікомед', 'warfarin', 'табл.', '3 мг', 'B01AA03', ['warfarin'], ['warfarin', 'варфарин']],
  ['Аспірин Кардіо', 'acetylsalicylic acid', 'табл.', '100 мг', 'B01AC06', ['acetylsalicylic acid'], ['aspirin', 'аспірин', 'аспирин']],
  ['Метформін Демо', 'metformin', 'табл.', '500 мг', 'A10BA02', ['metformin'], ['metformin', 'глюкофаж']],
  ['Лізиноприл Демо', 'lisinopril', 'табл.', '10 мг', 'C09AA03', ['lisinopril'], ['lisinopril']],
  ['Аторвастатин Демо', 'atorvastatin', 'табл.', '20 мг', 'C10AA05', ['atorvastatin'], ['atorvastatin', 'аторвастатін']],
  ['Ібупрофен Демо', 'ibuprofen', 'табл.', '400 мг', 'M01AE01', ['ibuprofen'], ['ibuprofen', 'нурофен']],
  ['Амлодипін Демо', 'amlodipine', 'табл.', '5 мг', 'C08CA01', ['amlodipine'], ['amlodipine']],
  ['Симвастатин Демо', 'simvastatin', 'табл.', '20 мг', 'C10AA01', ['simvastatin'], ['simvastatin']],
  ['Кларитроміцин Демо', 'clarithromycin', 'табл.', '500 мг', 'J01FA09', ['clarithromycin'], ['clarithromycin']],
  ['Омепразол Демо', 'omeprazole', 'капс.', '20 мг', 'A02BC01', ['omeprazole'], ['omeprazole', 'омез']],
  ['Клопідогрель Демо', 'clopidogrel', 'табл.', '75 мг', 'B01AC04', ['clopidogrel'], ['clopidogrel', 'клопідогрел']],
  ['Дигоксин Демо', 'digoxin', 'табл.', '0,25 мг', 'C01AA05', ['digoxin'], ['digoxin']],
  ['Аміодарон Демо', 'amiodarone', 'табл.', '200 мг', 'C01BD01', ['amiodarone'], ['amiodarone']],
  ['Спіронолактон Демо', 'spironolactone', 'табл.', '25 мг', 'C03DA01', ['spironolactone'], ['spironolactone', 'верошпірон']],
  ['Флуоксетин Демо', 'fluoxetine', 'капс.', '20 мг', 'N06AB03', ['fluoxetine'], ['fluoxetine']],
  ['Трамадол Демо', 'tramadol', 'капс.', '50 мг', 'N02AX02', ['tramadol'], ['tramadol']],
  ['Силденафіл Демо', 'sildenafil', 'табл.', '50 мг', 'G04BE03', ['sildenafil'], ['sildenafil']],
  ['Нітрогліцерин Демо', 'nitroglycerin', 'табл. subl.', '0,5 мг', 'C01DA02', ['nitroglycerin'], ['nitroglycerin']],
  ['Метотрексат Демо', 'methotrexate', 'табл.', '2,5 мг', 'L04AX03', ['methotrexate'], ['methotrexate']],
  ['Парацетамол Демо', 'paracetamol', 'табл.', '500 мг', 'N02BE01', ['paracetamol'], ['paracetamol', 'acetaminophen', 'панадол']],
  ['Левотироксин Демо', 'levothyroxine', 'табл.', '50 мкг', 'H03AA01', ['levothyroxine'], ['levothyroxine', 'л-тироксин']],
  ['Кальцію карбонат Демо', 'calcium carbonate', 'табл.', '500 мг', 'A12AA04', ['calcium carbonate'], ['calcium', 'кальцій']],
  ['Лозартан Демо', 'losartan', 'табл.', '50 мг', 'C09CA01', ['losartan'], ['losartan']],
  ['Фуросемід Демо', 'furosemide', 'табл.', '40 мг', 'C03CA01', ['furosemide'], ['furosemide', 'лазикс']],
  ['Бісопролол Демо', 'bisoprolol', 'табл.', '5 мг', 'C07AB07', ['bisoprolol'], ['bisoprolol', 'конкор']],
  ['Диклофенак Демо', 'diclofenac', 'табл.', '50 мг', 'M01AB05', ['diclofenac'], ['diclofenac', 'вольтарен']],
  ['Гліклазид Демо', 'gliclazide', 'табл.', '60 мг', 'A10BB09', ['gliclazide'], ['gliclazide', 'діабетон']],
  ['Ципрофлоксацин Демо', 'ciprofloxacin', 'табл.', '500 мг', 'J01MA02', ['ciprofloxacin'], ['ciprofloxacin']],
  ['Пантопразол Демо', 'pantoprazole', 'табл.', '40 мг', 'A02BC02', ['pantoprazole'], ['pantoprazole']],
  ['Розувастатин Демо', 'rosuvastatin', 'табл.', '10 мг', 'C10AA07', ['rosuvastatin'], ['rosuvastatin']],
  ['Фітозбір Демо (без нормалізації)', null, 'збір', '—', null, [], []],
];

export const DEMO_PATIENT_EMAIL = 'demo@medguard.local';
export const DEMO_ADMIN_EMAIL = 'admin@medguard.local';
export const DEMO_CAREGIVER_EMAIL = 'caregiver@medguard.local';

export function seedDemo(db: Db, opts: { demoPassword?: string; bcryptCost?: number; now?: Date } = {}): void {
  const now = (opts.now ?? new Date()).toISOString();
  const password = opts.demoPassword ?? 'DemoPass-2026!';
  const cost = opts.bcryptCost ?? 10;

  const retired = (key: string) => Boolean(db.prepare("SELECT 1 FROM app_meta WHERE key=? AND value='off'").get(key));

  db.transaction(() => {
    const subId = new Map<string, number>();
    const insSub = db.prepare('INSERT OR IGNORE INTO active_substances(name,name_uk,rxcui,atc_code) VALUES (?,?,?,?)');
    for (const [n, uk, rx, atc] of SUBSTANCES) insSub.run(n, uk, rx, atc);
    for (const r of db.prepare('SELECT id,name FROM active_substances').all() as any[]) subId.set(r.name, r.id);

    const insInt = db.prepare(
      `INSERT OR IGNORE INTO interactions(substance_a_id,substance_b_id,severity,mechanism,recommendation,source,license)
       VALUES (?,?,?,?,?,'manual-demo','demo')`,
    );
    for (const [a, b, sev, mech, rec] of retired('demo_interactions') ? [] : INTERACTIONS) {
      const x = subId.get(a)!;
      const y = subId.get(b)!;
      insInt.run(Math.min(x, y), Math.max(x, y), sev, mech, rec);
    }
    const hasContra = db.prepare('SELECT 1 FROM contraindications WHERE substance_id=? AND condition_code=? AND source=?');
    const insContra = db.prepare(
      `INSERT INTO contraindications(substance_id,condition_code,severity,note,source) VALUES (?,?,?,?, 'manual-demo')`,
    );
    for (const [s, code, sev, note] of CONTRAINDICATIONS) {
      if (!hasContra.get(subId.get(s)!, code, 'manual-demo')) insContra.run(subId.get(s)!, code, sev, note);
    }

    const findDrug = db.prepare('SELECT id FROM drugs WHERE trade_name=? AND source=?');
    const insDrug = db.prepare(
      `INSERT INTO drugs(trade_name,inn,form,strength,atc_code,source,normalized,updated_at) VALUES (?,?,?,?,?,'demo',?,?)`,
    );
    const insDS = db.prepare('INSERT OR IGNORE INTO drug_substances(drug_id,substance_id,strength) VALUES (?,?,?)');
    const insAlias = db.prepare('INSERT OR IGNORE INTO drug_aliases(drug_id,alias) VALUES (?,?)');
    for (const [trade, inn, form, strength, atc, subs, aliases] of retired('demo_drugs') ? [] : DRUGS) {
      let row = findDrug.get(trade, 'demo') as any;
      if (!row) {
        const info = insDrug.run(trade, inn, form, strength, atc, subs.length ? 1 : 0, now);
        row = { id: Number(info.lastInsertRowid) };
      }
      for (const s of subs) insDS.run(row.id, subId.get(s)!, strength);
      for (const a of aliases) insAlias.run(row.id, a);
    }
    rebuildSearchIndex(db);

    const hasUser = db.prepare('SELECT id FROM users WHERE email=?');
    const insUser = db.prepare(
      `INSERT INTO users(id,email,password_hash,full_name,role,timezone,locale,email_verified,created_at)
       VALUES (?,?,?,?,?,'Europe/Kyiv','uk',1,?)`,
    );
    let hash: string | undefined;
    const pw = () => (hash ??= bcrypt.hashSync(password, cost));
    if (!hasUser.get(DEMO_PATIENT_EMAIL)) {
      const id = randomUUID();
      insUser.run(id, DEMO_PATIENT_EMAIL, pw(), 'Демо Пацієнт', 'patient', now);
      db.prepare(`INSERT INTO patient_profiles(user_id,conditions,allergies,updated_at) VALUES (?,?,?,?)`).run(
        id,
        JSON.stringify(['N18']),
        '[]',
        now,
      );
      db.prepare(`INSERT INTO consents(id,user_id,type,version,granted_at) VALUES (?,?, 'health_data','1',?)`).run(randomUUID(), id, now);
      db.prepare(`INSERT INTO consents(id,user_id,type,version,granted_at) VALUES (?,?, 'terms','1',?)`).run(randomUUID(), id, now);
    }
    if (!hasUser.get(DEMO_CAREGIVER_EMAIL)) insUser.run(randomUUID(), DEMO_CAREGIVER_EMAIL, pw(), 'Демо Опікун', 'caregiver', now);
    if (!hasUser.get(DEMO_ADMIN_EMAIL)) insUser.run(randomUUID(), DEMO_ADMIN_EMAIL, pw(), 'Демо Адмін', 'admin', now);

    db.prepare(`INSERT OR IGNORE INTO app_meta(key,value) VALUES ('data_version', ?)`).run(`demo-seed@${now.slice(0, 10)}#1`);
  })();
}
