import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { ZodError } from "zod";
import { getEnv } from "./lib/env.js";
import { HttpError } from "./lib/errors.js";
import authRouter from "./routes/auth.js";
import familyRouter from "./routes/families.js";
import inviteRouter from "./routes/invites.js";
import meRouter from "./routes/me.js";

const app = express();
const env = getEnv();

app.set("trust proxy", 1);
app.use(helmet());
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || origin === env.WEB_ORIGIN) {
        callback(null, true);
        return;
      }
      callback(new HttpError(403, "Origin is not allowed", "origin_not_allowed"));
    },
    credentials: true,
  }),
);
app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());

const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});
app.use("/auth", authRateLimit, authRouter);
app.use("/families", familyRouter);
app.use("/invites", inviteRouter);
app.use("/me", meRouter);
app.get("/health", (_req, res) => res.json({ status: "ok" }));

app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof ZodError) {
    res.status(400).json({
      error: "invalid_input",
      message: "Request validation failed",
      issues: error.issues.map(({ path, message }) => ({ path, message })),
    });
    return;
  }
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: error.code, message: error.message });
    return;
  }
  console.error("Unhandled API error", error);
  res.status(500).json({ error: "internal_error", message: "An unexpected error occurred" });
});

export default app;
