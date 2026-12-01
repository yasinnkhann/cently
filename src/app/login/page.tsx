import { Suspense } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import {
  AUTH_COOKIE_NAME,
  isAuthEnabled,
  isGoogleAuthEnabled,
  isPasswordAuthEnabled,
  verifySessionToken,
} from "@/lib/auth";
import LoginClient from "./LoginClient";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (!isAuthEnabled()) {
    redirect("/");
  }

  const cookieStore = await cookies();
  const token = cookieStore.get(AUTH_COOKIE_NAME)?.value;
  if (await verifySessionToken(token)) {
    redirect("/");
  }

  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#f6f8fc] flex items-center justify-center text-slate-500 text-xs">
          Loading...
        </div>
      }
    >
      <LoginClient
        googleEnabled={isGoogleAuthEnabled()}
        passwordEnabled={isPasswordAuthEnabled()}
      />
    </Suspense>
  );
}
