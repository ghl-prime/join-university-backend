import { readFileSync } from 'node:fs';

import { buildBusinessProfile } from '../../parsing/domain.js';

export const fixtureText = (name: string): string =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
export const fixtureJson = (name: string): unknown => JSON.parse(fixtureText(name)) as unknown;

export const profile = buildBusinessProfile('londonlanguageclub.co.uk', ['London Language Club', 'LLC']);
