"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";

import { normalizeWorkspacePath } from "@/components/layout/workspace-section";
import { brandIdSchema } from "@/features/brands/contracts";

export type WorkspaceResourceBrand = {
  pathname: string;
  brandId: string;
};

type WorkspaceBrandContextValue = {
  resourceBrand: WorkspaceResourceBrand | null;
  setResourceBrand: (next: WorkspaceResourceBrand | null) => void;
  clearResourceBrand: (pathname: string, brandId: string) => void;
};

const WorkspaceBrandContext = createContext<WorkspaceBrandContextValue | null>(null);

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function WorkspaceBrandProvider({
  initialResourceBrand = null,
  children,
}: {
  initialResourceBrand?: WorkspaceResourceBrand | null;
  children: ReactNode;
}) {
  const [resourceBrand, setResourceBrandState] = useState<WorkspaceResourceBrand | null>(
    initialResourceBrand,
  );

  const setResourceBrand = useCallback((next: WorkspaceResourceBrand | null) => {
    setResourceBrandState((prev) => {
      if (prev?.pathname === next?.pathname && prev?.brandId === next?.brandId) {
        return prev;
      }
      return next;
    });
  }, []);

  const clearResourceBrand = useCallback((pathname: string, brandId: string) => {
    setResourceBrandState((prev) => {
      if (prev?.pathname === pathname && prev?.brandId === brandId) {
        return null;
      }
      return prev;
    });
  }, []);

  const value = useMemo<WorkspaceBrandContextValue>(
    () => ({ resourceBrand, setResourceBrand, clearResourceBrand }),
    [resourceBrand, setResourceBrand, clearResourceBrand],
  );

  return (
    <WorkspaceBrandContext.Provider value={value}>
      {children}
    </WorkspaceBrandContext.Provider>
  );
}

export function useWorkspaceResourceBrandId(pathname: string): string | undefined {
  const context = useContext(WorkspaceBrandContext);
  if (!context?.resourceBrand) return undefined;
  return context.resourceBrand.pathname === normalizeWorkspacePath(pathname)
    ? context.resourceBrand.brandId
    : undefined;
}

export function WorkspaceBrandSync({ brandId }: { brandId: string }) {
  const context = useContext(WorkspaceBrandContext);
  const pathname = usePathname();
  const setResourceBrand = context?.setResourceBrand;
  const clearResourceBrand = context?.clearResourceBrand;

  useIsomorphicLayoutEffect(() => {
    if (!setResourceBrand || !clearResourceBrand || !pathname) return;
    const parsed = brandIdSchema.safeParse(brandId);
    if (!parsed.success) return;
    const normalizedPath = normalizeWorkspacePath(pathname);
    setResourceBrand({ pathname: normalizedPath, brandId: parsed.data });
    return () => {
      clearResourceBrand(normalizedPath, parsed.data);
    };
  }, [brandId, pathname, setResourceBrand, clearResourceBrand]);

  return null;
}
