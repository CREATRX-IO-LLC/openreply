import { randomBytes } from "node:crypto";

export function newId(prefix = "c"): string {
  return prefix + randomBytes(12).toString("hex");
}
