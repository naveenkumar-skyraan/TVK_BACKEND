import bcrypt from "bcrypt";
import type { JwtPayload } from "../types/jwt.types.js";
import jwt from "jsonwebtoken";
import dotenv from "dotenv";
import type { RequestHandler } from "express";

dotenv.config();
export class AuthClass {
  async createBcrypt(pass: string): Promise<string> {
    const haspass = await bcrypt.hash(pass, 10);
    return haspass;
  }

  async checkPass(pass: string, dbPass: string) {
    const checkpas = await bcrypt.compare(pass, dbPass);
    return checkpas;
  }

  async generateJWT(payload: JwtPayload) {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
      throw new Error("JWT_SECRET is not defined");
    }
    return jwt.sign(payload, secret);
  }

  async verifyToken(token: string) {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
      throw new Error("JWT_SECRET is not defined");
    }
    return jwt.verify(token, secret) as JwtPayload;
  }

  authMiddelware: RequestHandler = async (req, res, next) => {
    try {
      const authHeader = req.get("authorization") || req.headers.authorization;
      if (!authHeader) {
        return res.status(401).json({
          status: 0,
          message: "Authorization header is missing. Send the JWT as: Bearer <token>",
          data: [],
        });
      }

      const [scheme, token, ...extraParts] = authHeader.trim().split(/\s+/);
      if (scheme?.toLowerCase() !== "bearer" || !token || extraParts.length > 0) {
        return res.status(401).json({
          status: 0,
          message: "Invalid Authorization header. Expected: Bearer <token>",
          data: [],
        });
      }
      const decoced: any = await this.verifyToken(token);

      (req as any).user = decoced;
      next()
    } catch (error) {
      return res.status(401).json({
        status: 0,
        message: "Invalid or expired JWT",
        data: [],
      });
    }
  };
}
