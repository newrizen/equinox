// Perfil do usuário (kind 0, NIP-01 e NIP-24) e endereço Lightning para doações (LUD-16 / LUD-06).
import { safeHttpsUrl } from './sources.js';
import { t } from './i18n.js';

export const PROFILE_FIELDS = ['name', 'display_name', 'about', 'picture', 'banner', 'website', 'nip05', 'lud16'];
const URL_FIELDS = ['picture', 'banner', 'website'];

// Os formatos são estritos porque o valor vem de um perfil alheio e vira um link "lightning:".
const LUD16 = /^[a-z0-9._+-]{1,64}@(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i;
const LUD06 = /^lnurl1[02-9ac-hj-np-z]{20,2000}$/i;
const NIP05 = /^[a-z0-9._-]+@(?:[a-z0-9-]+\.)+[a-z]{2,63}$/i;

export function parseProfile(event) {
  try {
    const data = JSON.parse(event?.content || '{}');
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch { return {}; }
}

export const latestEvent = (events) => [...events].sort((a, b) => b.created_at - a.created_at)[0] || null;

/** Endereço que pode receber uma doação, ou '' se o perfil não tiver um válido. */
export function lightningTarget(profile) {
  const clean = (v) => (typeof v === 'string' ? v.trim() : '');
  const address = clean(profile?.lud16);
  if (LUD16.test(address)) return address.toLowerCase();
  const lnurl = clean(profile?.lud06);
  return LUD06.test(lnurl) ? lnurl.toLowerCase() : '';
}

export function profileForm(event) {
  const data = parseProfile(event);
  return Object.fromEntries(PROFILE_FIELDS.map((key) => [key, typeof data[key] === 'string' ? data[key] : '']));
}

/**
 * Nova versão do perfil. Só os campos que a pessoa alterou mudam: campos que o Equinox
 * não conhece, e as tags, são mantidos para não apagar o que outros apps gravaram.
 */
export function buildProfileEvent(form, now, previous = null) {
  const data = { ...parseProfile(previous) };
  const before = profileForm(previous);
  for (const key of PROFILE_FIELDS) {
    const value = String(form[key] ?? '').trim();
    if (value === before[key].trim()) continue;
    if (value && URL_FIELDS.includes(key) && !safeHttpsUrl(value)) throw new Error(t('Picture, banner and website must be https links.'));
    if (value && key === 'lud16' && !LUD16.test(value)) throw new Error(t('Invalid Lightning address. Use the format name@domain.com.'));
    if (value && key === 'nip05' && !NIP05.test(value)) throw new Error(t('Invalid NIP-05 identifier. Use the format name@domain.com.'));
    if (value) data[key] = value;
    else delete data[key];
    // Alguns apps ainda leem a grafia antiga.
    if (key === 'display_name' && Object.hasOwn(data, 'displayName')) {
      if (value) data.displayName = value;
      else delete data.displayName;
    }
  }
  return {
    kind: 0,
    created_at: previous ? Math.max(now, previous.created_at + 1) : now,
    tags: previous ? previous.tags : [],
    content: JSON.stringify(data),
  };
}
