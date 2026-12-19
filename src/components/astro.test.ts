/**
 * Render tests for the .astro components with Astro's Container API. They don't count toward
 * coverage (see docs/testing-plan.md); the e2e suite covers the built pages.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { Window } from "happy-dom";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import { loadRenderers } from "astro:container";
import { getContainerRenderer } from "@astrojs/react/container-renderer";
import { DATA_URL } from "@/lib/links";
import SiteHeader from "./SiteHeader.astro";
import SiteFooter from "./SiteFooter.astro";
import Base from "@/layouts/Base.astro";
import Science from "@/pages/science.astro";
import Index from "@/pages/index.astro";

let container: AstroContainer;
beforeAll(async () => {
  // The React renderer is only needed by index.astro (FloodMap client:only="react").
  container = await AstroContainer.create({ renderers: await loadRenderers([getContainerRenderer()]) });
});

const doc = (html: string) => new DOMParser().parseFromString(html, "text/html") as unknown as Document;
const robots = (d: Document) => d.querySelector('meta[name="robots"]')?.getAttribute("content");

// This file runs in the node project (the Container API needs it), so borrow happy-dom's parser.
const { DOMParser } = new Window();

describe("SiteHeader", () => {
  it.each([
    ["/", "Flood risk map"],
    ["/science", "Science"],
  ] as const)("marks %s as the current page", async (active, label) => {
    const d = doc(await container.renderToString(SiteHeader, { props: { active } }));
    const links = [...d.querySelectorAll("nav[aria-label=Main] a")];
    expect(links.map((a) => a.textContent?.trim())).toEqual(["Flood risk map", "Science", "Data"]);
    expect(links.filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent?.trim())).toEqual([label]);
    const data = links[2];
    expect(data.getAttribute("href")).toBe(DATA_URL);
    expect(data.getAttribute("target")).toBe("_blank");
    expect(data.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("shows the brand with its subtitle", async () => {
    const d = doc(await container.renderToString(SiteHeader, { props: { active: "/" } }));
    const brand = d.querySelector('a[href="/"]')!;
    expect(brand.querySelector("svg rect")?.getAttribute("fill")).toBe("var(--accent)");
    expect(brand.textContent).toContain("Coastal Flood Risk Map");
    expect(brand.textContent).toContain("California coastal hazards");
  });
});

describe("SiteFooter", () => {
  it("credits CoSMoS, keeping the space before the link", async () => {
    const html = await container.renderToString(SiteFooter);
    const d = doc(html);
    expect(d.querySelector('a[href="https://www.usgs.gov/cosmos"]')?.textContent).toBe(
      "USGS Coastal Storm Modeling System (CoSMoS)",
    );
    expect(d.querySelector("p")?.textContent?.replace(/\s+/g, " ")).toMatch(/^ ?Flood projections from the USGS Coastal/);
    expect(d.body.textContent).toContain("independent, unofficial map");
  });
});

describe("Base", () => {
  it("blocks crawlers and sets the default title and description", async () => {
    const d = doc(await container.renderToString(Base, { slots: { default: "<p>hi</p>" } }));
    expect(robots(d)).toBe("noindex, nofollow, nocache");
    expect(d.querySelector('meta[name="googlebot"]')?.getAttribute("content")).toBe("noindex, nofollow, noimageindex");
    expect(d.title).toBe("California Coastal Flood Risk Map");
    expect(d.querySelector('meta[name="description"]')?.getAttribute("content")).toMatch(/^Explore USGS CoSMoS projections/);
    expect(d.documentElement.getAttribute("lang")).toBe("en");
    expect(d.querySelectorAll('meta[name="theme-color"]')).toHaveLength(2);
    expect(d.body.innerHTML).toContain("<p>hi</p>");
  });

  it("appends the site name to a page title", async () => {
    const d = doc(await container.renderToString(Base, { props: { title: "Page", description: "Desc" } }));
    expect(d.title).toBe("Page | Coastal Flood Risk Map");
    expect(d.querySelector('meta[name="description"]')?.getAttribute("content")).toBe("Desc");
  });
});

describe("pages", () => {
  it("/science renders its sections, links its data to DATA_URL and ships no script", async () => {
    const html = await container.renderToString(Science);
    const d = doc(html);
    expect(robots(d)).toBe("noindex, nofollow, nocache");
    expect(d.title).toMatch(/\| Coastal Flood Risk Map$/);
    expect(d.querySelector("h1")).not.toBeNull();
    expect([...d.querySelectorAll("h2")].map((h) => h.textContent?.trim())).toEqual(
      expect.arrayContaining(["Sea level rise in California", "Scenarios on the map", "Selected references"]),
    );
    expect(d.querySelector('nav[aria-label=Main] a[aria-current="page"]')?.textContent?.trim()).toBe("Science");
    expect(d.querySelectorAll(`a[href="${DATA_URL}"]`).length).toBeGreaterThanOrEqual(2);
    expect(d.querySelectorAll("script")).toHaveLength(0);
    expect(d.querySelector("astro-island")).toBeNull();
  });

  it("/ renders the map as a client-only React island with a fallback", async () => {
    const d = doc(await container.renderToString(Index));
    expect(robots(d)).toBe("noindex, nofollow, nocache");
    expect(d.querySelector("h1")?.textContent).toBe("California coastal flood risk map");
    const island = d.querySelector("astro-island")!;
    expect(island).not.toBeNull();
    expect(island.getAttribute("client")).toBe("only");
    expect(island.getAttribute("component-url")).toMatch(/FloodMap/);
    expect(island.querySelector('[role="status"]')?.textContent?.trim()).toBe("Loading map…");
  });
});
