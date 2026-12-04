export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { requireApiRole } from "@/lib/auth-server";
import { ROLE_ADMIN, ROLE_DNH, ROLE_SUPER_ADMIN } from "@/lib/permissions";

export async function GET(req: NextRequest) {
  const auth = await requireApiRole(req, [ROLE_ADMIN, ROLE_SUPER_ADMIN, ROLE_DNH]);
  if (auth.response) return auth.response;

  const { data, error } = await supabaseAdmin
    .from("sync_log")
    .select("*")
    .order("date_sync", { ascending: false })
    .limit(100);

  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  const targets = [
    ["Pluviométrie", "observations_pluvio", "station_id"],
    ["Piézométrie", "observations_piezo", "piezometre_id"],
    ["Limnimétrie", "observations_limni", "station_id"],
  ];
  const missingParents = await Promise.all(targets.map(async ([module, table, column]) => {
    const result = await supabaseAdmin.from(table).select("id", { count: "exact", head: true }).is(column, null);
    return { module, count: result.error ? null : result.count };
  }));
  return NextResponse.json({ ok: true, data: data || [], missingParents });
}
