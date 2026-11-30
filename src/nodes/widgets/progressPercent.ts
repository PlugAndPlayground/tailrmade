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
