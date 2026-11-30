import { imageAssetCreateResponse, imageAssetListResponse } from "@/features/asset-reuse/image-asset-api";

export function GET(request: Request) {
  return imageAssetListResponse(request);
}

export function POST(request: Request) {
  return imageAssetCreateResponse(request);
}
