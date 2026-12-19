/**
 * Helpers for reaching the MapLibre maps through the test hook in MapCanvas: each map's
 * container (`.maplibregl-map`) holds the map as `__map` and counts `idle` events in
 * `data-idle`. Map 0 is A (the primary map), map 1 is B in compare mode.
 */
import type { Map as MLMap } from "maplibre-gl";
import type { Page } from "@playwright/test";
import { decodeState } from "../src/lib/statehash";
import { expect } from "./fixtures";

/** Run `fn(map, arg)` in the page. `fn` is serialized, so it can't use outside variables. */
export async function onMap<R, A = undefined>(page: Page, fn: (map: MLMap, arg: A) => R, arg?: A, index = 0): Promise<R> {
  return page.evaluate(
    ([src, a, i]) => {
      const el = document.querySelectorAll<HTMLElement>(".maplibregl-map")[i as number];
      return new Function("map", "arg", `return (${src})(map, arg);`)(el.__map, a);
    },
    [fn.toString(), arg, index] as const,
  ) as Promise<R>;
}

/**
 * Wait until map `index` has gone idle at least once, is fully loaded, and `pred(map, arg)`
 * holds. Use this after any change instead of a fixed timeout.
 */
export async function waitForMap<A = undefined>(
  page: Page,
  pred: (map: MLMap, arg: A) => unknown = () => true,
  arg?: A,
  index = 0,
) {
  await page.waitForFunction(
    ([src, a, i]) => {
      const el = document.querySelectorAll<HTMLElement>(".maplibregl-map")[i as number];
      const map = el?.__map;
      if (!map || !el.dataset.idle || !map.loaded() || map.isMoving()) return false;
      return !!new Function("map", "arg", `return (${src})(map, arg);`)(map, a);
    },
    [pred.toString(), arg, index] as const,
  );
}

/** Times map `index` has gone idle so far (0 before the first). */
export const idleCount = (page: Page, index = 0) =>
  page.evaluate((i) => Number(document.querySelectorAll<HTMLElement>(".maplibregl-map")[i]?.dataset.idle ?? 0), index);

/** Wait for map `index` to go idle again after `since` (from `idleCount`). */
export async function waitForIdleAfter(page: Page, since: number, index = 0) {
  await expect.poll(() => idleCount(page, index)).toBeGreaterThan(since);
}

/** The hazard layer ids (`hz-…-fill`) on a map, bottom to top. */
export const hazardFills = (page: Page, index = 0) =>
  onMap(page, (map) => map.getStyle().layers.filter((l) => /^hz-.*-fill$/.test(l.id)).map((l) => l.id), undefined, index);

/** Page coordinates of a point on map `index`. */
export async function pixelOf(page: Page, lon: number, lat: number, index = 0) {
  const p = await onMap(page, (map, [x, y]) => map.project([x, y]), [lon, lat] as [number, number], index);
  const box = await page.locator(".maplibregl-map").nth(index).boundingBox();
  return { x: box!.x + p.x, y: box!.y + p.y };
}

/** Open the map page and wait until map A has settled. */
export async function openMap(page: Page, search = "") {
  await page.goto(`/${search}`);
  await waitForMap(page);
}

/** The settings code `s` in the address bar, decoded. */
export function urlState(page: Page) {
  const code = new URL(page.url()).searchParams.get("s");
  return code ? decodeState(code) : null;
}

/** A URL query param, or null. */
export const urlParam = (page: Page, name: string) => new URL(page.url()).searchParams.get(name);

