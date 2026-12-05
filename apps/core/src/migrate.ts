import { runMigrations } from "@flexcourse/db";
import { config } from "./config.js";

for (let attempt = 1; ; attempt += 1) {
  try {
    await runMigrations(config.DATABASE_URL);
    console.log("миграции применены");
    break;
  } catch (error) {
    if (attempt >= 30) {
      console.error(error);
      process.exit(1);
    }
    console.log(`база недоступна, попытка ${attempt}/30`);
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}
