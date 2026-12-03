import type { RequestHandler } from "express";
import { UserSchema } from "../model/user.schema.js";

const checkAccount = async (userId: string, expectedRole: "Admin" | "User"): Promise<boolean> => {
  const user = await UserSchema.findById(userId).select("role s_delete").lean();
  return Boolean(user && user.role === expectedRole && Number(user.s_delete) !== 1);
};

export const requireTaskAdmin: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user?.id || !(await checkAccount(req.user.id, "Admin"))) {
      return res.status(403).json({
        status: 0,
        message: "Active admin access is required",
        data: [],
      });
    }
    next();
  } catch (_error) {
    return res.status(500).json({ status: 0, message: "Unable to verify admin access", data: [] });
  }
};

export const requireTaskEmployee: RequestHandler = async (req, res, next) => {
  try {
    if (!req.user?.id || !(await checkAccount(req.user.id, "User"))) {
      return res.status(403).json({
        status: 0,
        message: "Active employee access is required",
        data: [],
      });
    }
    next();
  } catch (_error) {
    return res.status(500).json({ status: 0, message: "Unable to verify employee access", data: [] });
  }
};

export const requireTaskAccount: RequestHandler = async (req, res, next) => {
  try {
    const role = req.user?.role;
    if (!req.user?.id || (role !== "Admin" && role !== "User") || !(await checkAccount(req.user.id, role))) {
      return res.status(403).json({
        status: 0,
        message: "An active TVK user account is required",
        data: [],
      });
    }
    next();
  } catch (_error) {
    return res.status(500).json({ status: 0, message: "Unable to verify account access", data: [] });
  }
};
