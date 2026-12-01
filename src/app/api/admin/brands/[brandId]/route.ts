import { adminBrandDetailResponse, adminBrandUpdateResponse } from "@/features/admin/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ brandId: string }> },
) {
  const { brandId } = await context.params;
  return adminBrandDetailResponse(request, brandId);
}

export async function POST(
  request: Request,
  context: { params: Promise<{ brandId: string }> },
) {
  const { brandId } = await context.params;
  return adminBrandUpdateResponse(request, brandId);
}
