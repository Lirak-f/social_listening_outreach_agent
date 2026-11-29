"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { loginConfig } from "@/config/login";
import { checkPassword, clientIp, getSessionSecret, loginAttemptKey, safeNextPath } from "@/lib/auth";
import { clearLoginAttempts, recordLoginAttempt } from "@/lib/db/queries";
import { endSession, startSession } from "@/lib/session";

export type LoginState = { error?: string; reviewer?: string };

const MAX_NAME_LENGTH = 60;

export async function login(_previous: LoginState, formData: FormData): Promise<LoginState> {
  const reviewer = String(formData.get("reviewer") ?? "").trim().slice(0, MAX_NAME_LENGTH);
  const password = String(formData.get("password") ?? "");

  const secret = getSessionSecret();
  const appPassword = process.env.APP_PASSWORD ?? "";
  if (!secret || !appPassword) {
    return { reviewer, error: "Login is not configured. Set APP_PASSWORD and SESSION_SECRET (32+ characters)." };
  }
  if (!reviewer) return { reviewer, error: "Enter your name. It goes in the audit log." };

  // Rate limit (D41): count this attempt first, then refuse without checking the password if
  // this client made too many. Counting before checking means a correct guess after the limit
  // is refused too, so guessing past the limit gains nothing.
  const ipKey = loginAttemptKey(clientIp(await headers()), secret);
  const since = new Date(Date.now() - loginConfig.windowMinutes * 60 * 1000);
  let attempts: number;
  try {
    attempts = await recordLoginAttempt(ipKey, since);
  } catch (error) {
    // Without the database the limit cannot be checked, so nobody gets in (fail closed).
    console.error("login: could not record the attempt", error);
    return { reviewer, error: "Login is unavailable right now (the database could not be reached). Try again soon." };
  }
  if (attempts > loginConfig.maxAttempts) {
    return { reviewer, error: `Too many login attempts. Try again in ${loginConfig.windowMinutes} minutes.` };
  }

  if (!checkPassword(password, appPassword)) {
    // Each wrong guess also costs a second, so one client guesses slowly within its limit.
    await new Promise((resolve) => setTimeout(resolve, loginConfig.failedDelayMs));
    return { reviewer, error: "Wrong password." };
  }

  await clearLoginAttempts(ipKey);
  await startSession(reviewer, secret);
  redirect(safeNextPath(formData.get("next")));
}

export async function logout(): Promise<void> {
  await endSession();
  redirect("/login");
}
