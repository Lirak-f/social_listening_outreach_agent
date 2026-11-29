"use server";

import { redirect } from "next/navigation";
import { checkPassword, getSessionSecret, safeNextPath } from "@/lib/auth";
import { endSession, startSession } from "@/lib/session";

export type LoginState = { error?: string; reviewer?: string };

const MAX_NAME_LENGTH = 60;
// Makes each wrong guess cost a second. This is NOT a rate limit: parallel requests each
// wait on their own, so many guesses per second are still possible. The real protection
// for now is a long random APP_PASSWORD. A failure counter in the database is planned (D19).
const FAILED_LOGIN_DELAY_MS = 1000;

export async function login(_previous: LoginState, formData: FormData): Promise<LoginState> {
  const reviewer = String(formData.get("reviewer") ?? "").trim().slice(0, MAX_NAME_LENGTH);
  const password = String(formData.get("password") ?? "");

  const secret = getSessionSecret();
  const appPassword = process.env.APP_PASSWORD ?? "";
  if (!secret || !appPassword) {
    return { reviewer, error: "Login is not configured. Set APP_PASSWORD and SESSION_SECRET (32+ characters)." };
  }
  if (!reviewer) return { reviewer, error: "Enter your name. It goes in the audit log." };

  if (!checkPassword(password, appPassword)) {
    await new Promise((resolve) => setTimeout(resolve, FAILED_LOGIN_DELAY_MS));
    return { reviewer, error: "Wrong password." };
  }

  await startSession(reviewer, secret);
  redirect(safeNextPath(formData.get("next")));
}

export async function logout(): Promise<void> {
  await endSession();
  redirect("/login");
}
