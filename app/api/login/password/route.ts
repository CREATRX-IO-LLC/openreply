import { NextResponse } from "next/server";
import { AuthError } from "next-auth";
import { signIn } from "@/lib/auth";
import { PASSWORD_PROVIDER_ID } from "@/incension/auth/password-login";
import {
  loginErrorRedirect,
  safeCallbackUrl,
} from "@/incension/auth/login-routes";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const formData = await request.formData();
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");
  const callbackUrl = safeCallbackUrl(formData.get("callbackUrl"));

  try {
    await signIn(PASSWORD_PROVIDER_ID, {
      email,
      password,
      redirectTo: callbackUrl,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      const code =
        error.type === "CredentialsSignin" ? "CredentialsSignin" : "AuthError";
      return NextResponse.redirect(loginErrorRedirect(request, code, callbackUrl));
    }
    // Auth.js throws a special redirect error on success; it must be rethrown.
    throw error;
  }

  return NextResponse.redirect(new URL(callbackUrl, request.url));
}
