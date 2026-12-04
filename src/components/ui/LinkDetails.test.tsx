import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import * as hh from "@/lib/hexhash";
import * as statehash from "@/lib/statehash";
import * as store from "@/state/store";
import type { MapState } from "@/state/store";
import { LinkDetails } from "./LinkDetails";

// Wrapped so single tests can feed the modal what the app never produces itself.
vi.mock("@/state/store", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/state/store")>();
  return { ...real, toSearch: vi.fn(real.toSearch) };
});
vi.mock("@/lib/statehash", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/statehash")>();
  return { ...real, stateBits: vi.fn(real.stateBits) };
});

beforeEach(() => {
  vi.mocked(store.toSearch).mockReset();
  vi.mocked(statehash.stateBits).mockReset();
});

const BASE: MapState = {
  slr: 150,
  storm: 20,
  compare: true,
  cslr: 0,
  cstorm: 100,
  layers: { fldhazd: true, lowfld: false, uncertainty: true },
  opacity: 0.75,
  basemap: "satellite",
  themeMode: "dark",
  theme: "dark",
  units: "ft",
  view: { lon: -122.33, lat: 37.72, zoom: 9.25 },
  probe: { lon: -122.4, lat: 37.8 },
};

function show(state: Partial<MapState> = {}, open = true) {
  const onClose = vi.fn();
  const utils = render(<LinkDetails state={{ ...BASE, ...state }} open={open} onClose={onClose} />);
  const dialog = utils.container.querySelector("dialog")!;
  return { ...utils, onClose, dialog };
}

/** Field label → shown value, from the settings table. */
function fields() {
  return Object.fromEntries(
    screen
      .getAllByRole("row")
      .slice(1)
      .map((r) => [within(r).getByRole("rowheader").textContent, r.querySelectorAll("td")[1].textContent]),
  );
}

/** Label → value for one location block. */
function location(title: string) {
  const section = screen.getByRole("heading", { name: title }).closest("section")!;
  return Object.fromEntries([...section.querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling!.textContent]));
}

describe("LinkDetails", () => {
  it("renders nothing inside the dialog while closed", () => {
    const { dialog } = show({}, false);
    expect(dialog.open).toBe(false);
    expect(dialog).toBeEmptyDOMElement();
  });

  it("opens as a modal and closes again when `open` changes", () => {
    const { dialog, rerender, onClose } = show({}, false);
    const showModal = vi.spyOn(dialog, "showModal");
    const close = vi.spyOn(dialog, "close");
    rerender(<LinkDetails state={BASE} open onClose={onClose} />);
    expect(showModal).toHaveBeenCalledOnce();
    expect(dialog.open).toBe(true);
    expect(screen.getByRole("heading", { name: "What this link holds" })).toBeInTheDocument();
    rerender(<LinkDetails state={BASE} open={false} onClose={onClose} />);
    expect(close).toHaveBeenCalledOnce();
    expect(dialog.open).toBe(false);
  });

  it("leaves a dialog that is already in the requested state alone", () => {
    const { dialog, rerender, onClose } = show({}, false);
    dialog.showModal();
    const showModal = vi.spyOn(dialog, "showModal");
    rerender(<LinkDetails state={BASE} open onClose={onClose} />);
    expect(showModal).not.toHaveBeenCalled();
  });

  it("shows the query string, the map center and the selected point", () => {
    show();
    const qs = store.toSearch(BASE);
    expect(screen.getByText(`?${qs}`)).toBeInTheDocument();
    const p = new URLSearchParams(qs);
    const [clat, clon] = hh.center(p.get("h")!);
    expect(location("Map center")).toEqual({
      "h (HexHash, ~30 cm cell)": p.get("h"),
      Latitude: clat.toFixed(5),
      Longitude: clon.toFixed(5),
    });
    expect(location("Map center").Latitude).toBe("37.72000");
    expect(location("Selected point")).toMatchObject({ "p (HexHash, ~30 cm cell)": p.get("p"), Latitude: "37.80000", Longitude: "-122.40000" });
    expect(screen.getByText(`s=${p.get("s")}`)).toBeInTheDocument();
  });

  it("says when no point is selected", () => {
    show({ probe: null });
    expect(screen.queryByRole("heading", { name: "Selected point" })).toBeNull();
    expect(screen.getByText(/No point selected/)).toHaveTextContent("No point selected, so the link has no p.");
  });

  it("decodes every field of the settings code, with its bits", () => {
    show();
    expect(fields()).toEqual({
      "Format version": "0",
      Zoom: "9.25",
      "Sea level rise": "4.9 ft (150 cm)",
      Storm: "20-year storm",
      "Compare mode": "On",
      "Compare: sea level rise": "0 ft (0 cm)",
      "Compare: storm": "100-year storm",
      Layers: "Flood extent, uncertainty",
      Opacity: "75%",
      Basemap: "Satellite",
      Theme: "Dark",
      Units: "Feet",
    });
    const bits = statehash.stateBits(new URLSearchParams(store.toSearch(BASE)).get("s")!)!;
    const cells = screen.getAllByRole("row").slice(1).map((r) => r.querySelectorAll("td")[0]);
    expect(cells.map((c) => c.textContent)).toEqual(bits.map((b) => b.binary));
    expect(cells[1]).toHaveAttribute("title", `12 bits = ${bits[1].raw}`);
  });

  it.each<[Partial<MapState>, Record<string, string>]>([
    [
      { compare: false, layers: { fldhazd: false, lowfld: false, uncertainty: false }, units: "m", themeMode: "system", basemap: "topo" },
      { "Compare mode": "Off", Layers: "None", Units: "Meters", Theme: "System (viewer's choice)", Basemap: "Topo", "Sea level rise": "1.50 m (150 cm)" },
    ],
    [
      { layers: { fldhazd: false, lowfld: true, uncertainty: false }, themeMode: "light", basemap: "flat", opacity: 0.1 },
      { Layers: "Low-lying", Theme: "Light", Basemap: "Flat", Opacity: "10%" },
    ],
  ])("describes other values (%#)", (state, expected) => {
    show(state);
    expect(fields()).toMatchObject(expected);
  });

  it("reports a settings code it can't decode, and a center it can't read", () => {
    vi.mocked(store.toSearch).mockReturnValue("");
    show();
    expect(screen.getByText("This code could not be decoded.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByText("s=")).toBeInTheDocument();
    expect(location("Map center")).toEqual({ "h (HexHash, ~30 cm cell)": "", Latitude: "—", Longitude: "—" });
  });

  it("shows a blank meaning for a field it doesn't know", () => {
    vi.mocked(statehash.stateBits).mockReturnValue([{ name: "future" as "zoom", bits: 1, raw: 1, binary: "1" }]);
    show();
    const row = screen.getAllByRole("row")[1];
    expect(within(row).getByRole("rowheader")).toHaveTextContent("");
    expect(row.querySelectorAll("td")[1]).toHaveTextContent("");
  });

  describe("closing", () => {
    it("the close button", () => {
      const { onClose } = show();
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(onClose).toHaveBeenCalledOnce();
    });

    it("a click on the backdrop, but not inside", () => {
      const { onClose, dialog } = show();
      fireEvent.click(screen.getByRole("heading", { name: "What this link holds" }));
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.click(dialog);
      expect(onClose).toHaveBeenCalledOnce();
    });

    it("the dialog's own close (Escape)", () => {
      const { onClose, dialog } = show();
      dialog.close();
      expect(onClose).toHaveBeenCalledOnce();
    });
  });
});
