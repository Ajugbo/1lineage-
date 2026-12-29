import app from "./app.js";
import { getEnv } from "./lib/env.js";

if (getEnv().NODE_ENV !== "test") {
  const port = Number(process.env.PORT ?? 3001);
  app.listen(port, () => {
    console.info(`1Lineage API listening on port ${port}`);
  });
}
