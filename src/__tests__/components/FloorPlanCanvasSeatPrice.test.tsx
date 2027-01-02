import React from "react";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { FloorPlanCanvas, type Seat2D } from "@/components/venue/FloorPlanCanvas";

const seat: Seat2D = {
  id: "seat_a1",
  label: "A1",
  row: 0,
  col: 0,
  x: 50,
  y: 50,
  status: "available",
};

describe("FloorPlanCanvas seat price", () => {
  it("shows a free seat as $0 everywhere", () => {
    render(<FloorPlanCanvas seats={[{ ...seat, price: 0 }]} />);

    const button = screen.getByTestId("seat-seat_a1");
    expect(button).toHaveAccessibleName(/\$0\/hr/);
    expect(button).toHaveTextContent("A1$0");
    expect(screen.getByText("$0/hr")).toBeInTheDocument();
  });

  it("uses $15 in the label and details when the price is missing", () => {
    render(<FloorPlanCanvas seats={[seat]} />);

    const button = screen.getByTestId("seat-seat_a1");
    expect(button).toHaveAccessibleName(/\$15\/hr/);
    expect(button).not.toHaveTextContent("$");
    expect(screen.getByText("$15/hr")).toBeInTheDocument();
  });
});
