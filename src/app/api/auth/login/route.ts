import { NextRequest, NextResponse } from "next/server";
import {
  authenticateCredentials,
  signSessionToken,
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE,
  getHomeUrlForRole,
} from "@/lib/auth";
import { logActivity, logError } from "@/lib/blackbox";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { username, password } = body;

    if (!username || !password) {
      return NextResponse.json(
        { success: false, error: "Username e password sono obbligatori." },
        { status: 400 }
      );
    }

    const user = authenticateCredentials(username, password);
    if (!user) {
      logActivity({
        level: "WARN",
        category: "SISTEMA",
        actor: "Accesso Gestionale",
        action: "LOGIN_FALLITO",
        message: `Tentativo di accesso non riuscito per utente "${String(username).trim()}"`,
        metadata: { username: String(username).trim() },
      });
      return NextResponse.json(
        {
          success: false,
          error: "Credenziali non valide. Verifica username e password.",
        },
        { status: 401 }
      );
    }

    const token = await signSessionToken(user, SESSION_MAX_AGE);
    const redirectUrl = user.defaultRedirect || getHomeUrlForRole(user.role, user.clientId);

    logActivity({
      category: "SISTEMA",
      actor: user.displayName || user.username,
      action: "LOGIN_RIUSCITO",
      message: `Accesso effettuato al gestionale (${user.role})`,
      metadata: { username: user.username, role: user.role },
    });

    const response = NextResponse.json({
      success: true,
      user,
      redirectUrl,
    });

    response.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: token,
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE,
    });

    return response;
  } catch (error) {
    console.error("Login error:", error);
    logError("SISTEMA", "Accesso Gestionale", "LOGIN_ERRORE", error);
    return NextResponse.json(
      { success: false, error: "Errore interno durante il login." },
      { status: 500 }
    );
  }
}
