const STYLES = [
  [/spożyw|spozyw|grocer|zakupy spo|food|jedzenie|żywność/, '🛒', '#43a047'],
  [/restaur|knajp|dining|eating out|kawiar|cafe|kawa|coffee|pizza|bar\b/, '🍽️', '#fb8c00'],
  [/transport|komunikac|bilet|taxi|uber|bolt|paliwo|fuel|petrol|benzyn/, '🚌', '#1e88e5'],
  [/samoch|auto\b|car\b|parking/, '🚗', '#3f51b5'],
  [/elektron|electronic|gadżet|gadget|sprzęt/, '💻', '#546e7a'],
  [/rozryw|entertain|gry|games|kino|cinema|film|fun/, '🎮', '#8e24aa'],
  [/higien|urod|kosmety|beauty|hygien|drogeri|chemia/, '🧴', '#ec407a'],
  [/ubrani|odzież|odziez|cloth|buty|shoes|fashion/, '👕', '#00897b'],
  [/\bdom\b|mieszkan|home|house|household|meble/, '🏠', '#8d6e63'],
  [/rachun|bill|opłat|oplat|media|utilit|czynsz|rent|abonament|subskryp|subscript|internet|telefon/, '🧾', '#fbc02d'],
  [/kredyt|loan|credit|rata|raty|pożycz|pozycz|bank/, '🏦', '#c62828'],
  [/zdrow|health|lekarz|doctor|apteka|pharma|leki|medic/, '💊', '#e57373'],
  [/sport|siłown|silown|gym|fitness|basen/, '🏋️', '#00acc1'],
  [/prezent|gift/, '🎁', '#f06292'],
  [/podróż|podroz|travel|wakacj|holiday|urlop|hotel/, '✈️', '#6d4c41'],
  [/edukac|educat|kurs|course|książk|ksiazk|book|szkoł|szkol/, '📚', '#5e35b1'],
  [/dzieci|dziecko|kids|child/, '🧸', '#ffb300'],
  [/zwierz|pet|pies|kot\b|dog|cat\b/, '🐾', '#a1887f'],
  [/wynagrodz|pensj|salary|wypłat|wyplat|payroll|praca/, '💼', '#2e7d32'],
  [/cashback|zwrot|refund/, '💸', '#26a69a'],
  [/olx|allegro lok|sprzedaż|sprzedaz|sell|vinted/, '🏷️', '#7cb342'],
  [/premi|bonus/, '🎉', '#689f38'],
  [/odsetk|interest|lokat|oszczędn|oszczedn|saving|invest/, '📈', '#00838f'],
  [/^inne|^other|^różne|^rozne|^misc/, '📦', '#78909c'],
];

const PERSON = ['❤️', '#d81b60'];

export function styleFor(name, type) {
  const n = String(name).trim().toLowerCase();
  for (const [re, icon, color] of STYLES) {
    if (!re.test(n)) continue;
    return type === 'income' && icon === '📦' ? { icon: '💰', color: '#9e9e9e' } : { icon, color };
  }
  // A single capitalised word that matched nothing above is most likely a person (a partner, a child).
  if (type === 'expense' && /^\p{Lu}\p{Ll}+$/u.test(String(name).trim())) return { icon: PERSON[0], color: PERSON[1] };
  return null;
}

const isPlaceholderIcon = (cat) => !cat.icon || cat.icon === cat.name.trim().slice(0, 1).toUpperCase();

export function restyleImported(state, now = Date.now()) {
  let changed = 0;
  for (const cat of Object.values(state.cats)) {
    if (cat.deleted || !isPlaceholderIcon(cat)) continue;
    const style = styleFor(cat.name, cat.type);
    if (!style) continue;
    state.cats[cat.id] = { ...cat, ...style, updatedAt: now };
    changed++;
  }
  return changed;
}
