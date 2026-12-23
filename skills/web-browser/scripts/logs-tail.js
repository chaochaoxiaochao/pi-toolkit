#!/usr/bin/env node

import { existsSync, readFileSync, watch } from "node:fs";
import { findLatestLogFile } from "./log-files.js";

const argIndex = process.argv.indexOf("--file");
const filePath = argIndex !== -1 ? process.argv[argIndex + 1] : findLatestLogFile();
const follow = process.argv.includes("--follow");

if (!filePath) {
  console.error("✗ No log file found");
  process.exit(1);
}

let offset = 0;

function readAll() {
  if (!existsSync(filePath)) return;
  const data = readFileSync(filePath, "utf8");
  offset = data.length;
  if (data.length > 0) process.stdout.write(data);
}

function readNew() {
  if (!existsSync(filePath)) return;
  const data = readFileSync(filePath, "utf8");
  if (data.length <= offset) return;
  const chunk = data.slice(offset);
  offset = data.length;
  process.stdout.write(chunk);
}

try {
  readAll();
  if (!follow) process.exit(0);
  watch(filePath, { persistent: true }, () => readNew());
  console.log(`✓ tailing ${filePath}`);
} catch (e) {
  console.error("✗ tail failed:", e.message);
  process.exit(1);
}
