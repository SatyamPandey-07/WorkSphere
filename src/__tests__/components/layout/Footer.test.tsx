import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { Footer } from "@/components/layout/Footer";
import { HIGH_CONTRAST_STORAGE_KEY } from "@/components/HighContrastToggle";

describe("Footer Component", () => {
  const originalCommitSha = process.env.NEXT_PUBLIC_GIT_COMMIT_SHA;
  const originalVercelSha = process.env.VERCEL_GIT_COMMIT_SHA;

  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_GIT_COMMIT_SHA;
    delete process.env.VERCEL_GIT_COMMIT_SHA;
    localStorage.clear();
    document.documentElement.className = "";
    document.documentElement.removeAttribute("data-high-contrast");

    window.matchMedia = jest.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));
  });

  afterEach(() => {
    if (originalCommitSha === undefined) {
      delete process.env.NEXT_PUBLIC_GIT_COMMIT_SHA;
    } else {
      process.env.NEXT_PUBLIC_GIT_COMMIT_SHA = originalCommitSha;
    }
    if (originalVercelSha === undefined) {
      delete process.env.VERCEL_GIT_COMMIT_SHA;
    } else {
      process.env.VERCEL_GIT_COMMIT_SHA = originalVercelSha;
    }
    localStorage.clear();
    document.documentElement.className = "";
    document.documentElement.removeAttribute("data-high-contrast");
  });

  it("renders the footer landmark with navigation label", () => {
    render(<Footer />);
    const footer = screen.getByRole("contentinfo");
    expect(footer).toBeInTheDocument();
    expect(footer).toHaveAttribute("aria-label", "Footer Navigation");
  });

  it("renders the active app version badge", () => {
    render(<Footer />);
    const versionBadge = screen.getByText("v0.1.0");
    expect(versionBadge).toBeInTheDocument();
    expect(versionBadge).not.toHaveAttribute("title");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("displays a tooltip with the short git commit SHA on the version badge when configured", () => {
    process.env.NEXT_PUBLIC_GIT_COMMIT_SHA =
      "427ddac199887766554433221100ffeeddccbbaa";

    render(<Footer />);
    const versionBadge = screen.getByText("v0.1.0");
    expect(versionBadge).toHaveAttribute("title", "Commit 427ddac");
    expect(versionBadge).toHaveAttribute("data-commit-sha", "427ddac");
    expect(versionBadge).toHaveAttribute(
      "aria-label",
      "Application version v0.1.0 (commit 427ddac)",
    );
    expect(screen.getByRole("tooltip")).toHaveTextContent("Commit 427ddac");
  });

  it("renders the High Contrast switch in footer", () => {
    render(<Footer />);
    const switchControl = screen.getByRole("switch", {
      name: /high contrast/i,
    });
    expect(switchControl).toBeInTheDocument();
    expect(screen.getByText("High Contrast")).toBeInTheDocument();
  });

  it("toggles high contrast mode on click and adds data-high-contrast to <html>", () => {
    render(<Footer />);
    const switchControl = screen.getByRole("switch", {
      name: /high contrast/i,
    });
    expect(switchControl).toHaveAttribute("aria-checked", "false");
    expect(
      document.documentElement.getAttribute("data-high-contrast"),
    ).toBeNull();

    // Toggle ON
    fireEvent.click(switchControl);

    expect(switchControl).toHaveAttribute("aria-checked", "true");
    expect(document.documentElement.getAttribute("data-high-contrast")).toBe(
      "true",
    );
    expect(document.documentElement.classList.contains("high-contrast")).toBe(
      true,
    );
    expect(localStorage.getItem(HIGH_CONTRAST_STORAGE_KEY)).toBe("true");

    // Toggle OFF
    fireEvent.click(switchControl);

    expect(switchControl).toHaveAttribute("aria-checked", "false");
    expect(
      document.documentElement.getAttribute("data-high-contrast"),
    ).toBeNull();
    expect(document.documentElement.classList.contains("high-contrast")).toBe(
      false,
    );
    expect(localStorage.getItem(HIGH_CONTRAST_STORAGE_KEY)).toBe("false");
  });

  it("initializes switch state from localStorage when already enabled", () => {
    localStorage.setItem(HIGH_CONTRAST_STORAGE_KEY, "true");

    render(<Footer />);
    const switchControl = screen.getByRole("switch", {
      name: /high contrast/i,
    });
    expect(switchControl).toHaveAttribute("aria-checked", "true");
    expect(document.documentElement.getAttribute("data-high-contrast")).toBe(
      "true",
    );
    expect(document.documentElement.classList.contains("high-contrast")).toBe(
      true,
    );
  });
});
