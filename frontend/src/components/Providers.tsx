"use client";

import { MotionConfig } from "motion/react";
import { Toaster } from "sonner";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      {children}
      <Toaster
        theme="dark"
        position="bottom-right"
        toastOptions={{
          style: {
            background: "#131d24",
            border: "1px solid #213139",
            color: "#eadcc8",
            borderRadius: "8px",
            fontFamily: "var(--font-plex-sans), system-ui, sans-serif",
          },
        }}
      />
    </MotionConfig>
  );
}
