import { normalizeQuery } from './search.js';

/** Registry placeholders that name no substance at all. */
const PLACEHOLDER = /^(mono|comb drug|)$/;
/** Vaccines, allergens and similar biologicals: their commas describe the product, they do not separate ingredients. */
const BIOLOGICAL = /vaccine|attenuated|inactivated|antigen|toxoid|allergen|pertussis|immunoglobulin|bacterial/;
/** Words that name a group ("… and diuretics", "…, combinations"), not a concrete substance. */
const GROUP =
  /\b(combinations?|other|incl|agents|preparations|compounds|drugs|derivatives|vitamins|multi(vitamins|enzymes)|minerals|trace elements|electrolytes|carbohydrates|amino acids|acids|emulsions|organisms|unsaponifiables|barbiturates|diuretics|thiazides|sulfonylureas|inhibitors?|antibiotics|antiinfectives|antiseptics|antihypertensives|psycholeptics|analgesics|expectorants|suppressants|antiflatulents|mucolytics|adrenergics|estrogen|progestogen|gonadotropins|artificial tears|salts?)\b/;

export type ParsedInn = {
  /** normalised names of the concrete substances */
  substances: string[];
  /** false when the INN also mentions something that could not be reduced to a concrete substance */
  complete: boolean;
};

/**
 * Splits an INN such as "Valsartan, amlodipine and hydrochlorothiazide" into substances.
 * "Valsartan and diuretics" gives valsartan with complete=false: the medicine contains more than we can check (BR-04).
 * `single` = the registry states that the medicine has exactly one active substance, so nothing is split.
 */
export function parseInn(inn: string | null | undefined, single = false): ParsedInn {
  const text = String(inn ?? '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (PLACEHOLDER.test(text)) return { substances: [], complete: false };
  if (single) return { substances: [normalizeQuery(text)].filter(Boolean), complete: true };
  if (BIOLOGICAL.test(text)) return { substances: [], complete: false };

  const out = new Set<string>();
  let complete = true;
  for (const raw of text.replace(/ in combination$/, '').split(/\s*[,+;/]\s*|\s+(?:and|та)\s+/)) {
    const part = raw.replace(/^or\s+/, '').trim();
    if (!part) continue;
    if (GROUP.test(part)) complete = false;
    else out.add(normalizeQuery(part));
  }
  out.delete('');
  return { substances: [...out], complete: complete && out.size > 0 };
}
