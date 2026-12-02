import { existsSync } from 'node:fs';
import path from 'node:path';

/**
 * Loads `.env` from the working directory with Node's built-in loader (Node >= 20.12), so there is no dotenv
 * dependency. Variables already set in the real environment win. Missing file = nothing to do (production).
 */
export const loadEnvFile = (file = '.env'): void => {
  const fullPath = path.resolve(process.cwd(), file);
  if (existsSync(fullPath)) process.loadEnvFile(fullPath);
};
