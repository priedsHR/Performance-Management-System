import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { getFeedbackSettings } from "@/lib/feedback/service";
import { scoreRatee } from "@/lib/feedback/scoring";
import { calcMemberAchievement, type ObjWithKRs } from "@/lib/calculations";

// 9-Box talent matrix — ANNUAL.
// Potential  = average 360 overall across the year's periods (Mid + End Year)
//              → Low <3 · Moderate 3.00-3.50 · High 3.51-4.00
// Performance = average OKR achievement across ALL quarters of the year
//              → Low ≤70 · Moderate 71-90 · High >90
export async function GET(req: NextRequest) {
  const session = await auth();
  if (session?.user.role !== "ADMIN") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const url = new URL(req.url);
  const year = Number(url.searchParams.get("year"));
  if (!year) return NextResponse.json({ error: "year is required." }, { status: 400 });

  const [periods, quarters] = await Promise.all([
    prisma.feedbackPeriod.findMany({ where: { year }, select: { id: true, name: true, half: true } }),
    prisma.quarter.findMany({ where: { year }, select: { id: true, name: true, quarter: true } }),
  ]);
  const quarterIds = new Set(quarters.map((q) => q.id));

  const settings = await getFeedbackSettings();
  const profiles = await prisma.feedbackProfile.findMany({
    where: { active: true },
    include: { user: { select: { id: true, name: true } } },
  });

  // OKR side: objectives per lead per quarter (cached), then each member's achievement
  const teamMembers = await prisma.teamMember.findMany({
    where: { userId: { not: null } },
    include: { assignments: { include: { krAssignments: true, objective: { select: { quarterId: true } } } } },
  });
  const tmByUser = new Map(teamMembers.map((t) => [t.userId as string, t]));
  const objCache = new Map<string, ObjWithKRs[]>();
  async function leadObjectives(leadId: string, quarterId: string): Promise<ObjWithKRs[]> {
    const key = `${leadId}:${quarterId}`;
    const hit = objCache.get(key);
    if (hit) return hit;
    const objectives = await prisma.objective.findMany({
      where: { userId: leadId, quarterId },
      include: { keyResults: true },
    });
    const mapped = objectives.map((o) => ({
      id: o.id, title: o.title, weight: o.weight,
      keyResults: o.keyResults.map((kr) => ({
        id: kr.id, title: kr.title, target: kr.target, unit: kr.unit,
        weight: kr.weight, teamProgress: kr.teamProgress, leadProgress: kr.leadProgress,
      })),
    }));
    objCache.set(key, mapped);
    return mapped;
  }

  const rows = [];
  for (const p of profiles) {
    // 360 annual = average of overall across the year's periods that have data
    const periodScores: { half: string; overall: number }[] = [];
    for (const per of periods) {
      const r = await scoreRatee(p.userId, per.id, settings);
      if (r.hasData && r.overall != null) periodScores.push({ half: per.half, overall: r.overall });
    }
    const s360 = periodScores.length ? periodScores.reduce((s, x) => s + x.overall, 0) / periodScores.length : null;

    // OKR annual = average achievement across the year's quarters that have data
    const tm = tmByUser.get(p.userId);
    const quarterOkr: { quarterId: string; okr: number }[] = [];
    if (tm) {
      for (const q of quarters) {
        const objs = await leadObjectives(tm.leadId, q.id);
        const assignments = tm.assignments
          .filter((a) => a.objective.quarterId === q.id)
          .map((a) => ({
            weight: a.weight,
            objectiveId: a.objectiveId,
            krAssignments: a.krAssignments.map((k) => ({
              keyResultId: k.keyResultId, weight: k.weight, progress: k.progress, target: k.target,
            })),
          }));
        if (assignments.length && objs.length) quarterOkr.push({ quarterId: q.id, okr: calcMemberAchievement(assignments, objs) });
      }
    }
    const okr = quarterOkr.length ? quarterOkr.reduce((s, x) => s + x.okr, 0) / quarterOkr.length : null;

    const pot = s360 == null ? null : s360 > 3.5 ? 2 : s360 >= 3 ? 1 : 0;
    const perf = okr == null ? null : okr > 90 ? 2 : okr > 70 ? 1 : 0;
    rows.push({
      userId: p.userId,
      name: p.user.name,
      position: p.position,
      department: p.department,
      score360: s360,
      okr,
      potential: pot,
      performance: perf,
      periodsUsed: periodScores.length,
      quartersUsed: quarterOkr.length,
    });
  }

  return NextResponse.json({
    year,
    periods: periods.map((p) => p.name),
    quarters: quarters.map((q) => q.name),
    rows,
  });
}
