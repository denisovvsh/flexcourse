import { accounts } from "@flexcourse/db";
import { hmac, randomToken } from "./crypto.js";
import { db, pool } from "./db.js";

const name = process.argv[2] ?? "Владелец";
const token = randomToken(18);
await db.insert(accounts).values({ name, loginTokenHash: hmac(token) });
console.log(`Аккаунт «${name}» создан. Токен входа (показан один раз): ${token}`);
await pool.end();
