// Kept apart from the widget, so it can be tested without the app.

/** How full a bar is, 0 to 100, whatever the value and maximum given. */
export const progressPercent = (value: unknown, max: unknown): number => {
  const total = Number(max);
  const amount = Number(value);
  if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(amount)) {
    return 0;
  }
  return Math.min(100, Math.max(0, (amount / total) * 100));
};

// a number as text, without the long tail floats get
const asText = (value: unknown): string => {
  const number = Number(value);
  return Number.isFinite(number)
    ? String(Math.round(number * 100) / 100)
    : String(value ?? '');
};

/** The text beside a bar: {{value}} and {{max}} filled in. */
export const progressText = (
  template: unknown,
  value: unknown,
  max: unknown,
): string =>
  String(template ?? '')
    .replaceAll('{{value}}', asText(value))
    .replaceAll('{{max}}', asText(max));
