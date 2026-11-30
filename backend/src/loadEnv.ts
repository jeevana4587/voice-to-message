import path from 'path';
import { config as loadDotenv } from 'dotenv';

let loaded = false;

/**
 * Loads `.env` files without overriding variables already present in the
 * real environment. Real environment variables always win.
 *
 * Lookup order (first found value is kept):
 *  - process working directory `.env`
 *  - project root `.env` (one level above the backend)
 *  - backend directory `.env`
 */
export function loadEnv(): void {
  if (loaded) return;
  loaded = true;

  // dotenv never overrides variables that are already set. `quiet` silences logs.
  loadDotenv({ quiet: true }); // <cwd>/.env
  loadDotenv({ path: path.resolve(process.cwd(), '..', '.env'), quiet: true }); // project root
  loadDotenv({ path: path.resolve(__dirname, '..', '.env'), quiet: true }); // backend/.env
}
