//The repository root with a trailing slash, shared by the scripts
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
