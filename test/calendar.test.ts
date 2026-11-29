import { expect, test } from "bun:test";
import { flagDay } from "../src/flagdays";
import { daylight } from "../src/sun";

test("flag days fall on their fixed dates and on the Sundays and Saturdays the rules name", () => {
  expect(flagDay("2026-12-06")).toBe("Independence Day");
  expect(flagDay("2026-02-28")).toBe("Kalevala Day, the day of Finnish culture");
  expect(flagDay("2026-05-10")).toBe("Mother's Day");
  expect(flagDay("2026-05-17")).toBe("Remembrance Day for the fallen");
  expect(flagDay("2026-06-20")).toBe("Midsummer Day, the day of the Finnish flag");
  expect(flagDay("2026-08-29")).toBe("Day of Finnish Nature");
  expect(flagDay("2026-11-08")).toBe("Father's Day");
  expect(flagDay("2026-11-29")).toBeNull();
  expect(flagDay("2026-05-03")).toBeNull();
  expect(flagDay("2026-08-22")).toBeNull();
});

test("daylight in Turku in late November is about six and a half hours, and shrinking", () => {
  const zone = process.env.TZ;
  process.env.TZ = "Europe/Helsinki";
  try {
    const turku = { name: "Turku", lat: 60.4515, lon: 22.2687 };
    const day = daylight("2026-11-29", turku)!;
    // NOAA's calculator gives 09:04 and 15:34 for this day.
    expect(day.rise).toMatch(/^09:0[2-7]$/);
    expect(day.set).toMatch(/^15:3[2-7]$/);
    expect(day.minutes).toBeGreaterThan(385);
    expect(day.minutes).toBeLessThan(395);
    expect(day.change).toBe(-4);
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("there is no daylight to give in polar night or under the midnight sun", () => {
  const utsjoki = { name: "Utsjoki", lat: 69.9, lon: 27.0 };
  expect(daylight("2026-12-20", utsjoki)).toBeNull();
  expect(daylight("2026-06-21", utsjoki)).toBeNull();
});
