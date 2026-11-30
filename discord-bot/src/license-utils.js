export function calculateRedeemedExpiry(existingExpiry, durationHours, redeemedAt = new Date()) {
  if (existingExpiry) return existingExpiry;

  const duration = Number(durationHours);
  if (!Number.isFinite(duration) || duration <= 0) return null;

  return new Date(redeemedAt.getTime() + duration * 60 * 60 * 1000).toISOString();
}
