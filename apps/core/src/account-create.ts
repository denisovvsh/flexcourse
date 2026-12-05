import { randomBytes } from "node:crypto";
import { Store } from "./store.js";

const store = new Store();
store.load();
const token = randomBytes(18).toString("hex");
store.createAccount("Владелец", token);
console.log(token);
