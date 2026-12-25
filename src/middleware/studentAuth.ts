import type { RequestHandler } from "express";
import {
  STUDENT_COOKIE_NAME,
  verifyStudentToken,
  type StudentJwtPayload,
} from "../utils/jwt.js";
import { HttpError } from "./error.js";
import { StudentModel } from "../models/Student.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      student?: StudentJwtPayload;
    }
  }
}

// Student-only routes. Uses the student cookie, never the member one, and
// re-checks the live record so a suspension takes effect immediately.
export const requireStudent: RequestHandler = async (req, _res, next) => {
  const token = req.cookies?.[STUDENT_COOKIE_NAME];
  if (!token) {
    next(new HttpError(401, "Not signed in"));
    return;
  }

  let payload: StudentJwtPayload;
  try {
    payload = verifyStudentToken(token);
  } catch {
    next(new HttpError(401, "Invalid or expired session"));
    return;
  }

  try {
    const student = await StudentModel.findById(payload.sub).select(
      "status emailVerified"
    );
    if (!student) {
      next(new HttpError(401, "Account no longer exists"));
      return;
    }
    if (student.status !== "active" || !student.emailVerified) {
      next(new HttpError(403, "Your student account is not active"));
      return;
    }
    req.student = payload;
    next();
  } catch (err) {
    next(err);
  }
};
