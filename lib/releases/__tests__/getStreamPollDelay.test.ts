import { expect, it } from "vitest";
import { getStreamPollDelay } from "../getStreamPollDelay";
/** Simulate a run that never finishes, with checks that take no time. */
const simulate = (firstLoadMs = 0) => {
  const times = [0];
  for (;;) {
    const wait = getStreamPollDelay(times.length, times.at(-1)!, firstLoadMs);
    if (wait === null) return times;
    times.push(times.at(-1)! + wait);
  }
};
it("checks every 10 seconds for the first 30 checks", () => {
  expect(simulate().slice(0, 30)).toEqual(
    Array.from({ length: 30 }, (_, i) => i * 10000),
  );
});
it("then waits a tenth of the time already spent, for an hour", () => {
  const times = simulate();
  expect(getStreamPollDelay(40, 600000, 0)).toBe(60000);
  expect(times.at(-1)).toBeGreaterThanOrEqual(3600000);
  expect(times.length).toBeLessThan(60);
});
it("keeps the 10 second rate for longer when a full load is slow", () => {
  expect(getStreamPollDelay(35, 590000, 10000)).toBe(10000);
  expect(getStreamPollDelay(35, 600000, 10000)).toBe(60000);
  expect(simulate(600000).length).toBeLessThan(110);
});
it("still makes 30 checks when the clock jumps ahead, and always stops", () => {
  expect(getStreamPollDelay(2, 86400000, 0)).toBe(10000);
  expect(getStreamPollDelay(30, 86400000, 0)).toBeNull();
  expect(getStreamPollDelay(120, -86400000, 0)).toBeNull();
});
