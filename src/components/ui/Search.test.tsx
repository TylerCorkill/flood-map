import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Search } from "./Search";

type Props = Record<string, unknown>;
const feature = (properties: Props, coordinates: [number, number] = [-122.27, 37.8]) => ({
  properties: { countrycode: "US", state: "California", ...properties },
  geometry: { coordinates },
});

const OAKLAND = feature({ name: "Oakland", county: "Alameda County", extent: [-122.36, 37.89, -122.11, 37.63] });
const MAIN_ST = feature({ housenumber: "1", street: "Main St", city: "Alameda", postcode: "94501" }, [-122.25, 37.77]);

type Reply = { features: unknown[] } | { status: number } | Error | "pending";

/** fetch stub: each call takes the next reply. "pending" never settles until its signal aborts. */
function stubFetch(...replies: Reply[]) {
  const fetch = vi.fn((_url: URL, init: RequestInit) => {
    const r = replies.shift() ?? { features: [] };
    if (r === "pending") {
      return new Promise((_, reject) => {
        init.signal!.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      });
    }
    if (r instanceof Error) return Promise.reject(r);
    if ("status" in r) return Promise.resolve({ ok: false, status: r.status, json: async () => ({}) });
    return Promise.resolve({ ok: true, status: 200, json: async () => r });
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

const input = () => screen.getByRole("combobox") as HTMLInputElement;
const type = (v: string) => fireEvent.change(input(), { target: { value: v } });
const key = (k: string) => fireEvent.keyDown(input(), { key: k });
const options = () => screen.queryAllByRole("option");
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
/** Type, then let the debounce fire and the reply settle. */
async function search(v: string) {
  type(v);
  await wait(250);
}

function setup(props: Partial<Parameters<typeof Search>[0]> = {}) {
  const onPick = vi.fn();
  render(<Search onPick={onPick} {...props} />);
  return onPick;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Search", () => {
  it("asks Photon for California places after a 250 ms pause", async () => {
    const fetch = stubFetch({ features: [OAKLAND] });
    setup({ autoFocus: true });
    expect(input()).toHaveFocus();
    type("Oak");
    type("Oakl");
    await wait(249);
    expect(fetch).not.toHaveBeenCalled();
    await wait(1);
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0];
    expect(`${url.origin}${url.pathname}`).toBe("https://photon.komoot.io/api/");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: "Oakl",
      limit: "12",
      lang: "en",
      bbox: "-124.6,32.4,-114.1,42.1",
    });
    expect(init.headers).toEqual({ Accept: "application/json" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("doesn't search under 3 characters (spaces trimmed)", async () => {
    const fetch = stubFetch();
    setup();
    await search("Oa");
    await search("  Oa  ");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("shows busy while searching", async () => {
    stubFetch("pending");
    setup();
    await search("Oakland");
    expect(screen.getByText("Searching…")).toBeInTheDocument();
    expect(input()).toHaveClass("pr-24");
  });

  it("lists results with a title and detail, filtered to California and deduplicated", async () => {
    stubFetch({
      features: [
        OAKLAND,
        feature({ name: "Oakland", county: "Alameda County" }), // same place again
        feature({ name: "Reno", state: "Nevada" }),
        feature({ name: "Tijuana", countrycode: "MX" }),
        MAIN_ST,
        feature({ name: "Ferry Building", housenumber: "1", street: "The Embarcadero", city: "San Francisco", county: "San Francisco" }),
        feature({ street: "Bay St" }),
        feature({ city: "Berkeley" }),
        feature({ county: "Marin County" }),
        feature({}),
      ],
    });
    setup();
    await search("anything");
    expect(screen.getByRole("listbox", { name: "Search suggestions" })).toBeInTheDocument();
    expect(input()).toHaveAttribute("aria-expanded", "true");
    expect(options().map((o) => [...o.querySelectorAll("span")].map((s) => s.textContent))).toEqual([
      ["Oakland", "Alameda County"],
      ["1 Main St", "Alameda, 94501"],
      ["Ferry Building", "1 The Embarcadero, San Francisco"],
      ["Bay St"],
      ["Berkeley"],
      ["Marin County"],
    ]);
  });

  it("keeps at most 6 results", async () => {
    stubFetch({ features: Array.from({ length: 10 }, (_, i) => feature({ name: `Place ${i}` })) });
    setup();
    await search("Place");
    expect(options()).toHaveLength(6);
  });

  it("says when nothing matches", async () => {
    stubFetch({ features: [feature({ name: "Reno", state: "Nevada" })] });
    setup();
    await search("Reno");
    expect(screen.getByText("No matches in California.")).toBeInTheDocument();
    expect(options()).toEqual([]);
    expect(input()).not.toHaveAttribute("aria-activedescendant");
  });

  it("falls back to 'Unnamed place'", async () => {
    stubFetch({ features: [feature({})] });
    setup();
    await search("nothing");
    expect(options()[0]).toHaveTextContent("Unnamed place");
  });

  describe("choosing a result", () => {
    it("with the mouse: picks the point and the area's box, then shows the label", async () => {
      const fetch = stubFetch({ features: [OAKLAND, MAIN_ST] });
      const onPick = setup();
      await search("Oakl");
      fireEvent.mouseDown(options()[0]);
      expect(onPick).toHaveBeenCalledExactlyOnceWith({ lon: -122.27, lat: 37.8, bbox: [-122.36, 37.63, -122.11, 37.89] });
      expect(input()).toHaveValue("Oakland, Alameda County");
      expect(screen.queryByRole("listbox")).toBeNull();
      // Setting the label doesn't search again.
      await wait(1000);
      expect(fetch).toHaveBeenCalledOnce();
    });

    it("a point result has no box", async () => {
      stubFetch({ features: [OAKLAND, MAIN_ST] });
      const onPick = setup();
      await search("Main");
      fireEvent.mouseEnter(options()[1]);
      expect(options()[1]).toHaveAttribute("aria-selected", "true");
      expect(options()[0]).toHaveAttribute("aria-selected", "false");
      fireEvent.mouseDown(options()[1]);
      expect(onPick).toHaveBeenCalledExactlyOnceWith({ lon: -122.25, lat: 37.77, bbox: undefined });
    });

    it("blurs the input to dismiss the on-screen keyboard", async () => {
      stubFetch({ features: [OAKLAND] });
      setup();
      input().focus();
      await search("Oakl");
      fireEvent.mouseDown(options()[0]);
      expect(input()).not.toHaveFocus();
    });

    it("skips the blur when nothing has focus", async () => {
      stubFetch({ features: [OAKLAND] });
      const onPick = setup();
      await search("Oakl");
      const spy = vi.spyOn(document, "activeElement", "get").mockReturnValue(null);
      fireEvent.mouseDown(options()[0]);
      spy.mockRestore();
      expect(onPick).toHaveBeenCalledOnce();
    });

    it("keeps the text when it already equals the label", async () => {
      const fetch = stubFetch({ features: [feature({ name: "Berkeley" })] }, { features: [feature({ name: "Berkeley" })] });
      const onPick = setup();
      await search("Berkeley");
      fireEvent.mouseDown(options()[0]);
      expect(input()).toHaveValue("Berkeley");
      expect(onPick).toHaveBeenCalledOnce();
      // The text didn't change, so nothing is pending to skip: typing searches again.
      await search("Berkeley ");
      expect(fetch).toHaveBeenCalledTimes(2);
    });
  });

  describe("keyboard", () => {
    it("arrows move through the list and wrap; Enter picks the active one", async () => {
      stubFetch({ features: [OAKLAND, MAIN_ST] });
      const onPick = setup();
      await search("Oakl");
      const active = () => input().getAttribute("aria-activedescendant");
      expect(active()).toBe(options()[0].id);
      key("ArrowDown");
      expect(active()).toBe(options()[1].id);
      key("ArrowDown");
      expect(active()).toBe(options()[0].id);
      key("ArrowUp");
      expect(active()).toBe(options()[1].id);
      key("ArrowUp");
      expect(active()).toBe(options()[0].id);
      key("ArrowUp");
      fireEvent.submit(input().form!);
      expect(onPick).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ lon: -122.25, lat: 37.77 }));
    });

    it("arrows do nothing without results; other keys are ignored", async () => {
      stubFetch();
      setup();
      key("ArrowDown");
      key("a");
      expect(screen.queryByRole("listbox")).toBeNull();
    });

    it("Escape closes the list, an arrow opens it again", async () => {
      stubFetch({ features: [OAKLAND, MAIN_ST] });
      setup();
      await search("Oakl");
      key("Escape");
      expect(screen.queryByRole("listbox")).toBeNull();
      key("ArrowDown");
      expect(screen.getByRole("listbox")).toBeInTheDocument();
      // Opening doesn't move the active option.
      expect(input().getAttribute("aria-activedescendant")).toBe(options()[0].id);
    });

    it("Escape with nothing open calls onClose", () => {
      stubFetch();
      const onClose = vi.fn();
      setup({ onClose });
      key("Escape");
      expect(onClose).toHaveBeenCalledOnce();
    });

    it("Escape with nothing open and no onClose does nothing", () => {
      stubFetch();
      setup();
      expect(() => key("Escape")).not.toThrow();
    });

    it("Escape clears an error", async () => {
      stubFetch({ status: 500 });
      const onClose = vi.fn();
      setup({ onClose });
      await search("Oakl");
      expect(screen.getByText("Search failed (500)")).toBeInTheDocument();
      key("Escape");
      expect(screen.queryByText("Search failed (500)")).toBeNull();
      expect(onClose).not.toHaveBeenCalled();
    });
  });

  describe("submit", () => {
    it("searches at once and picks a single result", async () => {
      const fetch = stubFetch({ features: [OAKLAND] });
      const onPick = setup();
      type("Oakl");
      fireEvent.submit(input().form!);
      await wait(0);
      expect(fetch).toHaveBeenCalledOnce();
      expect(onPick).toHaveBeenCalledOnce();
      // The debounced search was cancelled.
      await wait(1000);
      expect(fetch).toHaveBeenCalledOnce();
    });

    it("works for short queries too, and shows several results without picking", async () => {
      const fetch = stubFetch({ features: [OAKLAND, MAIN_ST] });
      const onPick = setup();
      type("SF");
      fireEvent.submit(input().form!);
      await wait(0);
      expect(fetch).toHaveBeenCalledOnce();
      expect(options()).toHaveLength(2);
      expect(onPick).not.toHaveBeenCalled();
    });

    it("doesn't pick when the search fails", async () => {
      stubFetch(new Error("offline"));
      const onPick = setup();
      type("SF");
      fireEvent.submit(input().form!);
      await wait(0);
      expect(screen.getByText("offline")).toBeInTheDocument();
      expect(onPick).not.toHaveBeenCalled();
    });

    it("does nothing when empty", () => {
      const fetch = stubFetch();
      setup();
      fireEvent.submit(input().form!);
      type("   ");
      fireEvent.submit(input().form!);
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  describe("errors and cancelling", () => {
    it("shows a generic message for a non-Error failure", async () => {
      stubFetch();
      vi.stubGlobal("fetch", vi.fn(() => Promise.reject("nope")));
      setup();
      await search("Oakl");
      expect(screen.getByText("Search failed")).toBeInTheDocument();
      expect(screen.queryByText("Searching…")).toBeNull();
    });

    it("typing again aborts the old request and shows only the new results", async () => {
      const fetch = stubFetch("pending", { features: [MAIN_ST] });
      setup();
      await search("Oakl");
      await search("Main");
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(fetch.mock.calls[0][1].signal!.aborted).toBe(true);
      // The aborted request shows no error, and the newer one owns the busy state.
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByText(/Aborted/)).toBeNull();
      expect(options().map((o) => o.textContent)).toEqual(["1 Main StAlameda, 94501"]);
      expect(screen.queryByText("Searching…")).toBeNull();
    });

    it("an aborted request doesn't clear the busy state of the newer one", async () => {
      stubFetch("pending", "pending");
      setup();
      await search("Oakl");
      await search("Oakla");
      expect(screen.getByText("Searching…")).toBeInTheDocument();
    });

    it("clearing the box cancels a pending search and closes the list", async () => {
      const fetch = stubFetch({ features: [OAKLAND] }, "pending");
      setup();
      await search("Oakl");
      expect(screen.getByRole("listbox")).toBeInTheDocument();
      type("Oakla");
      await wait(250);
      expect(screen.getByText("Searching…")).toBeInTheDocument();
      type("Oa");
      expect(fetch.mock.calls[1][1].signal!.aborted).toBe(true);
      expect(screen.queryByText("Searching…")).toBeNull();
      expect(screen.queryByRole("listbox")).toBeNull();
      // and a debounced search that hadn't started yet is dropped
      type("Oakl");
      type("");
      await wait(1000);
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("aborts the request on unmount", async () => {
      const fetch = stubFetch("pending");
      const { unmount } = render(<Search onPick={vi.fn()} />);
      await search("Oakl");
      unmount();
      expect(fetch.mock.calls[0][1].signal!.aborted).toBe(true);
    });

    it("unmounting with nothing in flight is fine", () => {
      stubFetch();
      const { unmount } = render(<Search onPick={vi.fn()} />);
      expect(() => unmount()).not.toThrow();
    });
  });

  it("focus reopens earlier results; blur closes them", async () => {
    stubFetch({ features: [OAKLAND] });
    setup();
    fireEvent.focus(input());
    expect(screen.queryByRole("listbox")).toBeNull();
    await search("Oakl");
    fireEvent.blur(input());
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.focus(input());
    expect(screen.getByRole("listbox")).toBeInTheDocument();
  });
});
