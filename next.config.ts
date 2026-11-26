import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

export default function config(phase: string): NextConfig {
  return {
    poweredByHeader: false,
    // Development startup clears its output. Keep files used by next start separate.
    distDir: phase === PHASE_DEVELOPMENT_SERVER ? ".next" : ".next-prod",
  };
}
