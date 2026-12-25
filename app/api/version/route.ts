import { NextResponse } from "next/server";
import { BUILD_LABEL, BUILD_VERSION } from "@/lib/navigation";

export const dynamic = "force-dynamic";

export function GET() {
  const revision = process.env.RENDER_GIT_COMMIT || process.env.VERCEL_GIT_COMMIT_SHA || "";
  return NextResponse.json(
    {
      ok: true,
      version: BUILD_VERSION,
      label: BUILD_LABEL,
      builtAt: process.env.PSORE_BUILD_TIMESTAMP || null,
      commit: /^[a-f0-9]{40}$/i.test(revision) ? revision.slice(0, 12) : null,
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
