import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import NineBox from "./NineBox";

export default async function NineBoxPage() {
  const session = await auth();
  if (session?.user.role !== "ADMIN") redirect("/dashboard");

  const [periodYears, quarterYears] = await Promise.all([
    prisma.feedbackPeriod.findMany({ select: { year: true } }),
    prisma.quarter.findMany({ select: { year: true } }),
  ]);
  const years = [...new Set([...periodYears, ...quarterYears].map((x) => x.year))].sort((a, b) => b - a);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-900">9-Box Talent Matrix <span className="text-sm font-normal text-slate-400">· Annual</span></h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Potential = average 360 score for the year (Mid + End Year) · Performance = average OKR achievement across all quarters of the year.
          <br />Low &lt;3 · Moderate 3.00–3.50 · High 3.51–4.00 (potential) · Low ≤70% · Moderate 71–90% · High &gt;90% (performance).
        </p>
      </div>
      <NineBox years={years} />
    </div>
  );
}
