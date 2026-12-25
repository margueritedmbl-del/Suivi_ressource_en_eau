import { BUILD_VERSION } from "@/lib/navigation";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "PSORE",
    version: BUILD_VERSION,
    runtime: "nodejs",
    timestamp: new Date().toISOString(),
  });
}
