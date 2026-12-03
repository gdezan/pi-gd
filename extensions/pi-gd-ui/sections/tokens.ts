/**
 * Session cost section.
 *
 * Renders: $0.042
 *
 * Token counts live in the working line and the turn summary instead.
 */

import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { Section } from "../types.ts";
import { accumulateSessionStats, fmtCost } from "../renderers.ts";

export function createTokensSection(): Section {
  return {
    id: "pi-footer:tokens",
    align: "right",
    order: 10,
    variants: ["compact"],

    render(ctx: ExtensionContext, theme: Theme): string {
      return theme.fg(
        "muted",
        fmtCost(accumulateSessionStats(ctx.sessionManager.getBranch()).cost),
      );
    },
  };
}
