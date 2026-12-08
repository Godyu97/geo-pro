"use client";

import { useEffect } from "react";

export function WorkspaceFragmentFocus({ prefix }: { prefix: string }) {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (!id.startsWith(prefix)) return;
    const target = document.querySelector<HTMLElement>(`main#main-content #${CSS.escape(id)}`);
    if (!target || document.activeElement === target) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
  }, [prefix]);

  return null;
}
