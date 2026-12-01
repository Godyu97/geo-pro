"use client";

import { useEffect } from "react";

export function BriefPrimaryPageFocus() {
  useEffect(() => {
    if (window.location.hash !== "#brief-primary-page") return;
    const field = document.getElementById("brief-primary-page");
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "start" });
  }, []);

  return null;
}
