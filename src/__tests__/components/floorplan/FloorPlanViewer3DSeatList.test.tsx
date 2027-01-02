import React from "react";
import { render, screen, fireEvent, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import FloorPlanViewer3D, {
  type SeatProps,
} from "@/components/floorplan/FloorPlanViewer3D";
import { FloorplanRenderer } from "@/lib/floorplan/floorplanRenderer";

const mockPan = jest.fn();
const mockZoom = jest.fn();
const mockResetView = jest.fn();

jest.mock("@/lib/floorplan/floorplanRenderer", () => ({
  FloorplanRenderer: jest.fn(),
}));

const workingRenderer = () => ({
  setSeats: jest.fn(),
  setSelectedSeat: jest.fn(),
  setAccessibleNavigation: jest.fn(),
  setNavigationRoute: jest.fn(),
  pan: mockPan,
  zoom: mockZoom,
  resetView: mockResetView,
  destroy: jest.fn(),
});

const seat = { x: 10, y: 10, width: 40, height: 40, amenities: [] };

const seats: SeatProps[] = [
  { ...seat, id: "s1", seatNumber: "D1", type: "HOT_DESK", available: true },
  { ...seat, id: "s2", seatNumber: "D2", type: "FIXED_DESK", available: true },
  { ...seat, id: "s3", seatNumber: "M1", type: "MEETING_ROOM", available: false },
  { ...seat, id: "s4", seatNumber: "P1", type: "PHONE_BOOTH", available: false },
];

function renderViewer() {
  const onSelectSeat = jest.fn();
  const onHeldSeatClick = jest.fn();
  render(
    <FloorPlanViewer3D
      seats={seats}
      selectedSeat="s2"
      onSelectSeat={onSelectSeat}
      onHeldSeatClick={onHeldSeatClick}
      activeHolds={{
        s4: {
          heldBy: "user-bob",
          heldByName: "Bob",
          expiresAt: Date.now() + 180_000,
          isSelf: false,
          remainingSeconds: 180,
        },
      }}
    />,
  );
  return { onSelectSeat, onHeldSeatClick };
}

const seatButton = (number: string) =>
  within(screen.getByRole("group", { name: "Seats" })).getByRole("button", {
    name: new RegExp(`^${number} `),
  });

describe("FloorPlanViewer3D keyboard seat selection", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(FloorplanRenderer).mockImplementation(
      () => workingRenderer() as unknown as FloorplanRenderer,
    );
  });

  it("lists every seat with number, type and state beside the 3D view", () => {
    renderViewer();

    const list = screen.getByRole("group", { name: "Seats" });
    expect(list.closest("details")).toContainElement(
      screen.getByText("Choose a seat from a list"),
    );
    expect(
      within(list)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual([
      "D1 · hot desk · Available",
      "D2 · fixed desk · Selected",
      "M1 · meeting room · Occupied",
      "P1 · phone booth · Held by Bob",
    ]);
    expect(seatButton("D2")).toHaveAttribute("aria-pressed", "true");
    expect(seatButton("D1")).toHaveAttribute("aria-pressed", "false");
  });

  it("keeps a taken seat focusable but does nothing when it is pressed", () => {
    const { onSelectSeat, onHeldSeatClick } = renderViewer();
    const taken = seatButton("M1");

    taken.focus();
    expect(taken).toHaveFocus();
    expect(taken).toHaveAttribute("aria-disabled", "true");

    fireEvent.click(taken);
    expect(onSelectSeat).not.toHaveBeenCalled();
    expect(onHeldSeatClick).not.toHaveBeenCalled();
  });

  it("selects a free seat and reports a held one", () => {
    const { onSelectSeat, onHeldSeatClick } = renderViewer();

    fireEvent.click(seatButton("D1"));
    expect(onSelectSeat).toHaveBeenCalledWith("s1");

    fireEvent.click(seatButton("P1"));
    expect(onSelectSeat).toHaveBeenCalledTimes(1);
    expect(onHeldSeatClick).toHaveBeenCalledWith(
      expect.objectContaining({ id: "s4" }),
      { heldByName: "Bob", remainingSeconds: 180 },
    );
  });

  it("leaves pan and zoom keys alone while a seat button has focus", () => {
    renderViewer();

    for (const key of ["ArrowDown", "ArrowLeft", "+", "-", "0"]) {
      // `true` means the default action (e.g. scrolling) was not prevented.
      expect(fireEvent.keyDown(seatButton("D1"), { key })).toBe(true);
    }
    expect(mockPan).not.toHaveBeenCalled();
    expect(mockZoom).not.toHaveBeenCalled();
    expect(mockResetView).not.toHaveBeenCalled();

    const viewer = screen.getByRole("region", { name: /floorplan viewer/ });
    fireEvent.keyDown(viewer, { key: "ArrowDown" });
    fireEvent.keyDown(viewer, { key: "+" });
    expect(mockPan).toHaveBeenCalledWith(0, -0.8);
    expect(mockZoom).toHaveBeenCalledWith(0.9);
  });

  it("still clears the selection with Escape from a seat button", () => {
    const { onSelectSeat } = renderViewer();

    fireEvent.keyDown(seatButton("D2"), { key: "Escape" });

    expect(onSelectSeat).toHaveBeenCalledWith(null);
  });

  it("shows the same single list without the disclosure when 3D fails", () => {
    jest.mocked(FloorplanRenderer).mockImplementation(() => {
      throw new Error("no WebGL");
    });

    renderViewer();

    const list = screen.getByRole("group", { name: "Seats" });
    expect(list.closest("details")).toBeNull();
    expect(within(list).getAllByRole("button")).toHaveLength(seats.length);
    expect(
      screen.queryByText("Choose a seat from a list"),
    ).not.toBeInTheDocument();
    expect(fireEvent.keyDown(seatButton("D1"), { key: "ArrowDown" })).toBe(true);
  });
});
