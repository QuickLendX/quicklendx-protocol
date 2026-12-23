import { Request } from "express";

export interface UserContext {
  userId: string;
  sessionId?: string;
}

export type RequestWithUser = Request & {
  user?: UserContext;
};
