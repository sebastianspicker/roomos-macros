//The probe of this macro: every line starts with [diag]
import { createProbe } from '../shared/probe.js';

export const probe = createProbe({ prefix: 'diag' });

//[diag] <label>: <value>
export const log = (label, value) => probe.out(label, value);

//Reads that can hang get this long, the one that reads a whole macro more
export const READ_MS = 5000;
export const CONTENT_MS = 15000;
