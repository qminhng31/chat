import { Response, NextFunction } from "express";
import { AuthedRequest } from "./auth";

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user) return res.status(401).json({ message: "Chưa đăng nhập" });
  if (req.user.role !== "ADMIN") return res.status(403).json({ message: "Chỉ ADMIN được phép" });
  return next();
}