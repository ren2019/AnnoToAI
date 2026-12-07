import messages from '../../_locales/en/messages.json' with { type: 'json' };

export function t(key: keyof typeof messages, ...values: (string | number)[]): string {
  const localized = globalThis.chrome?.i18n?.getMessage(key, values.map(String));
  if (localized) return localized;
  if (typeof import.meta.env !== 'undefined' && import.meta.env.PROD) {
    return key === 'extensionUpdated' ? 'The extension was updated. Reload this page and reopen annotation mode.' : '';
  }
  return messages[key].message.replace(/\$arg([1-9])\$/g, (_, index) => String(values[Number(index) - 1] ?? ''));
}
