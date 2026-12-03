import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const session = await auth();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const leadId = session.user.role === "ADMIN" ? undefined : session.user.id;
  const members = await prisma.teamMember.findMany({
    where: leadId ? { leadId } : {},
    include: {
      assignments: { include: { objective: { select: { id: true, title: true } } } },
    },
    orderBy: { name: "asc" },
  });

  // Attach the member's 360-profile active status + inactive date so OKR pickers
  // can hide people who left — but only for quarters after their inactive date.
  const userIds = members.map((m) => m.userId).filter(Boolean) as string[];
  const profiles = userIds.length
    ? await prisma.feedbackProfile.findMany({ where: { userId: { in: userIds } }, select: { userId: true, active: true, inactiveAt: true } })
    : [];
  const byUser = new Map(profiles.map((p) => [p.userId, p]));
  const withStatus = members.map((m) => {
    const prof = m.userId ? byUser.get(m.userId) : undefined;
    return { ...m, active: prof ? prof.active : true, inactiveAt: prof?.inactiveAt ? prof.inactiveAt.toISOString() : null };
  });
  return NextResponse.json(withStatus);
}

export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session || session.user.role === "MEMBER") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  const body = await req.json();
  const member = await prisma.teamMember.create({
    data: { name: body.name, leadId: session.user.id },
    include: { assignments: true },
  });
  return NextResponse.json(member, { status: 201 });
}
