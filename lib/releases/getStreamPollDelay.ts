/** Check every 10 seconds for about 5 minutes, every 30 for 15 more, then every minute. */
export function getStreamPollDelay(checks: number) {
  if (checks <= 30) return 10000;
  return checks <= 60 ? 30000 : 60000;
}
