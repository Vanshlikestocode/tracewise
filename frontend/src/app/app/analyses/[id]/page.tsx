import { Suspense } from "react";
import { AnalysisView } from "@/components/views/AnalysisView";

export default function AnalysisPage() {
  return (
    <Suspense fallback={<div className="skeleton h-40" />}>
      <AnalysisView />
    </Suspense>
  );
}
