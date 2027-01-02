import React from "react";
import { render, fireEvent } from "@testing-library/react";
import FloorPlanViewer3D, {
  type SeatProps,
} from "@/components/floorplan/FloorPlanViewer3D";

/** What the next click's ray hits. */
let mockHits: { instanceId: number }[] = [];

// three.js ships as ES modules, which Jest cannot load here. This stand-in
// accepts any use of it, so the real renderer runs; only the raycast is scripted.
jest.mock("three", () => {
  const fake = (): unknown => {
    const members = new Map<string | symbol, unknown>();
    return new Proxy(function () {}, {
      get: (_, key) => {
        if (key === Symbol.toPrimitive) return () => 1;
        if (!members.has(key)) members.set(key, fake());
        return members.get(key);
      },
      apply: () => fake(),
      construct: () => fake() as object,
    });
  };
  const known: Record<string | symbol, unknown> = {
    __esModule: true,
    Raycaster: function () {
      return { setFromCamera() {}, intersectObject: () => mockHits };
    },
  };
  return new Proxy(known, {
    get: (target, key) => (key in target ? target[key] : fake()),
  });
});

const desk = {
  type: "HOT_DESK" as const,
  y: 10,
  width: 40,
  height: 40,
  amenities: [],
};

const seats: SeatProps[] = [
  { ...desk, id: "free", seatNumber: "D1", x: 10, available: true },
  { ...desk, id: "taken", seatNumber: "D2", x: 60, available: false },
];

const otherHold = {
  heldBy: "user-bob",
  heldByName: "Bob",
  expiresAt: Date.now() + 180_000,
  isSelf: false,
  remainingSeconds: 180,
};

/** Clicks the canvas with the ray hitting `seatId`, or nothing when `null`. */
function clickCanvas(
  seatId: string | null,
  activeHolds: Record<string, typeof otherHold> = {},
) {
  const onSelectSeat = jest.fn();
  const onHeldSeatClick = jest.fn();
  const instanceId = seats.findIndex((seat) => seat.id === seatId);
  mockHits = seatId === null ? [] : [{ instanceId }];

  const { container } = render(
    <FloorPlanViewer3D
      seats={seats}
      selectedSeat="free"
      onSelectSeat={onSelectSeat}
      onHeldSeatClick={onHeldSeatClick}
      activeHolds={activeHolds}
    />,
  );
  fireEvent.click(container.querySelector("canvas[aria-hidden]")!);

  return { onSelectSeat, onHeldSeatClick };
}

describe("FloorPlanViewer3D canvas clicks", () => {
  it("keeps the current selection when a taken seat is clicked", () => {
    const { onSelectSeat, onHeldSeatClick } = clickCanvas("taken");

    expect(onSelectSeat).not.toHaveBeenCalled();
    expect(onHeldSeatClick).not.toHaveBeenCalled();
  });

  it("reports a hold on an unavailable seat instead of clearing the selection", () => {
    const { onSelectSeat, onHeldSeatClick } = clickCanvas("taken", {
      taken: otherHold,
    });

    expect(onSelectSeat).not.toHaveBeenCalled();
    expect(onHeldSeatClick).toHaveBeenCalledWith(
      expect.objectContaining({ id: "taken" }),
      { heldByName: "Bob", remainingSeconds: 180 },
    );
  });

  it("clears the selection when the empty floor is clicked", () => {
    const { onSelectSeat } = clickCanvas(null);

    expect(onSelectSeat).toHaveBeenCalledWith(null);
  });

  it("selects an available seat", () => {
    const { onSelectSeat } = clickCanvas("free");

    expect(onSelectSeat).toHaveBeenCalledWith("free");
  });
});
