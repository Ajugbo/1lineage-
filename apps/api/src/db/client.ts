import { Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import * as schema from "./schema.js";
import { getEnv } from "../lib/env.js";

const pool = new Pool({ connectionString: getEnv().DATABASE_URL });
export const db = drizzle(pool, { schema });
export async function closeDb() {
  await pool.end();
}
