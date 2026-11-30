import { expect, test } from "bun:test";
import { slugify, widgetCount } from "./widget.ts";

test("slugify joins words with dashes", () => {
  expect(slugify("Hello, Widget World")).toBe("hello-widget-world");
});

test("widgetCount ignores blank names", () => {
  expect(widgetCount(["a", " ", "b"])).toBe(2);
});
