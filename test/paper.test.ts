import { expect, test } from "bun:test";
import { build, page, plain } from "./helpers";

test("today's paper opens with the Must-know items, then the rest under their Topics", async () => {
  const { app } = build();
  expect(await app.job("make-paper")).toBe(0);

  const text = plain((await page(app)).html);
  const order = [
    "Must-know",
    "Examplia's parliament passes the rail link budget",
    "Ceasefire talks resume",
    "Lakeside",
    "Lakeside opens its new harbour bridge",
    "Lakeside council approves a second night-bus line",
    "Cycling",
    "Rider breaks away on the final climb",
    "Space",
    "Probe returns its first close-up images",
    "Open source",
    "Popular build tool ships version 5",
    "Critical flaw in a widely used image library",
  ];
  const positions = order.map((part) => text.indexOf(part));
  expect(positions).not.toContain(-1);
  expect(positions).toEqual([...positions].sort((a, b) => a - b));
});
