import { NextResponse } from "next/server";
import { AuthError } from "next-auth";
import { EMAIL_PROVIDER_ID, signIn } from "@/lib/auth";
import {
  loginErrorRedirect,
  safeCallbackUrl,
} from "@/incension/auth/login-routes";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const formData = await request.formData();
  const email = String(formData.get("email") ?? "");
  const callbackUrl = safeCallbackUrl(formData.get("callbackUrl"));

  try {
    await signIn(EMAIL_PROVIDER_ID, {
      email,
      redirectTo: callbackUrl,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return NextResponse.redirect(
        loginErrorRedirect(request, "AuthError", callbackUrl)
      );
    }
    throw error;
  }

  const next = new URL("/login", request.url);
  next.searchParams.set("checkEmail", "1");
  if (callbackUrl !== "/dashboard") {
    next.searchParams.set("callbackUrl", callbackUrl);
  }
  return NextResponse.redirect(next);
}
