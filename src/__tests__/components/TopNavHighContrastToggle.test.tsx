import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { TopNav } from "@/components/TopNav";
import { HIGH_CONTRAST_STORAGE_KEY } from "@/components/HighContrastToggle";

jest.mock("@clerk/nextjs", () => ({
  useUser: () => ({ isLoaded: true, isSignedIn: false, user: null }),
  useClerk: () => ({ signOut: jest.fn() }),
}));

jest.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
}));

jest.mock("@/components/ReactiveUserButton", () => ({
  ReactiveUserButton: () => <div data-testid="reactive-user-button" />,
}));
jest.mock("@/components/ThemeToggle", () => ({
  ThemeToggle: () => <div data-testid="theme-toggle" />,
}));
jest.mock("@/components/NotificationBell", () => ({
  NotificationBell: () => <div data-testid="notification-bell" />,
}));
jest.mock("@/components/Header/StreakBadge", () => ({
  StreakBadge: () => <div data-testid="streak-badge" />,
}));
jest.mock("@/components/chat/ChatUnreadBadge", () => ({
  ChatUnreadBadge: () => <div data-testid="chat-unread-badge" />,
}));
jest.mock("@/components/OfflineSyncProgressBar", () => ({
  OfflineSyncProgressBar: () => <div data-testid="offline-sync-progress-bar" />,
}));
jest.mock("@/components/NetworkStatusPill", () => ({
  NetworkStatusPill: () => <div data-testid="network-status-pill" />,
}));
jest.mock("@/components/sync/OfflineSyncStatusBadge", () => ({
  OfflineSyncStatusBadge: () => <div data-testid="offline-sync-status-badge" />,
}));
jest.mock("@/components/offline/OfflineConflictBadge", () => ({
  OfflineConflictBadge: () => <div data-testid="offline-conflict-badge" />,
}));
jest.mock("@/components/Header/StorageUsageWarningBadge", () => ({
  StorageUsageWarningBadge: () => (
    <div data-testid="storage-usage-warning-badge" />
  ),
}));
jest.mock("@/components/navigation/OfflineDraftCountBadge", () => ({
  OfflineDraftCountBadge: () => <div data-testid="offline-draft-count-badge" />,
}));
jest.mock("@/components/navigation/BatterySaverIndicator", () => ({
  BatterySaverIndicator: () => <div data-testid="battery-saver-indicator" />,
}));
jest.mock("@/components/ui/QuickSearchTrigger", () => ({
  QuickSearchTrigger: () => <div data-testid="quick-search-trigger" />,
}));
jest.mock("@/components/analytics/LanternPowerRing", () => ({
  LanternPowerRing: () => <div data-testid="lantern-power-ring" />,
}));

describe("TopNav HighContrastToggle integration (#9720)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.classList.remove("high-contrast");
    document.documentElement.removeAttribute("data-high-contrast");
  });

  it("renders the high-contrast toggle in TopNav and toggles instantly without reload", () => {
    render(<TopNav />);

    const toggle = screen.getByRole("switch", { name: /high contrast/i });
    expect(toggle).toHaveAttribute("id", "topnav-high-contrast-toggle");
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(document.documentElement.classList.contains("high-contrast")).toBe(
      false,
    );

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(document.documentElement.classList.contains("high-contrast")).toBe(
      true,
    );
    expect(document.documentElement.getAttribute("data-high-contrast")).toBe(
      "true",
    );
    expect(window.localStorage.getItem(HIGH_CONTRAST_STORAGE_KEY)).toBe("true");
  });

  it("restores persisted high-contrast preference from localStorage across mounts", () => {
    window.localStorage.setItem(HIGH_CONTRAST_STORAGE_KEY, "true");

    render(<TopNav />);

    const toggle = screen.getByRole("switch", { name: /high contrast/i });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(document.documentElement.classList.contains("high-contrast")).toBe(
      true,
    );
    expect(document.documentElement.getAttribute("data-high-contrast")).toBe(
      "true",
    );
  });
});
