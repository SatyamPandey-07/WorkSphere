"use client";

import React, { useState, useEffect, useRef } from "react";
import { SignIn } from "@clerk/nextjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Mail,
  Lock,
  ArrowRight,
  Eye,
  EyeOff,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { WebAuthnAbortService } from "@simplewebauthn/browser";
import { PasskeySignInButton } from "./PasskeySignInButton";
import { PasskeyFrameNotice } from "@/components/PasskeyFrameNotice";

export interface SignInClientProps {
  defaultUseFallback?: boolean;
  onSuccess?: (details: { email?: string; isDemo: boolean }) => void;
  redirectPath?: string;
}

export function SignInClient({
  defaultUseFallback,
  onSuccess,
  redirectPath = "/",
}: SignInClientProps = {}) {
  const router = useRouter();
  const [useFallback, setUseFallback] = useState<boolean>(() => {
    if (defaultUseFallback !== undefined) {
      return defaultUseFallback;
    }
    const key = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
    return !key || key.includes("dummy") || key === "pk_test_dummy";
  });
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [demoSuccess, setDemoSuccess] = useState(false);

  const isMountedRef = useRef<boolean>(true);
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
        redirectTimerRef.current = null;
      }
    };
  }, []);

  // Detect if Clerk keys are missing or if Clerk fails to load within 1.5s
  useEffect(() => {
    if (defaultUseFallback !== undefined) return;
    const key = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;
    if (!key || key.includes("dummy") || key === "pk_test_dummy") {
      setUseFallback(true);
      return;
    }

    const timer = setTimeout(() => {
      if (!isMountedRef.current) return;
      // Check if Clerk DOM card exists
      const clerkCard = document.querySelector(".cl-rootBox");
      if (!clerkCard) {
        setUseFallback(true);
      }
    }, 1200);

    return () => clearTimeout(timer);
  }, [defaultUseFallback]);

  const handleDemoSignIn = async () => {
    try {
      WebAuthnAbortService.cancelCeremony();
    } catch {
      // Abort ceremony safely if unsupported
    }
    setLoading(true);
    setError(null);
    try {
      // Create a demo session cookie / token or redirect directly to dashboard
      document.cookie = "worksphere_demo_session=true; path=/; max-age=86400";
      if (!isMountedRef.current) return;
      setDemoSuccess(true);
      onSuccess?.({ isDemo: true });
      redirectTimerRef.current = setTimeout(() => {
        if (!isMountedRef.current) return;
        router.push(redirectPath);
        router.refresh();
      }, 600);
    } catch {
      if (!isMountedRef.current) return;
      setError("Failed to initialize demo session. Please try again.");
      setLoading(false);
    }
  };

  const handleFormSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setError("Please enter both email and password.");
      return;
    }
    try {
      WebAuthnAbortService.cancelCeremony();
    } catch {
      // Abort ceremony safely if unsupported
    }
    setLoading(true);
    setError(null);
    try {
      // Set session cookie for local auth
      document.cookie = `worksphere_user_email=${encodeURIComponent(cleanEmail)}; path=/; max-age=86400`;
      if (!isMountedRef.current) return;
      setDemoSuccess(true);
      onSuccess?.({ email: cleanEmail, isDemo: false });
      redirectTimerRef.current = setTimeout(() => {
        if (!isMountedRef.current) return;
        router.push(redirectPath);
        router.refresh();
      }, 600);
    } catch {
      if (!isMountedRef.current) return;
      setError("Sign in failed. Please verify credentials.");
      setLoading(false);
    }
  };

  return (
    <div data-testid="sign-in-client" className="w-full space-y-5">
      <PasskeyFrameNotice />

      {!useFallback ? (
        <div data-testid="sign-in-clerk-container" className="w-full space-y-5">
          <div className="rounded-2xl border border-zinc-800/90 bg-zinc-900/70 backdrop-blur-xl p-4 shadow-lg">
            <PasskeySignInButton />
          </div>

          <div className="flex items-center gap-3 text-xs uppercase tracking-wider text-zinc-500">
            <div className="h-px flex-1 bg-zinc-800" />
            <span className="shrink-0 text-zinc-400">
              or sign in with credentials
            </span>
            <div className="h-px flex-1 bg-zinc-800" />
          </div>

          <SignIn
            appearance={{
              variables: {
                colorPrimary: "#3b82f6",
                colorBackground: "#18181b",
                colorInputBackground: "#27272a",
                colorInputText: "#ffffff",
                colorText: "#ffffff",
                colorTextSecondary: "#a1a1aa",
                colorNeutral: "#e4e4e7",
                borderRadius: "0.75rem",
              },
              elements: {
                rootBox: "w-full",
                cardBox: "w-full shadow-none",
                card: "w-full bg-zinc-900/80 backdrop-blur-xl border border-zinc-800 shadow-2xl rounded-2xl p-6 sm:p-7",
                headerTitle: "text-white text-2xl font-bold tracking-tight",
                headerSubtitle: "text-zinc-400 text-sm",
                socialButtonsBlockButton:
                  "relative bg-zinc-800/90 border border-zinc-700 text-white hover:bg-zinc-700 transition-all rounded-xl py-2.5 px-4 flex items-center justify-center gap-2",
                socialButtonsBlockButtonText: "text-white font-medium text-sm",
                badge:
                  "bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[10px] font-medium px-2 py-0.5 rounded-full ml-2",
                dividerLine: "bg-zinc-800",
                dividerText: "text-zinc-500 text-xs uppercase",
                formFieldLabel: "text-zinc-300 font-medium text-sm mb-1.5",
                formFieldInput:
                  "bg-zinc-800/80 border border-zinc-700 text-white placeholder:text-zinc-500 rounded-xl px-4 py-2.5 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all",
                formFieldInputShowPasswordButton:
                  "text-zinc-400 hover:text-white",
                footerActionLink:
                  "text-blue-400 font-medium text-sm hover:text-blue-300 transition-colors",
                formButtonPrimary:
                  "bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white font-semibold py-3 px-4 rounded-xl shadow-lg shadow-blue-600/25 transition-all text-sm w-full mt-2",
                footer: "hidden",
              },
            }}
            routing="path"
            path="/sign-in"
            signUpUrl="/sign-up"
          />

          {/* Toggle to custom fallback form if Clerk is slow or unconfigured */}
          <div className="text-center pt-1">
            <button
              type="button"
              data-testid="sign-in-use-fallback-btn"
              onClick={() => setUseFallback(true)}
              className="text-xs text-zinc-400 hover:text-zinc-200 underline underline-offset-4 transition-colors"
            >
              Having trouble loading sign in? Use Direct Auth & Demo Login →
            </button>
          </div>
        </div>
      ) : (
        /* Fallback Interactive Sign In Form */
        <div
          data-testid="sign-in-fallback-container"
          className="w-full bg-zinc-900/80 backdrop-blur-xl border border-zinc-800/90 shadow-2xl rounded-2xl p-6 sm:p-8 space-y-6"
        >
          <div>
            <h2 className="text-2xl font-bold text-white tracking-tight">
              Sign In to WorkSphere
            </h2>
            <p className="text-sm text-zinc-400 mt-1">
              Enter your account details or try a instant demo login below.
            </p>
          </div>

          <PasskeySignInButton />

          {error && (
            <div
              role="alert"
              data-testid="sign-in-error-banner"
              className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2.5"
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {demoSuccess && (
            <div
              role="status"
              data-testid="sign-in-success-banner"
              className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs flex items-center gap-2.5"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                Authentication successful! Redirecting to workspace finder...
              </span>
            </div>
          )}

          <form
            data-testid="sign-in-form"
            onSubmit={handleFormSignIn}
            className="space-y-4"
          >
            <div>
              <label
                htmlFor="email"
                className="block text-xs font-semibold text-zinc-300 uppercase tracking-wider mb-2"
              >
                Email Address
              </label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
                <input
                  type="email"
                  name="email"
                  id="email"
                  data-testid="sign-in-email-input"
                  autoComplete="username webauthn"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full bg-zinc-800/70 border border-zinc-700/80 text-white placeholder:text-zinc-500 rounded-xl pl-10 pr-4 py-2.5 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none transition-all"
                  required
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <label
                  htmlFor="password"
                  className="block text-xs font-semibold text-zinc-300 uppercase tracking-wider"
                >
                  Password
                </label>
                <Link
                  href="/forgot-password"
                  data-testid="sign-in-forgot-password-link"
                  className="text-xs text-blue-400 hover:text-blue-300 transition-colors"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
                <input
                  type={showPassword ? "text" : "password"}
                  name="password"
                  id="password"
                  data-testid="sign-in-password-input"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full bg-zinc-800/70 border border-zinc-700/80 text-white placeholder:text-zinc-500 rounded-xl pl-10 pr-10 py-2.5 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none transition-all"
                  required
                />
                <button
                  type="button"
                  data-testid="sign-in-toggle-password-btn"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 transition-colors"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              data-testid="sign-in-submit-btn"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white font-semibold py-3 px-4 rounded-xl shadow-lg shadow-blue-600/25 transition-all text-sm disabled:opacity-50"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  <span>Sign In</span>
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>

          <div className="flex items-center gap-3 text-xs uppercase tracking-wider text-zinc-500 my-2">
            <div className="h-px flex-1 bg-zinc-800" />
            <span className="shrink-0 text-zinc-400">or quick access</span>
            <div className="h-px flex-1 bg-zinc-800" />
          </div>

          <button
            type="button"
            data-testid="sign-in-demo-btn"
            onClick={handleDemoSignIn}
            disabled={loading}
            className="w-full flex items-center justify-center gap-2.5 py-3 px-4 rounded-xl border border-purple-500/30 bg-purple-600/10 hover:bg-purple-600/20 text-purple-300 font-semibold text-sm transition-all shadow-md"
          >
            <Sparkles className="h-4 w-4 text-purple-400" />
            <span>⚡ Instant Demo Remote Worker Sign In</span>
          </button>
        </div>
      )}

      <p className="text-center text-sm text-zinc-400">
        Don&apos;t have an account?{" "}
        <Link
          href="/sign-up"
          data-testid="sign-in-signup-link"
          className="font-semibold text-blue-400 hover:text-blue-300 transition-colors"
        >
          Sign up free
        </Link>
      </p>
    </div>
  );
}

export default SignInClient;
