const CHECK_MS = 10000;
/** A page that never slows down makes 30 checks and then stops for good. */
const STEADY_CHECKS = 30;
const HOUR_MS = 3600000;

/**
 * Milliseconds until the next check of a run, or null when this is the last.
 * Checks stay 10 seconds apart for as long as reading everything 30 times would
 * have taken. After that, each waits a tenth of the time already spent, for an
 * hour. The other check limits only matter if loads are very slow or the clock
 * moves.
 */
export function getStreamPollDelay(
  checks: number,
  elapsedMs: number,
  firstLoadMs: number,
) {
  if (checks >= 120 || (checks >= STEADY_CHECKS && elapsedMs >= HOUR_MS))
    return null;
  const steady =
    checks < STEADY_CHECKS ||
    (checks < 90 && elapsedMs < STEADY_CHECKS * (CHECK_MS + firstLoadMs));
  return steady ? CHECK_MS : Math.max(CHECK_MS, elapsedMs / 10);
}
