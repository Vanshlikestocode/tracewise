import { Suspense } from "react";
import { IncidentView } from "@/components/views/IncidentView";

export default function IncidentPage() {
  return (
    <Suspense fallback={<div className="skeleton h-40" />}>
      <IncidentView />
    </Suspense>
  );
}
