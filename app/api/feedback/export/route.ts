import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";

// Full 360 backup for a period — every response and comment, plus the lookup
// maps needed to read them. Downloads as a JSON file so the real data can be
// archived safely (protection against accidental data loss).
export async function GET(req: NextRequest) {
  const session = await auth();
  if (session?.user.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const periodId = req.nextUrl.searchParams.get("periodId");
  if (!periodId) return NextResponse.json({ error: "periodId is required." }, { status: 400 });

  const period = await prisma.feedbackPeriod.findUnique({ where: { id: periodId } });
  if (!period) return NextResponse.json({ error: "Period not found." }, { status: 404 });

  const [responses, comments, users, competencies] = await Promise.all([
    prisma.feedbackResponse.findMany({ where: { periodId }, orderBy: [{ rateeId: "asc" }, { raterId: "asc" }] }),
    prisma.feedbackComment.findMany({ where: { periodId }, orderBy: [{ rateeId: "asc" }, { raterId: "asc" }] }),
    prisma.user.findMany({ select: { id: true, name: true, email: true } }),
    prisma.competency.findMany({ select: { id: true, code: true, name: true, category: true } }),
  ]);

  const backup = {
    exportedAt: new Date().toISOString(),
    schema: "prieds-360-backup-v1",
    period: { id: period.id, name: period.name, year: period.year, half: period.half, isActive: period.isActive, releaseReports: period.releaseReports },
    counts: { responses: responses.length, comments: comments.length },
    users,
    competencies,
    responses,
    comments,
  };

  const safe = period.name.replace(/[^a-z0-9]+/gi, "-");
  return new NextResponse(JSON.stringify(backup, null, 2), {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": `attachment; filename="360-backup-${safe}-${new Date().toISOString().slice(0, 10)}.json"`,
    },
  });
}
