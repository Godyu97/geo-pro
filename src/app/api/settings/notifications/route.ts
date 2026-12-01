import { notificationListResponse, notificationWriteResponse } from "@/features/notification-endpoints/api";

export function GET(request: Request) {
  return notificationListResponse(request);
}

export function POST(request: Request) {
  return notificationWriteResponse(request);
}
