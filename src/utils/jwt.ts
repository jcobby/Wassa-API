import jwt from "jsonwebtoken";
import { config } from "../config.js";

export type JwtPayload = {
  sub: string; // member _id
  email: string;
  role: "member" | "admin";
  // Absent on member tokens. Present only on student tokens, so one can never
  // be mistaken for the other even though both are signed with the same key.
  kind?: undefined;
};

// Students sign in separately from members and carry their own token, in their
// own cookie. `kind` is what tells the two apart.
export type StudentJwtPayload = {
  sub: string; // student _id
  email: string;
  kind: "student";
};

const EXPIRES_IN = "7d";

export function signToken(payload: JwtPayload): string {
  return jwt.sign(payload, config.jwtSecret, { expiresIn: EXPIRES_IN });
}

export function verifyToken(token: string): JwtPayload {
  const payload = jwt.verify(token, config.jwtSecret) as
    | JwtPayload
    | StudentJwtPayload;
  // A student token is never a member session.
  if (payload.kind === "student") {
    throw new Error("Not a member session");
  }
  return payload;
}

export function signStudentToken(payload: Omit<StudentJwtPayload, "kind">): string {
  return jwt.sign({ ...payload, kind: "student" }, config.jwtSecret, {
    expiresIn: EXPIRES_IN,
  });
}

export function verifyStudentToken(token: string): StudentJwtPayload {
  const payload = jwt.verify(token, config.jwtSecret) as Partial<StudentJwtPayload>;
  if (payload.kind !== "student" || !payload.sub) {
    throw new Error("Not a student session");
  }
  return payload as StudentJwtPayload;
}

export const COOKIE_NAME = "wpn_token";
export const STUDENT_COOKIE_NAME = "wpn_student";

export function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: (config.isProd ? "none" : "lax") as "none" | "lax",
    secure: config.isProd,
    domain: config.cookieDomain,
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: "/",
  };
}
