import messages from '../../_locales/en/messages.json' with { type: 'json' };

export function t(key: keyof typeof messages, ...values: (string | number)[]): string {
  return globalThis.chrome?.i18n?.getMessage(key, values.map(String)) ||
    messages[key].message.replace(/\$arg([1-9])\$/g, (_, index) => String(values[Number(index) - 1] ?? ''));
}
