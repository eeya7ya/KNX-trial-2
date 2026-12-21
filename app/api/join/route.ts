import { NextResponse } from "next/server";
import { ensureSchema, sql } from "@/lib/db";
import { notifyAdmin, sendAutoReply } from "@/lib/email";

export const runtime = "nodejs";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Optional leading +, then digits separated by spaces, dashes, dots, or
// parentheses. The actual digit count is checked separately so the field can't
// be satisfied with separators alone.
const PHONE_RE = /^\+?[\d\s().-]{6,40}$/;

export async function POST(req: Request) {
  let body: {
    name?: unknown;
    email?: unknown;
    phone?: unknown;
    role?: unknown;
    locale?: unknown;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const role = typeof body.role === "string" ? body.role.trim() : "";
  const locale = typeof body.locale === "string" ? body.locale : "ar";

  if (name.length < 2 || name.length > 120) {
    return NextResponse.json({ ok: false, error: "Please enter your name." }, { status: 400 });
  }
  if (!EMAIL_RE.test(email) || email.length > 200) {
    return NextResponse.json({ ok: false, error: "Please enter a valid email." }, { status: 400 });
  }
  if (!PHONE_RE.test(phone) || phone.replace(/\D/g, "").length < 7) {
    return NextResponse.json(
      { ok: false, error: "Please enter a valid contact number." },
      { status: 400 },
    );
  }
  if (role.length > 120) {
    return NextResponse.json({ ok: false, error: "Role is too long." }, { status: 400 });
  }

  try {
    await ensureSchema();
    await sql`
      INSERT INTO members (name, email, phone, role)
      VALUES (${name}, ${email}, ${phone}, ${role || null})
      ON CONFLICT (email) DO UPDATE SET
        name = EXCLUDED.name, phone = EXCLUDED.phone, role = EXCLUDED.role
    `;

    await Promise.all([
      sendAutoReply({ to: email, name, kind: "join", locale }).catch((err) =>
        console.error("join auto-reply email failed", err),
      ),
      notifyAdmin({ kind: "join", name, email, phone, role, locale }).catch((err) =>
        console.error("join admin notification failed", err),
      ),
    ]);

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("join error", err);
    return NextResponse.json(
      { ok: false, error: "Server error. Please try again later." },
      { status: 500 },
    );
  }
}
