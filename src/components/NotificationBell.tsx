"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import {
  Bell,
  Check,
  Inbox,
  Calendar,
  Zap,
  Wifi,
  Volume2,
  VolumeX,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useUser } from "@clerk/nextjs";
import { useToast } from "@/components/ui/Toast";

interface NotificationItem {
  id: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: string;
  venueId?: string | null;
}

export function NotificationBell() {
  const { isSignedIn } = useUser();
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isMarkingRead, setIsMarkingRead] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(() => {
    if (typeof window === "undefined") return true;
    try {
      const saved = localStorage.getItem("notification-sound-enabled");
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });
  const dropdownRef = useRef<HTMLDivElement>(null);
  const previousUnreadCount = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const { toast } = useToast();
  const undoTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const undoSnapshotRef = useRef<{
    unreadIds: string[];
    unreadCount: number;
  } | null>(null);
  const lastUnreadSnapshotRef = useRef<{
    unreadIds: string[];
    unreadCount: number;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (undoTimeoutRef.current) {
        clearTimeout(undoTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const unread = notifications.filter((n) => !n.read).map((n) => n.id);
    if (unread.length > 0) {
      lastUnreadSnapshotRef.current = {
        unreadIds: unread,
        unreadCount: unreadCount > 0 ? unreadCount : unread.length,
      };
    }
  }, [notifications, unreadCount]);

  useEffect(() => {
    audioRef.current = new Audio("/sounds/notification-chime.mp3");
  }, []);

  const fetchNotifications = useCallback(async () => {
    if (!isSignedIn) return;
    try {
      const res = await fetch("/api/user/notifications", { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setNotifications(data.notifications || []);
        setUnreadCount(data.unreadCount || 0);
      }
    } catch (e) {
      console.error("Failed to fetch notifications:", e);
    }
  }, [isSignedIn]);

  // Poll for new notifications every 20 seconds when signed in
  useEffect(() => {
    if (!isSignedIn) return;
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 20000);
    return () => clearInterval(interval);
  }, [fetchNotifications, isSignedIn]);

  useEffect(() => {
    if (
      unreadCount > previousUnreadCount.current &&
      soundEnabled &&
      audioRef.current
    ) {
      audioRef.current.play().catch(() => {});
    }

    previousUnreadCount.current = unreadCount;
  }, [unreadCount, soundEnabled]);

  // Handle outside clicks to close the dropdown
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [isOpen]);
  const toggleSound = () => {
    const next = !soundEnabled;

    setSoundEnabled(next);

    localStorage.setItem("notification-sound-enabled", String(next));
  };

  const handleUndo = useCallback(() => {
    if (!undoSnapshotRef.current) return;
    const { unreadIds, unreadCount: prevCount } = undoSnapshotRef.current;

    if (undoTimeoutRef.current) {
      clearTimeout(undoTimeoutRef.current);
      undoTimeoutRef.current = null;
    }
    undoSnapshotRef.current = null;

    setNotifications((prev) =>
      prev.map((n) => (unreadIds.includes(n.id) ? { ...n, read: false } : n)),
    );
    setUnreadCount(prevCount);

    fetch("/api/user/notifications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "markAsUnread", ids: unreadIds }),
    }).catch(() => {});
  }, []);

  const markAllAsRead = async (showToast = true) => {
    if (isMarkingRead) return;
    setIsMarkingRead(true);

    const prevCount = unreadCount;
    const prevNotifications = notifications;

    const unreadIds = notifications.filter((n) => !n.read).map((n) => n.id);

    const snapshotIds =
      unreadIds.length > 0
        ? unreadIds
        : lastUnreadSnapshotRef.current?.unreadIds || [];
    const snapshotCount =
      prevCount > 0
        ? prevCount
        : lastUnreadSnapshotRef.current?.unreadCount || snapshotIds.length;

    setUnreadCount(0);
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));

    if (showToast && (snapshotIds.length > 0 || snapshotCount > 0)) {
      if (undoTimeoutRef.current) {
        clearTimeout(undoTimeoutRef.current);
      }

      undoSnapshotRef.current = {
        unreadIds: snapshotIds,
        unreadCount: Math.max(1, snapshotCount),
      };

      undoTimeoutRef.current = setTimeout(() => {
        undoSnapshotRef.current = null;
        undoTimeoutRef.current = null;
      }, 5000);

      toast(
        "All notifications marked as read",
        "success",
        {
          label: "Undo",
          onClick: handleUndo,
        },
        5,
      );
    }

    try {
      const res = await fetch("/api/user/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "markAsRead" }),
      });
      if (!res.ok) {
        setUnreadCount(Math.max(0, prevCount));
        setNotifications(prevNotifications);
        if (undoTimeoutRef.current) {
          clearTimeout(undoTimeoutRef.current);
          undoTimeoutRef.current = null;
        }
        undoSnapshotRef.current = null;
      }
    } catch (e) {
      console.error("Failed to mark notifications as read:", e);
      setUnreadCount(Math.max(0, prevCount));
      setNotifications(prevNotifications);
      if (undoTimeoutRef.current) {
        clearTimeout(undoTimeoutRef.current);
        undoTimeoutRef.current = null;
      }
      undoSnapshotRef.current = null;
    } finally {
      setIsMarkingRead(false);
    }
  };

  const clearAllNotifications = async () => {
    if (isClearing) return;
    setIsClearing(true);

    if (undoTimeoutRef.current) {
      clearTimeout(undoTimeoutRef.current);
      undoTimeoutRef.current = null;
    }
    undoSnapshotRef.current = null;

    const prevNotifications = notifications;
    const prevUnreadCount = unreadCount;

    setNotifications([]);
    setUnreadCount(0);

    try {
      const res = await fetch("/api/user/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "clearAll" }),
      });
      if (!res.ok) {
        setNotifications(prevNotifications);
        setUnreadCount(prevUnreadCount);
      }
    } catch (e) {
      console.error("Failed to clear notifications:", e);
      setNotifications(prevNotifications);
      setUnreadCount(prevUnreadCount);
    } finally {
      setIsClearing(false);
    }
  };

  // Mark all as read when opening the panel to ensure badge count clears immediately
  const handleToggleOpen = () => {
    const nextState = !isOpen;
    setIsOpen(nextState);
    if (nextState && unreadCount > 0) {
      markAllAsRead(false);
    }
  };

  const dismissNotification = async (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const target = notifications.find((n) => n.id === id);
    const wasUnread = target ? !target.read : false;

    setNotifications((prev) => prev.filter((n) => n.id !== id));
    if (wasUnread) {
      setUnreadCount((prev) => Math.max(0, prev - 1));
    }

    try {
      const res = await fetch("/api/user/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "dismiss", id }),
      });
      if (!res.ok) {
        if (target) {
          setNotifications((prev) =>
            [...prev, target].sort(
              (a, b) =>
                new Date(b.createdAt).getTime() -
                new Date(a.createdAt).getTime(),
            ),
          );
        }
        if (wasUnread) {
          setUnreadCount((prev) => prev + 1);
        }
      }
    } catch (err) {
      console.error("Failed to dismiss notification:", err);
      if (target) {
        setNotifications((prev) =>
          [...prev, target].sort(
            (a, b) =>
              new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
          ),
        );
      }
      if (wasUnread) {
        setUnreadCount((prev) => prev + 1);
      }
    }
  };

  const getNotificationIcon = (title: string, body: string) => {
    const combined = `${title} ${body}`.toLowerCase();
    if (combined.includes("seat") || combined.includes("available"))
      return <Zap className="w-4 h-4 text-orange-400" />;
    if (combined.includes("booking") || combined.includes("reservation"))
      return <Calendar className="w-4 h-4 text-blue-400" />;
    if (combined.includes("wifi") || combined.includes("internet"))
      return <Wifi className="w-4 h-4 text-emerald-400" />;
    return <Bell className="w-4 h-4 text-indigo-400" />;
  };

  const formatTimeAgo = (dateStr: string) => {
    const time = new Date(dateStr).getTime();
    if (!Number.isFinite(time)) return "";
    const now = new Date();
    const diffMs = now.getTime() - time;
    if (diffMs < 0) return "Just now";
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 1) return "Just now";
    if (diffMins < 60) return `${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `${diffHours}h ago`;
    return new Date(dateStr).toLocaleDateString([], {
      month: "short",
      day: "numeric",
    });
  };

  return (
    <div className="relative" ref={dropdownRef}>
      <button
        onClick={handleToggleOpen}
        className={`relative p-2 border cursor-pointer rounded-xl transition-all active:scale-95 ${
          isOpen
            ? "bg-indigo-600 border-indigo-400 text-white shadow-lg shadow-indigo-500/20"
            : "bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-[var(--primary-accent)] hover:text-white"
        }`}
        title="Notifications"
        aria-label="Open notifications menu"
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-controls="notification-drawer"
      >
        <Bell className="w-4 h-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 bg-red-500 text-white text-[9px] font-black rounded-full border-2 border-white dark:border-zinc-950 flex items-center justify-center animate-pulse">
            {unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          id="notification-drawer"
          role="menu"
          className="absolute top-full right-0 mt-2 w-80 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl shadow-2xl z-[60] overflow-hidden animate-in slide-in-from-top-2 duration-150"
        >
          <div className="flex items-center justify-between p-4 border-b border-zinc-100 dark:border-zinc-800">
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-black uppercase tracking-widest text-zinc-800 dark:text-zinc-200">
                Notifications {unreadCount > 0 ? `(${unreadCount})` : ""}
              </h3>
              {unreadCount > 0 && (
                <span
                  className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20"
                  aria-label={`${unreadCount} unread notifications`}
                  data-testid="unread-badge-counter"
                >
                  {unreadCount}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={toggleSound}
                className="p-1 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800"
                title={
                  soundEnabled ? "Mute notifications" : "Unmute notifications"
                }
              >
                {soundEnabled ? (
                  <Volume2 className="w-4 h-4" />
                ) : (
                  <VolumeX className="w-4 h-4" />
                )}
              </button>

              {(unreadCount > 0 || notifications.length > 0) && (
                <button
                  onClick={() => markAllAsRead(true)}
                  disabled={isMarkingRead}
                  className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-indigo-500 hover:text-indigo-400 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Mark all as read"
                  aria-label="Mark all as read"
                >
                  <Check className="w-3 h-3" />
                  Mark all as read
                </button>
              )}

              {notifications.length > 0 && (
                <button
                  onClick={clearAllNotifications}
                  disabled={isClearing}
                  className="flex items-center gap-1 text-[10px] font-black uppercase tracking-wider text-red-500 hover:text-red-400 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Clear all notifications"
                  aria-label="Clear all notifications"
                >
                  <Trash2 className="w-3 h-3" />
                  Clear All
                </button>
              )}
            </div>
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-zinc-100 dark:divide-zinc-800 scrollbar-thin">
            {notifications.length > 0 ? (
              notifications.map((n) => (
                <div
                  key={n.id}
                  className={`p-4 flex gap-3 transition-colors ${
                    !n.read
                      ? "bg-indigo-500/5 dark:bg-indigo-500/10"
                      : "hover:bg-zinc-50 dark:hover:bg-zinc-800/50"
                  }`}
                >
                  <div className="p-2 rounded-xl bg-zinc-100 dark:bg-zinc-800 shrink-0 self-start">
                    {getNotificationIcon(n.title, n.body)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-1">
                      <h4 className="text-xs font-bold text-zinc-900 dark:text-zinc-50 truncate">
                        {n.title}
                      </h4>
                      <button
                        onClick={(e) => dismissNotification(n.id, e)}
                        className="p-0.5 rounded text-zinc-400 hover:text-red-500 dark:hover:text-red-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors shrink-0"
                        title="Dismiss"
                        aria-label={`Dismiss notification ${n.title}`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                    <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400 leading-normal break-words">
                      {n.body}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[9px] font-bold text-zinc-400 dark:text-zinc-500 uppercase tracking-wider">
                        {formatTimeAgo(n.createdAt)}
                      </span>
                      {n.venueId && (
                        <Link
                          href={`/venues/${n.venueId}`}
                          onClick={() => setIsOpen(false)}
                          className="text-[9px] font-black uppercase tracking-wider text-indigo-500 hover:underline"
                        >
                          View Workspace
                        </Link>
                      )}
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="p-8 flex flex-col items-center justify-center text-center">
                <Inbox className="w-8 h-8 text-zinc-300 dark:text-zinc-700 mb-2" />
                <p className="text-xs text-zinc-500 dark:text-zinc-500">
                  All caught up! 🎉
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
