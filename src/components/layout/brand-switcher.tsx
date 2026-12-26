"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Building2, CheckIcon, ChevronsUpDown } from "lucide-react";
import { cn } from "cn";

import { buildBrandSwitchHref, resolveActiveBrandId } from "@/components/layout/brand-switcher-routing";
import { useWorkspaceResourceBrandId } from "@/components/layout/workspace-brand-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { BrandIntakeMode } from "@/features/brands/intake";
import type { TeamRole } from "@/features/team-access/contracts";
import { useLocale } from "@/lib/i18n/client";
import type { Messages } from "@/lib/i18n/server";
import { createTranslator } from "@/lib/i18n/translate";

export type BrandSwitcherBrand = {
  brandId: string;
  name: string;
  role: TeamRole;
  delegated: boolean;
  isOwn: boolean;
};

function roleLabel(
  t: ReturnType<typeof createTranslator<Messages["dashboard"]>>,
  role: TeamRole,
) {
  switch (role) {
    case "owner":
      return t("brandSwitcherRoleOwner");
    case "member":
      return t("brandSwitcherRoleMember");
    case "read_only":
      return t("brandSwitcherRoleReadOnly");
  }
}

export function BrandSwitcher({
  brands,
  defaultBrandId,
  loaded,
  brandIntake,
  messages,
}: {
  brands: BrandSwitcherBrand[];
  defaultBrandId: string | null;
  loaded: boolean;
  brandIntake: BrandIntakeMode | "closed";
  messages: Messages["dashboard"];
}) {
  const router = useRouter();
  const pathname = usePathname() ?? "/dashboard";
  const searchParams = useSearchParams();
  const contextBrandId = useWorkspaceResourceBrandId(pathname);
  const { locale } = useLocale();
  const t = createTranslator(locale, messages);

  if (!loaded) return null;

  if (brands.length === 0) {
    const createHref = brandIntake === "closed"
      ? "/dashboard/brands"
      : "/dashboard/brands/new";
    return (
      <Link
        href={createHref}
        prefetch={false}
        data-brand-switcher="empty"
        className="inline-flex min-h-9 max-w-full min-w-0 items-center gap-2 rounded-lg border border-dashed bg-background px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Building2 className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{t("brandSwitcherEmpty")}</span>
      </Link>
    );
  }

  if (brands.length === 1) {
    const only = brands[0]!;
    const activeBrandId = resolveActiveBrandId({
      pathname,
      brandIds: searchParams.getAll("brandId"),
      contextBrandId,
      accessibleBrandIds: [only.brandId],
      defaultBrandId,
    });
    if (activeBrandId !== only.brandId) {
      return (
        <Link
          href="/dashboard/brands"
          prefetch={false}
          aria-label={t("brandSwitcherLabel")}
          data-brand-switcher="single"
          data-current-brand-id=""
          className="inline-flex min-h-9 max-w-full min-w-0 items-center gap-2 rounded-lg border border-dashed bg-background px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Building2 className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{t("brandSwitcherSelect")}</span>
        </Link>
      );
    }
    return (
      <Link
        href={`/dashboard/brands/${encodeURIComponent(only.brandId)}`}
        prefetch={false}
        aria-label={`${t("brandSwitcherLabel")}: ${only.name}`}
        data-brand-switcher="single"
        data-current-brand-id={only.brandId}
        className="inline-flex min-h-9 max-w-full min-w-0 items-center gap-2 rounded-lg border bg-background px-2.5 py-1.5 text-xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Building2 className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
        <span className="max-w-36 truncate font-medium sm:max-w-48">{only.name}</span>
        <Badge variant="outline" className="shrink-0 font-normal">
          {roleLabel(t, only.role)}
        </Badge>
        {only.delegated && (
          <Badge variant="secondary" className="shrink-0 font-normal">
            {t("brandSwitcherDelegated")}
          </Badge>
        )}
      </Link>
    );
  }

  const activeBrandId = resolveActiveBrandId({
    pathname,
    brandIds: searchParams.getAll("brandId"),
    contextBrandId,
    accessibleBrandIds: brands.map((brand) => brand.brandId),
    defaultBrandId,
  });
  const activeBrand = activeBrandId
    ? brands.find((brand) => brand.brandId === activeBrandId) ?? null
    : null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={activeBrand ? `${t("brandSwitcherLabel")}: ${activeBrand.name}` : t("brandSwitcherLabel")}
          data-brand-switcher="menu"
          data-current-brand-id={activeBrand?.brandId ?? ""}
          className="h-auto min-h-9 max-w-full min-w-0 justify-between gap-2 bg-background px-2.5 py-1.5 text-xs font-normal"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Building2 className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
            <span className="max-w-32 truncate font-medium sm:max-w-44">
              {activeBrand ? activeBrand.name : t("brandSwitcherSelect")}
            </span>
            {activeBrand && (
              <Badge variant="outline" className="hidden shrink-0 font-normal sm:inline-flex">
                {roleLabel(t, activeBrand.role)}
              </Badge>
            )}
            {activeBrand?.delegated && (
              <Badge variant="secondary" className="hidden shrink-0 font-normal md:inline-flex">
                {t("brandSwitcherDelegated")}
              </Badge>
            )}
          </span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-auto min-w-64 max-w-[calc(100vw-2rem)]"
      >
        <DropdownMenuLabel>{t("brandSwitcherLabel")}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {brands.map((brand) => {
          const isCurrent = brand.brandId === activeBrandId;
          const targetHref = buildBrandSwitchHref(pathname, searchParams, brand.brandId);
          return (
            <DropdownMenuItem
              key={brand.brandId}
              data-brand-id={brand.brandId}
              data-brand-active={isCurrent ? "true" : "false"}
              aria-current={isCurrent ? "true" : undefined}
              className={cn(
                "flex cursor-pointer items-center justify-between gap-3 py-2",
                isCurrent && "bg-accent/70 font-medium text-accent-foreground",
              )}
              onSelect={() => {
                router.push(targetHref);
              }}
            >
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <CheckIcon
                  className={cn("size-3.5 shrink-0 text-primary", isCurrent ? "opacity-100" : "opacity-0")}
                  aria-hidden="true"
                />
                <span className="min-w-0 truncate">{brand.name}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {brand.delegated && (
                  <Badge variant="secondary" className="text-[11px] font-normal">
                    {t("brandSwitcherDelegated")}
                  </Badge>
                )}
                <Badge variant={isCurrent ? "default" : "outline"} className="text-[11px] font-normal">
                  {roleLabel(t, brand.role)}
                </Badge>
              </span>
            </DropdownMenuItem>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/dashboard/brands" prefetch={false} className="cursor-pointer">
            {t("brandSwitcherManage")}
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
