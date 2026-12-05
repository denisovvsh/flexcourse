import pg from "pg";
import { schemaSql } from "./sql.js";

const url = process.env.DATABASE_URL;
if (!url) {
  console.log("DATABASE_URL пуст, схему не применяю");
  process.exit(0);
}
const client = new pg.Client({ connectionString: url });
await client.connect();
await client.query(schemaSql);
await client.end();
console.log("схема применена");
