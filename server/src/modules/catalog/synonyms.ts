import { normalizeQuery } from './search.js';

/**
 * The same substance under different names: USAN/BAN spellings and salt forms -> the INN stored locally.
 * Used by both importers, so a register medicine and a DDInter record meet on one substance.
 * Only true equivalents belong here; a wrong pair would show wrong interactions.
 */
const VARIANTS: Record<string, string> = {
  aspirin: 'acetylsalicylic acid',
  acetaminophen: 'paracetamol',
  'glyceryl trinitrate': 'nitroglycerin',
  'levothyroxine sodium': 'levothyroxine',
  // spelling: DDInter / USAN -> INN
  acyclovir: 'aciclovir',
  'aluminum hydroxide': 'aluminium hydroxide',
  'beclomethasone dipropionate': 'beclometasone',
  cephalexin: 'cefalexin',
  cholecalciferol: 'colecalciferol',
  cholestyramine: 'colestyramine',
  chlorthalidone: 'chlortalidone',
  cyclosporine: 'ciclosporin',
  diatrizoate: 'diatrizoic acid',
  'gamma aminobutyric acid': 'aminobutyric acid',
  glycerin: 'glycerol',
  glyburide: 'glibenclamide',
  hydroxyurea: 'hydroxycarbamide',
  ibandronate: 'ibandronic acid',
  indomethacin: 'indometacin',
  'lipoic acid': 'thioctic acid',
  'medroxyprogesterone acetate': 'medroxyprogesterone',
  methimazole: 'thiamazole',
  niacin: 'nicotinic acid',
  phylloquinone: 'phytomenadione',
  'polyethylene glycol 3350': 'macrogol',
  somatotropin: 'somatropin',
  succinylcholine: 'suxamethonium',
  'vitamin b12': 'cyanocobalamin',
  // salt / ester named in the register, base substance in DDInter
  'aclidinium bromide': 'aclidinium',
  'docusate sodium': 'docusate',
  'glatiramer acetate': 'glatiramer',
  'glycopyrronium bromide': 'glycopyrronium',
  'ipratropium bromide': 'ipratropium',
  'olmesartan medoxomil': 'olmesartan',
  'pentosan polysulfate sodium': 'pentosan polysulfate',
  'pipecuronium bromide': 'pipecuronium',
  'pyridostigmine bromide': 'pyridostigmine',
  'rocuronium bromide': 'rocuronium',
  'tiotropium bromide': 'tiotropium',
  'umeclidinium bromide': 'umeclidinium',
  // insulins: the register does not name the species or the protamine part
  'insulin human': 'insulin',
  'insulin aspart aspart': 'insulin aspart',
  // herbal sources
  'ginkgo biloba': 'ginkgo folium',
  'st john s wort': 'hypericum perforatum',
  valerian: 'valerianae radix',
};

/** Common names people type instead of the INN. */
export const COMMON_NAMES: Record<string, string[]> = { 'acetylsalicylic acid': ['aspirin'], paracetamol: ['acetaminophen'] };

export function canonicalSubstance(name: string): string {
  const key = normalizeQuery(name);
  return VARIANTS[key] ?? key;
}
